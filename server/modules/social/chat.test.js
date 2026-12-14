// Tes karakterisasi riwayat chat (DM dan grup) lewat HTTP & socket publik.
//
// Berjalan di dua mode dengan skenario yang sama:
//   npm test         mode lokal (state di memori, jakludo-social.json)
//   npm run test:pg  PostgreSQL sungguhan (JAKLUDO_TEST_DATABASE_URL diset runner)
//
// Yang dikunci: urutan dan paginasi (before/limit, hasMore), pesan terakhir di daftar teman dan grup,
// urutan daftar grup, reply preview, voice note (stream dan akses), event socket yang sama dengan
// respons HTTP, penghapusan grup beserta media, dan restart server (proses baru harus membaca hasil yang sama).
// Tes "bench" hanya berjalan di mode PostgreSQL dan mengukur hydrate serta latensi daftar pesan.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const PG_URL = process.env.JAKLUDO_TEST_DATABASE_URL || '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-chat-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const { io: ioClient } = require('socket.io-client');
const fixture = require('../../testing/chatKeyFixture');
const { server, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
const storage = require('../../core/lib/storage');
const coreDb = require('../../core/db');
const social = require('./store');
const reader = require('./chat.reader');
const chatKeyFixture = require('../../testing/chatKeyFixture');

// Proses baru untuk tes restart: nyalakan server dari awal, baca snapshot yang sama, tulis ke berkas.
// Dijalankan lewat node -e supaya tidak ada berkas tambahan yang mengimpor modul server (lihat server/architecture).
const RESTART_SCRIPT = `
const fs = require('fs');
const reader = require(${JSON.stringify(path.join(__dirname, 'chat.reader.js'))});
const storage = require(${JSON.stringify(path.join(__dirname, '../../core/lib/storage.js'))});
const bootstrap = require(${JSON.stringify(path.join(__dirname, '../../bootstrap/state.js'))});
const { server, shutdown } = require(${JSON.stringify(path.join(__dirname, '../../index.js'))});
(async () => {
  const input = JSON.parse(process.env.JAKLUDO_CHAT_READ_INPUT);
  storage.setMockAdapter(reader.mockStorageAdapter(reader.objectsDirFor(process.env.JAKLUDO_DATA_DIR)));
  if (process.env.JAKLUDO_TEST_DATABASE_URL) {
    await bootstrap.init({ env: { DATABASE_URL: process.env.JAKLUDO_TEST_DATABASE_URL } });
  }
  await new Promise(resolve => server.listen(0, resolve));
  const snapshot = await reader.collectChatReads('http://localhost:' + server.address().port, input);
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.writeFileSync(process.env.JAKLUDO_CHAT_READ_OUT, JSON.stringify(snapshot));
  process.exit(0);
})().catch(err => {
  console.error('[restart]', err);
  process.exit(1);
});
`;
const execFileP = promisify(execFile);
const objectsDir = reader.objectsDirFor(dataDir);

let url;
const clients = [];
// Data yang dipakai bersama antar tes (tes berjalan berurutan dalam satu file).
const scn = {};

test.before(async () => {
  storage.setMockAdapter(reader.mockStorageAdapter(objectsDir));
  if (PG_URL) await bootstrap.init({ env: { DATABASE_URL: PG_URL } });
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  storage.setMockAdapter(null);
  clients.forEach(c => c.close());
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

const once = (c, ev) => new Promise(resolve => c.once(ev, resolve));
const wait = ms => new Promise(r => setTimeout(r, ms));

let seq = 0;
async function register(prefix) {
  const username = `${prefix}_${++seq}`;
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username.toUpperCase() })
  });
  return res.json();
}

