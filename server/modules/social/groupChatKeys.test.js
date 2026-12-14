// Aturan server untuk kunci grup E2EE (tahap 2, docs/RENCANA-E2EE-CHAT.md "Kunci grup"). Mode lokal; mode PostgreSQL
// lewat test:pg (kunci grup ditulis dalam transaksi dan entri basi diperbarui lewat ON CONFLICT).
// Yang dikunci: versi 1 dibuat pengirim pertama lewat expectedVersion (konflik 409), pesan grup teks wajib terenkripsi
// dengan versi yang sekarang, anggota keluar memicu rotasi (pengirim berikutnya wajib membuat versi baru yang mencakup
// anggota tersisa), anggota baru dan anggota yang kuncinya berganti dibagi ulang oleh anggota lain, dan kunci publik
// anggota grup yang sama bisa diambil walau bukan teman.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
const usersApi = require('../users');
const social = require('./store');
const fixture = require('../../testing/chatKeyFixture');

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });

let url;
let seq = 0;

// Mode lokal di npm test. Di test:pg (JAKLUDO_TEST_DATABASE_URL diset) tes yang sama jalan di PostgreSQL.
test.before(async () => {
  if (process.env.JAKLUDO_TEST_DATABASE_URL) {
    await bootstrap.init({ env: { DATABASE_URL: process.env.JAKLUDO_TEST_DATABASE_URL } });
  } else {
    bootstrap.initLocal();
  }
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

async function register() {
  const username = `gk_${Date.now().toString(36)}_${++seq}`;
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username })
  });
  const body = await res.json();
  return { token: body.token, user: body.user };
}

