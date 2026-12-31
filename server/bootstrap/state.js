// Penyusun state (composition root). Hanya file ini yang mengenal semua modul sekaligus: mendaftarkan
// potongan state tiap modul ke core/db, menyuntikkan dependensi lintas modul, dan mengatur urutan init:
//   initLocal()  seed default, muat jakludo-state.json, impor data lama (JSON/SQLite), mulai pembersihan sesi
//   init()       initLocal(), lalu PostgreSQL (migrasi skema, impor data lama, hidrasi state)
// Satu kali per proses. Dipanggil eksplisit oleh index.js, seeder, dan tes. Modul domain tidak mengimpornya.
'use strict';

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const {
  getPoolConfig,
  ensureDatabaseExists,
  runSchemaMigrations,
  migrateSqliteToPostgres,
  migrateLegacyJsonToPostgres,
  readSqliteDatabase
} = require('../core/db/migrate');
const core = require('../core/db');
const rooms = require('../core/rooms/snapshot');
const users = require('../modules/users');
const auth = require('../modules/auth');
const leaderboard = require('../modules/leaderboard');
const shop = require('../modules/shop');
const payments = require('../modules/payments');
const ludo = require('../modules/ludo');
const economy = require('../modules/economy/store');
const rewards = require('../modules/rewards');
const adminAudit = require('../modules/admin/middleware');

const { DATA_DIR, DB_FILE, LOCAL_STATE_FILE } = core;

// ==========================================
// PENDAFTARAN POTONGAN STATE
// ==========================================

// Urutan pendaftaran = urutan memuat jakludo-state.json (kunci ditulis dalam urutan tetap oleh core/db).
core.registerStateSlice(users.stateSlice);
core.registerStateSlice(users.chatKeys.stateSlice);
core.registerStateSlice(shop.stateSlice);
core.registerStateSlice(auth.sessionsSlice);
core.registerStateSlice(leaderboard.stateSlice);
core.registerStateSlice(rooms.stateSlice);
core.registerStateSlice(payments.stateSlice);
core.registerStateSlice(rewards.stateSlice);
core.registerStateSlice(adminAudit.stateSlice);

// ==========================================
// SUNTIKAN DEPENDENSI (sekali, saat penyusunan)
// Modul users, leaderboard, shop, dan payments tidak saling mengimpor. Sesi, dompet, dan skin disuntik juga.
// ==========================================

leaderboard.bindUsers({
  findUserById: users.findUserById,
  isUserAdmin: users.isUserAdmin,
  resolveUserRole: users.resolveUserRole,
  sanitizeUser: users.sanitizeUser
});
shop.bindUsers({ findUserById: users.findUserById, sanitizeUser: users.sanitizeUser });
payments.bindUsers({ findUserById: users.findUserById, sanitizeUser: users.sanitizeUser });
// Ekonomi tidak mengimpor modul payments: gateway disuntikkan di sini
economy.bindPaymentGateway(payments);
users.bindDeps({
  inventory: {
    getUserItems: shop.getUserItems,
    getMonthlyPurchases: shop.getMonthlyPurchases,
    forgetUser: shop.forgetUser,
    // 0 = tanpa batas: klien tidak menampilkan kuota dan tidak mengunci tombol beli
    monthlyLimit: shop.MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED ? shop.MONTHLY_ITEM_PURCHASE_LIMIT : 0
  },
  payments: { forgetUser: payments.forgetUser },
  sessions: {
    getUserByToken: auth.getUserByToken,
    countUserSessions: auth.countUserSessions,
    forgetUserSessions: auth.forgetUserSessions
  },
  // Saldo dari ekonomi dan skin dari modul skin Ludo
  wallet: { getDiamondBalanceSync: economy.getDiamondBalanceSync },
  skins: {
    getEquippedSkinSync: ludo.skins.getEquippedSkinSync,
    getOwnedSkinIdsSync: ludo.skins.getOwnedSkinIdsSync
  },
  // Profil yang berubah memberi tahu pemain di room Ludo; avatar SVG organik dari modul ludo
  ludo: {
    renameInRooms(userId, name) {
      for (const room of ludo.rooms.values()) {
        const player = room.players.find(p => p.userId === userId);
        if (player) player.name = name;
      }
    },
    renderAvatarSvg: seed => ludo.renderOrganicAvatarSvg(seed)
  }
});

