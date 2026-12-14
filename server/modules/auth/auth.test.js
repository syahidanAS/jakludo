// Integration test auth: Google, reCAPTCHA, login/logout, registrasi, dan verifikasi email (dipecah dari server/test/server.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const appConfig = require('../../core/config');
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const usersApi = () => require('../users');

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });
const { register } = harness;

let url;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

test('logout menghapus sesi dan login dibatasi', async () => {
  const u = await register('pemain_tiga');
  const me = () => fetch(`${url}/api/auth/me`, { headers: { Authorization: `Bearer ${u.token}` } });
  assert.equal((await me()).status, 200);
  await fetch(`${url}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}` } });
  assert.equal((await me()).status, 401);

  // Batas login 20 percobaan per 10 menit (server/modules/auth/routes.js), percobaan ke-21 ditolak
  let last;
  for (let i = 0; i < 21; i++) {
    last = await fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pemain_tiga', password: 'salah' })
    });
  }
  assert.equal(last.status, 429);
});

test('Google Auth: GET /api/auth/google/config mengembalikan status konfigurasi', async () => {
  const res = await fetch(`${url}/api/auth/google/config`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(typeof body.enabled, 'boolean');
  assert.equal(typeof body.clientId, 'string');
});

test('Google Auth: POST /api/auth/google menolak jika tanpa kredensial', async () => {
  const res = await fetch(`${url}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.success, false);
});

test('Google Auth: pendaftaran user baru via Google ID Token simulasi', async () => {
  const googleId = 'gid_' + Date.now();
  const mockToken = 'mock_google_token_' + Buffer.from(JSON.stringify({
    sub: googleId,
    email: `google_${Date.now()}@gmail.com`,
    name: 'Budi Google',
    picture: 'https://example.com/budi.jpg'
  })).toString('base64');

  const res = await fetch(`${url}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: mockToken })
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.ok(body.token);
  assert.equal(body.user.name, 'Budi Google');
  assert.equal(body.user.authType, 'google');
  assert.equal(body.isNewUser, true);

  // Verifikasi sesi aktif
  const meRes = await fetch(`${url}/api/auth/me`, {
    headers: { Authorization: `Bearer ${body.token}` }
  });
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  assert.equal(meBody.user.id, body.user.id);
  assert.equal(meBody.user.authType, 'google');

  // Login ulang dengan kredensial yang sama mengembalikan akun yang sama (bukan akun ganda)
  const reLoginRes = await fetch(`${url}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: mockToken })
  });
  assert.equal(reLoginRes.status, 200);
  const reLoginBody = await reLoginRes.json();
  assert.equal(reLoginBody.user.id, body.user.id);
  assert.equal(reLoginBody.isNewUser, false);
});

test('Google Auth: linking akun saat email Google cocok dengan akun terdaftar', async () => {
  const sharedEmail = `link_${Date.now()}@gmail.com`;
  // Daftarkan dulu akun biasa
  const regRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: `linkuser_${Date.now().toString(36)}`.slice(0, 20),
      email: `link_init_${Date.now()}@playgo.test`,
      password: 'Password#123',
      name: 'User Akun Biasa'
    })
  });
  const regBody = await regRes.json();
  assert.equal(regRes.status, 200);

  // Set email pada akun tersebut di database
  usersApi().updateUserEmail(regBody.user.id, sharedEmail);

  // Login via Google dengan email yang sama
  const googleId = 'gid_link_' + Date.now();
  const mockToken = 'mock_google_token_' + Buffer.from(JSON.stringify({
    sub: googleId,
    email: sharedEmail,
    name: 'User Akun Biasa (Google)'
  })).toString('base64');

  const gRes = await fetch(`${url}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: mockToken })
  });
  assert.equal(gRes.status, 200);
  const gBody = await gRes.json();
  // Harus tertaut ke akun yang sudah ada
  assert.equal(gBody.user.id, regBody.user.id);
});

test('Google reCAPTCHA v3: config endpoint dan verifikasi token login / register', async () => {
  // 1. GET /api/auth/recaptcha/config
  const cfgRes = await fetch(`${url}/api/auth/recaptcha/config`);
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.equal(cfg.success, true);
  assert.equal(typeof cfg.enabled, 'boolean');

  // 2. Register dengan mock recaptchaToken
  const testUser = 'rc_' + Math.random().toString(36).slice(2, 8);
  const regRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: testUser,
      email: `${testUser}@playgo.test`,
      password: 'StrongPassword123!',
      name: 'User Recaptcha',
      recaptchaToken: 'mock_recaptcha_token'
    })
  });
  assert.equal(regRes.status, 200);
  const regBody = await regRes.json();
  assert.equal(regBody.success, true);
  assert.equal(regBody.user.username, testUser);

  // 3. Login dengan mock recaptchaToken
  const loginRes = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: testUser,
      password: 'StrongPassword123!',
      recaptchaToken: 'mock_recaptcha_token'
    })
  });
  assert.equal(loginRes.status, 200);
  const loginBody = await loginRes.json();
  assert.equal(loginBody.success, true);
  assert.equal(loginBody.user.id, regBody.user.id);
});

