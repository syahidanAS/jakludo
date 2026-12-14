// Route referral, profil pemain, dan avatar.

const repo = require('./repository');
const chatKeys = require('./chatKeys');
const { asyncRoute } = require('../../core/http/routeHelpers');
const { requireUser, withKing } = require('./session');

function registerUsersRoutes(api) {
  // Cek validitas kode referral
  api.get('/referral/check/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ success: false, valid: false, error: 'Kode referral kosong.' });
    const referrer = repo.findUserByReferralCode(code);
    if (!referrer) {
      return res.json({ success: false, valid: false, error: 'Kode referral tidak ditemukan.' });
    }
    return res.json({
      success: true,
      valid: true,
      referrer: {
        username: referrer.username,
        name: referrer.name,
        avatar: referrer.avatar
      }
    });
  });

  // Informasi dan riwayat referral pengguna yang sedang login
  api.get('/referral/info', (req, res) => {
    const user = requireUser(req, res, 'Silakan login terlebih dahulu.');
    if (!user) return;
    const info = repo.getReferralInfo(user.id);
    if (!info) return res.status(404).json({ success: false, error: 'Data referral tidak ditemukan.' });
    res.json({ success: true, ...info });
  });

  // Klaim/hubungkan kode referral saat user pertama kali login dan masuk ke platform
  api.post('/referral/claim', asyncRoute(async (req, res) => {
    const user = requireUser(req, res, 'Silakan login terlebih dahulu untuk mengklaim kode referral.');
    if (!user) return;
    const { referralCode } = req.body || {};
    const result = await repo.claimReferral({ userId: user.id, referralCode });
    if (result.error) {
      return res.status(400).json({ success: false, error: result.error });
    }
    return res.json({
      success: true,
      message: result.message,
      user: withKing(result.user),
      referrer: result.referrer
    });
  }));

  const handleUpdateProfile = asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const { name, username, email, currentPassword, newPassword, chatKey } = req.body || {};
    const result = await repo.updateUserProfile(user.id, { name, username, email, currentPassword, newPassword, chatKey });
    if (result.error) return res.status(result.status || 400).json({ success: false, error: result.error });

    if (result.user?.name) {
      repo.renameInRooms(user.id, result.user.name);
    }

    res.json({ success: true, user: withKing(result.user) });
  });

  // Kunci chat end-to-end milik sendiri. GET membuat kunci mode server bila belum ada (lihat chatKeys.js).
  api.get('/chat-keys/me', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const key = await chatKeys.getOwnKeyForClient(user.id);
    // Mode server menyertakan private key polos: jangan disimpan cache perantara
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, ...key });
  }));

  api.put('/chat-keys/me', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const body = req.body || {};
    const result = await chatKeys.saveOwnKey(user.id, body, Number(body.expectedVersion));
    if (result.error) return res.status(result.status || 400).json({ success: false, error: result.error });
    res.json({ success: true, keyVersion: result.row.keyVersion, mode: result.row.mode });
  }));

  api.put('/auth/profile', handleUpdateProfile);
  api.patch('/auth/profile', handleUpdateProfile);
  api.post('/auth/profile', handleUpdateProfile);

  // Avatar SVG deterministik untuk pemain acak organik
  api.get('/avatars/ava/:seed.svg', (req, res) => {
    const raw = String(req.params.seed || '');
    if (!/^[a-zA-Z0-9._-]{1,40}$/.test(raw)) {
      return res.status(404).end();
    }
    res.set('Content-Type', 'image/svg+xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=86400, immutable');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(repo.renderAvatarSvg(raw));
  });
}

module.exports = { registerUsersRoutes };
