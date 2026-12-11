// Rute skin Ludo: toko, inventaris, beli, pasang (player) dan kelola katalog (admin).
// Dipanggil dari modules/economy/routes.js di posisi yang sama seperti sebelum dipindah, dan helper
// (termasuk mutationLimiter yang dipakai bersama) dikirim dari sana supaya urutan route tidak berubah.
const economy = require('../../economy/store');
const skins = require('./store');

function registerLudoSkinUserRoutes(router, { requireUser, resolveUser, mutationLimiter, asyncRoute }) {
  router.get('/economy/skins', asyncRoute(async (req, res) => {
    const user = resolveUser(req);
    const list = skins.listLudoSkins({
      userId: user?.id || null,
      includeInactive: false
    });
    res.json({
      success: true,
      skins: list,
      equippedSkinId: user ? skins.getUserSkinInventory(user.id).equippedSkinId : null,
      skinEquipLocked: user ? skins.isUserInActiveLudoMatch(user.id) : false,
      wallet: user ? economy.formatWalletResponse(user.id) : null
    });
  }));

  router.get('/economy/skins/inventory', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    res.json({
      success: true,
      ...skins.getUserSkinInventory(user.id),
      wallet: economy.formatWalletResponse(user.id)
    });
  }));

  router.post('/economy/skins/purchase', mutationLimiter, asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const { skinId, idempotencyKey } = req.body || {};
    const result = await skins.purchaseLudoSkin({
      userId: user.id,
      skinId: String(skinId || '').trim(),
      idempotencyKey
    });
    res.json(result);
  }));

  router.post('/economy/skins/equip', mutationLimiter, asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const { skinId } = req.body || {};
    const result = await skins.equipLudoSkin({
      userId: user.id,
      skinId: skinId === undefined ? null : skinId
    });
    res.json(result);
  }));
}

function registerLudoSkinAdminRoutes(router, { requireAdmin, asyncRoute }) {
  router.post('/admin/economy/skins', asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const skin = await skins.upsertLudoSkin(req.body || {});
    res.json({ success: true, skin });
  }));

  router.put('/admin/economy/skins/:id', asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const skin = await skins.upsertLudoSkin({
      ...(req.body || {}),
      id: req.params.id
    });
    res.json({ success: true, skin });
  }));
}

module.exports = { registerLudoSkinUserRoutes, registerLudoSkinAdminRoutes };