function call(token, method, route, body) {
  return fetch(`${url}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  }).then(async r => ({ status: r.status, ...(await r.json()) }));
}

const request = (token, method, route, body) => call(token, method, route, body);

// Grup dengan owner dan anggota yang sudah menerima undangan.
async function makeGroup(owner, members) {
  const grp = await call(owner.token, 'POST', '/api/groups', { name: `Grup ${++seq}` });
  const groupId = grp.group.id;
  for (const m of members) {
    const inv = await call(owner.token, 'POST', `/api/groups/${groupId}/invites`, { username: m.user.username });
    await call(m.token, 'POST', `/api/group-invites/${inv.invite.id}/accept`);
  }
  return groupId;
}

test('versi 1 kunci grup dibuat pengirim pertama; pembuat berikutnya dengan expectedVersion lama ditolak', async () => {
  const owner = await register();
  const other = await register();
  const groupId = await makeGroup(owner, [other]);

  const before = await call(owner.token, 'GET', `/api/groups/${groupId}/chat-keys/pending`);
  assert.equal(before.status, 200);
  assert.equal(before.chatKeyVersion, 0, 'pembuatan grup tidak membuat kunci');
  assert.equal(before.members.length, 2);
  assert.ok(before.members.every(m => m.hasKey === false));

  const me = await call(owner.token, 'GET', '/api/chat-keys/me');
  const first = await call(owner.token, 'POST', `/api/groups/${groupId}/chat-keys`,
    fixture.groupKeysBody({ version: 1, expectedVersion: 0, distributorKeyVersion: me.keyVersion, members: before.members }));
  assert.equal(first.status, 200);
  assert.equal(first.chatKeyVersion, 1);

  // Pembuat lain yang masih memakai expectedVersion 0 ditolak
  const dup = await call(other.token, 'POST', `/api/groups/${groupId}/chat-keys`,
    fixture.groupKeysBody({ version: 1, expectedVersion: 0, distributorKeyVersion: 1, members: before.members }));
  assert.equal(dup.status, 409);

  const mine = await call(other.token, 'GET', `/api/groups/${groupId}/chat-keys`);
  assert.equal(mine.status, 200);
  assert.equal(mine.chatKeyVersion, 1);
  assert.deepEqual(mine.keys.map(k => k.version), [1]);
  assert.equal(mine.keys[0].distributorKeyVersion, 1);
});

test('versi kunci baru harus mencakup semua anggota; pembagi harus memakai versi kunci sekarang', async () => {
  const owner = await register();
  const member = await register();
  const groupId = await makeGroup(owner, [member]);
  const pending = await call(owner.token, 'GET', `/api/groups/${groupId}/chat-keys/pending`);
  const me = await call(owner.token, 'GET', '/api/chat-keys/me');

  const partial = await call(owner.token, 'POST', `/api/groups/${groupId}/chat-keys`,
    fixture.groupKeysBody({ version: 1, expectedVersion: 0, distributorKeyVersion: me.keyVersion, members: pending.members.slice(0, 1) }));
  assert.equal(partial.status, 400);

  const staleDistributor = await call(owner.token, 'POST', `/api/groups/${groupId}/chat-keys`,
    fixture.groupKeysBody({ version: 1, expectedVersion: 0, distributorKeyVersion: me.keyVersion + 5, members: pending.members }));
  assert.equal(staleDistributor.status, 409);

  const ok = await call(owner.token, 'POST', `/api/groups/${groupId}/chat-keys`,
    fixture.groupKeysBody({ version: 1, expectedVersion: 0, distributorKeyVersion: me.keyVersion, members: pending.members }));
  assert.equal(ok.status, 200);
});

test('pesan grup teks wajib terenkripsi dengan versi kunci yang sekarang; plaintext ditolak', async () => {
  const owner = await register();
  const member = await register();
  const groupId = await makeGroup(owner, [member]);
  const version = await fixture.ensureGroupKey(request, owner.token, groupId);
  assert.equal(version, 1);

  const plain = await call(owner.token, 'POST', `/api/groups/${groupId}/messages`, { text: 'polos' });
  assert.equal(plain.status, 400);

  const { body, ciphertext } = await fixture.encryptedGroupText(request, member.token, groupId);
  const sent = await call(member.token, 'POST', `/api/groups/${groupId}/messages`, body);
  assert.equal(sent.status, 200);
  assert.equal(sent.message.enc, 1);
  assert.equal(sent.message.text, ciphertext);
  assert.equal(sent.message.groupKeyVersion, 1);
  assert.equal(sent.message.encIv, body.iv);

  const stale = await call(member.token, 'POST', `/api/groups/${groupId}/messages`, { ...body, keyVersion: 9 });
  assert.equal(stale.status, 409);
});

test('anggota keluar memicu rotasi: pengirim wajib membuat versi baru untuk anggota tersisa sebelum mengirim', async () => {
  const owner = await register();
  const keep = await register();
  const leaving = await register();
  const groupId = await makeGroup(owner, [keep, leaving]);
  assert.equal(await fixture.ensureGroupKey(request, owner.token, groupId), 1);

  const kick = await call(owner.token, 'DELETE', `/api/groups/${groupId}/members/${leaving.user.id}`);
  assert.equal(kick.success, true);

  const status = await call(keep.token, 'GET', `/api/groups/${groupId}/chat-keys`);
  assert.equal(status.rotationPending, true);

  const blocked = await call(keep.token, 'POST', `/api/groups/${groupId}/messages`, {
    ...fixture.randomCiphertext(), enc: 1, keyVersion: 1
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.code, 'rotation_required');

  // Pengirim membuat versi 2 untuk anggota tersisa (owner dan keep), lalu rotasi selesai
  const version = await fixture.ensureGroupKey(request, keep.token, groupId);
  assert.equal(version, 2);
  const after = await call(keep.token, 'GET', `/api/groups/${groupId}/chat-keys`);
  assert.equal(after.rotationPending, false);
  assert.equal(after.chatKeyVersion, 2);

  // Anggota yang keluar tidak punya kunci versi 2
  const leftKeys = await call(leaving.token, 'GET', `/api/groups/${groupId}/chat-keys`);
  assert.equal(leftKeys.status, 403);

  const sent = await fixture.encryptedGroupText(request, owner.token, groupId);
  const res = await call(owner.token, 'POST', `/api/groups/${groupId}/messages`, sent.body);
  assert.equal(res.status, 200);
  assert.equal(res.message.groupKeyVersion, 2);
});

test('anggota baru dibagi kunci oleh anggota yang memegang versi terbaru; anggota yang kuncinya berganti dibagi ulang', async () => {
  const owner = await register();
  const old = await register();
  const newcomer = await register();
  const groupId = await makeGroup(owner, [old]);
  assert.equal(await fixture.ensureGroupKey(request, owner.token, groupId), 1);

  // Anggota baru masuk setelah versi 1 ada
  const inv = await call(owner.token, 'POST', `/api/groups/${groupId}/invites`, { username: newcomer.user.username });
  await call(newcomer.token, 'POST', `/api/group-invites/${inv.invite.id}/accept`);

  const pending = await call(owner.token, 'GET', `/api/groups/${groupId}/chat-keys/pending`);
  const missing = pending.members.filter(m => !m.hasKey).map(m => m.userId);
  assert.deepEqual(missing, [newcomer.user.id]);
  const mine = await call(owner.token, 'GET', '/api/chat-keys/me');

  const share = await call(owner.token, 'POST', `/api/groups/${groupId}/chat-keys`,
    fixture.groupKeysBody({ version: 1, expectedVersion: 1, distributorKeyVersion: mine.keyVersion, members: [pending.members.find(m => m.userId === newcomer.user.id)] }));
  assert.equal(share.status, 200);
  const got = await call(newcomer.token, 'GET', `/api/groups/${groupId}/chat-keys`);
  assert.deepEqual(got.keys.map(k => k.version), [1]);

  // Kunci anggota newcomer berganti (versi 2): entri lama basi, dibagi ulang
  const newcomerKeyBefore = pending.members.find(m => m.userId === newcomer.user.id).keyVersion;
  const again = await call(newcomer.token, 'PUT', '/api/chat-keys/me', fixture.clientKeyPayload({ expectedVersion: newcomerKeyBefore }));
  assert.equal(again.status, 200);
  const stalePending = await call(owner.token, 'GET', `/api/groups/${groupId}/chat-keys/pending`);
  assert.equal(stalePending.members.find(m => m.userId === newcomer.user.id).hasKey, false);

  const newcomerNow = stalePending.members.find(m => m.userId === newcomer.user.id);
  const reshare = await call(owner.token, 'POST', `/api/groups/${groupId}/chat-keys`,
    fixture.groupKeysBody({ version: 1, expectedVersion: 1, distributorKeyVersion: mine.keyVersion, members: [newcomerNow] }));
  assert.equal(reshare.status, 200);
  // Versi kunci anggota yang sudah basi ditolak (409): klien harus mengambil pending lagi
  const stillStale = await call(owner.token, 'POST', `/api/groups/${groupId}/chat-keys`,
    fixture.groupKeysBody({ version: 1, expectedVersion: 1, distributorKeyVersion: mine.keyVersion, members: [{ userId: newcomer.user.id, keyVersion: newcomerKeyBefore }] }));
  assert.equal(stillStale.status, 409);
});

test('kunci publik anggota grup yang sama bisa diambil walau bukan teman; orang lain tetap ditolak', async () => {
  const owner = await register();
  const member = await register();
  const stranger = await register();
  const groupId = await makeGroup(owner, [member]);
  assert.ok(groupId);

  const ok = await call(owner.token, 'GET', `/api/chat-keys?userIds=${member.user.id}`);
  assert.equal(ok.status, 200);
  const hist = await call(owner.token, 'GET', `/api/chat-keys/history?userId=${member.user.id}`);
  assert.equal(hist.status, 200);
  const denied = await call(owner.token, 'GET', `/api/chat-keys?userIds=${stranger.user.id}`);
  assert.equal(denied.status, 403);
});

test('pesan sistem dan undangan room di grup tetap plaintext (enc 0)', async () => {
  const owner = await register();
  const member = await register();
  const groupId = await makeGroup(owner, [member]);
  const res = await social.sendGroupServerTextMessage(groupId, owner.user.id, { text: 'Ayo main! room: XYZ123' });
  assert.equal(res.message.enc, 0);
  assert.equal(res.message.encIv, null);
  assert.equal(res.message.groupKeyVersion, null);
  assert.equal(res.message.text, 'Ayo main! room: XYZ123');
});

// Write-through: bila transaksi kunci grup gagal di PostgreSQL, versi kunci di memori tidak boleh ikut naik.
// Hanya berarti di test:pg; di mode lokal tidak ada tulisan DB.
test('tulisan kunci grup gagal di DB: versi di memori tetap, request mendapat error', { skip: !process.env.JAKLUDO_TEST_DATABASE_URL }, async () => {
  const coreDb = require('../../core/db');
  const owner = await register();
  const other = await register();
  const groupId = await makeGroup(owner, [other]);
  const pending = await call(owner.token, 'GET', `/api/groups/${groupId}/chat-keys/pending`);
  const me = await call(owner.token, 'GET', '/api/chat-keys/me');

  const original = coreDb.runPgTransaction;
  coreDb.runPgTransaction = () => Promise.reject(new Error('db mati'));
  let res;
  try {
    res = await call(owner.token, 'POST', `/api/groups/${groupId}/chat-keys`,
      fixture.groupKeysBody({ version: 1, expectedVersion: 0, distributorKeyVersion: me.keyVersion, members: pending.members }));
  } finally {
    coreDb.runPgTransaction = original;
  }
  assert.equal(res.status, 500);

  const after = await call(owner.token, 'GET', `/api/groups/${groupId}/chat-keys/pending`);
  assert.equal(after.chatKeyVersion, 0, 'memori tidak boleh mencatat versi yang gagal ditulis');
  assert.ok(after.members.every(m => m.hasKey === false));
});
