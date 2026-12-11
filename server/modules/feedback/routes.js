'use strict';

const express = require('express');
const authApi = () => require('../auth');
const { createLimiter } = require('../../core/lib/limiter');
const feedbackStore = require('./store');

const allowFeedbackSubmit = createLimiter({ windowMs: 60 * 1000, max: 12 });

function getBearerToken(req) {
  return String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
}

function registerFeedbackRoutes(api) {
  const router = express.Router();

  // Cek apakah akun login sudah pernah mengirim feedback
  router.get('/feedback/status', async (req, res) => {
    try {
      const token = getBearerToken(req);
      const user = token ? authApi().getUserByToken(token) : null;
      if (!user) {
        return res.json({ success: true, hasSubmitted: false, isGuest: true });
      }
      const hasSubmitted = await feedbackStore.hasUserSubmitted(user.id);
      return res.json({ success: true, hasSubmitted, isGuest: false });
    } catch (err) {
      console.error('[FEEDBACK STATUS ERROR]', err);
      return res.status(500).json({ success: false, error: 'Gagal memeriksa status ulasan.' });
    }
  });

  // Kirim rating (1-5) & saran/kritik (mendukung akun login maupun tamu)
  router.post('/feedback', async (req, res) => {
    try {
      const token = getBearerToken(req);
      const user = token ? authApi().getUserByToken(token) : null;

      if (!(process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1')) {
        const rateKey = user?.id ? `fb:user:${user.id}` : `fb:ip:${req.ip || 'anon'}`;
        if (!allowFeedbackSubmit(rateKey)) {
          return res.status(429).json({
            success: false,
            error: 'Terlalu banyak kiriman dalam waktu singkat. Coba lagi sebentar ya!'
          });
        }
      }

      const body = req.body || {};
      const ratingNum = Number(body.rating);
      if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
        return res.status(400).json({
          success: false,
          error: 'Pilih rating bintang 1 sampai 5 terlebih dahulu.'
        });
      }

      const guestName = String(body.playerName || '').trim();
      const playerName = user
        ? user.name || user.username || 'Pemain PlayGo'
        : guestName || 'Tamu PlayGo';

      const result = await feedbackStore.createFeedback({
        userId: user?.id || null,
        playerName,
        playerEmail: user?.email || '',
        isGuest: !user,
        rating: ratingNum,
        comment: body.comment,
        gameType: body.gameType,
        source: body.source
      });

      if (result.error) {
        return res.status(400).json({ success: false, error: result.error });
      }

      return res.status(201).json({
        success: true,
        message: 'Terima kasih atas rating & masukanmu untuk PlayGo!',
        item: result.item
      });
    } catch (err) {
      console.error('[FEEDBACK SUBMIT ERROR]', err);
      return res.status(500).json({ success: false, error: 'Gagal menyimpan saran & rating.' });
    }
  });

  api.use(router);
}

module.exports = { registerFeedbackRoutes };
