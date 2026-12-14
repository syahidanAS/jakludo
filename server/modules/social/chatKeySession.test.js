// Tes sesi kunci chat di browser (client/src/features/social/crypto/chatKeySession.mjs) terhadap server sungguhan.
// Yang dikunci: login membuka kunci dan mengganti kunci mode server dengan pasangan baru (mode password, versi naik),
// sesi dipulihkan tanpa password (locked), password salah ditolak, pesan DM dua arah terbaca, reset admin membuat
// kunci server sementara (DM tetap terkirim), pesan dengan versi kunci lama tetap terbaca oleh lawan bicara yang
// masih memegang kuncinya, ganti password membungkus ulang kunci, dan logout menghapus sesi.
// Tanpa IndexedDB (Node): penyimpanan lokal dilewati, jadi yang diuji adalah alur kunci dan API.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
const usersApi = require('../users');
bootstrap.initLocal();

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });
const PASSWORD = 'Rahasia#123';

let url;
let session;
const realFetch = globalThis.fetch;
let seq = 0;

test.before(async () => {
  url = await harness.start();
  // Session memakai path relatif seperti di browser. Node butuh URL absolut.
  globalThis.fetch = (input, init) => realFetch(typeof input === 'string' && input.startsWith('/') ? url + input : input, init);
  session = await import(pathToFileURL(path.join(__dirname, '../../../client/src/features/social/crypto/chatKeySession.mjs')).href);
});

test.after(async () => {
  globalThis.fetch = realFetch;
  await harness.stop();
});

async function register(password = PASSWORD) {
  const username = `sess_${Date.now().toString(36)}_${++seq}`;
  const res = await realFetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password, name: username })
  });
  const body = await res.json();
  return { token: body.token, user: body.user, username, password };
}