// Hidrator store game lama. Dimuat saat dipanggil, berurutan setelah slice di atas.
core.registerHydrator(() => require('../modules/social/store').hydrateFromPostgres());
core.registerHydrator(() => require('../modules/quiz/store').hydrateFromPostgres());
core.registerHydrator(() => require('../modules/chess/store').hydrateFromPostgres());
core.registerHydrator(() => require('../modules/snakes/store').hydrateFromPostgres());
core.registerHydrator(() => require('../modules/economy/store').hydrateFromPostgres());
core.registerHydrator(() => require('../modules/email/queue').hydrateFromPostgres());
core.registerHydrator(() => require('../modules/email/unsubscribe').hydrateFromPostgres());
core.registerHydrator(() => require('../modules/weeklyRewards/store').hydrateFromPostgres());
core.registerHydrator(() => require('../modules/echo/store').hydrateFromPostgres());

// ==========================================
// STATE LOKAL (seed, jakludo-state.json, dan impor data lama)
// ==========================================

let localReady = false;

// Satu kali per proses. Dulu dijalankan otomatis saat db.js dimuat; sekarang pemanggil wajib memanggilnya.
function initLocal() {
  if (localReady) return;
  localReady = true;
  seedAndLoadLocalState();
  auth.startSessionPruning();
}

