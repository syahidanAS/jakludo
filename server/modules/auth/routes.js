// Route autentikasi: cek ketersediaan, daftar, masuk, verifikasi email, Google, dan sesi.

const users = require('../users');
const accounts = require('./accounts');
const emailVerification = require('./emailVerification');
const sessions = require('./sessions');
const recaptcha = require('../../core/lib/recaptcha');
const { loadDotEnv, reloadDotEnvIfChanged } = require('../../core/config/env');
const { createLimiter } = require('../../core/lib/limiter');
const { verifyGoogleIdToken, exchangeGoogleAuthCode } = require('./googleAuth');
const { asyncRoute, bearerToken, resolvePublicUrl, safeEqualString } = require('../../core/http/routeHelpers');
const { requireUser, withKing } = require('../users');

const loginLimiter = createLimiter({ windowMs: 10 * 60 * 1000, max: 20 });
const registerLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: Number(process.env.REGISTER_RATE_LIMIT || 30) });
const googleAuthLimiter = createLimiter({ windowMs: 10 * 60 * 1000, max: Number(process.env.GOOGLE_AUTH_RATE_LIMIT || 30) });
const basicRegisterLimiter = createLimiter({ windowMs: 10 * 60 * 1000, max: Number(process.env.BASIC_REGISTER_RATE_LIMIT || 60) });
const availabilityLimiter = createLimiter({ windowMs: 10 * 60 * 1000, max: Number(process.env.AVAILABILITY_RATE_LIMIT || 120) });
const verifyEmailLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: Number(process.env.VERIFY_EMAIL_RATE_LIMIT || 30) });
const resendVerifyLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: Number(process.env.RESEND_VERIFY_RATE_LIMIT || 10) });

function verifyBasicAuthRegister(req, res) {
  if (process.env.NODE_ENV !== 'test') {
    reloadDotEnvIfChanged();
  }
  const expectedUser = String(process.env.BASIC_AUTH_REGISTER_USER || '').trim();
  const expectedPass = String(process.env.BASIC_AUTH_REGISTER_PASS || '');

  if (!expectedUser || !expectedPass) {
    res.status(503).json({
      success: false,
      error: 'Basic Auth Admin Register API (POST /api/admin/register-basic) belum dikonfigurasi. Set BASIC_AUTH_REGISTER_USER dan BASIC_AUTH_REGISTER_PASS di .env.'
    });
    return null;
  }

  const unauthorized = () => {
    res.setHeader('WWW-Authenticate', 'Basic realm="PlayGo Admin Register API"');
    res.status(401).json({ success: false, error: 'Autentikasi Basic Auth tidak valid.' });
    return null;
  };

  const rawAuth = String(req.headers.authorization || '').trim();
  const match = /^Basic\s+(.+)$/i.exec(rawAuth);
  if (!match) return unauthorized();

  let decoded = '';
  try {
    decoded = Buffer.from(match[1].trim(), 'base64').toString('utf8');
  } catch {
    return unauthorized();
  }

  const colonIdx = decoded.indexOf(':');
  if (colonIdx === -1) return unauthorized();

  const providedUser = decoded.slice(0, colonIdx);
  const providedPass = decoded.slice(colonIdx + 1);

  if (!safeEqualString(providedUser, expectedUser) || !safeEqualString(providedPass, expectedPass)) {
    return unauthorized();
  }

  return { authenticatedUser: expectedUser };
}

