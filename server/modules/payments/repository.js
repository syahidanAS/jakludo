// Repository pembayaran: paket Coins (diamond_packages) dan order top-up (topup_orders).
// Tabel topup_orders dan diamond_packages dimiliki modul ini. Coins dikreditkan lewat modules/leaderboard.
// Data user (findUserById, sanitizeUser) disuntik sekali lewat bindUsers oleh bootstrap/state.js.
'use strict';

const { execPg, runPgTransaction, persistLocalFallback, getPool } = require('../../core/db');
const leaderboard = require('../leaderboard');

const DEFAULT_DIAMOND_PACKAGES = [
  {
    id: 'diamond_50',
    name: '50 Coins',
    diamonds: 50,
    coins: 50,
    price: 5000,
    formattedPrice: 'Rp 5.000',
    description: 'Paket pemula untuk mencoba item & avatar baru.',
    subtitle: 'Paket pemula',
    badge: null,
    icon: 'coin',
    sortOrder: 1,
    isActive: true
  },
  {
    id: 'diamond_120',
    name: '120 Coins',
    diamonds: 120,
    coins: 120,
    price: 10000,
    formattedPrice: 'Rp 10.000',
    description: 'Paket hemat paling diminati pemain!',
    subtitle: 'Paket hemat',
    badge: 'Populer',
    icon: 'coin',
    sortOrder: 2,
    isActive: true
  },
  {
    id: 'diamond_260',
    name: '260 Coins',
    diamonds: 260,
    coins: 260,
    price: 20000,
    formattedPrice: 'Rp 20.000',
    description: 'Cukup untuk beli dice, emote, dan skin spesial.',
    subtitle: 'Paket reguler',
    badge: null,
    icon: 'coin',
    sortOrder: 3,
    isActive: true
  },
  {
    id: 'diamond_700',
    name: '700 Coins',
    diamonds: 700,
    coins: 700,
    price: 50000,
    formattedPrice: 'Rp 50.000',
    description: 'Dapatkan 600 + Bonus 100 Coins.',
    subtitle: 'Paket premium',
    badge: 'Bonus 100',
    icon: 'coin',
    sortOrder: 4,
    isActive: true
  },
  {
    id: 'diamond_1500',
    name: '1.500 Coins',
    diamonds: 1500,
    coins: 1500,
    price: 100000,
    formattedPrice: 'Rp 100.000',
    description: 'Dapatkan 1.250 + Bonus 250 Coins.',
    subtitle: 'Paket besar',
    badge: 'Bonus 250',
    icon: 'coin',
    sortOrder: 5,
    isActive: true
  },
  {
    id: 'diamond_3250',
    name: '3.250 Coins',
    diamonds: 3250,
    coins: 3250,
    price: 200000,
    formattedPrice: 'Rp 200.000',
    description: 'Paket Sultan! Dapatkan 2.500 + Bonus 750 Coins.',
    subtitle: 'Paket sultan',
    badge: 'Bonus 750',
    icon: 'crown',
    sortOrder: 6,
    isActive: true
  }
];

const diamondPackages = new Map(); // id -> diamond package record dari database
const topupOrders = new Map();     // orderId -> { orderId, userId, packageId, diamonds, grossAmount, status, snapToken, paymentType, createdAt, updatedAt }

let userLookup = null;

// Dipanggil sekali oleh bootstrap/state.js saat penyusunan
function bindUsers(deps) {
  userLookup = deps;
}

function users() {
  if (!userLookup) throw new Error('modules/payments: bindUsers belum dipanggil (muat bootstrap/state.js lebih dulu)');
  return userLookup;
}

