// Repository toko: katalog shop_items, stok user_items, pembelian item, batas bulanan, dan konsumsi.
// Tabel shop_items, user_items, dan item_purchase_monthly dimiliki modul ini. Poin dipotong lewat
// modules/leaderboard di dalam transaksi yang sama. Data user disuntik sekali lewat bindUsers.
'use strict';

const { runPg, runPgTransaction, persistLocalFallback, getPool } = require('../../core/db');
const { monthWib } = require('../../core/lib/wib');
const leaderboard = require('../leaderboard');
const appConfig = require('../../core/config');

// Batas pembelian item toko per pemain, per item, per bulan (WIB) agar unsur pay-to-win terkendali.
// Skin kosmetik tidak termasuk (dibeli lewat jalur ekonomi terpisah).
const MONTHLY_ITEM_PURCHASE_LIMIT = appConfig.shop.monthlyItemPurchaseLimit;
// Dimatikan lewat MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED=false: pembelian tetap dicatat, hanya tidak dibatasi.
const MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED = appConfig.shop.monthlyItemPurchaseLimitEnabled;

// Pesan untuk pemain bila penulisan pembelian ke database gagal (pesan asli hanya masuk log server)
const PURCHASE_FAILED_MESSAGE = 'Pembelian gagal diproses, coba lagi sebentar lagi.';

const DEFAULT_SHOP_ITEMS = [
  {
    id: 'blackholeShield',
    name: 'Blackhole Shield',
    price: 50,
    game: 'ludo',
    icon: '🛡️',
    description: 'Melindungi bidakmu dari sedotan Black Hole. Saat bidakmu mendarat di petak Black Hole, perisai otomatis aktif sehingga bidakmu tidak kembali ke markas.',
    kind: 'passive',
    badge: 'Perisai Pasif Otomatis',
    badgeColor: '#3b82f6',
    highlight: 'Otomatis aktif saat terkena Black Hole',
    target: null,
    sound: 'chime',
    protects: ['blackHole'],
    sortOrder: 1,
    isActive: true
  },
  {
    id: 'universalShield',
    name: 'Universal Shield',
    price: 100,
    game: 'ludo',
    icon: '🔰',
    description: 'Menahan Force Return dari lawan dan sedotan Black Hole. Saat bidakmu jadi target Force Return atau mendarat di Black Hole, muncul pilihan untuk memakai perisai ini atau menyimpannya.',
    kind: 'reactive',
    badge: 'Perisai Pilihan',
    badgeColor: '#7c3aed',
    highlight: 'Menahan Force Return & Black Hole, kamu yang memilih',
    target: null,
    sound: 'chime',
    protects: ['forceReturn', 'blackHole'],
    sortOrder: 2,
    isActive: true
  },
  {
    id: 'forceReturn',
    name: 'Force Return',
    price: 100,
    game: 'ludo',
    icon: '⚡',
    description: 'Pulangkan 1 bidak lawan di lintasan langsung ke markas. Dipakai di giliranmu sebelum melempar dadu, dan hanya jika minimal 1 bidakmu sudah keluar dari markas. Lawan yang punya Universal Shield bisa memilih menahannya.',
    kind: 'active',
    badge: 'Eliminasi Instan',
    badgeColor: '#f59e0b',
    highlight: 'Dipakai di giliranmu sebelum melempar dadu',
    target: 'opponentPawn',
    sound: 'thunder',
    protects: [],
    sortOrder: 3,
    isActive: true
  },
  {
    id: 'quizHint',
    name: 'Hints Jawaban',
    price: 25,
    game: 'quiz',
    icon: '💡',
    description: 'Bantuan pintar saat ragu menjawab soal di Monster Quiz Battle! Menghilangkan 2 pilihan jawaban yang salah (50:50) pada ronde yang sedang berlangsung sehingga peluang benar meningkat tajam. Maksimal 1 Hint per ronde.',
    kind: 'active',
    badge: 'Monster Quiz',
    badgeColor: '#3b82f6',
    highlight: 'Eliminasi 2 opsi jawaban salah (50:50) saat duel Monster Quiz Battle',
    target: null,
    sound: 'chime',
    protects: [],
    sortOrder: 4,
    isActive: true
  },
  {
    id: 'chessHint',
    name: 'Hint Langkah',
    price: 100,
    game: 'chess',
    icon: '💡',
    description: 'Bingung harus jalan apa? Server menganalisis posisi papan saat giliranmu dan menyorot langkah terbaik yang direkomendasikan. Satu item untuk satu rekomendasi.',
    kind: 'active',
    badge: 'Chess Master',
    badgeColor: '#7c3aed',
    highlight: 'Rekomendasi langkah terbaik untuk posisi saat ini di Chess Master',
    target: null,
    sound: 'chime',
    protects: [],
    sortOrder: 5,
    isActive: true
  }
];

