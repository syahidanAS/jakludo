'use strict';

const express = require('express');
const authApi = () => require('../auth');
const { createLimiter } = require('../../core/lib/limiter');
const weeklyRewardsStore = require('./store');
const { readUploadedRouletteAsset } = require('./assets');

const claimLimiter = createLimiter({ windowMs: 60 * 1000, max: 40 });

function bearerToken(req) {
  return String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
}

function getOptionalUser(req) {
  const token = bearerToken(req);
  if (!token) return null;
  return authApi().getUserByToken(token) || null;
}

function requireUser(req, res) {
  const user = authApi().getUserByToken(bearerToken(req) || String(req.body?.token || ''));
  if (!user) {
    res.status(401).json({ success: false, error: 'Silakan login terlebih dahulu untuk mengakses Weekly Rewards.' });
    return null;
  }
  return user;
}

function enforceClaimLimit(req, res, user) {
  if (process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1') {
    return true;
  }
  if (!claimLimiter(`wr_user:${user.id}`)) {
    res.status(429).json({
      success: false,
      error: 'Terlalu banyak permintaan klaim. Tunggu sebentar sebelum mencoba lagi.'
    });
    return false;
  }
  return true;
}

const asyncRoute = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(err => {
    const status = Number(err.status) || 500;
    if (status >= 500) {
      console.error('[WEEKLY REWARDS API ERROR]', err);
      return res.status(500).json({ success: false, error: 'Terjadi kesalahan internal pada sistem Weekly Rewards.' });
    }
    return res.status(status).json({ success: false, error: err.message });
  });

function registerWeeklyRewardsRoutes(api) {
  const router = express.Router();

  router.get('/weekly-rewards/status', asyncRoute(async (req, res) => {
    const user = getOptionalUser(req);
    const status = weeklyRewardsStore.getPlayerStatus(user?.id || null);
    res.json({ success: true, ...status });
  }));

  router.get('/weekly-rewards/assets/:filename', (req, res) => {
    const asset = readUploadedRouletteAsset(req.params.filename);
    if (!asset) {
      return res.status(404).json({ success: false, error: 'Aset gambar tidak ditemukan.' });
    }
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (asset.isSvg) {
      res.setHeader('Content-Security-Policy', 'sandbox');
    }
    res.send(asset.buffer);
  });

  router.post('/weekly-rewards/spin', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!enforceClaimLimit(req, res, user)) return;

    const idempotencyKey =
      req.headers['x-idempotency-key'] || req.body?.idempotencyKey || null;

    const result = await weeklyRewardsStore.claimDailyRoulette({
      userId: user.id,
      idempotencyKey
    });
    res.json(result);
  }));

  router.post('/weekly-rewards/streak/claim', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!enforceClaimLimit(req, res, user)) return;

    const idempotencyKey =
      req.headers['x-idempotency-key'] || req.body?.idempotencyKey || null;

    const result = await weeklyRewardsStore.claimWeeklyStreakDay({
      userId: user.id,
      idempotencyKey
    });
    res.json(result);
  }));

  router.post('/weekly-rewards/mystery-box/open', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!enforceClaimLimit(req, res, user)) return;

    const boxId = String(req.body?.boxId || 'weekly_mystery_box').trim();
    const idempotencyKey =
      req.headers['x-idempotency-key'] || req.body?.idempotencyKey || null;

    const result = await weeklyRewardsStore.openMysteryBox({
      userId: user.id,
      boxId,
      idempotencyKey
    });
    res.json(result);
  }));

  api.use(router);
}

module.exports = { registerWeeklyRewardsRoutes };