function apiFetch(token, method, route, body) {
  return fetch(`${url}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  }).then(async r => ({ status: r.status, ...(await r.json()) }));
}

// Teks grup wajib terenkripsi (tahap 2 E2EE). Isi acak dengan bentuk valid; server tidak membukanya.
async function sendGroupText(token, groupId, fields = {}) {
  const { ciphertext, body } = await fixture.encryptedGroupText(apiFetch, token, groupId, fields);
  const res = await apiFetch(token, 'POST', `/api/groups/${groupId}/messages`, body);
  return { ...res, ciphertext };
}

function wavBuffer(pcmDataSize = 1600) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmDataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmDataSize, 40);
  return Buffer.concat([header, Buffer.alloc(pcmDataSize, 0)]);
}

function mediaPost(token, route, fields, file) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([file.buffer], { type: file.mime }), file.name);
  return fetch(`${url}${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })
    .then(r => r.json());
}

// Telusuri halaman dari yang terbaru ke yang lama, lalu kembalikan semua id dalam urutan lama -> baru.
async function allIdsViaPages(route, token, limit) {
  const pages = [];
  let before = null;
  for (let i = 0; i < 1000; i++) {
    const q = `limit=${limit}${before ? `&before=${before}` : ''}`;
    const res = await apiFetch(token, 'GET', `${route}?${q}`);
    assert.equal(res.success, true);
    pages.push({ ids: res.messages.map(m => m.id), hasMore: res.hasMore });
    if (!res.hasMore) break;
    before = res.messages[0].id;
  }
  return pages.reverse().flatMap(p => p.ids);
}

// Ambil id objek media dari URL bertanda tangan (format mock: .../jakludo/<key>?...).
function mediaKeyFromUrl(mediaUrl) {
  const pathname = new URL(mediaUrl).pathname;
  return decodeURIComponent(pathname.slice('/jakludo/'.length));
}