function parseOrderRow(r) {
  let details = r.payment_details;
  if (typeof details === 'string') {
    try { details = JSON.parse(details); } catch {}
  }
  return {
    orderId: r.order_id,
    userId: r.user_id,
    packageId: r.package_id,
    diamonds: Number(r.diamonds),
    grossAmount: Number(r.gross_amount),
    status: r.status,
    snapToken: r.snap_token,
    paymentType: r.payment_type,
    paymentDetails: details || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function parsePackageRow(r) {
  return {
    id: r.id,
    name: r.name,
    diamonds: Number(r.diamonds),
    coins: Number(r.diamonds),
    price: Number(r.price),
    formattedPrice: r.formatted_price,
    description: r.description,
    subtitle: r.subtitle,
    badge: r.badge,
    icon: r.icon,
    sortOrder: Number(r.sort_order),
    isActive: Boolean(r.is_active)
  };
}

async function queryDiamondPackages() {
  const activePool = getPool();
  if (activePool) {
    try {
      const res = await activePool.query('SELECT * FROM diamond_packages WHERE is_active = TRUE ORDER BY sort_order ASC, price ASC');
      if (res.rows && res.rows.length > 0) {
        return res.rows.map(parsePackageRow);
      }
    } catch (err) {
      console.warn('[PG QUERY PACKAGES]', err.message);
    }
  }
  return Array.from(diamondPackages.values()).filter(p => p.isActive);
}

async function getDiamondPackageById(id) {
  if (!id) return null;
  const activePool = getPool();
  if (activePool) {
    try {
      const res = await activePool.query('SELECT * FROM diamond_packages WHERE id = $1 AND is_active = TRUE', [id]);
      if (res.rows && res.rows.length > 0) {
        return parsePackageRow(res.rows[0]);
      }
    } catch {}
  }
  const pkg = diamondPackages.get(id);
  return pkg && pkg.isActive ? pkg : null;
}

async function createTopupOrder({ orderId, userId, packageId, diamonds = null, grossAmount = null, snapToken = null, paymentType = null, paymentDetails = null }) {
  // Ambil paket diamond langsung dari database untuk validasi jumlah diamond & harga resmi
  const pkg = await getDiamondPackageById(packageId);
  const finalDiamonds = pkg ? pkg.diamonds : Number(diamonds || 0);
  const finalGrossAmount = pkg ? pkg.price : Number(grossAmount || 0);

  const now = new Date().toISOString();
  const order = {
    orderId,
    userId,
    packageId,
    diamonds: finalDiamonds,
    grossAmount: finalGrossAmount,
    status: 'pending',
    snapToken,
    paymentType,
    paymentDetails: paymentDetails || null,
    createdAt: now,
    updatedAt: now
  };
  topupOrders.set(orderId, order);
  persistLocalFallback();

  if (getPool()) {
    const detailsJson = paymentDetails ? JSON.stringify(paymentDetails) : null;
    await execPg(
      `INSERT INTO topup_orders (order_id, user_id, package_id, diamonds, gross_amount, status, snap_token, payment_type, payment_details, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (order_id) DO UPDATE SET
         status = EXCLUDED.status,
         snap_token = EXCLUDED.snap_token,
         payment_type = EXCLUDED.payment_type,
         payment_details = EXCLUDED.payment_details,
         updated_at = EXCLUDED.updated_at`,
      [orderId, userId, packageId, finalDiamonds, finalGrossAmount, 'pending', snapToken, paymentType, detailsJson, now, now]
    );
  }
  return order;
}

async function getTopupOrder(orderId) {
  if (!orderId) return null;
  let order = topupOrders.get(orderId);
  if (order) return order;
  const activePool = getPool();
  if (activePool) {
    try {
      const res = await activePool.query('SELECT * FROM topup_orders WHERE order_id = $1', [orderId]);
      if (res.rows && res.rows.length > 0) {
        order = parseOrderRow(res.rows[0]);
        topupOrders.set(orderId, order);
        return order;
      }
    } catch {}
  }
  return null;
}

async function completeTopupOrder(orderId, paymentType = 'duitku') {
  const deps = users();
  const order = await getTopupOrder(orderId);
  if (!order) return { error: 'Order tidak ditemukan' };

  const now = new Date().toISOString();
  const chosenPayment = paymentType || order.paymentType || 'duitku';
  const coins = Math.floor(Number(order.diamonds) || 0);

  // Atomic update di database PostgreSQL untuk mencegah race condition (double credit).
  // Status order dan penambahan Coins ditulis dalam satu transaksi: keduanya berhasil atau dibatalkan bersama,
  // jadi order tidak pernah tercatat sukses tanpa Coins-nya (dan bisa diulang bila gagal).
  const activePool = getPool();
  if (activePool) {
    let alreadyCompleted = false;
    try {
      await runPgTransaction(async client => {
        const res = await client.query(
          `UPDATE topup_orders
           SET status = 'success', payment_type = $1, updated_at = $2
           WHERE order_id = $3 AND status != 'success'
           RETURNING *`,
          [chosenPayment, now, orderId]
        );
        if (res.rowCount === 0) {
          // Order sudah diselesaikan sebelumnya oleh request lain (idempotent)
          alreadyCompleted = true;
          return;
        }
        const user = deps.findUserById(order.userId);
        if (user && coins > 0) {
          await leaderboard.ensureGlobalLeaderboardRow(client, user);
          await leaderboard.addPointsTx(client, order.userId, coins);
        }
      });
    } catch (err) {
      console.error('[DB COMPLETE ORDER ERROR]', err.message);
      return { error: 'Gagal menyelesaikan order di database.' };
    }
    if (alreadyCompleted) {
      const existing = await getTopupOrder(orderId);
      const user = deps.findUserById(existing ? existing.userId : order.userId);
      return { success: true, alreadyCompleted: true, order: existing || order, user: deps.sanitizeUser(user) };
    }
  } else {
    if (order.status === 'success') {
      const user = deps.findUserById(order.userId);
      return { success: true, alreadyCompleted: true, order, user: deps.sanitizeUser(user) };
    }
  }

  // Database sudah berhasil (atau mode lokal): memori ikut berubah.
  order.status = 'success';
  order.paymentType = chosenPayment;
  order.updatedAt = now;
  topupOrders.set(orderId, order);
  persistLocalFallback();
  if (coins > 0) leaderboard.adjustUserPointsInState(order.userId, coins);

  return {
    success: true,
    order,
    diamondsAwarded: order.diamonds,
    coinsAwarded: order.diamonds,
    user: deps.sanitizeUser(deps.findUserById(order.userId))
  };
}

function listUserTopupOrders(userId, limit = 30) {
  if (!userId) return [];
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
  return Array.from(topupOrders.values())
    .filter(o => o.userId === userId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, safeLimit)
    .map(o => {
      const details = o.paymentDetails && typeof o.paymentDetails === 'object' ? o.paymentDetails : {};
      return {
        orderId: o.orderId,
        id: o.orderId,
        userId: o.userId,
        packageId: o.packageId,
        packageName: `${Number(o.diamonds || 0).toLocaleString('id-ID')} Coins`,
        coins: Number(o.diamonds || 0),
        diamonds: Number(o.diamonds || 0),
        grossAmount: Number(o.grossAmount || 0),
        amountIdr: Number(o.grossAmount || 0),
        status: o.status || 'pending',
        reference: o.snapToken || details.reference || null,
        paymentMethod: o.paymentType || details.paymentMethod || null,
        paymentMethodName: details.paymentMethodName || null,
        paymentCategory: details.paymentCategory || null,
        bank: details.bank || null,
        vaNumber: details.vaNumber || null,
        qrString: details.qrString || null,
        qrCodeUrl: details.qrCodeUrl || null,
        paymentUrl: details.paymentUrl || null,
        gateway: details.gateway || null,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt
      };
    });
}

async function cancelTopupOrder(orderId, userId) {
  if (!orderId) return { error: 'Order ID wajib diisi.', status: 400 };
  const order = await getTopupOrder(orderId);
  if (!order) return { error: 'Order topup tidak ditemukan.', status: 404 };
  if (order.userId !== userId) return { error: 'Tidak diizinkan membatalkan order pengguna lain.', status: 403 };
  if (order.status === 'success') return { error: 'Order yang sudah dibayar tidak dapat dibatalkan.', status: 400 };

  if (order.status === 'pending') {
    const now = new Date().toISOString();
    const activePool = getPool();
    if (activePool) {
      await activePool.query(
        "UPDATE topup_orders SET status = 'cancelled', updated_at = $1 WHERE order_id = $2 AND status = 'pending'",
        [now, orderId]
      );
    }
    order.status = 'cancelled';
    order.updatedAt = now;
    topupOrders.set(orderId, order);
    persistLocalFallback();
  }
  return { success: true, order };
}

function formatTopupOrderRecord(o) {
  const details = o.paymentDetails && typeof o.paymentDetails === 'object' ? o.paymentDetails : {};
  const u = users().findUserById(o.userId);
  return {
    orderId: o.orderId,
    id: o.orderId,
    userId: o.userId,
    username: u?.username || o.userId,
    playerName: u?.name || u?.username || o.userId,
    packageId: o.packageId,
    packageName: `${Number(o.diamonds || 0).toLocaleString('id-ID')} Coins`,
    coins: Number(o.diamonds || 0),
    diamonds: Number(o.diamonds || 0),
    grossAmount: Number(o.grossAmount || 0),
    amountIdr: Number(o.grossAmount || 0),
    status: o.status || 'pending',
    reference: o.snapToken || details.reference || null,
    paymentMethod: o.paymentType || details.paymentMethod || null,
    paymentMethodName: details.paymentMethodName || null,
    paymentCategory: details.paymentCategory || null,
    bank: details.bank || null,
    vaNumber: details.vaNumber || null,
    qrString: details.qrString || null,
    qrCodeUrl: details.qrCodeUrl || null,
    paymentUrl: details.paymentUrl || null,
    gateway: details.gateway || null,
    failureReason: details.cancelReason || details.failureReason || null,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt
  };
}

function listAllTopupOrders() {
  return Array.from(topupOrders.values())
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(formatTopupOrderRecord);
}

async function adminCancelTopupOrder(orderId, reason = '') {
  if (!orderId) return { error: 'Order ID wajib diisi.', status: 400 };
  const order = await getTopupOrder(orderId);
  if (!order) return { error: 'Order topup tidak ditemukan.', status: 404 };
  if (order.status === 'success') return { error: 'Order yang sudah dibayar tidak dapat dibatalkan.', status: 400 };

  if (order.status === 'pending') {
    const now = new Date().toISOString();
    const nextDetails = {
      ...(order.paymentDetails && typeof order.paymentDetails === 'object' ? order.paymentDetails : {}),
      cancelReason: String(reason || 'Dibatalkan oleh admin.').trim()
    };
    const activePool = getPool();
    if (activePool) {
      await activePool.query(
        "UPDATE topup_orders SET status = 'cancelled', payment_details = $1, updated_at = $2 WHERE order_id = $3 AND status = 'pending'",
        [JSON.stringify(nextDetails), now, orderId]
      );
    }
    order.status = 'cancelled';
    order.paymentDetails = nextDetails;
    order.updatedAt = now;
    topupOrders.set(orderId, order);
    persistLocalFallback();
  }
  return { success: true, order: formatTopupOrderRecord(order) };
}

// Dipakai saat pengguna dihapus admin: buang order top-up dari memori
function forgetUser(userId) {
  for (const [orderId, ord] of topupOrders.entries()) {
    if (ord.userId === userId) topupOrders.delete(orderId);
  }
}

const stateSlice = {
  name: 'payments',
  seed: () => {
    for (const pkg of DEFAULT_DIAMOND_PACKAGES) {
      diamondPackages.set(pkg.id, { ...pkg });
    }
  },
  fetch: activePool => Promise.all([
    activePool
      .query('SELECT * FROM topup_orders ORDER BY created_at DESC LIMIT 500')
      .catch(() => ({ rows: [] })),
    activePool
      .query('SELECT * FROM diamond_packages WHERE is_active = TRUE ORDER BY sort_order ASC, price ASC')
      .catch(() => ({ rows: [] }))
  ]),
  apply: ([ordersRes, packagesRes]) => {
    topupOrders.clear();
    for (const r of ordersRes.rows) {
      topupOrders.set(r.order_id, parseOrderRow(r));
    }
    try {
      if (packagesRes.rows && packagesRes.rows.length > 0) {
        diamondPackages.clear();
        for (const r of packagesRes.rows) {
          diamondPackages.set(r.id, parsePackageRow(r));
        }
      }
    } catch (err) {
      console.warn('[PG HYDRATE SHOP/DIAMONDS]', err.message);
    }
  }
};

module.exports = {
  bindUsers,
  stateSlice,
  queryDiamondPackages,
  getDiamondPackageById,
  createTopupOrder,
  getTopupOrder,
  completeTopupOrder,
  listUserTopupOrders,
  cancelTopupOrder,
  listAllTopupOrders,
  adminCancelTopupOrder,
  forgetUser
};
