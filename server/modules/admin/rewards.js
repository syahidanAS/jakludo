// API admin aturan hadiah Coins per game (B9). Hanya admin dengan izin keuangan yang boleh membaca dan mengubah.
// Setiap perubahan dan reset dicatat di audit log lewat recordAdminAudit, berisi nilai lama dan baru.
'use strict';

const { requireAdminPermission, recordAdminAudit, asyncRoute, adminMutationLimiter } = require('./middleware');
const rewards = require('../rewards');

// Izin keuangan. Nama mengikuti pola izin modul lain (weekly_rewards.view / weekly_rewards.update).
const FINANCE_VIEW_PERMISSION = 'finance.view';
const FINANCE_UPDATE_PERMISSION = 'finance.update';

function assertKnownGame(game) {
  const known = rewards.describeRules().some(entry => entry.game === game);
  if (!known) {
    const err = new Error(`game tidak dikenal: ${game}`);
    err.status = 404;
    throw err;
  }
}

function registerAdminRewardsRoutes(router) {
  router.get('/admin/rewards/rules', asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, FINANCE_VIEW_PERMISSION);
    if (!admin) return;
    res.json({ success: true, rules: rewards.describeRules() });
  }));

  router.put('/admin/rewards/rules/:game', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, FINANCE_UPDATE_PERMISSION);
    if (!admin) return;
    const game = String(req.params.game || '');
    assertKnownGame(game);
    const input = req.body && typeof req.body === 'object' ? req.body.rules : undefined;
    const { previous, current } = await rewards.updateRules(game, input, { adminUser: admin });
    recordAdminAudit({
      adminUser: admin,
      action: 'REWARD_RULES_UPDATE',
      targetType: 'reward_rules',
      targetId: game,
      summary: `Aturan Coins ${game} diubah`,
      meta: { before: previous, after: current }
    });
    res.json({ success: true, rule: rewards.describeRule(game) });
  }));

  router.post('/admin/rewards/rules/:game/reset', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdminPermission(req, res, FINANCE_UPDATE_PERMISSION);
    if (!admin) return;
    const game = String(req.params.game || '');
    assertKnownGame(game);
    const { previous, current } = await rewards.resetRules(game);
    recordAdminAudit({
      adminUser: admin,
      action: 'REWARD_RULES_RESET',
      targetType: 'reward_rules',
      targetId: game,
      summary: `Aturan Coins ${game} dikembalikan ke config bawaan`,
      meta: { before: previous, after: current }
    });
    res.json({ success: true, rule: rewards.describeRule(game) });
  }));
}

module.exports = {
  FINANCE_VIEW_PERMISSION,
  FINANCE_UPDATE_PERMISSION,
  registerAdminRewardsRoutes
};