test('riwayat DM: kirim, paginasi, pesan terakhir di daftar teman, reply preview, voice note, dan event socket', async () => {
  const alice = await register('chat_alice');
  const bob = await register('chat_bob');
  const stranger = await register('chat_stranger');

  await apiFetch(alice.token, 'POST', '/api/friends/request', { username: bob.user.username });
  await apiFetch(bob.token, 'POST', `/api/friends/${alice.user.id}/accept`);

  const sockAlice = await connect();
  const sockBob = await connect();
  sockAlice.emit('social:identify', { token: alice.token });
  sockBob.emit('social:identify', { token: bob.token });
  await wait(40);

  // 35 pesan teks bolak-balik. Genap dari Alice, ganjil dari Bob.
  // Pesan DM wajib terenkripsi: server menyimpan ciphertext apa adanya (isi tes acak, bentuknya valid).
  const dmIds = [];
  const dmCiphers = [];
  for (let i = 0; i < 35; i++) {
    const sender = i % 2 === 0 ? alice : bob;
    const to = i % 2 === 0 ? bob.user.id : alice.user.id;
    const sent = await chatKeyFixture.encryptedDmText(route => apiFetch(sender.token, 'GET', route), to);
    const res = await apiFetch(sender.token, 'POST', `/api/friends/${to}/messages`, sent.body);
    assert.equal(res.success, true);
    assert.equal(res.message.enc, 1);
    assert.equal(res.message.text, sent.ciphertext);
    dmIds.push(res.message.id);
    dmCiphers.push(sent.ciphertext);
  }

  // Balasan ke pesan yang sudah lama (di luar 30 pesan terakhir). Sender dm-3 adalah Bob.
  const reply = await apiFetch(alice.token, 'POST', `/api/friends/${bob.user.id}/messages`, (await chatKeyFixture.encryptedDmText(route => apiFetch(alice.token, 'GET', route), bob.user.id, {
    replyToId: dmIds[3]
  })).body);
  assert.equal(reply.message.replyToId, dmIds[3]);
  assert.equal(reply.message.replyTo.id, dmIds[3]);
  assert.equal(reply.message.replyTo.type, 'text');
  assert.equal(reply.message.replyTo.senderId, bob.user.id);
  assert.equal(reply.message.replyTo.sender.userId, bob.user.id);
  assert.equal(reply.message.replyTo.text, dmCiphers[3], 'balasan membawa ciphertext pesan asal');
  assert.equal(reply.message.replyTo.enc, 1);
  dmIds.push(reply.message.id);

  // Balasan ke id yang tidak ada di riwayat diabaikan: replyToId dan replyTo kosong.
  const orphan = await apiFetch(bob.token, 'POST', `/api/friends/${alice.user.id}/messages`, (await chatKeyFixture.encryptedDmText(route => apiFetch(bob.token, 'GET', route), alice.user.id, {
    replyToId: 'dm_tidak_ada'
  })).body);
  assert.equal(orphan.message.replyToId, null);
  assert.equal(orphan.message.replyTo, null);
  dmIds.push(orphan.message.id);

  // Voice note DM (WAV valid -> diproses ke format putar).
  const voice = await mediaPost(alice.token, `/api/friends/${bob.user.id}/media`, { kind: 'audio', durationMs: '4500' }, {
    buffer: wavBuffer(), mime: 'audio/wav', name: 'vn.wav'
  });
  assert.equal(voice.success, true);
  assert.equal(voice.message.type, 'audio');
  assert.equal(voice.message.media.durationMs, 4500);
  assert.equal(voice.message.media.streamUrl, `/api/dm/${voice.message.id}/audio`);
  assert.equal(voice.message.media.friendStreamUrl, `/api/friends/${alice.user.id}/messages/${voice.message.id}/audio`);
  dmIds.push(voice.message.id);

  // Event socket dm:message harus sama persis dengan respons HTTP.
  const dmEvent = once(sockBob, 'dm:message');
  const liveDm = await chatKeyFixture.encryptedDmText(route => apiFetch(alice.token, 'GET', route), bob.user.id);
  const live = await apiFetch(alice.token, 'POST', `/api/friends/${bob.user.id}/messages`, liveDm.body);
  const received = await dmEvent;
  assert.deepEqual(received, live.message);
  dmIds.push(live.message.id);

  // Halaman pertama: 30 pesan terbaru, urut lama -> baru.
  const first = await apiFetch(bob.token, 'GET', `/api/friends/${alice.user.id}/messages`);
  assert.equal(first.success, true);
  assert.equal(first.hasMore, true);
  assert.equal(first.mediaEnabled, true);
  assert.deepEqual(first.messages.map(m => m.id), dmIds.slice(-30));

  // Halaman sebelumnya dengan before dan limit 10.
  const idx = dmIds.indexOf(first.messages[0].id);
  const older = await apiFetch(bob.token, 'GET', `/api/friends/${alice.user.id}/messages?before=${first.messages[0].id}&limit=10`);
  assert.deepEqual(older.messages.map(m => m.id), dmIds.slice(Math.max(0, idx - 10), idx));
  assert.equal(older.hasMore, idx - 10 > 0);

  // before yang tidak ada di percakapan ini: dianggap halaman terbaru.
  const unknownBefore = await apiFetch(bob.token, 'GET', `/api/friends/${alice.user.id}/messages?before=dm_tidak_ada&limit=3`);
  assert.deepEqual(unknownBefore.messages.map(m => m.id), dmIds.slice(-3));

  // limit di atas 50 dibatasi 50. Semua pesan muat dan hasMore false.
  const all = await apiFetch(bob.token, 'GET', `/api/friends/${alice.user.id}/messages?limit=1000`);
  assert.equal(all.messages.length, dmIds.length);
  assert.equal(all.hasMore, false);

  // Telusuri semua halaman dengan ukuran 7: hasilnya persis urutan pengiriman.
  assert.deepEqual(await allIdsViaPages(`/api/friends/${alice.user.id}/messages`, bob.token, 7), dmIds);

  // Daftar teman: pesan terakhir berisi bentuk ringkas (id, senderId, type, text, createdAt).
  const friendsAlice = await apiFetch(alice.token, 'GET', '/api/friends');
  const bobRow = friendsAlice.friends.find(f => f.userId === bob.user.id);
  assert.deepEqual(Object.keys(bobRow.lastMessage).sort(), ['createdAt', 'enc', 'encIv', 'id', 'senderId', 'text', 'type']);
  assert.equal(bobRow.lastMessage.id, live.message.id);
  assert.equal(bobRow.lastMessage.text, liveDm.ciphertext);
  assert.equal(bobRow.lastMessage.senderId, alice.user.id);

  // Stream voice note DM: 206 untuk pemain yang berhak, 403 untuk orang luar.
  const streamOk = await fetch(`${url}/api/dm/${voice.message.id}/audio`, {
    headers: { Authorization: `Bearer ${bob.token}`, Range: 'bytes=0-63' }
  });
  assert.equal(streamOk.status, 206);
  assert.equal(streamOk.headers.get('accept-ranges'), 'bytes');
  const streamFriend = await fetch(`${url}/api/friends/${alice.user.id}/messages/${voice.message.id}/audio`, {
    headers: { Authorization: `Bearer ${bob.token}`, Range: 'bytes=0-63' }
  });
  assert.equal(streamFriend.status, 206);
  const streamStranger = await apiFetch(stranger.token, 'GET', `/api/dm/${voice.message.id}/audio`);
  assert.equal(streamStranger.status, 403);

  // Pesan tidak dikenal: stream 404.
  const missingAudio = await apiFetch(bob.token, 'GET', `/api/dm/dm_tidak_ada/audio`);
  assert.equal(missingAudio.status, 404);

  // Bukan teman: kirim dan baca riwayat ditolak.
  const notFriend = await apiFetch(stranger.token, 'GET', `/api/friends/${alice.user.id}/messages`);
  assert.equal(notFriend.status, 403);

  scn.alice = alice;
  scn.bob = bob;
  scn.dmIds = dmIds;
  scn.dmAudioId = voice.message.id;
  sockAlice.close();
  sockBob.close();
});