// Impor dari JSON lama atau SQLite lokal untuk kebutuhan offline/test
function seedAndLoadLocalState() {
  core.seedDefaults();

  if (fs.existsSync(LOCAL_STATE_FILE)) {
    try {
      const dump = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf8'));
      core.loadLocalDump(dump);
    } catch {
      // Abaikan jika gagal dibaca
    }
  }

  // Cek juga file SQLite (jakludo.db) jika ada
  if (fs.existsSync(DB_FILE)) {
    try {
      const sq = readSqliteDatabase(DB_FILE);
      if (sq) {
        for (const u of sq.users) {
          users.setUserInState(u);
          if (Number(u.shield_count) > 0) shop.setItemInState(u.id, 'blackholeShield', Number(u.shield_count));
          if (Number(u.force_return_count) > 0) shop.setItemInState(u.id, 'forceReturn', Number(u.force_return_count));
        }
        for (const it of sq.user_items) shop.setItemInState(it.user_id, it.item_id, it.quantity);
        for (const s of sq.sessions) {
          if (Number(s.expires_at) > Date.now()) {
            auth.setSessionInState({
              tokenHash: s.token_hash,
              userId: s.user_id,
              createdAt: Number(s.created_at),
              expiresAt: Number(s.expires_at)
            });
          }
        }
        for (const e of sq.leaderboard) {
          leaderboard.putEntry({
            userId: e.user_id,
            username: e.username,
            name: e.name || e.username,
            avatar: e.avatar || null,
            wins: Number(e.wins || 0),
            matchesPlayed: Number(e.matches_played || 0),
            points: Number(e.points || 0),
            authType: e.auth_type || 'password'
          });
        }
        for (const r of sq.rooms) {
          try {
            const parsed = typeof r.state === 'string' ? JSON.parse(r.state) : r.state;
            rooms.putRoomInState(r.code, { code: r.code, state: parsed, updatedAt: Number(r.updated_at) });
          } catch {}
        }
      }
    } catch {}
  }

  // Impor file JSON generasi pertama (users.json, sessions.json, leaderboard.json)
  const files = {
    users: path.join(DATA_DIR, 'users.json'),
    sessions: path.join(DATA_DIR, 'sessions.json'),
    leaderboard: path.join(DATA_DIR, 'leaderboard.json')
  };
  if (!Object.values(files).some(f => fs.existsSync(f))) return;

  const load = (file, fallback) => {
    if (!fs.existsSync(file)) return fallback;
    const content = fs.readFileSync(file, 'utf8').trim();
    if (!content) return fallback;
    try {
      return JSON.parse(content);
    } catch (err) {
      throw new Error(`[DB FATAL] ${file} tidak valid (${err.message}). Perbaiki/pulihkan file ini agar data bisa dipindahkan.`);
    }
  };
  const usersJson = load(files.users, []);
  const sessions = load(files.sessions, {});
  const leaderboardRows = load(files.leaderboard, []);

  for (const u of usersJson) {
    users.setUserInState(u);
    for (const [itemId, qty] of Object.entries(u.inventory || {})) {
      if (qty > 0) shop.setItemInState(u.id, itemId, qty);
    }
  }
  for (const [token, s] of Object.entries(sessions)) {
    if (s && users.hasUser(s.userId) && s.expiresAt > Date.now()) {
      const th = auth.hashToken(token);
      auth.setSessionInState({ tokenHash: th, userId: s.userId, createdAt: s.createdAt || Date.now(), expiresAt: s.expiresAt });
    }
  }
  for (const e of leaderboardRows) {
    if (!e.userId || !e.username) continue;
    leaderboard.putEntry({
      userId: e.userId,
      username: e.username,
      name: e.name || e.username,
      avatar: e.avatar || null,
      wins: e.wins || 0,
      matchesPlayed: e.matchesPlayed || 0,
      points: e.points || 0,
      authType: e.authType || 'player'
    });
  }

  const stamp = Date.now();
  for (const file of Object.values(files)) {
    if (fs.existsSync(file)) fs.renameSync(file, `${file}.migrated-${stamp}`);
  }
  core.persistLocalFallback();
  console.log(`[DB] Data JSON lama dimigrasikan: ${usersJson.length} user, ${leaderboardRows.length} baris leaderboard.`);
}

// ==========================================
// INIT: PostgreSQL (migrasi skema, impor data lama, hidrasi)
// ==========================================

let initPromise = null;

// Inisialisasi koneksi PostgreSQL, jalankan migrasi skema & migrasi data SQLite otomatis, lalu muat state.
// Pemanggilan kedua tidak mengulang apa pun (kecuali options.force).
async function init(options = {}) {
  initLocal();
  if (core.isInitialized() && !options.force) return;
  if (initPromise && !options.force) return initPromise;

  initPromise = (async () => {
    core.reopen();
    const customPool = options.pool || null;
    const poolConfig = customPool ? null : getPoolConfig(options.env);

    if (customPool || poolConfig) {
      if (!customPool && poolConfig) {
        await ensureDatabaseExists(poolConfig);
      }
      const activePool = customPool || new Pool(poolConfig);
      core.attachPool(activePool);
      activePool.on('error', err => console.error('[PG POOL ERROR]', err.message));

      await runSchemaMigrations(activePool);
      await migrateLegacyJsonToPostgres(activePool, DATA_DIR);
      if (fs.existsSync(DB_FILE)) {
        await migrateSqliteToPostgres(activePool, { sqliteFile: DB_FILE, renameAfter: true });
      }
      await core.hydrate(activePool);
      console.log(`[PG] Terhubung ke PostgreSQL (${users.countUsers()} user, ${leaderboard.countEntries()} leaderboard, ${rooms.countRooms()} room aktif).`);
    } else {
      console.warn('[DB] DATABASE_URL belum diset; berjalan dengan penyimpanan lokal di', DATA_DIR);
    }

    core.markInitialized();
  })();

  return initPromise;
}

module.exports = { init, initLocal };