const shopItems = new Map();    // id -> shop item record dari database
const userItems = new Map();    // userId -> { [itemId]: quantity }
const itemPurchases = new Map(); // `${userId}|${itemId}` -> { period: 'YYYY-MM', count } (pembelian bulan berjalan)
const purchaseLocks = new Map();

let userLookup = null;

// Dipanggil sekali oleh bootstrap/state.js saat penyusunan
function bindUsers(deps) {
  userLookup = deps;
}

function users() {
  if (!userLookup) throw new Error('modules/shop: bindUsers belum dipanggil (muat bootstrap/state.js lebih dulu)');
  return userLookup;
}

function getUserItems(userId) {
  return { ...(userItems.get(userId) || {}) };
}

function setItemInState(userId, itemId, quantity) {
  const qty = Number(quantity || 0);
  if (!userItems.has(userId)) userItems.set(userId, {});
  const items = userItems.get(userId);
  if (qty > 0) items[itemId] = qty;
  else delete items[itemId];
}

// Jumlah pembelian item di bulan berjalan; data bulan lalu otomatis dianggap 0
function getMonthlyPurchaseCount(userId, itemId, now = Date.now()) {
  const rec = itemPurchases.get(`${userId}|${itemId}`);
  return rec && rec.period === monthWib(now) ? rec.count : 0;
}

function getMonthlyPurchases(userId, now = Date.now()) {
  const period = monthWib(now);
  const out = {};
  for (const [key, rec] of itemPurchases) {
    if (rec.period !== period) continue;
    const [uid, itemId] = key.split('|');
    if (uid === userId) out[itemId] = rec.count;
  }
  return out;
}

function parseShopRow(r) {
  let protects = r.protects;
  if (typeof protects === 'string') {
    try { protects = JSON.parse(protects); } catch { protects = []; }
  }
  return {
    id: r.id,
    name: r.name,
    price: Number(r.price),
    game: r.game,
    icon: r.icon,
    description: r.description,
    kind: r.kind,
    badge: r.badge,
    badgeColor: r.badge_color,
    highlight: r.highlight,
    target: r.target,
    sound: r.sound,
    protects: Array.isArray(protects) ? protects : [],
    sortOrder: Number(r.sort_order),
    isActive: Boolean(r.is_active)
  };
}

async function queryShopItems() {
  const activePool = getPool();
  if (activePool) {
    try {
      const res = await activePool.query('SELECT * FROM shop_items WHERE is_active = TRUE ORDER BY sort_order ASC, name ASC');
      if (res.rows && res.rows.length > 0) {
        return res.rows.map(parseShopRow);
      }
    } catch (err) {
      console.warn('[PG QUERY SHOP ITEMS]', err.message);
    }
  }
  return Array.from(shopItems.values()).filter(i => i.isActive);
}

async function getShopItemById(id) {
  if (!id) return null;
  const activePool = getPool();
  if (activePool) {
    try {
      const res = await activePool.query('SELECT * FROM shop_items WHERE id = $1 AND is_active = TRUE', [id]);
      if (res.rows && res.rows.length > 0) {
        return parseShopRow(res.rows[0]);
      }
    } catch {}
  }
  const item = shopItems.get(id);
  return item && item.isActive ? item : null;
}