function api(token, method, route, body) {
  return realFetch(`${url}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  }).then(async r => ({ status: r.status, ...(await r.json()) }));
}

async function makeFriends(a, b) {
  await api(a.token, 'POST', '/api/friends/request', { username: b.user.username });
  await api(b.token, 'POST', `/api/friends/${a.user.id}/accept`);
}

const users = {};

test('login dengan password membuka kunci: pasangan baru (versi naik), kunci server lama pindah ke riwayat', async () => {
  users.ana = await register();
  users.budi = await register();
  await makeFriends(users.ana, users.budi);
  const serverBefore = await api(users.ana.token, 'GET', '/api/chat-keys/me');
  assert.equal(serverBefore.mode, 'server');

  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token, password: PASSWORD });
  assert.equal(session.getChatKeyState().status, 'ready');
  assert.equal(session.getChatKeyState().keyVersion, 2);
  const me = await api(users.ana.token, 'GET', '/api/chat-keys/me');
  assert.equal(me.mode, 'password');
  assert.equal(me.keyVersion, 2);
  assert.notEqual(me.publicKey, serverBefore.publicKey, 'kunci password tidak pernah sama dengan kunci server sebelumnya');
  assert.equal(me.privateKey, undefined);
  // Riwayat: private key versi server masih milik Ana (dibuka server, hanya untuk pemiliknya)
  assert.deepEqual(me.history.map(h => h.keyVersion), [1]);
  assert.equal(me.history[0].privateKey, serverBefore.privateKey);
});

test('pesan DM dua arah terbaca oleh lawan bicara, dan isi yang terkirim berupa ciphertext', async () => {
  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token, password: PASSWORD });
  const body = await session.encryptDirectText(users.budi.user.id, 'Halo Budi, main Ludo yuk!');
  const sent = await api(users.ana.token, 'POST', `/api/friends/${users.budi.user.id}/messages`, body);
  assert.equal(sent.status, 200);
  assert.equal(sent.message.enc, 1);
  assert.notEqual(sent.message.text, 'Halo Budi, main Ludo yuk!');
  users.anaMsg = sent.message;

  // Sisi Budi: sesi pindah ke Budi (login dengan password Budi)
  await session.startChatKeys({ userId: users.budi.user.id, token: users.budi.token, password: PASSWORD });
  const opened = await session.revealDirectMessage(sent.message, users.ana.user.id);
  assert.equal(opened.text, 'Halo Budi, main Ludo yuk!');
  assert.equal(opened.encState, 'ok');

  // Balasan dari Budi terbaca oleh Ana
  const reply = await session.encryptDirectText(users.ana.user.id, 'Siap!');
  const sentBack = await api(users.budi.token, 'POST', `/api/friends/${users.ana.user.id}/messages`, reply);
  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token, password: PASSWORD });
  const back = await session.revealDirectMessage(sentBack.message, users.budi.user.id);
  assert.equal(back.text, 'Siap!');
});

test('sesi dipulihkan tanpa password: terkunci, password salah ditolak, password benar membuka', async () => {
  await session.clearChatKeys(users.ana.user.id);
  assert.equal(session.getChatKeyState().status, 'idle');

  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token });
  assert.equal(session.getChatKeyState().status, 'locked');
  await assert.rejects(session.encryptDirectText(users.budi.user.id, 'coba'), /belum terbuka/);

  // Pesan yang belum bisa dibuka tampil sebagai teks terkunci, bukan ciphertext
  const hidden = await session.revealDirectMessage(users.anaMsg, users.budi.user.id);
  assert.equal(hidden.encState, 'locked');
  assert.equal(hidden.text, session.LOCKED_TEXT);

  await session.unlockChatKey('Salah#999');
  assert.equal(session.getChatKeyState().status, 'locked');
  assert.match(session.getChatKeyState().error, /tidak cocok/);

  await session.unlockChatKey(PASSWORD);
  assert.equal(session.getChatKeyState().status, 'ready');
});

test('reset admin: DM tetap terkirim, pesan lama tetap terbaca lawan bicara, kunci lama hilang di sisi pemilik', async () => {
  // Ana (versi 2, mode password) dan Budi (versi 2) saling kirim pesan sebelum reset
  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token, password: PASSWORD });
  const preReset = await session.encryptDirectText(users.budi.user.id, 'sebelum reset');
  const sentPre = await api(users.ana.token, 'POST', `/api/friends/${users.budi.user.id}/messages`, preReset);
  assert.equal(sentPre.status, 200);

  await session.startChatKeys({ userId: users.budi.user.id, token: users.budi.token, password: PASSWORD });
  const preBudi = await session.encryptDirectText(users.ana.user.id, 'balas sebelum reset');
  const sentPreBudi = await api(users.budi.token, 'POST', `/api/friends/${users.ana.user.id}/messages`, preBudi);
  assert.equal(sentPreBudi.status, 200);

  await usersApi.adminUpdateUser(users.ana.user.id, { newPassword: 'Reset#Admin999' });

  // Budi tetap bisa mengirim DM ke Ana: Ana punya kunci server sementara (versi baru)
  const afterReset = await session.encryptDirectText(users.ana.user.id, 'setelah reset');
  assert.equal(afterReset.recipientKeyVersion, 3);
  const sentAfter = await api(users.budi.token, 'POST', `/api/friends/${users.ana.user.id}/messages`, afterReset);
  assert.equal(sentAfter.status, 200, JSON.stringify(sentAfter));

  // Budi membaca pesan lama dari kunci Ana yang sudah direset (public key versi lama tetap ada)
  const readOld = await session.revealDirectMessage(sentPre.message, users.ana.user.id);
  assert.equal(readOld.text, 'sebelum reset');
  assert.equal(readOld.encState, 'ok');
  const ownOld = await session.revealDirectMessage(sentPreBudi.message, users.ana.user.id);
  assert.equal(ownOld.text, 'balas sebelum reset');

  // Ana login dengan password baru: kunci server sementara diganti kunci password (versi 4)
  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token, password: 'Reset#Admin999' });
  assert.equal(session.getChatKeyState().status, 'ready');
  assert.equal(session.getChatKeyState().keyVersion, 4);
  const mine = await api(users.ana.token, 'GET', '/api/chat-keys/me');
  assert.deepEqual(mine.history.map(h => h.keyVersion), [1, 3], 'riwayat: versi server awal dan server sementara');

  // Pesan Ana sebelum reset (versi 2, kuncinya sudah hilang) tampil "kunci lama", baik sebagai pengirim maupun penerima
  const lostOwn = await session.revealDirectMessage(sentPre.message, users.budi.user.id);
  assert.equal(lostOwn.encState, 'old-key');
  assert.equal(lostOwn.text, session.OLD_KEY_TEXT);
  const lostInbox = await session.revealDirectMessage(sentPreBudi.message, users.budi.user.id);
  assert.equal(lostInbox.encState, 'old-key');

  // Pesan yang dikirim Budi setelah reset (versi server sementara Ana) tetap terbaca Ana
  const back = await session.revealDirectMessage(sentAfter.message, users.budi.user.id);
  assert.equal(back.text, 'setelah reset');
  assert.equal(back.encState, 'ok');
});

test('ganti password membungkus ulang kunci: password lama tidak lagi membuka', async () => {
  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token, password: 'Reset#Admin999' });
  const change = await session.prepareChatKeyForPasswordChange({ currentPassword: 'Reset#Admin999', newPassword: 'Baru#Lagi777' });
  const saved = await api(users.ana.token, 'PUT', '/api/auth/profile', {
    currentPassword: 'Reset#Admin999',
    newPassword: 'Baru#Lagi777',
    chatKey: change.chatKey
  });
  assert.equal(saved.status, 200, JSON.stringify(saved));
  change.commit();
  assert.equal(session.getChatKeyState().status, 'ready');

  await session.clearChatKeys(users.ana.user.id);
  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token, password: 'Reset#Admin999' });
  assert.equal(session.getChatKeyState().status, 'locked', 'password lama tidak membuka kunci setelah diganti');
  await session.unlockChatKey('Baru#Lagi777');
  assert.equal(session.getChatKeyState().status, 'ready');
});

test('ganti password dengan password saat ini yang salah ditolak sebelum server berubah', async () => {
  await assert.rejects(
    session.prepareChatKeyForPasswordChange({ currentPassword: 'Salah#999', newPassword: 'Lainnya#1234' }),
    /tidak sesuai/
  );
  const me = await api(users.ana.token, 'GET', '/api/chat-keys/me');
  assert.equal(me.mode, 'password');
});

test('logout menghapus sesi kunci dari memori', async () => {
  await session.startChatKeys({ userId: users.ana.user.id, token: users.ana.token, password: 'Baru#Lagi777' });
  await session.clearChatKeys(users.ana.user.id);
  assert.equal(session.getChatKeyState().status, 'idle');
  await assert.rejects(session.encryptDirectText(users.budi.user.id, 'x'), /belum terbuka/);
});

test('grup: kunci grup dibuat pengirim pertama, dibagi ke anggota baru, dan pesan baru tidak terbuka oleh anggota yang keluar', async () => {
  const cici = await register();
  users.cici = cici;
  const ana = users.ana;
  const budi = users.budi;

  // Ana membuat grup dan mengundang Budi
  const grp = await api(ana.token, 'POST', '/api/groups', { name: 'Grup Sesi Kunci' });
  const groupId = grp.group.id;
  const invBudi = await api(ana.token, 'POST', `/api/groups/${groupId}/invites`, { username: budi.user.username });
  await api(budi.token, 'POST', `/api/group-invites/${invBudi.invite.id}/accept`);

  // Pengirim pertama membuat versi 1 (tidak ada yang membuatnya saat grup dibuat)
  await session.startChatKeys({ userId: ana.user.id, token: ana.token, password: 'Baru#Lagi777' });
  const hello = await session.encryptGroupText(groupId, 'Halo grup!');
  const sent = await api(ana.token, 'POST', `/api/groups/${groupId}/messages`, hello);
  assert.equal(sent.status, 200);
  assert.equal(sent.message.enc, 1);
  assert.equal(sent.message.groupKeyVersion, 1);
  assert.notEqual(sent.message.text, 'Halo grup!');
  const own = await session.revealGroupMessage(sent.message);
  assert.equal(own.text, 'Halo grup!');

  // Budi membuka grup: kunci versi 1 dibuka dari bungkusan untuknya
  await session.startChatKeys({ userId: budi.user.id, token: budi.token, password: PASSWORD });
  await session.syncGroupKeys(groupId);
  const readByBudi = await session.revealGroupMessage(sent.message);
  assert.equal(readByBudi.text, 'Halo grup!');
  assert.equal(readByBudi.encState, 'ok');

  // Cici masuk grup setelah versi 1 ada. Budi (anggota online yang punya kunci) membagikannya saat membuka grup.
  const invCici = await api(ana.token, 'POST', `/api/groups/${groupId}/invites`, { username: cici.user.username });
  await api(cici.token, 'POST', `/api/group-invites/${invCici.invite.id}/accept`);
  await session.startChatKeys({ userId: budi.user.id, token: budi.token, password: PASSWORD });
  await session.syncGroupKeys(groupId);
  await session.startChatKeys({ userId: cici.user.id, token: cici.token, password: PASSWORD });
  await session.syncGroupKeys(groupId);
  const readByCici = await session.revealGroupMessage(sent.message);
  assert.equal(readByCici.text, 'Halo grup!', 'anggota baru bisa membaca pesan versi yang sudah dibagikan kepadanya');

  // Ana mengeluarkan Budi: rotasi menunggu. Cici mengirim dan membuat versi 2 untuk Ana dan Cici.
  const kick = await api(ana.token, 'DELETE', `/api/groups/${groupId}/members/${budi.user.id}`);
  assert.equal(kick.success, true);
  const afterKick = await session.encryptGroupText(groupId, 'setelah Budi keluar');
  assert.equal(afterKick.keyVersion, 2);
  const sentAfter = await api(cici.token, 'POST', `/api/groups/${groupId}/messages`, afterKick);
  assert.equal(sentAfter.status, 200);
  assert.equal(sentAfter.message.groupKeyVersion, 2);
  const cipherAfter = await session.revealGroupMessage(sentAfter.message);
  assert.equal(cipherAfter.text, 'setelah Budi keluar');

  // Budi yang sudah keluar tidak bisa membuka pesan versi 2
  await session.startChatKeys({ userId: budi.user.id, token: budi.token, password: PASSWORD });
  await assert.rejects(session.syncGroupKeys(groupId), /tidak|anggota/i);
  const hidden = await session.revealGroupMessage(sentAfter.message);
  assert.equal(hidden.encState, 'old-key');
  assert.equal(hidden.text, session.OLD_KEY_TEXT);

  // Pesan sistem tetap plaintext dan terbuka apa adanya
  const sys = await session.revealGroupMessage({ id: 'x', groupId, enc: 0, type: 'system', text: 'Grup dibuat' });
  assert.equal(sys.text, 'Grup dibuat');
  assert.equal(sys.encState, 'plain');
});