test('Registrasi manual: wajib email valid serta cek keunikan username & email', async () => {
  const ts = Date.now().toString(36).slice(-5);
  const uname = `uniq_${ts}`;
  const rawEmail = `Pemain.${ts}@PlayGo.ID`;
  const normalizedEmail = rawEmail.toLowerCase();

  // 1. GET /api/auth/check-availability tanpa parameter -> 400
  const emptyCheck = await fetch(`${url}/api/auth/check-availability`);
  assert.equal(emptyCheck.status, 400);

  // 2. Cek username & email yang masih kosong/tersedia -> valid: true, available: true
  const availRes = await fetch(
    `${url}/api/auth/check-availability?username=${encodeURIComponent(uname)}&email=${encodeURIComponent(rawEmail)}`
  );
  assert.equal(availRes.status, 200);
  const availData = await availRes.json();
  assert.equal(availData.success, true);
  assert.equal(availData.username.valid, true);
  assert.equal(availData.username.available, true);
  assert.equal(availData.email.valid, true);
  assert.equal(availData.email.available, true);

  // 3. Cek format username & email tidak valid -> valid: false, available: false
  const invalidCheckRes = await fetch(
    `${url}/api/auth/check-availability?username=ab&email=bukan-email`
  );
  assert.equal(invalidCheckRes.status, 200);
  const invalidCheckData = await invalidCheckRes.json();
  assert.equal(invalidCheckData.username.valid, false);
  assert.equal(invalidCheckData.username.available, false);
  assert.equal(invalidCheckData.email.valid, false);
  assert.equal(invalidCheckData.email.available, false);

  // 4. POST /api/auth/register tanpa email -> 400
  const missingEmailRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uname, password: 'Password#123' })
  });
  assert.equal(missingEmailRes.status, 400);
  const missingEmailData = await missingEmailRes.json();
  assert.match(missingEmailData.error, /email/i);

  // 5. POST /api/auth/register dengan format email tidak valid -> 400
  const badEmailRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uname, email: 'email-rusak', password: 'Password#123' })
  });
  assert.equal(badEmailRes.status, 400);

  // 6. POST /api/auth/register valid dengan email campuran huruf besar -> 200 & dinormalisasi lowercase
  const okRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: uname,
      email: rawEmail,
      password: 'Password#123',
      name: 'Pemain Unik'
    })
  });
  assert.equal(okRes.status, 200);
  const okData = await okRes.json();
  assert.equal(okData.success, true);
  assert.equal(okData.user.username, uname);
  assert.equal(okData.user.email, normalizedEmail);

  const meRes = await fetch(`${url}/api/auth/me`, {
    headers: { Authorization: `Bearer ${okData.token}` }
  });
  const meData = await meRes.json();
  assert.equal(meData.user.email, normalizedEmail);

  // 7. GET /api/auth/check-availability untuk username & email yang sama (beda kapitalisasi) -> available: false
  const takenCheckRes = await fetch(
    `${url}/api/auth/check-availability?username=${encodeURIComponent(uname.toUpperCase())}&email=${encodeURIComponent(normalizedEmail.toUpperCase())}`
  );
  assert.equal(takenCheckRes.status, 200);
  const takenCheckData = await takenCheckRes.json();
  assert.equal(takenCheckData.username.available, false);
  assert.equal(takenCheckData.email.available, false);

  // 8. POST /api/auth/register duplikat username -> 400
  const dupUserRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: uname,
      email: `other_${ts}@playgo.id`,
      password: 'Password#123'
    })
  });
  assert.equal(dupUserRes.status, 400);
  const dupUserData = await dupUserRes.json();
  assert.match(dupUserData.error, /username/i);

  // 9. POST /api/auth/register duplikat email (case-insensitive) -> 400
  const dupEmailRes = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: `other_${ts}`,
      email: normalizedEmail.toUpperCase(),
      password: 'Password#123'
    })
  });
  assert.equal(dupEmailRes.status, 400);
  const dupEmailData = await dupEmailRes.json();
  assert.match(dupEmailData.error, /email/i);
});

