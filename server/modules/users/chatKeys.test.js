// Integration test kunci chat E2EE milik user (GET/PUT /api/chat-keys/me, ganti password, reset admin).
// Mode lokal (state di memori). Pesan dan kunci DM dites di server/modules/social/chat.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
const usersApi = require('./index');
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
  const username = `ck_${Date.now().toString(36)}_${++seq}`;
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

test('GET /chat-keys/me membuat kunci mode server sekali, dan private key-nya bisa dibaca sebagai P-256', async () => {
  const alice = await register();
  const first = await call(alice.token, 'GET', '/api/chat-keys/me');
  assert.equal(first.status, 200);
  assert.equal(first.mode, 'server');
  assert.equal(first.keyVersion, 1);
  assert.equal(Buffer.from(first.publicKey, 'base64').length, 91);
  // Kunci privat PKCS8 P-256 harus bisa diimpor Node (kunci yang sama dengan public key)
  const priv = crypto.createPrivateKey({ key: Buffer.from(first.privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  const pubFromPriv = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' }).toString('base64');
  assert.equal(pubFromPriv, first.publicKey);

  const second = await call(alice.token, 'GET', '/api/chat-keys/me');
  assert.equal(second.publicKey, first.publicKey, 'GET kedua tidak membuat kunci baru');
  assert.equal(second.privateKey, first.privateKey);
});

test('PUT /chat-keys/me dari mode server: pasangan baru dibungkus password, versi naik, kunci server lama jadi riwayat', async () => {
  const bob = await register();
  const serverKey = await call(bob.token, 'GET', '/api/chat-keys/me');
  // Kunci password harus pasangan baru (bukan kunci server yang sama)
  const same = await call(bob.token, 'PUT', '/api/chat-keys/me', fixture.clientKeyPayload({ publicKey: serverKey.publicKey, expectedVersion: 1 }));
  assert.equal(same.status, 400);

  const payload = fixture.clientKeyPayload({ expectedVersion: 1 });
  const saved = await call(bob.token, 'PUT', '/api/chat-keys/me', payload);
  assert.equal(saved.status, 200);
  assert.equal(saved.mode, 'password');
  assert.equal(saved.keyVersion, 2);

  const after = await call(bob.token, 'GET', '/api/chat-keys/me');
  assert.equal(after.mode, 'password');
  assert.equal(after.keyVersion, 2);
  assert.equal(after.publicKey, payload.publicKey);
  assert.equal(after.wrappedPrivateKey, payload.wrappedPrivateKey);
  assert.equal(after.wrapIv, payload.wrapIv);
  assert.equal(after.kdfSalt, payload.kdfSalt);
  assert.equal(after.kdfIterations, 600000);
  assert.equal(after.privateKey, undefined, 'mode password tidak mengirim private key polos');
  // Private key versi server tetap bisa dibaca pemiliknya (pesan sebelum peralihan)
  assert.deepEqual(after.history.map(h => h.keyVersion), [1]);
  assert.equal(after.history[0].privateKey, serverKey.privateKey);

  // Versi salah -> konflik
  const stale = await call(bob.token, 'PUT', '/api/chat-keys/me', { ...payload, expectedVersion: 7 });
  assert.equal(stale.status, 409);

  // Public key berbeda saat mode password -> ditolak (kunci tidak boleh berganti diam-diam)
  const swapped = await call(bob.token, 'PUT', '/api/chat-keys/me', fixture.clientKeyPayload({ expectedVersion: 2 }));
  assert.equal(swapped.status, 409);

  // Bungkus ulang dengan pasangan yang sama: versi tetap
  const rewrap = await call(bob.token, 'PUT', '/api/chat-keys/me', fixture.clientKeyPayload({ publicKey: payload.publicKey, expectedVersion: 2 }));
  assert.equal(rewrap.status, 200);
  assert.equal(rewrap.keyVersion, 2);
});

test('PUT /chat-keys/me menolak bentuk kunci yang salah', async () => {
  const carol = await register();
  const me = await call(carol.token, 'GET', '/api/chat-keys/me');
  const base = fixture.clientKeyPayload({ publicKey: me.publicKey, expectedVersion: 1 });

  const badPub = await call(carol.token, 'PUT', '/api/chat-keys/me', { ...base, publicKey: crypto.randomBytes(40).toString('base64') });
  assert.equal(badPub.status, 400);
  const badIv = await call(carol.token, 'PUT', '/api/chat-keys/me', { ...base, wrapIv: crypto.randomBytes(8).toString('base64') });
  assert.equal(badIv.status, 400);
  const badIter = await call(carol.token, 'PUT', '/api/chat-keys/me', { ...base, kdfIterations: 10 });
  assert.equal(badIter.status, 400);
  const noVersion = await call(carol.token, 'PUT', '/api/chat-keys/me', { ...base, expectedVersion: undefined });
  assert.equal(noVersion.status, 400);
});

test('reset password admin: kunci password diganti kunci server sementara (versi naik), kunci lama tanpa private key', async () => {
  const dan = await register();
  const first = await call(dan.token, 'GET', '/api/chat-keys/me');
  const pw = fixture.clientKeyPayload({ expectedVersion: 1 });
  await call(dan.token, 'PUT', '/api/chat-keys/me', pw);

  // Reset admin (jalur yang sama dengan panel admin: adminUpdateUser dengan newPassword)
  const reset = await usersApi.adminUpdateUser(dan.user.id, { newPassword: 'Baru#Sekali123' });
  assert.equal(reset.success, true);

  // Public key tidak kosong: kunci server sementara versi 3 supaya teman tetap bisa mengirim DM
  const tmp = await call(dan.token, 'GET', '/api/chat-keys/me');
  assert.equal(tmp.mode, 'server');
  assert.equal(tmp.keyVersion, 3);
  assert.equal(Buffer.from(tmp.publicKey, 'base64').length, 91);
  assert.notEqual(tmp.publicKey, pw.publicKey);
  assert.notEqual(tmp.publicKey, first.publicKey);
  // Riwayat: kunci server awal (versi 1) masih punya private key. Versi 2 (password) sudah tanpa private key.
  assert.deepEqual(tmp.history.map(h => h.keyVersion), [1]);

  // Riwayat public key memuat semua versi, termasuk versi 2 yang kuncinya hilang
  const hist = await usersApi.chatKeys.getPublicKeyHistoryFor(dan.user.id);
  assert.deepEqual(hist.map(h => h.keyVersion), [1, 2, 3]);
  assert.equal(hist[1].publicKey, pw.publicKey);

  // Versi lama ditolak, versi 3 diterima: login dengan password baru mengganti kunci server dengan pasangan baru
  const stale = await call(dan.token, 'PUT', '/api/chat-keys/me', fixture.clientKeyPayload({ expectedVersion: 2 }));
  assert.equal(stale.status, 409);
  const fresh = await call(dan.token, 'PUT', '/api/chat-keys/me', fixture.clientKeyPayload({ expectedVersion: 3 }));
  assert.equal(fresh.status, 200);
  assert.equal(fresh.mode, 'password');
  assert.equal(fresh.keyVersion, 4);
});

test('endpoint riwayat public key hanya untuk diri sendiri dan teman', async () => {
  const hendra = await register();
  const ira = await register();
  const orang = await register();
  await call(hendra.token, 'POST', '/api/friends/request', { username: ira.user.username });
  await call(ira.token, 'POST', `/api/friends/${hendra.user.id}/accept`);

  const own = await call(hendra.token, 'GET', `/api/chat-keys/history?userId=${hendra.user.id}`);
  assert.equal(own.status, 200);
  assert.equal(own.keys.length, 1);
  const friend = await call(hendra.token, 'GET', `/api/chat-keys/history?userId=${ira.user.id}`);
  assert.equal(friend.status, 200);
  assert.equal(friend.keys[0].keyVersion, 1);
  const stranger = await call(hendra.token, 'GET', `/api/chat-keys/history?userId=${orang.user.id}`);
  assert.equal(stranger.status, 403);
});

test('ganti password profil wajib membawa kunci chat dan membungkusnya dalam satu request', async () => {
  const eve = await register();
  const me = await call(eve.token, 'GET', '/api/chat-keys/me');
  const noKey = await call(eve.token, 'PUT', '/api/auth/profile', { currentPassword: 'Rahasia#123', newPassword: 'Ganti#Dulu456' });
  assert.equal(noKey.status, 400);
  assert.match(noKey.error, /Kunci chat wajib/);

  // Mode server -> password: pasangan baru, versi naik
  const ok = await call(eve.token, 'PUT', '/api/auth/profile', {
    currentPassword: 'Rahasia#123',
    newPassword: 'Ganti#Dulu456',
    chatKey: fixture.clientKeyPayload({ expectedVersion: 1 })
  });
  assert.equal(ok.status, 200);
  const after = await call(eve.token, 'GET', '/api/chat-keys/me');
  assert.equal(after.mode, 'password');
  assert.equal(after.keyVersion, 2);
  assert.notEqual(after.publicKey, me.publicKey, 'kunci password memakai pasangan baru');

  // Ganti password berikutnya (mode password): pasangan sama, versi tetap
  const rewrap = await fixture.rewrapPayloadFor(url, eve.token);
  const again = await call(eve.token, 'PUT', '/api/auth/profile', {
    currentPassword: 'Ganti#Dulu456',
    newPassword: 'Lagi#Satu789',
    chatKey: rewrap
  });
  assert.equal(again.status, 200);
  const sameKey = await call(eve.token, 'GET', '/api/chat-keys/me');
  assert.equal(sameKey.keyVersion, 2);
  assert.equal(sameKey.publicKey, after.publicKey, 'public key tetap sama setelah ganti password');
});

test('public key hanya diberikan untuk diri sendiri dan teman', async () => {
  const frank = await register();
  const grace = await register();
  const stranger = await register();
  await call(frank.token, 'POST', '/api/friends/request', { username: grace.user.username });
  await call(grace.token, 'POST', `/api/friends/${frank.user.id}/accept`);

  const forStranger = await call(frank.token, 'GET', `/api/chat-keys?userIds=${stranger.user.id}`);
  assert.equal(forStranger.status, 403);

  const forFriend = await call(frank.token, 'GET', `/api/chat-keys?userIds=${grace.user.id}`);
  assert.equal(forFriend.status, 200);
  assert.equal(forFriend.keys[0].userId, grace.user.id);
  assert.equal(Buffer.from(forFriend.keys[0].publicKey, 'base64').length, 91);

  const bad = await call(frank.token, 'GET', '/api/chat-keys?userIds=');
  assert.equal(bad.status, 400);
});
