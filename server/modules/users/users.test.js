// Integration test profil user dan kode referral (dipecah dari server/test/server.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../../testing/helpers');
const chatKeyFixture = require('../../testing/chatKeyFixture');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });

let url;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

test('Update profil: nama, username, email, dan password', async () => {
  const ts = Date.now().toString(36);
  const origUsername = `up_${ts}`.slice(0, 18);
  const newUsername = `up2_${ts}`.slice(0, 18);
  const oldPassword = 'OldPassword#123';
  const newPassword = 'NewPassword#456';
  const testEmail = `user_${ts}@example.com`;

  // 1. Daftarkan user
  const regRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: origUsername,
      email: `init_${origUsername}@playgo.test`,
      password: oldPassword,
      name: 'Nama Awal'
    })
  });
  assert.equal(regRes.status, 200);
  const { user, token } = await regRes.json();

  // 2. Update nama dan username
  const updateRes1 = await fetch(`${url}/api/auth/profile`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      name: 'Nama Baru Super',
      username: newUsername,
      email: testEmail
    })
  });
  assert.equal(updateRes1.status, 200);
  const body1 = await updateRes1.json();
  assert.equal(body1.success, true);
  assert.equal(body1.user.name, 'Nama Baru Super');
  assert.equal(body1.user.username, newUsername);
  assert.equal(body1.user.email, testEmail);

  // 3. Verifikasi melalui GET /api/auth/me
  const meRes = await fetch(`${url}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const meBody = await meRes.json();
  assert.equal(meBody.user.name, 'Nama Baru Super');
  assert.equal(meBody.user.username, newUsername);
  assert.equal(meBody.user.email, testEmail);

  // 4. Update password dengan password lama yang salah -> harus ditolak
  const badPassRes = await fetch(`${url}/api/auth/profile`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      currentPassword: 'WrongPassword',
      newPassword: newPassword,
      chatKey: await chatKeyFixture.rewrapPayloadFor(url, token)
    })
  });
  assert.equal(badPassRes.status, 400);

  // 5. Update password dengan password lama yang benar -> harus berhasil. Kunci user masih mode server (versi 1),
  // jadi kunci password memakai pasangan baru dengan versi berikutnya (lihat chatKeys.js).
  const goodPassRes = await fetch(`${url}/api/auth/profile`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      currentPassword: oldPassword,
      newPassword: newPassword,
      chatKey: chatKeyFixture.clientKeyPayload({ expectedVersion: 1 })
    })
  });
  assert.equal(goodPassRes.status, 200);

  // 6. Coba login dengan password lama -> harus gagal
  const failLogin = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: newUsername, password: oldPassword })
  });
  assert.equal(failLogin.status, 400);

  // 7. Coba login dengan password baru dan username baru -> harus berhasil!
  const successLogin = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: newUsername, password: newPassword })
  });
  assert.equal(successLogin.status, 200);
  const loginBody = await successLogin.json();
  assert.equal(loginBody.user.id, user.id);
});

test('Sistem Kode Referral: pendaftar baru memakai kode referral dan pemberi kode mendapat 50 coins', async () => {
  const ts = Date.now().toString(36).slice(-5);
  const hostUname = 'ref_host_' + ts;
  const guestUname = 'ref_guest_' + ts;

  // 1. Host mendaftar
  const hostRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: hostUname, email: `${hostUname}@playgo.test`, password: 'Password123!', name: 'Host Referral' })
  });
  const hostData = await hostRes.json();
  assert.equal(hostData.success, true);
  assert.ok(hostData.user.referralCode, 'User harus memiliki referralCode otomatis');
  assert.match(hostData.user.referralCode, /^\d{6}$/, 'Kode referral harus berupa angka acak 6 digit');
  const hostRefCode = hostData.user.referralCode;
  const initialHostPoints = hostData.user.points; // 200 (STARTER_POINTS)

  // 2. Cek endpoint validasi kode referral
  const checkValidRes = await fetch(`${url}/api/referral/check/${hostRefCode}`);
  const checkValidData = await checkValidRes.json();
  assert.equal(checkValidData.success, true);
  assert.equal(checkValidData.valid, true);
  assert.equal(checkValidData.referrer.username, hostUname);

  const checkInvalidRes = await fetch(`${url}/api/referral/check/KODEPALSU99`);
  const checkInvalidData = await checkInvalidRes.json();
  assert.equal(checkInvalidData.valid, false);

  // 3. Pendaftar baru mencoba kode referral tidak ada -> harus gagal
  const badRegRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'ref_bad_' + ts,
      email: `ref_bad_${ts}@playgo.test`,
      password: 'Password123!',
      name: 'Bad Guest',
      referralCode: 'TIDAK_ADA_CODE'
    })
  });
  const badRegData = await badRegRes.json();
  assert.equal(badRegData.success, false);
  assert.match(badRegData.error, /referral/i);

  // 4. Pendaftar baru mendaftar dengan kode referral milik host
  const guestRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: guestUname,
      email: `${guestUname}@playgo.test`,
      password: 'Password123!',
      name: 'Guest Teman',
      referralCode: hostRefCode.toLowerCase() // test case-insensitivity
    })
  });
  const guestData = await guestRes.json();
  assert.equal(guestData.success, true, 'Registrasi dengan kode referral harus sukses');
  assert.equal(guestData.user.referredBy, hostData.user.id);

  // 5. Verifikasi host mendapatkan reward +50 coins
  const meRes = await fetch(`${url}/api/auth/me`, {
    headers: { Authorization: `Bearer ${hostData.token}` }
  });
  const meData = await meRes.json();
  assert.equal(meData.success, true);
  assert.equal(
    meData.user.points,
    initialHostPoints + 50,
    `Host harus bertambah 50 coins (awal: ${initialHostPoints}, sekarang: ${meData.user.points})`
  );
  assert.equal(meData.user.referralCount, 1);
  assert.equal(meData.user.referralBonusCoins, 50);

  // 6. Cek endpoint GET /api/referral/info untuk host
  const infoRes = await fetch(`${url}/api/referral/info`, {
    headers: { Authorization: `Bearer ${hostData.token}` }
  });
  const infoData = await infoRes.json();
  assert.equal(infoData.success, true);
  assert.equal(infoData.referralCode, hostRefCode);
  assert.equal(infoData.totalReferrals, 1);
  assert.equal(infoData.totalCoinsEarned, 50);
  assert.equal(infoData.history.length, 1);
  assert.equal(infoData.history[0].username, guestUname);
  assert.equal(infoData.history[0].rewardPoints, 50);

  // 7. Test alur modal first-login: user mendaftar biasa, lalu klaim via POST /api/referral/claim
  const claimerUname = 'ref_claimer_' + ts;
  const claimerReg = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: claimerUname, email: `${claimerUname}@playgo.test`, password: 'Password123!', name: 'Claimer Player' })
  });
  const claimerData = await claimerReg.json();
  assert.equal(claimerData.success, true);
  assert.equal(claimerData.user.referredBy, null, 'Pendaftar biasa awalnya belum memiliki referredBy');

  // Coba klaim dengan kode sendiri -> harus ditolak
  const selfClaimRes = await fetch(`${url}/api/referral/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${claimerData.token}`
    },
    body: JSON.stringify({ referralCode: claimerData.user.referralCode })
  });
  const selfClaimData = await selfClaimRes.json();
  assert.equal(selfClaimData.success, false);
  assert.match(selfClaimData.error, /sendiri/i);

  // Coba klaim dengan kode tidak valid
  const invalidClaimRes = await fetch(`${url}/api/referral/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${claimerData.token}`
    },
    body: JSON.stringify({ referralCode: '111111' })
  });
  const invalidClaimData = await invalidClaimRes.json();
  assert.equal(invalidClaimData.success, false);
  assert.match(invalidClaimData.error, /tidak valid|tidak ditemukan/i);

  // Klaim kode referral milik host
  const validClaimRes = await fetch(`${url}/api/referral/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${claimerData.token}`
    },
    body: JSON.stringify({ referralCode: hostRefCode })
  });
  const validClaimData = await validClaimRes.json();
  assert.equal(validClaimData.success, true);
  assert.equal(validClaimData.user.referredBy, hostData.user.id);
  assert.equal(validClaimData.referrer.username, hostUname);

  // Coba klaim lagi -> harus ditolak karena sudah pernah klaim
  const repeatClaimRes = await fetch(`${url}/api/referral/claim`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${claimerData.token}`
    },
    body: JSON.stringify({ referralCode: hostRefCode })
  });
  const repeatClaimData = await repeatClaimRes.json();
  assert.equal(repeatClaimData.success, false);
  assert.match(repeatClaimData.error, /pernah/i);

  // Verifikasi host mendapatkan reward tambahan (+50 coins lagi, total +100 coins)
  const hostMeRes = await fetch(`${url}/api/auth/me`, {
    headers: { Authorization: `Bearer ${hostData.token}` }
  });
  const hostMeData = await hostMeRes.json();
  assert.equal(hostMeData.user.points, initialHostPoints + 100);
  assert.equal(hostMeData.user.referralCount, 2);
  assert.equal(hostMeData.user.referralBonusCoins, 100);
});
