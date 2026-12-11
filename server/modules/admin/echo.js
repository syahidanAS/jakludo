'use strict';

const express = require('express');
const { requireAdmin, adminMutationLimiter, asyncRoute, recordAdminAudit } = require('./middleware');
const echoStore = require('../echo/store');
const emailNotifications = require('../email/notifications');

function registerAdminEchoRoutes(router) {
  const adminRouter = express.Router();

  adminRouter.get('/admin/echo/overview', asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    res.json({ success: true, ...echoStore.getAdminOverview() });
  }));

  adminRouter.put('/admin/echo/settings', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const settings = await echoStore.updateGameSettings(req.body || {}, admin);
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_SETTINGS_UPDATE',
      targetType: 'echo_settings',
      targetId: '1',
      summary: `Memperbarui konfigurasi game ECHO (enabled=${settings.enabled}, xp=${settings.xpMultiplier}x)`
    });
    res.json({ success: true, settings });
  }));

  adminRouter.post('/admin/echo/species', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const species = await echoStore.upsertSpecies(req.body || {});
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_SPECIES_UPSERT',
      targetType: 'echo_species',
      targetId: species.id,
      summary: `Menyimpan spesies ECHO: ${species.name} (${species.rarity})`
    });
    res.json({ success: true, species });
  }));

  adminRouter.delete('/admin/echo/species/:id', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const species = await echoStore.softDeleteSpecies(String(req.params.id || '').trim());
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_SPECIES_DELETE',
      targetType: 'echo_species',
      targetId: species.id,
      summary: `Menonaktifkan spesies ECHO: ${species.name}`
    });
    res.json({ success: true, species });
  }));

  adminRouter.post('/admin/echo/locations', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const location = await echoStore.upsertLocation(req.body || {});
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_LOCATION_UPSERT',
      targetType: 'echo_location',
      targetId: location.id,
      summary: `Menyimpan lokasi ECHO: ${location.name} (${location.costCoins} Coins)`
    });
    res.json({ success: true, location });
  }));

  adminRouter.delete('/admin/echo/locations/:id', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const location = await echoStore.softDeleteLocation(String(req.params.id || '').trim());
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_LOCATION_DELETE',
      targetType: 'echo_location',
      targetId: location.id,
      summary: `Menonaktifkan lokasi ECHO: ${location.name}`
    });
    res.json({ success: true, location });
  }));

  adminRouter.post('/admin/echo/items', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const item = await echoStore.upsertItem(req.body || {});
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_ITEM_UPSERT',
      targetType: 'echo_item',
      targetId: item.id,
      summary: `Menyimpan item/material ECHO: ${item.name}`
    });
    res.json({ success: true, item });
  }));

  adminRouter.post('/admin/echo/recipes', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const recipe = await echoStore.upsertRecipe(req.body || {});
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_RECIPE_UPSERT',
      targetType: 'echo_recipe',
      targetId: recipe.id,
      summary: `Menyimpan resep crafting ECHO: ${recipe.name}`
    });
    res.json({ success: true, recipe });
  }));

  adminRouter.post('/admin/echo/shop-items', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const shopItem = await echoStore.upsertShopItem(req.body || {});
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_SHOP_UPSERT',
      targetType: 'echo_shop_item',
      targetId: shopItem.id,
      summary: `Menyimpan katalog toko ECHO: ${shopItem.name} (${shopItem.price} ${shopItem.currency})`
    });
    res.json({ success: true, shopItem });
  }));

  adminRouter.post('/admin/echo/memories', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const template = await echoStore.upsertMemoryTemplate(req.body || {});
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_MEMORY_UPSERT',
      targetType: 'echo_memory_template',
      targetId: template.id,
      summary: `Menyimpan template Memory ECHO: ${template.title}`
    });
    res.json({ success: true, template });
  }));

  adminRouter.post('/admin/echo/rewards', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const reward = await echoStore.upsertReward(req.body || {});
    recordAdminAudit({
      adminUser: admin,
      action: 'ECHO_REWARD_UPSERT',
      targetType: 'echo_reward',
      targetId: reward.id,
      summary: `Menyimpan hadiah ECHO (${reward.rewardScope}): ${reward.title}`
    });
    res.json({ success: true, reward });
  }));

  adminRouter.post('/admin/echo/email-blast', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const {
      dryRun = false,
      testEmail = '',
      campaignKey = 'echo_launch_v1',
      customSubject = '',
      customIntro = '',
      paceMs
    } = req.body || {};

    const result = await emailNotifications.enqueueEchoLaunchBlast({
      campaignKey,
      customSubject,
      customIntro,
      triggeredBy: admin.username || admin.id,
      dryRun: Boolean(dryRun),
      testEmail,
      paceMs
    });

    if (!result.dryRun) {
      recordAdminAudit({
        adminUser: admin,
        action: result.mode === 'test' ? 'ECHO_EMAIL_TEST' : 'ECHO_EMAIL_BLAST',
        targetType: 'echo_campaign',
        targetId: result.campaignKey,
        summary:
          result.mode === 'test'
            ? `Mengirim 1 email uji campaign ECHO (${result.campaignKey}) ke ${testEmail}`
            : `Broadcast email pengenalan ECHO (${result.campaignKey}) ke ${result.enqueued} penerima baru`
      });
    }

    res.json({ success: true, ...result });
  }));

  router.use(adminRouter);
}

module.exports = { registerAdminEchoRoutes };