test('riwayat grup: kirim, paginasi, pesan terakhir dan urutan daftar grup, reply preview, voice note, dan event socket', async () => {
  const owner = await register('chat_owner');
  const member = await register('chat_member');
  const outsider = await register('chat_outsider');

  const grp = await apiFetch(owner.token, 'POST', '/api/groups', { name: 'Grup Riwayat' });
  const groupId = grp.group.id;
  const inv = await apiFetch(owner.token, 'POST', `/api/groups/${groupId}/invites`, { username: member.user.username });
  await apiFetch(member.token, 'POST', `/api/group-invites/${inv.invite.id}/accept`);

  // Pesan sistem dari pembuatan dan bergabungnya anggota: dua pesan pertama.
  const initial = await apiFetch(owner.token, 'GET', `/api/groups/${groupId}/messages`);
  assert.equal(initial.messages.length, 2);
  assert.equal(initial.messages[0].type, 'system');
  assert.equal(initial.messages[1].type, 'system');
  const grpIds = initial.messages.map(m => m.id);

  const sockOwner = await connect();
  const sockMember = await connect();
  sockOwner.emit('social:identify', { token: owner.token });
  sockMember.emit('social:identify', { token: member.token });
  await wait(40);

  // 35 teks bolak-balik. Genap dari owner, ganjil dari member.
  const cipherOf = new Map(); // id pesan -> ciphertext yang dikirim
  for (let i = 0; i < 35; i++) {
    const sender = i % 2 === 0 ? owner : member;
    const res = await sendGroupText(sender.token, groupId);
    assert.equal(res.success, true);
    assert.equal(res.message.enc, 1);
    assert.equal(res.message.text, res.ciphertext, 'server menyimpan ciphertext utuh');
    cipherOf.set(res.message.id, res.ciphertext);
    grpIds.push(res.message.id);
  }

  // Balasan ke pesan lama (sender grp-2 adalah owner).
  const reply = await sendGroupText(member.token, groupId, { replyToId: grpIds[4] });
  assert.equal(reply.message.replyToId, grpIds[4]);
  assert.equal(reply.message.replyTo.text, cipherOf.get(grpIds[4]), 'snippet balasan berisi ciphertext pesan asli');
  assert.equal(reply.message.replyTo.enc, 1);
  assert.equal(reply.message.replyTo.sender.userId, owner.user.id);
  grpIds.push(reply.message.id);

  const orphan = await sendGroupText(owner.token, groupId, { replyToId: 'msg_tidak_ada' });
  assert.equal(orphan.message.replyTo, null);
  grpIds.push(orphan.message.id);

  // Voice note grup.
  const voice = await mediaPost(member.token, `/api/groups/${groupId}/media`, { kind: 'audio', durationMs: '3000' }, {
    buffer: wavBuffer(), mime: 'audio/wav', name: 'gvn.wav'
  });
  assert.equal(voice.success, true);
  assert.equal(voice.message.media.streamUrl, `/api/groups/${groupId}/messages/${voice.message.id}/audio`);
  grpIds.push(voice.message.id);
  scn.groupAudioId = voice.message.id;

  // Event group:message ke anggota yang sedang di room grup: sama dengan respons HTTP.
  const grpEvent = once(sockMember, 'group:message');
  const live = await sendGroupText(owner.token, groupId);
  const received = await grpEvent;
  assert.deepEqual(received, live.message);
  grpIds.push(live.message.id);

  // Halaman pertama: 30 pesan terbaru.
  const first = await apiFetch(member.token, 'GET', `/api/groups/${groupId}/messages`);
  assert.equal(first.hasMore, true);
  assert.deepEqual(first.messages.map(m => m.id), grpIds.slice(-30));

  // Halaman sebelumnya dengan before dan limit 5.
  const idx = grpIds.indexOf(first.messages[0].id);
  const older = await apiFetch(member.token, 'GET', `/api/groups/${groupId}/messages?before=${first.messages[0].id}&limit=5`);
  assert.deepEqual(older.messages.map(m => m.id), grpIds.slice(Math.max(0, idx - 5), idx));
  assert.equal(older.hasMore, idx - 5 > 0);

  // Telusuri semua halaman ukuran 7: urutan pengiriman utuh.
  assert.deepEqual(await allIdsViaPages(`/api/groups/${groupId}/messages`, owner.token, 7), grpIds);

  // Daftar grup: pesan terakhir berisi format lengkap, dan grup terbaru yang aktif ada di atas.
  const g1 = await apiFetch(owner.token, 'GET', '/api/groups');
  assert.equal(g1.groups[0].id, groupId);
  assert.equal(g1.groups[0].lastMessage.id, live.message.id);
  assert.deepEqual(g1.groups[0].lastMessage, live.message);

  // Grup kedua dibuat setelahnya: pesan sistem pembuatannya jadi yang terakhir, jadi grup kedua di atas.
  const grp2 = await apiFetch(owner.token, 'POST', '/api/groups', { name: 'Grup Kedua' });
  const groupTwoId = grp2.group.id;
  const g2 = await apiFetch(owner.token, 'GET', '/api/groups');
  assert.deepEqual(g2.groups.map(g => g.id), [groupTwoId, groupId]);
  assert.equal(g2.groups[0].lastMessage.type, 'system');
  assert.match(g2.groups[0].lastMessage.text, /dibuat oleh/);

  // Pesan baru di grup pertama: grup itu kembali ke atas.
  const back = await sendGroupText(member.token, groupId);
  assert.equal(back.success, true);
  const g3 = await apiFetch(owner.token, 'GET', '/api/groups');
  assert.deepEqual(g3.groups.map(g => g.id), [groupId, groupTwoId]);
  grpIds.push(back.message.id);

  // Stream voice note grup: 206 untuk anggota, 404 untuk pesan tidak dikenal, 403 untuk non-anggota.
  const okStream = await fetch(`${url}/api/groups/${groupId}/messages/${voice.message.id}/audio`, {
    headers: { Authorization: `Bearer ${owner.token}`, Range: 'bytes=0-63' }
  });
  assert.equal(okStream.status, 206);
  const badId = await apiFetch(owner.token, 'GET', `/api/groups/${groupId}/messages/msg_tidak_ada/audio`);
  assert.equal(badId.status, 404);
  const outsiderList = await apiFetch(outsider.token, 'GET', `/api/groups/${groupId}/messages`);
  assert.equal(outsiderList.status, 403);
  const outsiderSend = await apiFetch(outsider.token, 'POST', `/api/groups/${groupId}/messages`, { text: 'halo' });
  assert.equal(outsiderSend.status, 403);

  scn.owner = owner;
  scn.member = member;
  scn.groupId = groupId;
  scn.grpIds = grpIds;
  sockOwner.close();
  sockMember.close();
});