function withPurchaseLock(userId, fn) {
  const prev = purchaseLocks.get(userId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.catch(() => {});
  purchaseLocks.set(userId, tail);
  tail.finally(() => {
    if (purchaseLocks.get(userId) === tail) {
      purchaseLocks.delete(userId);
    }
  });
  return next;
}

// Beli item toko: harga item diverifikasi langsung dari database dengan per-user lock untuk mencegah race condition
function purchaseItem({ userId, itemId }) {
  return withPurchaseLock(userId, async () => {
    const deps = users();
    const user = deps.findUserById(userId);
    if (!user) return { error: 'Pengguna tidak ditemukan.' };

    const item = await getShopItemById(itemId);
    if (!item || !item.isActive) {
      return { error: 'Item toko tidak valid atau sudah tidak dijual.' };
    }

    const price = Number(item.price);
    if (!Number.isFinite(price) || price <= 0) {
      return { error: 'Harga item toko tidak valid.' };
    }

    const limitMsg = `Batas pembelian ${item.name} bulan ini sudah tercapai (${MONTHLY_ITEM_PURCHASE_LIMIT}x per bulan). Coba lagi bulan depan.`;
    const now = Date.now();
    const period = monthWib(now);
    if (MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED && getMonthlyPurchaseCount(user.id, itemId, now) >= MONTHLY_ITEM_PURCHASE_LIMIT) {
      return { error: limitMsg, limitReached: true };
    }

    const entry = leaderboard.ensureLeaderboardEntry(user);
    if (entry.points < price) {
      return { error: `Poin tidak mencukupi. Diperlukan ${price} poin, kamu memiliki ${entry.points} poin.` };
    }

    let pgPointsAfter = null;
    let pgQtyAfter = null;
    let pgMonthlyAfter = null;
    if (getPool()) {
      let txErr = null;
      try {
        await runPgTransaction(async client => {
          // Kuota bulanan dinaikkan lebih dulu dengan syarat masih di bawah batas (atomik),
          // jadi pembelian paralel tidak bisa menembus batas. Gagal = seluruh transaksi dibatalkan.
          const quotaRes = await client.query(
            `INSERT INTO item_purchase_monthly (user_id, item_id, period, count, updated_at)
             VALUES ($1, $2, $3, 1, $5)
             ON CONFLICT (user_id, item_id, period) DO UPDATE
               SET count = item_purchase_monthly.count + 1, updated_at = EXCLUDED.updated_at
               WHERE NOT $6::boolean OR item_purchase_monthly.count < $4
             RETURNING count`,
            [user.id, itemId, period, MONTHLY_ITEM_PURCHASE_LIMIT, now, MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED]
          );
          if (quotaRes.rowCount === 0) {
            const limitErr = new Error(limitMsg);
            limitErr.limitReached = true;
            throw limitErr;
          }
          pgMonthlyAfter = Number(quotaRes.rows[0].count);
          await leaderboard.ensureGlobalLeaderboardRow(client, user);
          const updateRes = await leaderboard.spendPointsTx(client, user.id, price);
          if (updateRes.rowCount === 0) {
            // Saldo berubah sejak dicek di memori: ini kesalahan bisnis yang aman ditampilkan ke pemain
            const balanceErr = new Error('Poin tidak mencukupi saat proses transaksi database.');
            balanceErr.status = 400;
            throw balanceErr;
          }
          pgPointsAfter = Number(updateRes.rows[0].points);
          const itemRes = await client.query(
            `INSERT INTO user_items (user_id, item_id, quantity) VALUES ($1, $2, 1)
             ON CONFLICT (user_id, item_id) DO UPDATE SET quantity = user_items.quantity + 1
             RETURNING quantity`,
            [user.id, itemId]
          );
          pgQtyAfter = Number(itemRes.rows[0]?.quantity);
        });
      } catch (err) {
        txErr = err;
      }
      if (txErr) {
        if (txErr.limitReached) {
          // Database lebih tahu (mis. pembelian dari instance lain): samakan cache dengan batas
          itemPurchases.set(`${user.id}|${itemId}`, { period, count: MONTHLY_ITEM_PURCHASE_LIMIT });
          return { error: limitMsg, limitReached: true };
        }
        if (txErr.status === 400) return { error: txErr.message, status: 400 };
        // Pesan asli PostgreSQL hanya untuk log; pemain menerima pesan umum dengan status 500.
        console.error('[SHOP PURCHASE DB]', txErr.message);
        return { error: PURCHASE_FAILED_MESSAGE, status: 500 };
      }
    }

    itemPurchases.set(`${user.id}|${itemId}`, {
      period,
      count: pgMonthlyAfter !== null ? pgMonthlyAfter : getMonthlyPurchaseCount(user.id, itemId, now) + 1
    });
    entry.points = pgPointsAfter !== null ? pgPointsAfter : entry.points - price;
    const currentQty = getUserItems(user.id)[itemId] || 0;
    setItemInState(user.id, itemId, pgQtyAfter !== null ? pgQtyAfter : currentQty + 1);
    persistLocalFallback();

    return { success: true, item, user: deps.sanitizeUser(deps.findUserById(user.id)) };
  });
}

// Kurangi 1 stok item pemain. Write-through: database dulu (UPDATE dengan syarat quantity > 0), memori
// berubah hanya setelah berhasil. Return false bila stok habis atau tulisan database gagal (error dicatat),
// sehingga item tidak dipakai. Kuantitas di memori dicocokkan dengan nilai yang dikembalikan database.
async function consumeUserItem({ userId, itemId }) {
  if (!userId || typeof itemId !== 'string') return false;
  const currentQty = getUserItems(userId)[itemId] || 0;
  if (currentQty <= 0) return false;

  let nextQty = currentQty - 1;
  if (getPool()) {
    try {
      const res = await runPg(
        'UPDATE user_items SET quantity = quantity - 1 WHERE user_id = $1 AND item_id = $2 AND quantity > 0 RETURNING quantity',
        [userId, itemId]
      );
      if (!res || res.rowCount === 0) return false;
      nextQty = Number(res.rows[0].quantity);
    } catch (err) {
      console.error('[SHOP CONSUME ITEM]', err.message);
      return false;
    }
  }

  setItemInState(userId, itemId, nextQty);
  persistLocalFallback();
  return true;
}

// Admin: atur stok item pemain ke jumlah tertentu ({ [itemId]: jumlah }), cache & database sekaligus.
// Dipakai untuk koreksi (mis. menghapus item hasil kecurangan) tanpa perlu restart server.
async function setUserItemQuantities(userId, quantities) {
  // Write-through: database dulu, cache berubah setelah berhasil.
  await runPgTransaction(async client => {
    for (const [itemId, qty] of Object.entries(quantities)) {
      if (qty > 0) {
        await client.query(
          `INSERT INTO user_items (user_id, item_id, quantity) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, item_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
          [userId, itemId, qty]
        );
      } else {
        await client.query('DELETE FROM user_items WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
      }
    }
  });
  for (const [itemId, qty] of Object.entries(quantities)) setItemInState(userId, itemId, qty);
  persistLocalFallback();
  return getUserItems(userId);
}

// Dipakai saat pengguna dihapus admin: buang stok dan riwayat pembelian dari memori
function forgetUser(userId) {
  userItems.delete(userId);
  const purchasePrefix = `${userId}|`;
  for (const key of itemPurchases.keys()) {
    if (key.startsWith(purchasePrefix)) itemPurchases.delete(key);
  }
}

const stateSlice = {
  name: 'shop',
  seed: () => {
    for (const it of DEFAULT_SHOP_ITEMS) {
      shopItems.set(it.id, { ...it });
    }
  },
  dump: () => ({
    userItems: Object.fromEntries(userItems.entries()),
    itemPurchases: Array.from(itemPurchases.entries())
  }),
  load: dump => {
    for (const [uid, items] of Object.entries(dump.userItems || {})) {
      for (const [itemId, qty] of Object.entries(items || {})) setItemInState(uid, itemId, qty);
    }
    for (const [key, rec] of dump.itemPurchases || []) itemPurchases.set(key, rec);
  },
  fetch: activePool => Promise.all([
    activePool
      .query('SELECT user_id, item_id, period, count FROM item_purchase_monthly WHERE period = $1', [monthWib()])
      .catch(() => ({ rows: [] })),
    activePool.query('SELECT user_id, item_id, quantity FROM user_items WHERE quantity > 0'),
    activePool
      .query('SELECT * FROM shop_items WHERE is_active = TRUE ORDER BY sort_order ASC, name ASC')
      .catch(() => ({ rows: [] }))
  ]),
  apply: ([purchasesRes, itemsRes, catalogRes]) => {
    itemPurchases.clear();
    userItems.clear();
    for (const r of purchasesRes.rows) {
      itemPurchases.set(`${r.user_id}|${r.item_id}`, { period: r.period, count: Number(r.count) });
    }
    for (const r of itemsRes.rows) setItemInState(r.user_id, r.item_id, Number(r.quantity));
    try {
      if (catalogRes.rows && catalogRes.rows.length > 0) {
        shopItems.clear();
        for (const r of catalogRes.rows) {
          shopItems.set(r.id, parseShopRow(r));
        }
      }
    } catch (err) {
      console.warn('[PG HYDRATE SHOP/DIAMONDS]', err.message);
    }
  }
};

module.exports = {
  MONTHLY_ITEM_PURCHASE_LIMIT,
  MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED,
  bindUsers,
  stateSlice,
  getUserItems,
  setItemInState,
  getMonthlyPurchases,
  queryShopItems,
  getShopItemById,
  purchaseItem,
  consumeUserItem,
  setUserItemQuantities,
  forgetUser
};
