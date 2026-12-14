// Tes write-through di jalur HTTP: bila tulisan PostgreSQL gagal, klien menerima 500 dengan pesan yang jelas
// dan memori tidak berubah. Pool pengganti yang selalu gagal dipasang sementara (tanpa PostgreSQL sungguhan).
const test = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();

const coreDb = require('../../core/db');
const users = require('./index');

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });
const SERVER_ERROR = 'Terjadi kesalahan pada server.';

let url;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

// Pool yang setiap query dan transaksinya gagal, seperti PostgreSQL yang sedang tidak bisa ditulis.
function failingPool() {
  const fail = async () => {
    throw new Error('gagal tulis (uji)');
  };
  return { query: fail, connect: fail };
}

async function withFailingPool(fn) {
  coreDb.attachPool(failingPool());
  try {
    return await fn();
  } finally {
    coreDb.attachPool(null);
  }
}

async function registerViaHttp(username) {
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Rahasia#123',
      name: username
    })
  });
  const data = await res.json();
  assert.equal(res.status, 200, `registrasi ${username} gagal: ${JSON.stringify(data)}`);
  return data;
}

test('registrasi saat tulisan DB gagal: klien menerima 500 dan akun tidak ada di memori', async () => {
  await withFailingPool(async () => {
    const res = await fetch(`${url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'wt_reg_gagal',
        email: 'wt_reg_gagal@playgo.test',
        password: 'Rahasia#123',
        name: 'WT Gagal'
      })
    });
    const data = await res.json();
    assert.equal(res.status, 500);
    assert.deepEqual(data, { success: false, error: SERVER_ERROR });
  });
  assert.equal(users.findUserByUsername('wt_reg_gagal'), null);
  assert.equal(users.findUserByEmail('wt_reg_gagal@playgo.test'), null);
});

test('ubah profil saat tulisan DB gagal: klien menerima 500 dan nama tetap di memori', async () => {
  const data = await registerViaHttp('wt_profil');
  const id = data.user.id;
  const token = data.token;

  await withFailingPool(async () => {
    const res = await fetch(`${url}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'Nama Baru' })
    });
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.deepEqual(body, { success: false, error: SERVER_ERROR });
  });
  assert.equal(users.findUserById(id).name, 'wt_profil');
});

test('klaim referral saat tulisan DB gagal: klien menerima 500 dan referral tidak tercatat di memori', async () => {
  const referrer = await registerViaHttp('wt_pengundang');
  const referee = await registerViaHttp('wt_diundang');
  const code = users.getReferralInfo(referrer.user.id).referralCode;

  await withFailingPool(async () => {
    const res = await fetch(`${url}/api/referral/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${referee.token}` },
      body: JSON.stringify({ referralCode: code })
    });
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.deepEqual(body, { success: false, error: SERVER_ERROR });
  });
  assert.equal(users.getReferralInfo(referrer.user.id).totalReferrals, 0);
});