test('Verifikasi Email Akun Manual: wajib verifikasi sebelum login/bermain, cooldown resend, & Google OAuth bebas verifikasi', async () => {
  const emailQueue = require('../email/queue');
  const transport = require('../email/transport');
  const prevReqVerif = process.env.REQUIRE_EMAIL_VERIFICATION;
  const prevEmailDriver = process.env.EMAIL_DRIVER;
  process.env.REQUIRE_EMAIL_VERIFICATION = '1';
  process.env.EMAIL_DRIVER = 'memory';
  appConfig.reload();
  emailQueue.resetForTests();

  try {
    const ts = Date.now();
    const uname = `manver_${ts}`;
    const email = `manver_${ts}@playgo.id`;

    // 1. Registrasi manual -> memerlukan verifikasi email & TIDAK memberi token sesi
    const regRes = await fetch(`${url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: uname,
        email,
        password: 'Password#123',
        name: 'Manual Verify Player'
      })
    });
    assert.equal(regRes.status, 200);
    const regData = await regRes.json();
    assert.equal(regData.success, true);
    assert.equal(regData.requiresEmailVerification, true);
    assert.equal(regData.token, undefined);
    assert.equal(regData.user.emailVerified, false);

    // Email verifikasi harus masuk antrean dengan URL token
    emailQueue.startWorker();
    await emailQueue.waitUntilIdle(1500);
    const sentMail = transport.memoryOutbox.find(m => m.to === email);
    assert.ok(sentMail, 'Email verifikasi harus dikirim setelah registrasi manual');
    const tokenMatch = /verify_email=([a-f0-9]{64})/i.exec(sentMail.text || '');
    assert.ok(tokenMatch, 'Email verifikasi harus memuat token 64-hex');
    const verifToken = tokenMatch[1];

    // 2. Login manual sebelum verifikasi -> ditolak HTTP 403 EMAIL_NOT_VERIFIED
    const blockedLogin = await fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: uname, password: 'Password#123' })
    });
    assert.equal(blockedLogin.status, 403);
    const blockedBody = await blockedLogin.json();
    assert.equal(blockedBody.code, 'EMAIL_NOT_VERIFIED');
    assert.equal(blockedBody.requiresEmailVerification, true);

    // 3. Resend langsung dalam jendela cooldown 60 detik -> HTTP 429
    const resendTooFast = await fetch(`${url}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    assert.equal(resendTooFast.status, 429);

    // 4. Token salah ditolak HTTP 400
    const badVerify = await fetch(`${url}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: '0'.repeat(64) })
    });
    assert.equal(badVerify.status, 400);

    // 5. GET /api/auth/verify-email melakukan redirect aman tanpa memakan token
    const getRedir = await fetch(`${url}/api/auth/verify-email?token=${verifToken}`, { redirect: 'manual' });
    assert.equal(getRedir.status, 302);
    assert.ok(String(getRedir.headers.get('location') || '').includes(`verify_email=${verifToken}`));

    // 6. POST /api/auth/verify-email dengan token valid -> aktifkan akun & terbitkan token sesi
    const okVerify = await fetch(`${url}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: verifToken })
    });
    assert.equal(okVerify.status, 200);
    const verifyData = await okVerify.json();
    assert.equal(verifyData.success, true);
    assert.ok(verifyData.token);
    assert.equal(verifyData.user.emailVerified, true);

    // Sesi valid untuk akses /api/auth/me
    const meRes = await fetch(`${url}/api/auth/me`, {
      headers: { Authorization: `Bearer ${verifyData.token}` }
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.user.emailVerified, true);

    // Token tidak bisa dipakai ulang kedua kali
    const reuseVerify = await fetch(`${url}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: verifToken })
    });
    assert.equal(reuseVerify.status, 400);

    // Login manual setelah terverifikasi -> berhasil 200
    const okLogin = await fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: uname, password: 'Password#123' })
    });
    assert.equal(okLogin.status, 200);
    const okLoginData = await okLogin.json();
    assert.ok(okLoginData.token);

    // 7. Google OAuth tetap langsung aktif (dan bisa memverifikasi akun manual yang belum terverifikasi dengan email sama)
    const manual2Email = `glink_${ts}@gmail.com`;
    const reg2 = await fetch(`${url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `glink_${ts}`, email: manual2Email, password: 'Password#123' })
    }).then(r => r.json());
    assert.equal(reg2.requiresEmailVerification, true);

    const gLinkRes = await fetch(`${url}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        testUser: { googleId: `gid_${ts}`, email: manual2Email, name: 'Google Verified' }
      })
    });
    assert.equal(gLinkRes.status, 200);
    const gLinkData = await gLinkRes.json();
    assert.ok(gLinkData.token);
    assert.equal(gLinkData.user.emailVerified, true);
  } finally {
    emailQueue.resetForTests();
    if (prevReqVerif === undefined) delete process.env.REQUIRE_EMAIL_VERIFICATION;
    else process.env.REQUIRE_EMAIL_VERIFICATION = prevReqVerif;
    if (prevEmailDriver === undefined) delete process.env.EMAIL_DRIVER;
    else process.env.EMAIL_DRIVER = prevEmailDriver;
    appConfig.reload();
  }
});
