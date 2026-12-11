'use strict';

const express = require('express');
const authApi = () => require('../auth');
const { createLimiter } = require('../../core/lib/limiter');
const echoStore = require('./store');

function bearerToken(req) {
  return (
    String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() ||
    String(req.query?.token || '').trim()
  );
}

function requireUser(req, res) {
  const token = bearerToken(req) || String(req.body?.token || '');
  const user = token ? authApi().getUserByToken(token) : null;
  if (!user) {
    res.status(401).json({ success: false, error: 'Silakan login terlebih dahulu untuk bermain ECHO.' });
    return null;
  }
  return user;
}

const mutationLimiter = createLimiter({ windowMs: 60 * 1000, max: 60 });
function limitMutation(req, res, user) {
  if (process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1') {
    return true;
  }
  if (!mutationLimiter(`echo:${user.id}`)) {
    res.status(429).json({ success: false, error: 'Terlalu banyak aktivitas dalam waktu singkat. Tarik napas sebentar ya.' });
    return false;
  }
  return true;
}

const asyncRoute = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(err => {
    const status = Number(err.status) || 500;
    if (status >= 500) {
      console.error('[ECHO API ERROR]', err);
      return res.status(500).json({ success: false, error: 'Terjadi kesalahan internal pada server ECHO.' });
    }
    return res.status(status).json({
      success: false,
      error: err.message,
      ...(err.remainingSeconds !== undefined ? { remainingSeconds: err.remainingSeconds } : {}),
      ...(err.remainingDays !== undefined ? { remainingDays: err.remainingDays } : {}),
      ...(err.cooldownSeconds !== undefined ? { cooldownSeconds: err.cooldownSeconds } : {})
    });
  });

function registerEchoRoutes(api) {
  const router = express.Router();

  router.get('/echo/profile', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const result = echoStore.getProfile(user.id);
    res.json({ success: true, ...result });
  }));

  router.post('/echo/onboarding', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { speciesId, companionName } = req.body || {};
    const result = await echoStore.completeOnboarding({
      userId: user.id,
      speciesId,
      companionName
    });
    res.json({ success: true, ...result });
  }));

  router.get('/echo/companion', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const companion = echoStore.getCompanion(user.id);
    res.json({ success: true, companion });
  }));

  router.post('/echo/companion/interact', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { actionType, miniGameScore } = req.body || {};
    const result = await echoStore.interactWithCompanion({
      userId: user.id,
      actionType,
      miniGameScore
    });
    res.json({ success: true, ...result });
  }));

  router.post('/echo/companion/care', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { itemId } = req.body || {};
    const result = await echoStore.careForCompanion({
      userId: user.id,
      itemId
    });
    res.json({ success: true, ...result });
  }));

  router.post('/echo/companion/evolve', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const result = await echoStore.evolveCompanion({
      userId: user.id
    });
    res.json({ success: true, ...result });
  }));

  router.post('/echo/companion/gift', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { itemId, useCoinsGift, idempotencyKey } = req.body || {};
    const key = req.headers['x-idempotency-key'] || idempotencyKey || null;
    const result = await echoStore.giveGift({
      userId: user.id,
      itemId,
      useCoinsGift: Boolean(useCoinsGift),
      idempotencyKey: key
    });
    res.json({ success: true, ...result });
  }));

  router.get('/echo/exploration/locations', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const locations = echoStore.listLocations(user.id);
    res.json({ success: true, locations });
  }));

  router.post('/echo/exploration/start', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { locationId, idempotencyKey } = req.body || {};
    const key = req.headers['x-idempotency-key'] || idempotencyKey || null;
    const result = await echoStore.startExploration({
      userId: user.id,
      locationId,
      idempotencyKey: key
    });
    res.json({ success: true, ...result });
  }));

  router.get('/echo/exploration/active', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const active = echoStore.getActiveExploration(user.id);
    res.json({ success: true, ...active });
  }));

  router.post('/echo/exploration/claim', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { explorationId, idempotencyKey } = req.body || {};
    const key = req.headers['x-idempotency-key'] || idempotencyKey || null;
    const result = await echoStore.claimExploration({
      userId: user.id,
      explorationId,
      idempotencyKey: key
    });
    res.json({ success: true, ...result });
  }));

  router.get('/echo/memories', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const { category, sort } = req.query || {};
    const result = echoStore.listMemories(user.id, { category, sort });
    res.json({ success: true, ...result });
  }));

  router.get('/echo/memories/:id', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const memory = echoStore.getMemoryDetail(user.id, String(req.params.id || '').trim());
    res.json({ success: true, memory });
  }));

  router.post('/echo/memories/:id/favorite', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const memory = await echoStore.toggleFavoriteMemory(user.id, String(req.params.id || '').trim());
    res.json({ success: true, memory });
  }));

  router.get('/echo/collection', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const result = echoStore.getCollection(user.id);
    res.json({ success: true, ...result });
  }));

  router.get('/echo/inventory', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const result = echoStore.getInventory(user.id);
    res.json({ success: true, ...result });
  }));

  router.post('/echo/crafting', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { recipeId, idempotencyKey } = req.body || {};
    const key = req.headers['x-idempotency-key'] || idempotencyKey || null;
    const result = await echoStore.craftRecipe({
      userId: user.id,
      recipeId,
      idempotencyKey: key
    });
    res.json({ success: true, ...result });
  }));

  router.get('/echo/habitat', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const result = echoStore.getHabitat(user.id);
    res.json({ success: true, ...result });
  }));

  router.post('/echo/habitat/customize', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const result = await echoStore.customizeHabitat({
      userId: user.id,
      updates: req.body || {}
    });
    res.json({ success: true, ...result });
  }));

  router.get('/echo/shop', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const result = echoStore.getShop(user.id);
    res.json({ success: true, ...result });
  }));

  router.post('/echo/shop/purchase', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { shopItemId, idempotencyKey } = req.body || {};
    const key = req.headers['x-idempotency-key'] || idempotencyKey || null;
    const result = await echoStore.purchaseShopItem({
      userId: user.id,
      shopItemId,
      idempotencyKey: key
    });
    res.json({ success: true, ...result });
  }));

  router.get('/echo/rewards', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const result = echoStore.getRewards(user.id);
    res.json({ success: true, ...result });
  }));

  router.post('/echo/rewards/claim', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { rewardId, idempotencyKey } = req.body || {};
    const key = req.headers['x-idempotency-key'] || idempotencyKey || null;
    const result = await echoStore.claimReward({
      userId: user.id,
      rewardId,
      idempotencyKey: key
    });
    res.json({ success: true, ...result });
  }));

  router.post('/echo/preferences', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !limitMutation(req, res, user)) return;
    const { soundEnabled, animationsEnabled } = req.body || {};
    const player = await echoStore.updatePreferences({
      userId: user.id,
      soundEnabled,
      animationsEnabled
    });
    res.json({ success: true, player });
  }));

  api.use(router);
}

module.exports = { registerEchoRoutes };