test('hapus grup: pesan hilang dari riwayat dan file media ikut dihapus', async () => {
  const owner = await register('chat_del');
  const grp = await apiFetch(owner.token, 'POST', '/api/groups', { name: 'Grup Hapus' });
  const groupId = grp.group.id;

  const voice = await mediaPost(owner.token, `/api/groups/${groupId}/media`, { kind: 'audio', durationMs: '2000' }, {
    buffer: wavBuffer(), mime: 'audio/wav', name: 'del.wav'
  });
  assert.equal(voice.success, true);
  const key = mediaKeyFromUrl(voice.message.media.url);
  assert.ok(fs.existsSync(path.join(objectsDir, encodeURIComponent(key))));

  const del = await apiFetch(owner.token, 'DELETE', `/api/groups/${groupId}`);
  assert.equal(del.success, true);

  const after = await apiFetch(owner.token, 'GET', `/api/groups/${groupId}/messages`);
  assert.equal(after.status, 404);
  const list = await apiFetch(owner.token, 'GET', '/api/groups');
  assert.equal(list.groups.some(g => g.id === groupId), false);

  // Penghapusan file media berjalan di latar belakang; tunggu sebentar.
  const file = path.join(objectsDir, encodeURIComponent(key));
  for (let i = 0; i < 50 && fs.existsSync(file); i++) await wait(20);
  assert.equal(fs.existsSync(file), false);
});

