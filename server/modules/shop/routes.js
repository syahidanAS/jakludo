// Route toko item dan koreksi stok/Coins pemain oleh admin.
// Modul users, dan sinkron stok ke room game (onUserItemsChanged), diterima dari bootstrap/routes.js lewat argumen.
// Dengan begitu modul ini tidak mengimpor modul game atau users, dan tidak masuk siklus impor.

const repo = require('./repository');
const leaderboard = require('../leaderboard');
const items = require('./items');
const { asyncRoute } = require('../../core/http/routeHelpers');

function registerShopRoutes(api, { users, onUserItemsChanged }) {
  if (typeof onUserItemsChanged !== 'function') {
    throw new Error('registerShopRoutes: onUserItemsChanged wajib dikirim bootstrap/routes.js');
  }
  const { requireUser, requireAdmin, withKing } = users;

  // Katalog toko dibaca dari database (shop_items)
  api.get('/shop/items', asyncRoute(async (req, res) => {
    const catalog = await repo.queryShopItems();
    res.json({ success: true, items: catalog });
  }));

  api.post('/shop/buy', asyncRoute(async (req, res) => {
    const user = requireUser(req, res, 'Silakan login terlebih dahulu untuk berbelanja.');
    if (!user) return;

    const itemId = req.body?.itemId || req.body?.itemType;
    if (!itemId) return res.status(400).json({ success: false, error: 'ID item toko wajib disertakan.' });

    // Harga dan validasi item diproses langsung di database
    const result = await repo.purchaseItem({ userId: user.id, itemId });
    if (result.error) return res.status(result.status || 400).json({ success: false, error: result.error });

    // Sinkronkan stok jika user sedang berada di room aktif
    onUserItemsChanged(user.id);

    res.json({
      success: true,
      message: `Berhasil membeli ${result.item.name}!`,
      item: result.item,
      user: withKing(result.user)
    });
  }));

  // ==========================================
  // ADMIN: KOREKSI STOK ITEM & COINS PEMAIN
  // Ubah lewat endpoint ini, bukan langsung di database: server menyimpan stok & Coins di cache,
  // jadi perubahan langsung di database baru terbaca setelah server restart.
  // ==========================================

  const findTargetUser = (req, res) => {
    const target = users.findUserByUsername(String(req.params.username || '').replace(/^@/, ''));
    if (!target) res.status(404).json({ success: false, error: 'Pemain tidak ditemukan.' });
    return target;
  };
  const itemsAndCoins = target => ({
    username: target.username,
    coins: users.sanitizeUser(target).points ?? 0,
    items: repo.getUserItems(target.id)
  });

  api.get('/admin/users/:username/items', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const target = findTargetUser(req, res);
    if (!target) return;
    res.json({ success: true, ...itemsAndCoins(target) });
  });

  // Body: { items?: { [itemId]: jumlah }, coins?: jumlah }. Nilai = jumlah akhir (bukan tambahan);
  // jumlah 0 menghapus item. Room yang sedang berjalan langsung memakai stok baru.
  api.patch('/admin/users/:username/items', asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const target = findTargetUser(req, res);
    if (!target) return;

    const isCount = v => Number.isInteger(v) && v >= 0 && v <= 100000;
    const body = req.body || {};
    const quantities = body.items && typeof body.items === 'object' ? body.items : {};
    for (const [itemId, qty] of Object.entries(quantities)) {
      if (!items.get(itemId)) return res.status(400).json({ success: false, error: `Item ${itemId} tidak dikenal.` });
      if (!isCount(qty)) return res.status(400).json({ success: false, error: `Jumlah ${itemId} harus bilangan bulat >= 0.` });
    }
    if (body.coins !== undefined && !isCount(body.coins)) {
      return res.status(400).json({ success: false, error: 'Coins harus bilangan bulat >= 0.' });
    }
    if (!Object.keys(quantities).length && body.coins === undefined) {
      return res.status(400).json({ success: false, error: 'Isi items dan/atau coins.' });
    }

    if (Object.keys(quantities).length) {
      await repo.setUserItemQuantities(target.id, quantities);
      onUserItemsChanged(target.id);
    }
    if (body.coins !== undefined) await leaderboard.setUserPoints(target.id, body.coins);

    console.log(`[admin] ${admin.username} mengubah @${target.username}: ${JSON.stringify({ items: quantities, coins: body.coins })}`);
    res.json({ success: true, ...itemsAndCoins(target) });
  }));
}

module.exports = { registerShopRoutes };
