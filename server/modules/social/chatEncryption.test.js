// Aturan server untuk pesan DM terenkripsi (tahap 1 E2EE, docs/RENCANA-E2EE-CHAT.md). Mode lokal; mode
// PostgreSQL dijalankan lewat test:pg (chat.test.js dan db.pg.test.js).
// Yang dikunci: teks DM wajib enc = 1, server tidak pernah menyimpan plaintext untuk enc = 1, bentuk payload
// dicek, versi kunci pengirim dan penerima harus cocok, lawan bicara tanpa kunci ditolak, dan undangan room tetap plaintext.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
const usersApi = require('../users');
const fixture = require('../../testing/chatKeyFixture');
bootstrap.initLocal();

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });

let url;
let seq = 0;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

async function register() {
  const username = `dme_${Date.now().toString(36)}_${++seq}`;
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

const getJson = token => route => call(token, 'GET', route);

async function makeFriends(a, b) {
  await call(a.token, 'POST', '/api/friends/request', { username: b.user.username });
  await call(b.token, 'POST', `/api/friends/${a.user.id}/accept`);
}

test('teks DM wajib terenkripsi dan server menyimpan ciphertext, bukan plaintext', async () => {
  const ana = await register();
  const budi = await register();
  await makeFriends(ana, budi);

  const plainAttempt = await call(ana.token, 'POST', `/api/friends/${budi.user.id}/messages`, { text: 'rahasia biasa' });
  assert.equal(plainAttempt.status, 400);
  assert.match(plainAttempt.error, /wajib terenkripsi/);

  const sent = await fixture.encryptedDmText(getJson(ana.token), budi.user.id);
  const res = await call(ana.token, 'POST', `/api/friends/${budi.user.id}/messages`, sent.body);
  assert.equal(res.status, 200);
  assert.equal(res.message.enc, 1);
  assert.equal(res.message.encIv, sent.body.iv);
  assert.equal(res.message.text, sent.ciphertext);
  assert.equal(res.message.senderKeyVersion, 1);
  assert.equal(res.message.recipientKeyVersion, 1);

  // Riwayat dan daftar teman membawa ciphertext yang sama
  const history = await call(budi.token, 'GET', `/api/friends/${ana.user.id}/messages`);
  assert.equal(history.messages.at(-1).text, sent.ciphertext);
  assert.equal(history.messages.at(-1).enc, 1);
});

test('payload DM terenkripsi yang bentuknya salah ditolak', async () => {
  const cia = await register();
  const dedi = await register();
  await makeFriends(cia, dedi);
  const good = await fixture.encryptedDmText(getJson(cia.token), dedi.user.id);
  const send = body => call(cia.token, 'POST', `/api/friends/${dedi.user.id}/messages`, body);

  assert.equal((await send({ ...good.body, ciphertext: 'bukan base64!!' })).status, 400);
  assert.equal((await send({ ...good.body, ciphertext: crypto.randomBytes(8).toString('base64') })).status, 400, 'terlalu pendek');
  assert.equal((await send({ ...good.body, iv: crypto.randomBytes(8).toString('base64') })).status, 400, 'IV bukan 12 byte');
  assert.equal((await send({ ...good.body, ciphertext: crypto.randomBytes(7000).toString('base64') })).status, 400, 'terlalu panjang');
  assert.equal((await send({ ...good.body, keyVersion: undefined })).status, 400, 'versi kunci wajib');
  assert.equal((await send({ ...good.body, enc: 0 })).status, 400, 'enc 0 tidak diterima untuk teks pengguna');
});

test('versi kunci basi ditolak: pengirim dan penerima', async () => {
  const eka = await register();
  const fajar = await register();
  await makeFriends(eka, fajar);
  const sent = await fixture.encryptedDmText(getJson(eka.token), fajar.user.id);

  const staleSender = await call(eka.token, 'POST', `/api/friends/${fajar.user.id}/messages`, { ...sent.body, keyVersion: 9 });
  assert.equal(staleSender.status, 409);

  const staleRecipient = await call(eka.token, 'POST', `/api/friends/${fajar.user.id}/messages`, { ...sent.body, recipientKeyVersion: 9 });
  assert.equal(staleRecipient.status, 409);
});

test('setelah reset admin, DM ke lawan bicara tetap terkirim (kunci server sementara, versi baru)', async () => {
  const gita = await register();
  const hadi = await register();
  await makeFriends(gita, hadi);
  // Hadi punya kunci password (mode password, versi 2), lalu admin mereset password-nya
  const hadiServer = await call(hadi.token, 'GET', '/api/chat-keys/me');
  await call(hadi.token, 'PUT', '/api/chat-keys/me', fixture.clientKeyPayload({ expectedVersion: hadiServer.keyVersion }));
  await usersApi.adminUpdateUser(hadi.user.id, { newPassword: 'Reset#Admin123' });

  const keys = await call(gita.token, 'GET', `/api/chat-keys?userIds=${hadi.user.id}`);
  assert.equal(keys.keys[0].mode, 'server');
  assert.equal(keys.keys[0].keyVersion, 3);
  assert.equal(Buffer.from(keys.keys[0].publicKey, 'base64').length, 91);

  const sent = await fixture.encryptedDmText(getJson(gita.token), hadi.user.id);
  const res = await call(gita.token, 'POST', `/api/friends/${hadi.user.id}/messages`, sent.body);
  assert.equal(res.status, 200);
  assert.equal(res.message.recipientKeyVersion, 3);
});

test('pesan dengan versi kunci lama yang sudah diganti tetap bisa dibuka: riwayat public key', async () => {
  const ratna = await register();
  const surya = await register();
  await makeFriends(ratna, surya);
  // Surya ganti dari kunci server (v1) ke kunci password (v2)
  const suryaServer = await call(surya.token, 'GET', '/api/chat-keys/me');
  await call(surya.token, 'PUT', '/api/chat-keys/me', fixture.clientKeyPayload({ expectedVersion: suryaServer.keyVersion }));

  // Pesan dari Ratna ke Surya memakai versi 1 Surya (sebelum peralihan)
  const oldVersion = suryaServer.keyVersion;
  const fromRatna = await call(ratna.token, 'GET', '/api/chat-keys/me');
  const toSurya = await call(ratna.token, 'GET', `/api/chat-keys?userIds=${surya.user.id}`);
  assert.equal(toSurya.keys[0].keyVersion, 2);
  const { ciphertext, iv } = fixture.randomCiphertext();
  const stored = await call(ratna.token, 'POST', `/api/friends/${surya.user.id}/messages`, {
    enc: 1, ciphertext, iv, keyVersion: fromRatna.keyVersion, recipientKeyVersion: 2
  });
  assert.equal(stored.status, 200);
  assert.equal(stored.message.recipientKeyVersion, 2);

  // Riwayat public key Surya: versi 1 (sudah diganti) dan versi 2 (aktif), keduanya bisa diambil teman
  const history = await call(ratna.token, 'GET', `/api/chat-keys/history?userId=${surya.user.id}`);
  assert.equal(history.status, 200);
  assert.deepEqual(history.keys.map(k => k.keyVersion), [oldVersion, 2]);
  assert.equal(history.keys[0].publicKey, suryaServer.publicKey, 'public key versi lama tetap tersimpan');
});

test('kunci chat teman bisa diambil, orang asing ditolak', async () => {
  const hana = await register();
  const iwan = await register();
  const asing = await register();
  await makeFriends(hana, iwan);

  const ok = await call(hana.token, 'GET', `/api/chat-keys?userIds=${iwan.user.id}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.keys[0].mode, 'server');
  assert.equal(Buffer.from(ok.keys[0].publicKey, 'base64').length, 91);

  const asingRes = await call(hana.token, 'GET', `/api/chat-keys?userIds=${asing.user.id}`);
  assert.equal(asingRes.status, 403);
});

test('reply ke pesan terenkripsi membawa ciphertext utuh untuk dibuka klien', async () => {
  const joko = await register();
  const kiki = await register();
  await makeFriends(joko, kiki);
  const first = await fixture.encryptedDmText(getJson(joko.token), kiki.user.id);
  const msg = await call(joko.token, 'POST', `/api/friends/${kiki.user.id}/messages`, first.body);

  const second = await fixture.encryptedDmText(getJson(kiki.token), joko.user.id, { replyToId: msg.message.id });
  const reply = await call(kiki.token, 'POST', `/api/friends/${joko.user.id}/messages`, second.body);
  assert.equal(reply.status, 200);
  assert.equal(reply.message.replyTo.text, first.ciphertext);
  assert.equal(reply.message.replyTo.enc, 1);
  assert.equal(reply.message.replyTo.encIv, first.body.iv);
});

test('undangan room ke chat pribadi tetap plaintext (enc 0)', async () => {
  const lia = await register();
  const mamat = await register();
  await makeFriends(lia, mamat);
  // Jalur server (sendDirectServerTextMessage) dipakai shareRoomToChat; tes ini mengunci bentuk field-nya.
  const social = require('./store');
  const res = await social.sendDirectServerTextMessage(lia.user.id, mamat.user.id, { text: 'Ayo main! room: ABC123' });
  assert.equal(res.message.enc, 0);
  assert.equal(res.message.encIv, null);
  assert.equal(res.message.text, 'Ayo main! room: ABC123');
});
