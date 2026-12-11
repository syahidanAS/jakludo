'use strict';

const multer = require('multer');
const weeklyRewardsStore = require('../weeklyRewards/store');
const { seedWeeklyRewardsDec2026Campaign } = require('../weeklyRewards/seeder');
const emailNotifications = require('../email/notifications');
const { getLiveEconomyReference } = require('../weeklyRewards/economy');
const {
  MAX_ROULETTE_ASSET_BYTES,
  listAvailableRouletteAssets,
  saveUploadedRouletteAsset
} = require('../weeklyRewards/assets');
const {
  WEEKLY_REWARDS_PERMISSIONS,
  hasAdminPermission,
  requireAdminPermission,
  adminMutationLimiter,
  asyncRoute,
  recordAdminAudit
} = require('./middleware');

const uploadAsset = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ROULETTE_ASSET_BYTES,
    files: 1
  }
});

function registerAdminWeeklyRewardsRoutes(router) {
  router.get('/admin/weekly-rewards/bootstrap', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view');
    if (!admin) return;

    const settings = weeklyRewardsStore.getGlobalSettings();
    const campaigns = weeklyRewardsStore.listCampaigns();
    const liveCatalog = await getLiveEconomyReference();
    const rouletteAssets = listAvailableRouletteAssets();
    const grantedPermissions = WEEKLY_REWARDS_PERMISSIONS.filter(p => hasAdminPermission(admin, p));

    res.json({
      success: true,
      settings,
      campaigns,
      liveCatalog,
      rouletteAssets,
      permissions: grantedPermissions
    });
  }));

  router.get('/admin/weekly-rewards/assets', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view');
    if (!admin) return;

    res.json({
      success: true,
      assets: listAvailableRouletteAssets()
    });
  }));

  router.post(
    '/admin/weekly-rewards/assets/upload',
    adminMutationLimiter,
    (req, res, next) => {
      uploadAsset.single('file')(req, res, err => {
        if (err) {
          const msg =
            err.code === 'LIMIT_FILE_SIZE'
              ? 'Ukuran file aset maksimal 2 MB.'
              : 'Gagal membaca file upload gambar.';
          return res.status(400).json({ success: false, error: msg });
        }
        next();
      });
    },
    asyncRoute(async (req, res) => {
      const admin = requireAdminPermission(req, res, 'weekly_rewards.manage_rewards');
      if (!admin) return;

      if (!req.file?.buffer) {
        return res.status(400).json({ success: false, error: 'File gambar SVG atau PNG wajib dilampirkan.' });
      }

      const asset = saveUploadedRouletteAsset({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype
      });

      recordAdminAudit({
        adminUser: admin,
        action: 'weekly_rewards.asset.upload',
        targetType: 'weekly_reward_asset',
        targetId: asset.id,
        summary: `Upload aset gambar roulette "${asset.label}" (${asset.format})`
      });

      res.status(201).json({
        success: true,
        asset,
        assets: listAvailableRouletteAssets()
      });
    })
  );

  router.put('/admin/weekly-rewards/settings', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.update');
    if (!admin) return;

    const settings = await weeklyRewardsStore.updateGlobalSettings(req.body || {}, admin);
    recordAdminAudit({
      adminUser: admin,
      action: 'weekly_rewards.settings.update',
      targetType: 'weekly_reward_settings',
      targetId: 'global',
      summary: `Global enabled=${settings.enabled}, roulette=${settings.dailyRouletteEnabled}, streak=${settings.weeklyStreakEnabled}, box=${settings.mysteryBoxEnabled}`
    });
    res.json({ success: true, settings });
  }));

  router.get('/admin/weekly-rewards/campaigns', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view');
    if (!admin) return;

    const campaigns = weeklyRewardsStore.listCampaigns();
    res.json({ success: true, campaigns });
  }));

  router.post('/admin/weekly-rewards/campaigns', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.create');
    if (!admin) return;

    const campaign = await weeklyRewardsStore.createCampaign(req.body || {}, admin);
    recordAdminAudit({
      adminUser: admin,
      action: 'weekly_rewards.campaign.create',
      targetType: 'weekly_reward_campaign',
      targetId: campaign.id,
      summary: `Buat kampanye draft "${campaign.name}"`
    });
    res.status(201).json({ success: true, campaign });
  }));

  router.get('/admin/weekly-rewards/campaigns/:id', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view');
    if (!admin) return;

    const campaign = weeklyRewardsStore.getCampaignById(req.params.id);
    if (!campaign) {
      return res.status(404).json({ success: false, error: 'Kampanye Weekly Rewards tidak ditemukan.' });
    }
    const versions = weeklyRewardsStore.listCampaignVersions(campaign.id);
    res.json({ success: true, campaign, versions });
  }));

  router.put('/admin/weekly-rewards/campaigns/:id/draft', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.manage_rewards');
    if (!admin) return;

    const campaign = await weeklyRewardsStore.updateCampaignDraft(req.params.id, req.body || {}, admin);
    recordAdminAudit({
      adminUser: admin,
      action: 'weekly_rewards.campaign.draft_update',
      targetType: 'weekly_reward_campaign',
      targetId: campaign.id,
      summary: `Perbarui draft konfigurasi "${campaign.name}" (live version tetap v${campaign.publishedVersion})`
    });
    res.json({ success: true, campaign });
  }));

  router.post('/admin/weekly-rewards/campaigns/:id/publish', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.publish');
    if (!admin) return;

    const { notes, activateStatus } = req.body || {};
    const result = await weeklyRewardsStore.publishCampaign(req.params.id, { notes, activateStatus }, admin);
    recordAdminAudit({
      adminUser: admin,
      action: 'weekly_rewards.campaign.publish',
      targetType: 'weekly_reward_campaign',
      targetId: result.campaign.id,
      summary: `Publikasikan v${result.version.version} "${result.campaign.name}" (${result.campaign.effectiveStatus})`
    });
    res.json({ success: true, ...result });
  }));

  router.post('/admin/weekly-rewards/campaigns/:id/status', adminMutationLimiter, asyncRoute(async (req, res) => {
    const nextStatus = String(req.body?.status || '').toLowerCase();
    const perm = ['paused', 'ended', 'active'].includes(nextStatus) ? 'weekly_rewards.pause' : 'weekly_rewards.publish';
    const admin = requireAdminPermission(req, res, perm);
    if (!admin) return;

    const campaign = await weeklyRewardsStore.setCampaignManualStatus(req.params.id, nextStatus, admin);
    recordAdminAudit({
      adminUser: admin,
      action: 'weekly_rewards.campaign.status',
      targetType: 'weekly_reward_campaign',
      targetId: campaign.id,
      summary: `Ubah status kampanye "${campaign.name}" -> ${nextStatus} (efektif: ${campaign.effectiveStatus})`
    });
    res.json({ success: true, campaign });
  }));

  router.post('/admin/weekly-rewards/campaigns/:id/duplicate', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.create');
    if (!admin) return;

    const campaign = await weeklyRewardsStore.duplicateCampaign(req.params.id, req.body || {}, admin);
    recordAdminAudit({
      adminUser: admin,
      action: 'weekly_rewards.campaign.duplicate',
      targetType: 'weekly_reward_campaign',
      targetId: campaign.id,
      summary: `Duplikasi dari kampanye ${req.params.id} -> ${campaign.id}`
    });
    res.status(201).json({ success: true, campaign });
  }));

  router.get('/admin/weekly-rewards/campaigns/:id/versions', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view');
    if (!admin) return;

    const versions = weeklyRewardsStore.listCampaignVersions(req.params.id);
    res.json({ success: true, versions });
  }));

  router.post('/admin/weekly-rewards/seed-dec-2026', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.create');
    if (!admin) return;

    const deactivateDefault = req.body?.deactivateDefault !== false;
    const seeded = await seedWeeklyRewardsDec2026Campaign({ adminUser: admin, deactivateDefault });
    recordAdminAudit({
      adminUser: admin,
      action: 'weekly_rewards.campaign.seed_dec_2026',
      targetType: 'weekly_reward_campaign',
      targetId: seeded.campaign.id,
      summary: `${seeded.created ? 'Buat' : 'Pastikan aktif'} kampanye Weekly Rewards 2–9 Desember 2026`
    });
    res.status(seeded.created ? 201 : 200).json({ success: true, ...seeded });
  }));

  router.post('/admin/weekly-rewards/campaigns/:id/email-blast', adminMutationLimiter, asyncRoute(async (req, res) => {
    const dryRun = Boolean(req.body?.dryRun);
    const perm = dryRun ? 'weekly_rewards.view' : 'weekly_rewards.publish';
    const admin = requireAdminPermission(req, res, perm);
    if (!admin) return;

    const campaign = weeklyRewardsStore.getCampaignById(req.params.id);
    if (!campaign) {
      return res.status(404).json({ success: false, error: 'Kampanye Weekly Rewards tidak ditemukan.' });
    }

    const testEmail = String(req.body?.testEmail || '').trim();
    const paceMs = req.body?.paceMs;

    const result = await emailNotifications.enqueueWeeklyRewardsBlast({
      campaign,
      triggeredBy: `admin:@${admin.username}`,
      dryRun,
      testEmail,
      paceMs
    });

    if (!dryRun) {
      recordAdminAudit({
        adminUser: admin,
        action: testEmail ? 'weekly_rewards.email_blast.test' : 'weekly_rewards.email_blast.send',
        targetType: 'weekly_reward_campaign',
        targetId: campaign.id,
        summary: testEmail
          ? `Kirim email uji Weekly Rewards ke ${testEmail}`
          : `Kirim email blast Weekly Rewards: ${result.enqueued} masuk antrean (${result.alreadyQueued} sudah ada, ${result.skippedOptOut} opt-out)`
      });
    }

    res.json({ success: true, ...result });
  }));

  router.post('/admin/weekly-rewards/campaigns/:id/mystery-boxes/:boxId/simulate', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view');
    if (!admin) return;

    const iterations = req.body?.iterations ?? 1000;
    const useDraft = req.body?.useDraft !== false;
    const simulation = weeklyRewardsStore.simulateCampaignMysteryBox({
      campaignId: req.params.id,
      boxId: req.params.boxId,
      iterations,
      useDraft
    });
    res.json({ success: true, simulation });
  }));

  router.get('/admin/weekly-rewards/economy', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view_analytics');
    if (!admin) return;

    const overview = await weeklyRewardsStore.getEconomyOverview(req.query?.campaignId || null);
    res.json({ success: true, ...overview });
  }));

  router.get('/admin/weekly-rewards/analytics', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view_analytics');
    if (!admin) return;

    const analytics = weeklyRewardsStore.getAnalytics({
      campaignId: req.query?.campaignId || '',
      from: req.query?.from || '',
      to: req.query?.to || ''
    });
    res.json({ success: true, analytics });
  }));

  router.get('/admin/weekly-rewards/claims', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view_transactions');
    if (!admin) return;

    const result = weeklyRewardsStore.listClaims({
      player: req.query?.player || '',
      rewardType: req.query?.rewardType || '',
      campaignId: req.query?.campaignId || '',
      source: req.query?.source || '',
      from: req.query?.from || '',
      to: req.query?.to || '',
      page: req.query?.page || 1,
      limit: req.query?.limit || 50
    });
    res.json({ success: true, ...result });
  }));

  router.get('/admin/weekly-rewards/claims/export.csv', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, 'weekly_rewards.view_transactions');
    if (!admin) return;

    const csv = weeklyRewardsStore.exportClaimsCsv({
      player: req.query?.player || '',
      rewardType: req.query?.rewardType || '',
      campaignId: req.query?.campaignId || '',
      source: req.query?.source || '',
      from: req.query?.from || '',
      to: req.query?.to || ''
    });

    recordAdminAudit({
      adminUser: admin,
      action: 'weekly_rewards.claims.export_csv',
      targetType: 'weekly_reward_claims',
      targetId: req.query?.campaignId || 'all',
      summary: 'Ekspor riwayat klaim Weekly Rewards ke CSV'
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="playgo-weekly-rewards-claims.csv"');
    res.send('\uFEFF' + csv);
  }));
}

module.exports = { registerAdminWeeklyRewardsRoutes };