// Snapshot dibuat setelah socket ditutup, supaya field online sama di proses lama dan baru.
test('restart server: riwayat DM, grup, daftar teman dan grup tetap sama di proses baru', async () => {
  clients.splice(0).forEach(c => c.close());
  await wait(100);

  const input = {
    aliceToken: scn.alice.token,
    aliceId: scn.alice.user.id,
    bobId: scn.bob.user.id,
    ownerToken: scn.owner.token,
    groupId: scn.groupId,
    dmAudioId: scn.dmAudioId,
    groupAudioId: scn.groupAudioId
  };
  const before = await reader.collectChatReads(url, input);

  // Sanity: jumlah pesan sesuai skenario sebelum membandingkan.
  const dmAsc = [...before.dmWalk].reverse().flatMap(p => p.ids);
  assert.deepEqual(dmAsc, scn.dmIds);
  const grpAsc = [...before.groupWalk].reverse().flatMap(p => p.ids);
  assert.deepEqual(grpAsc, scn.grpIds);

  const outFile = path.join(dataDir, 'chat-restart.json');
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    JAKLUDO_DATA_DIR: dataDir,
    JAKLUDO_CHAT_READ_INPUT: JSON.stringify(input),
    JAKLUDO_CHAT_READ_OUT: outFile
  };
  await execFileP(process.execPath, ['-e', RESTART_SCRIPT], { env, timeout: 120000 });
  const after = JSON.parse(fs.readFileSync(outFile, 'utf8'));

  assert.deepEqual(after, before);
});