// sendAccountVerificationEmail dan adjustDiamonds dikirim bootstrap/routes.js (modul auth tidak mengimpor economy & email).
function registerAuthRoutes(api, { recordAdminAudit, sendAccountVerificationEmail, adjustDiamonds }) {
  if (typeof sendAccountVerificationEmail !== 'function' || typeof adjustDiamonds !== 'function') {
    throw new Error('registerAuthRoutes: sendAccountVerificationEmail dan adjustDiamonds wajib dikirim');
  }
  // Cek ketersediaan username dan/atau email sebelum registrasi manual (real-time + pra-submit)
  api.get('/auth/check-availability', (req, res) => {
    if (!(process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1')) {
      if (!availabilityLimiter(req.ip)) {
        return res.status(429).json({ success: false, error: 'Terlalu banyak permintaan pemeriksaan akun. Coba lagi sebentar.' });
      }
    }

    const rawUsername = req.query?.username;
    const rawEmail = req.query?.email;
    const hasUsername = rawUsername !== undefined && rawUsername !== null && String(rawUsername).trim() !== '';
    const hasEmail = rawEmail !== undefined && rawEmail !== null && String(rawEmail).trim() !== '';

    if (!hasUsername && !hasEmail) {
      return res.status(400).json({ success: false, error: 'Parameter username atau email wajib diisi.' });
    }

    const payload = { success: true };

    if (hasUsername) {
      const check = users.validateUsername(String(rawUsername));
      if (!check.valid) {
        payload.username = { valid: false, available: false, message: check.message };
      } else if (users.findUserByUsername(check.cleanUsername)) {
        payload.username = { valid: true, available: false, message: 'Username sudah digunakan, silakan pilih username lain.' };
      } else {
        payload.username = { valid: true, available: true, message: 'Username tersedia.' };
      }
    }

    if (hasEmail) {
      const check = users.validateEmail(String(rawEmail));
      if (!check.valid) {
        payload.email = { valid: false, available: false, message: check.message };
      } else if (users.findUserByEmail(check.cleanEmail)) {
        payload.email = { valid: true, available: false, message: 'Email sudah terdaftar, silakan gunakan email lain.' };
      } else {
        payload.email = { valid: true, available: true, message: 'Email tersedia.' };
      }
    }

    res.json(payload);
  });

  api.post('/auth/register', asyncRoute(async (req, res) => {
    if (!registerLimiter(req.ip)) {
      return res.status(429).json({ success: false, error: 'Terlalu banyak pendaftaran dari jaringan ini. Coba lagi nanti.' });
    }
    const { username, email, password, name, recaptchaToken, referralCode } = req.body || {};

    const captchaRes = await recaptcha.verifyRecaptchaToken({
      token: recaptchaToken,
      expectedAction: 'register',
      remoteIp: req.ip
    });
    if (!captchaRes.success) {
      return res.status(400).json({ success: false, error: captchaRes.error });
    }

    const result = await accounts.registerUser({ username, email, password, name, referralCode });
    if (result.error) return res.status(400).json({ success: false, error: result.error });

    if (result.requiresEmailVerification) {
      sendAccountVerificationEmail({
        user: result.user,
        verificationToken: result.verificationToken,
        platformUrl: resolvePublicUrl(req)
      });
      return res.json({
        success: true,
        requiresEmailVerification: true,
        email: result.user.email,
        maskedEmail: emailVerification.maskEmail(result.user.email),
        message:
          'Akun berhasil dibuat! Kami telah mengirim tautan verifikasi ke email kamu. Silakan buka kotak masuk email untuk mengaktifkan akun PlayGo.',
        user: withKing(result.user)
      });
    }

    res.json({ success: true, user: withKing(result.user), token: result.token });
  }));

  // Endpoint registrasi akun ADMIN langsung dari Postman/API klien menggunakan HTTP Basic Auth (tanpa reCAPTCHA)
  api.post('/admin/register-basic', asyncRoute(async (req, res) => {
    if (!(process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1')) {
      if (!basicRegisterLimiter(req.ip)) {
        return res.status(429).json({ success: false, error: 'Terlalu banyak permintaan ke register API. Coba lagi sebentar.' });
      }
    }

    const authInfo = verifyBasicAuthRegister(req, res);
    if (!authInfo) return;

    const { username, password, name, email, points, coins, diamonds } = req.body || {};

    const initialCoins = points !== undefined && points !== '' && points !== null ? points : coins;
    const initialDiamonds = diamonds !== undefined && diamonds !== '' && diamonds !== null ? Number(diamonds) : 0;
    if (!Number.isInteger(initialDiamonds) || initialDiamonds < 0 || initialDiamonds > 10000000) {
      return res.status(400).json({ success: false, error: 'Saldo Diamonds awal harus bilangan bulat >= 0.' });
    }

    // Endpoint ini khusus untuk membuat akun admin; role selalu dipaksa 'admin'.
    const created = await users.adminCreateUser({
      username,
      password,
      name,
      email: email || null,
      role: 'admin',
      points: initialCoins
    });
    if (created.error) {
      return res.status(created.status || 400).json({ success: false, error: created.error });
    }

    if (initialDiamonds > 0) {
      await adjustDiamonds({
        targetUserId: created.user.id,
        amount: initialDiamonds,
        reason: 'Saldo awal akun admin via Basic Auth Register API (Postman)',
        txType: 'ADMIN_ADJUSTMENT',
        adminUser: { id: null, username: authInfo.authenticatedUser }
      });
    }

    const freshUser = users.sanitizeUser(users.findUserById(created.user.id));

    recordAdminAudit({
      adminUser: { id: null, username: `basic:${authInfo.authenticatedUser}` },
      action: 'ADMIN_REGISTER_BASIC_API',
      targetType: 'user',
      targetId: freshUser.id,
      summary: `Registrasi akun admin @${freshUser.username} via Basic Auth API (role: ${freshUser.role}, coins: ${freshUser.points}, diamonds: ${freshUser.diamonds})`
    });

    res.status(201).json({
      success: true,
      message: 'Akun admin berhasil didaftarkan.',
      user: withKing(freshUser)
    });
  }));

  api.post('/auth/login', asyncRoute(async (req, res) => {
    const { username, password, recaptchaToken } = req.body || {};
    if (!loginLimiter(`${req.ip}:${String(username || '').toLowerCase()}`)) {
      return res.status(429).json({ success: false, error: 'Terlalu banyak percobaan login. Coba lagi dalam 10 menit.' });
    }

    const captchaRes = await recaptcha.verifyRecaptchaToken({
      token: recaptchaToken,
      expectedAction: 'login',
      remoteIp: req.ip
    });
    if (!captchaRes.success) {
      return res.status(400).json({ success: false, error: captchaRes.error });
    }

    const result = await accounts.loginUser({ username, password });
    if (result.error) {
      if (result.requiresEmailVerification) {
        return res.status(403).json({
          success: false,
          code: result.code || 'EMAIL_NOT_VERIFIED',
          requiresEmailVerification: true,
          email: result.email,
          maskedEmail: result.maskedEmail,
          error: result.error
        });
      }
      return res.status(400).json({ success: false, error: result.error });
    }
    res.json({ success: true, user: withKing(result.user), token: result.token });
  }));

  // Redirect aman dari link email tanpa mutasi token pada request GET (aman terhadap prefetch/scanner email)
  api.get('/auth/verify-email', (req, res) => {
    const token = String(req.query?.token || '').trim();
    if (!token) {
      return res.redirect('/');
    }
    return res.redirect(`/?verify_email=${encodeURIComponent(token)}`);
  });

  api.post('/auth/verify-email', asyncRoute(async (req, res) => {
    if (!(process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1')) {
      if (!verifyEmailLimiter(req.ip)) {
        return res.status(429).json({ success: false, error: 'Terlalu banyak percobaan verifikasi. Coba lagi sebentar.' });
      }
    }
    const result = await emailVerification.verifyUserEmailByToken(req.body?.token);
    if (result.error) {
      return res.status(400).json({
        success: false,
        code: result.code,
        error: result.error,
        email: result.email,
        maskedEmail: result.maskedEmail
      });
    }
    return res.json({
      success: true,
      message: result.alreadyVerified
        ? 'Email akun sudah terverifikasi sebelumnya. Selamat bermain di PlayGo!'
        : 'Email berhasil diverifikasi! Selamat datang di PlayGo.',
      user: withKing(result.user),
      token: result.token
    });
  }));

  api.post('/auth/resend-verification', asyncRoute(async (req, res) => {
    if (!(process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1')) {
      if (!resendVerifyLimiter(req.ip)) {
        return res.status(429).json({ success: false, error: 'Terlalu banyak permintaan kirim ulang verifikasi. Coba lagi sebentar.' });
      }
    }
    const identifier = req.body?.email || req.body?.identifier || req.body?.username;
    const result = await emailVerification.issueNewEmailVerificationToken(identifier);
    if (result.error) {
      return res.status(400).json({ success: false, error: result.error });
    }
    if (result.cooldown) {
      return res.status(429).json({
        success: false,
        error: `Tunggu ${result.retryAfterSeconds} detik sebelum mengirim ulang email verifikasi.`,
        retryAfterSeconds: result.retryAfterSeconds
      });
    }
    if (result.alreadyVerified) {
      return res.json({
        success: true,
        alreadyVerified: true,
        message: 'Email akun ini sudah terverifikasi. Silakan langsung masuk.'
      });
    }
    if (result.notFound) {
      return res.json({
        success: true,
        message: 'Jika email terdaftar dan belum diverifikasi, tautan verifikasi baru telah dikirim.'
      });
    }

    sendAccountVerificationEmail({
      user: result.user,
      verificationToken: result.verificationToken,
      platformUrl: resolvePublicUrl(req)
    });
    return res.json({
      success: true,
      maskedEmail: result.maskedEmail,
      cooldownSeconds: 60,
      message: 'Tautan verifikasi baru telah dikirim ke email kamu. Silakan cek kotak masuk atau folder Spam.'
    });
  }));

  api.get('/auth/recaptcha/config', (req, res) => {
    loadDotEnv(true);
    const config = recaptcha.getRecaptchaConfig();
    res.json({
      success: true,
      enabled: config.isConfigured && Boolean(config.siteKey),
      siteKey: config.siteKey
    });
  });

  api.get('/auth/google/config', (req, res) => {
    loadDotEnv(true);
    const clientId = process.env.GOOGLE_CLIENT_ID || '';
    res.json({
      success: true,
      enabled: Boolean(clientId),
      clientId
    });
  });

  api.post('/auth/google', asyncRoute(async (req, res) => {
    if (!googleAuthLimiter(req.ip)) {
      return res.status(429).json({ success: false, error: 'Terlalu banyak percobaan login Google. Coba lagi nanti.' });
    }
    loadDotEnv(true);
    const { credential, code, redirectUri, testUser, referralCode } = req.body || {};

    let googleProfile;
    if (testUser && process.env.NODE_ENV === 'test') {
      googleProfile = testUser;
    } else if (code) {
      const verified = await exchangeGoogleAuthCode(code, redirectUri);
      if (verified.error) {
        return res.status(401).json({ success: false, error: verified.error });
      }
      googleProfile = verified;
    } else {
      if (!credential || typeof credential !== 'string') {
        return res.status(400).json({ success: false, error: 'Kredensial token atau kode Google wajib disertakan.' });
      }
      const verified = await verifyGoogleIdToken(credential);
      if (verified.error) {
        return res.status(401).json({ success: false, error: verified.error });
      }
      googleProfile = verified;
    }

    const result = await accounts.loginOrRegisterGoogleUser({
      googleId: googleProfile.googleId,
      email: googleProfile.email,
      name: googleProfile.name,
      avatar: googleProfile.picture,
      referralCode
    });

    if (result.error) {
      return res.status(400).json({ success: false, error: result.error });
    }

    res.json({
      success: true,
      user: withKing(result.user),
      token: result.token,
      isNewUser: Boolean(result.isNewUser)
    });
  }));

  api.post('/auth/logout', (req, res) => {
    sessions.deleteSession(bearerToken(req));
    res.json({ success: true });
  });

  api.get('/auth/me', (req, res) => {
    const user = requireUser(req, res, 'Unauthorized / Sesi telah kedaluwarsa.');
    if (!user) return;
    res.json({ success: true, user: withKing(users.sanitizeUser(user)) });
  });
}

module.exports = { registerAuthRoutes };
