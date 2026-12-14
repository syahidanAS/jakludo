// Pembaca state untuk tes karakterisasi PostgreSQL (server/core/db/db.pg.test.js).
// loadApi() menyusun objek API gabungan dari modul pemilik. Nama lama dipertahankan supaya isi tes tidak
// berubah, tetapi setiap nama memanggil fungsi pemilik barunya (pemetaan lengkap ada di laporan Jalur A langkah 6).
// collectReads dipakai dua kali: di proses tes (sebelum "restart") dan di proses baru yang memuat
// ulang db.js dari PostgreSQL. Hasil keduanya harus identik. Jalankan langsung sebagai proses baru:
//   JAKLUDO_PG_READ_OUT=<file-output> node server/core/db/db.pg.reader.test.js   (ctx JSON lewat stdin)
'use strict';

const fs = require('fs');

// Kepemilikan dan skin terpasang user, dibaca dari memori (sudah termuat dari PostgreSQL saat start).
function skinsRead(skins, userId) {
  const inventory = skins.getUserSkinInventory(userId);
  return {
    equippedSkinId: inventory.equippedSkinId,
    owned: inventory.skins
      .map(s => ({ id: s.id, pricePaidDiamonds: s.pricePaidDiamonds, grantSource: s.grantSource, expiresAt: s.expiresAt }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  };
}

// Hanya nilai deterministik yang dibaca. Urutan daftar dinormalisasi agar tie di ranking tidak membuat flaky.
async function collectReads(db, economy, ctx, skins) {
  const users = {};
  for (const id of ctx.userIds) {
    const u = db.findUserById(id);
    users[id] = u
      ? {
          user: db.sanitizeUser(u),
          items: db.getUserItems(id),
          monthly: db.getMonthlyPurchases(id),
          referrals: db.getReferralInfo(id),
          sessions: db.countUserSessions(id),
          diamonds: economy.getDiamondBalanceSync(id),
          transactions: economy.listUserTransactions(id).length,
          orders: db.listUserTopupOrders(id),
          skins: skinsRead(skins, id)
        }
      : null;
  }

  // Kunci chat per user dibaca dari state (tanpa membuat kunci baru): harus sama sebelum dan sesudah restart
  const chatKeys = {};
  for (const id of ctx.userIds) {
    const key = db.getChatKeyRow(id);
    chatKeys[id] = key ? { keyVersion: key.keyVersion, mode: key.mode, publicKey: key.publicKey } : null;
  }

  const tokens = {};
  for (const token of ctx.tokens) {
    tokens[token.slice(0, 8)] = Boolean(db.getUserByToken(token));
  }

  const orders = {};
  for (const orderId of ctx.orderIds) {
    const o = await db.getTopupOrder(orderId);
    orders[orderId] = o ? { status: o.status, diamonds: o.diamonds, grossAmount: o.grossAmount, userId: o.userId } : null;
  }

  const byUserId = (a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
  const leaderboardMemory = db
    .getLeaderboard()
    .map(e => ({ userId: e.userId, wins: e.wins, points: e.points, matchesPlayed: e.matchesPlayed }))
    .sort(byUserId);
  const leaderboardDb = (await db.queryGlobalLeaderboard())
    .map(e => ({ userId: e.userId, wins: e.wins, points: e.points, matchesPlayed: e.matchesPlayed }))
    .sort(byUserId);

  const rooms = db
    .loadRooms()
    .map(r => ({ code: r.code, state: r.state }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

  return {
    engine: db.getStatus().engine,
    users,
    chatKeys,
    tokens,
    orders,
    leaderboardMemory,
    leaderboardDb,
    rooms,
    shopItems: (await db.queryShopItems()).map(i => ({ id: i.id, price: i.price, kind: i.kind, protects: i.protects })),
    diamondPackages: (await db.queryDiamondPackages()).map(p => ({ id: p.id, diamonds: p.diamonds, price: p.price }))
  };
}

// Objek API gabungan untuk tes PostgreSQL. Hanya dipakai tes ini; bukan fasad produksi.
function loadApi() {
  const bootstrap = require('../../bootstrap/state');
  const coreDb = require('./index');
  const rooms = require('../rooms/snapshot');
  const users = require('../../modules/users');
  const auth = require('../../modules/auth');
  const leaderboard = require('../../modules/leaderboard');
  const shop = require('../../modules/shop');
  const payments = require('../../modules/payments');
  bootstrap.initLocal();
  return {
    DATA_DIR: coreDb.DATA_DIR,
    DB_FILE: coreDb.DB_FILE,
    MONTHLY_ITEM_PURCHASE_LIMIT: shop.MONTHLY_ITEM_PURCHASE_LIMIT,
    REFERRAL_REWARD_COINS: users.REFERRAL_REWARD_COINS,
    adjustUserPoints: leaderboard.adjustUserPoints,
    adjustUserPointsInState: leaderboard.adjustUserPointsInState,
    adminCancelTopupOrder: payments.adminCancelTopupOrder,
    adminCreateUser: users.adminCreateUser,
    adminDeleteUser: users.adminDeleteUser,
    adminUpdateUser: users.adminUpdateUser,
    awardUserPoints: leaderboard.awardUserPoints,
    cancelTopupOrder: payments.cancelTopupOrder,
    checkIsLudoKing: leaderboard.checkIsLudoKing,
    claimReferral: users.claimReferral,
    close: coreDb.close,
    completeTopupOrder: payments.completeTopupOrder,
    consumeUserItem: shop.consumeUserItem,
    countUserSessions: auth.countUserSessions,
    createTopupOrder: payments.createTopupOrder,
    deductUserPoints: leaderboard.deductUserPoints,
    deleteRoom: rooms.deleteRoom,
    deleteSession: auth.deleteSession,
    ensureGlobalLeaderboardRow: leaderboard.ensureGlobalLeaderboardRow,
    execPg: coreDb.execPg,
    execPgTransaction: coreDb.execPgTransaction,
    runPgTransaction: coreDb.runPgTransaction,
    findUserByEmail: users.findUserByEmail,
    findUserByGoogleId: users.findUserByGoogleId,
    findUserById: users.findUserById,
    findUserByReferralCode: users.findUserByReferralCode,
    findUserByUsername: users.findUserByUsername,
    flush: coreDb.flush,
    getCoinPackageById: payments.getDiamondPackageById,
    getDiamondPackageById: payments.getDiamondPackageById,
    getLeaderboard: leaderboard.getLeaderboard,
    getMonthlyPurchases: shop.getMonthlyPurchases,
    getPool: coreDb.getPool,
    getReferralInfo: users.getReferralInfo,
    getShopItemById: shop.getShopItemById,
    getStatus: coreDb.getStatus,
    getTopupOrder: payments.getTopupOrder,
    getUserById: users.findUserById,
    getUserByToken: auth.getUserByToken,
    getUserByUsername: users.findUserByUsername,
    getUserItems: shop.getUserItems,
    getUserPoints: leaderboard.getUserPoints,
    hashPassword: auth.hashPassword,
    init: bootstrap.init,
    isEmailVerificationRequired: auth.isEmailVerificationRequired,
    isUserAdmin: users.isUserAdmin,
    issueNewEmailVerificationToken: auth.issueNewEmailVerificationToken,
    listAllTopupOrders: payments.listAllTopupOrders,
    listAllUsers: users.listAllUsers,
    listUserTopupOrders: payments.listUserTopupOrders,
    loadRooms: rooms.loadRooms,
    loginOrRegisterGoogleUser: auth.loginOrRegisterGoogleUser,
    loginUser: auth.loginUser,
    maskEmail: auth.maskEmail,
    pruneExpiredSessions: auth.pruneExpiredSessions,
    purchaseItem: shop.purchaseItem,
    queryCoinPackages: payments.queryDiamondPackages,
    queryDiamondPackages: payments.queryDiamondPackages,
    queryGlobalLeaderboard: leaderboard.queryGlobalLeaderboard,
    queryShopItems: shop.queryShopItems,
    rankPoints: leaderboard.rankPoints,
    recordMatchResult: leaderboard.recordMatchResult,
    registerUser: auth.registerUser,
    revokeUserSessions: auth.revokeUserSessions,
    sanitizeUser: users.sanitizeUser,
    saveRoom: rooms.saveRoom,
    setAdminPermissionsInState: users.setAdminPermissionsInState,
    setUserItemQuantities: shop.setUserItemQuantities,
    setUserPoints: leaderboard.setUserPoints,
    setUserRole: users.setUserRole,
    syncUserRoleInState: users.syncUserRoleInState,
    updateUserAvatar: users.updateUserAvatar,
    updateUserEmail: users.updateUserEmail,
    updateUserProfile: users.updateUserProfile,
    getChatKeyRow: userId => users.chatKeys.getRow(userId),
    validateEmail: users.validateEmail,
    validatePassword: auth.validatePassword,
    validateUsername: users.validateUsername,
    verifyPassword: auth.verifyPassword,
    verifyUserEmailByToken: auth.verifyUserEmailByToken
  };
}

module.exports = { collectReads, loadApi };

if (require.main === module && process.env.JAKLUDO_PG_READ_OUT) {
  const outFile = process.env.JAKLUDO_PG_READ_OUT;
  const ctx = JSON.parse(fs.readFileSync(0, 'utf8'));
  (async () => {
    const db = loadApi();
    const economy = require('../../modules/economy/store');
    const skins = require('../../modules/ludo/skins');
    await db.init({ env: { DATABASE_URL: process.env.JAKLUDO_TEST_DATABASE_URL } });
    const reads = await collectReads(db, economy, ctx, skins);
    fs.writeFileSync(outFile, JSON.stringify(reads));
    await db.close();
    process.exit(0);
  })().catch(err => {
    console.error('[db.pg.reader]', err);
    process.exit(1);
  });
}