// Bench hanya di PostgreSQL. Menyisipkan 50.000 DM dan 50.000 pesan grup sintetis, lalu mengukur
// hydrate social, heapUsed setelah GC, dan latensi halaman pertama satu percakapan.
const benchTest = PG_URL ? test : test.skip;
benchTest('bench PostgreSQL: hydrate dan daftar pesan dengan 50.000 DM dan 50.000 pesan grup', async () => {
  const a = await register('bench_a');
  const b = await register('bench_b');
  await apiFetch(a.token, 'POST', '/api/friends/request', { username: b.user.username });
  await apiFetch(b.token, 'POST', `/api/friends/${a.user.id}/accept`);
  const g = await apiFetch(a.token, 'POST', '/api/groups', { name: 'Grup Bench' });
  const benchGroupId = g.group.id;

  const N = 50000;
  const pool = coreDb.getPool();
  const pairKey = a.user.id < b.user.id ? `${a.user.id}:${b.user.id}` : `${b.user.id}:${a.user.id}`;
  const base = Date.now() - N * 1000;
  await pool.query(
    `INSERT INTO direct_messages (id, pair_key, sender_id, recipient_id, type, text, created_at)
     SELECT 'bench_dm_' || gs, $1,
            CASE WHEN gs % 2 = 0 THEN $2 ELSE $3 END,
            CASE WHEN gs % 2 = 0 THEN $3 ELSE $2 END,
            'text', 'pesan bench ' || gs, $4::bigint + gs
     FROM generate_series(1, $5) gs`,
    [pairKey, a.user.id, b.user.id, base, N]
  );
  await pool.query(
    `INSERT INTO group_messages (id, group_id, sender_id, type, text, created_at)
     SELECT 'bench_gm_' || gs, $1, $2, 'text', 'pesan bench ' || gs, $3::bigint + gs
     FROM generate_series(1, $4) gs`,
    [benchGroupId, a.user.id, base, N]
  );

  const v8 = require('v8');
  v8.setFlagsFromString('--expose-gc');
  const gc = require('vm').runInNewContext('gc');
  const heapAfterGc = () => {
    gc();
    return process.memoryUsage().heapUsed;
  };

  const heapBefore = heapAfterGc();
  const t0 = performance.now();
  await social.hydrateFromPostgres();
  const hydrateMs = performance.now() - t0;
  const heapAfterHydrate = heapAfterGc();

  const median = arr => [...arr].sort((x, y) => x - y)[Math.floor(arr.length / 2)];
  const timeFirstPage = async route => {
    const samples = [];
    for (let i = 0; i < 21; i++) {
      const s = performance.now();
      const res = await apiFetch(a.token, 'GET', route);
      samples.push(performance.now() - s);
      assert.equal(res.success, true);
    }
    return median(samples);
  };
  const dmMs = await timeFirstPage(`/api/friends/${b.user.id}/messages`);
  const grpMs = await timeFirstPage(`/api/groups/${benchGroupId}/messages`);
  // Halaman di tengah riwayat (before = pesan ke-25.000 dari yang lama).
  const dmDeepMs = await timeFirstPage(`/api/friends/${b.user.id}/messages?before=bench_dm_25000`);
  const grpDeepMs = await timeFirstPage(`/api/groups/${benchGroupId}/messages?before=bench_gm_25000`);

  const report = {
    dmRows: N,
    groupRows: N,
    hydrateMs: Math.round(hydrateMs),
    heapBeforeHydrateMb: Math.round(heapBefore / 1024 / 1024),
    heapAfterHydrateMb: Math.round(heapAfterHydrate / 1024 / 1024),
    dmFirstPageMedianMs: Math.round(dmMs * 10) / 10,
    groupFirstPageMedianMs: Math.round(grpMs * 10) / 10,
    dmDeepPageMedianMs: Math.round(dmDeepMs * 10) / 10,
    groupDeepPageMedianMs: Math.round(grpDeepMs * 10) / 10
  };
  console.log(`[bench] ${JSON.stringify(report)}`);

  // Rencana eksekusi query halaman (hanya dicetak; dipakai untuk memastikan indeks terpakai).
  const anchor = (await pool.query('SELECT created_at FROM direct_messages WHERE id = $1', ['bench_dm_25000'])).rows[0];
  const plans = [
    ['dm halaman pertama', 'SELECT * FROM direct_messages WHERE pair_key = $1 ORDER BY created_at DESC, id DESC LIMIT 31', [pairKey]],
    [
      'dm halaman before',
      'SELECT * FROM direct_messages WHERE pair_key = $1 AND (created_at, id) < ($2, $3) ORDER BY created_at DESC, id DESC LIMIT 31',
      [pairKey, anchor.created_at, 'bench_dm_25000']
    ],
    ['grup halaman pertama', 'SELECT * FROM group_messages WHERE group_id = $1 ORDER BY created_at DESC, id DESC LIMIT 31', [benchGroupId]]
  ];
  for (const [label, sql, params] of plans) {
    const { rows } = await pool.query(`EXPLAIN ${sql}`, params);
    console.log(`[bench-plan] ${label}: ${rows.map(r => r['QUERY PLAN']).join(' | ')}`);
  }
});
