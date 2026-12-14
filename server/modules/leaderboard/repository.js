// Repository leaderboard: tabel leaderboard (termasuk Coins di kolom points), statistik pertandingan,
// dan peringkat. Data user (findUserById, sanitizeUser, isUserAdmin, resolveUserRole) disuntik sekali
// lewat bindUsers oleh bootstrap/state.js, supaya modul ini tidak mengimpor bootstrap/state.js atau modules/users.
'use strict';

const { runPgTransaction, persistLocalFallback, getPool, flush } = require('../../core/db');
const { todayWib } = require('../../core/lib/wib');
const rewards = require('../rewards');

// Modal awal pemain baru (bukan hadiah pertandingan; aturan hadiah ada di modules/rewards/config.js)
const STARTER_POINTS = 200;

// Poin untuk peringkat ke-(rank+1) dari playerCount pemain (aturan di modules/rewards/config.js)
function rankPoints(playerCount, rank) {
  return rewards.placementPoints(rewards.getRule('ludo').placement, playerCount, rank);
}

const entries = new Map(); // userId -> { userId, username, name, avatar, wins, matchesPlayed, points, authType }

let userLookup = null;

// Dipanggil sekali oleh bootstrap/state.js saat penyusunan. Tanpa ini fungsi yang butuh data user gagal.
function bindUsers(deps) {
  userLookup = deps;
}

function users() {
  if (!userLookup) throw new Error('modules/leaderboard: bindUsers belum dipanggil (muat bootstrap/state.js lebih dulu)');
  return userLookup;
}

const findUser = id => users().findUserById(id);
const sanitize = user => users().sanitizeUser(user);

function getEntry(userId) {
  return entries.get(userId);
}

function putEntry(entry) {
  entries.set(entry.userId, entry);
}

function deleteEntry(userId) {
  entries.delete(userId);
}

function countEntries() {
  return entries.size;
}

function ensureLeaderboardEntry(user) {
  if (!entries.has(user.id)) {
    entries.set(user.id, {
      userId: user.id,
      username: user.username,
      name: user.name,
      avatar: user.avatar || '🎲',
      wins: 0,
      matchesPlayed: 0,
      points: STARTER_POINTS,
      authType: user.authType
    });
  }
  return entries.get(user.id);
}

// Semua fungsi *Tx di bawah menerima client transaksi pemanggil, jadi perubahan lintas tabel
// tetap satu transaksi dengan client yang sama.

function ensureGlobalLeaderboardRow(client, user) {
  return client.query(
    `INSERT INTO leaderboard (user_id, username, name, avatar, wins, matches_played, points, auth_type)
     VALUES ($1, $2, $3, $4, 0, 0, $5, $6)
     ON CONFLICT (user_id) DO NOTHING`,
    [user.id, user.username, user.name, user.avatar || '🎲', STARTER_POINTS, user.authType]
  );
}

// Baris awal pemain baru (registrasi, Google). Jika sudah ada, tidak diubah.
function insertStarterRowTx(client, { id, username, name, avatar, points, authType }) {
  return client.query(
    `INSERT INTO leaderboard (user_id, username, name, avatar, wins, matches_played, points, auth_type)
     VALUES ($1, $2, $3, $4, 0, 0, $5, $6)
     ON CONFLICT (user_id) DO NOTHING`,
    [id, username, name, avatar, points, authType]
  );
}

// Baris untuk akun yang dibuat admin: saldo diset, jika sudah ada saldonya ditimpa.
function insertRowWithPointsTx(client, { id, username, name, avatar, points, authType }) {
  return client.query(
    `INSERT INTO leaderboard (user_id, username, name, avatar, wins, matches_played, points, auth_type)
     VALUES ($1, $2, $3, $4, 0, 0, $5, $6)
     ON CONFLICT (user_id) DO UPDATE SET points = EXCLUDED.points`,
    [id, username, name, avatar, points, authType]
  );
}

// Tambah Coins (hadiah referral, konversi Diamonds -> Coins). Saldo baru dikembalikan lewat RETURNING.
function addPointsTx(client, userId, amount) {
  return client.query('UPDATE leaderboard SET points = points + $1 WHERE user_id = $2 RETURNING points', [amount, userId]);
}

// Kurangi Coins hanya jika saldo cukup. Baris kosong di hasil berarti saldo tidak mencukupi.
function spendPointsTx(client, userId, amount) {
  return client.query(
    'UPDATE leaderboard SET points = points - $1 WHERE user_id = $2 AND points >= $1 RETURNING points',
    [amount, userId]
  );
}

function setAvatarTx(client, userId, avatar) {
  return client.query('UPDATE leaderboard SET avatar = $1 WHERE user_id = $2', [avatar, userId]);
}

function setNameTx(client, userId, name, username) {
  return client.query('UPDATE leaderboard SET name = $1, username = $2 WHERE user_id = $3', [name, username, userId]);
}

function setAdminFieldsTx(client, userId, { name, username, authType, points }) {
  return client.query(
    `UPDATE leaderboard
     SET name = $1, username = $2, auth_type = $3, points = $4
     WHERE user_id = $5`,
    [name, username, authType, points, userId]
  );
}

function deleteRowTx(client, userId) {
  return client.query('DELETE FROM leaderboard WHERE user_id = $1', [userId]);
}

function getUserPoints(userId) {
  const user = findUser(userId);
  if (!user) return 0;
  const entry = ensureLeaderboardEntry(user);
  return Number(entry.points || 0);
}

function adjustUserPointsInState(userId, delta) {
  const user = findUser(userId);
  if (!user) return null;
  const entry = ensureLeaderboardEntry(user);
  const next = Number(entry.points || 0) + Math.trunc(Number(delta) || 0);
  if (next < 0) return null;
  entry.points = next;
  persistLocalFallback();
  return next;
}

// Write-through: database ditulis dan di-await dulu, memori berubah hanya jika tulisan berhasil.
// Error database diteruskan ke pemanggil (tidak lewat execPg yang mencatat lalu menelan error).
// Return null bila saldo tidak cukup (di memori atau di database); selain itu { previous, current }.
async function deductUserPoints(userId, amount) {
  const amt = Math.floor(Number(amount) || 0);
  if (!userId || amt <= 0) return null;
  const user = findUser(userId);
  if (!user) return null;
  const entry = ensureLeaderboardEntry(user);
  const previous = Number(entry.points || 0);
  if (previous < amt) return null;

  const pool = getPool();
  if (pool) {
    const res = await pool.query(
      'UPDATE leaderboard SET points = points - $1 WHERE user_id = $2 AND points >= $1',
      [amt, userId]
    );
    if (res.rowCount === 0) return null;
  }
  // Dihitung dari nilai saat ini (bukan previous), karena memori bisa berubah selama await.
  entry.points = Number(entry.points || 0) - amt;
  persistLocalFallback();
  return { previous, current: entry.points };
}

// Catat hasil pertandingan. Hanya akun terdaftar yang mendapat poin, dan hanya
// jika lawannya mencakup minimal satu manusia lain (kecuali match dengan bot organik matchmaking).
// ranking: id pemain dari peringkat 1 ke bawah (lihat rankPlayers). Tanpa ranking, pemenang dianggap
// peringkat 1 dan sisanya mengikuti urutan players.
// rules: snapshot aturan yang berlaku saat pertandingan mulai (tanpa itu, aturan yang berlaku sekarang).
// Write-through: database ditulis dan di-await dulu, memori berubah hanya setelah berhasil. Jika tulisan
// database gagal, error dilempar ke pemanggil dan memori tidak berubah (pemanggil membuang hadiah itu).
// Return { [playerId]: { points, dailyBonus } } untuk ditampilkan di layar hasil.
async function recordMatchResult({ winnerPlayerId, players, ranking, endReason = null, allowBotMatch = false, rules, now = Date.now() }) {
  // Syarat dicek dulu tanpa menyentuh data akun, supaya pertandingan yang tidak memenuhi syarat tidak
  // membuat baris leaderboard baru. Aturan dan angka hadiah ada di modules/rewards.
  if (!rewards.isRewardable('ludo', { players, reason: endReason, allowBotMatch }, rules)) return {};
  const today = todayWib(now);

  // Akun pemain manusia yang ditemukan. Bot dan tamu tidak punya entri.
  const accounts = new Map();
  const facts = players.map(p => {
    const user = !p.isBot && p.userId ? findUser(p.userId) : null;
    let lastDailyBonus;
    if (user) {
      const entry = ensureLeaderboardEntry(user);
      accounts.set(p.id, { user, entry });
      lastDailyBonus = entry.lastDailyBonus;
    }
    return {
      id: p.id,
      userId: p.userId,
      isBot: p.isBot,
      isOut: p.isOut,
      left: p.left,
      hasAccount: Boolean(user),
      lastDailyBonus
    };
  });
  const { awards } = rewards.evaluateMatch('ludo', { players: facts, winnerId: winnerPlayerId, ranking, reason: endReason, allowBotMatch, today }, rules);

  // Hitung perubahan tanpa menyentuh memori dulu.
  const updates = [];
  for (const p of players) {
    const account = accounts.get(p.id);
    const award = awards[p.id];
    if (!account || !award) continue;
    const won = p.id === winnerPlayerId && !p.left;
    const dailyBonus = award.dailyBonus;
    updates.push({
      user: account.user,
      deltaWins: won ? 1 : 0,
      deltaPoints: award.points + dailyBonus,
      bonusDate: dailyBonus ? today : null
    });
  }

  if (updates.length > 0) {
    await runPgTransaction(async client => {
      for (const { user, deltaWins, deltaPoints, bonusDate } of updates) {
        await ensureGlobalLeaderboardRow(client, user);
        await client.query(
          `UPDATE leaderboard
           SET matches_played = matches_played + 1,
               wins = wins + $1,
               points = points + $2,
               last_daily_bonus = COALESCE($4, last_daily_bonus)
           WHERE user_id = $3`,
          [deltaWins, deltaPoints, user.id, bonusDate]
        );
      }
    });
    // Database sudah berhasil: sekarang memori ikut berubah. Entri diambil ulang karena bisa saja
    // sudah dihapus atau dibuat ulang selama tulisan berjalan.
    for (const { user, deltaWins, deltaPoints, bonusDate } of updates) {
      const entry = ensureLeaderboardEntry(user);
      if (bonusDate) entry.lastDailyBonus = bonusDate;
      entry.matchesPlayed += 1;
      entry.wins += deltaWins;
      entry.points += deltaPoints;
    }
    persistLocalFallback();
  }
  return awards;
}
function formatLeaderboardRows(rows) {
  return rows
    .slice()
    .sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.points !== a.points) return b.points - a.points;
      const wrA = a.matchesPlayed > 0 ? a.wins / a.matchesPlayed : 0;
      const wrB = b.matchesPlayed > 0 ? b.wins / b.matchesPlayed : 0;
      return wrB - wrA;
    })
    .map((player, index) => {
      const rank = index + 1;
      const winRate = player.matchesPlayed > 0 ? Math.round((player.wins / player.matchesPlayed) * 100) : 0;
      return { ...player, rank, winRate, isLudoKing: rank === 1 && player.wins > 0 };
    });
}

function getRankedEntries() {
  const excluded = new Set(['bot', 'player', 'seed']);
  const deps = users();
  return formatLeaderboardRows(
    Array.from(entries.values()).filter(e => {
      if (excluded.has(e.authType)) return false;
      const user = deps.findUserById(e.userId);
      if (user ? deps.isUserAdmin(user) : deps.resolveUserRole(null, e.username) === 'admin') {
        return false;
      }
      return true;
    })
  );
}

function getLeaderboard() {
  return getRankedEntries();
}

async function queryGlobalLeaderboard() {
  const activePool = getPool();
  if (!activePool) return getLeaderboard();
  await flush();
  const { rows } = await activePool.query(
    `SELECT l.user_id, l.username, l.name, l.avatar, l.wins, l.matches_played, l.points, l.auth_type, u.role
     FROM leaderboard l
     LEFT JOIN users u ON u.id = l.user_id
     WHERE l.auth_type NOT IN ('bot', 'player', 'seed')`
  );
  const deps = users();
  return formatLeaderboardRows(
    rows
      .filter(r => deps.resolveUserRole(r.role, r.username) !== 'admin')
      .map(r => ({
        userId: r.user_id,
        username: r.username,
        name: r.name,
        avatar: r.avatar,
        wins: Number(r.wins),
        matchesPlayed: Number(r.matches_played),
        points: Number(r.points),
        authType: r.auth_type
      }))
  );
}

function checkIsLudoKing(userId) {
  if (!userId) return false;
  const king = getRankedEntries()[0];
  return !!(king && king.wins > 0 && king.userId === userId);
}

// Admin: atur saldo poin pemain ke nilai tertentu. Write-through: database dulu, cache berubah setelah berhasil.
async function setUserPoints(userId, points) {
  const user = findUser(userId);
  if (!user) return null;
  const entry = ensureLeaderboardEntry(user);
  await runPgTransaction(async client => {
    await ensureGlobalLeaderboardRow(client, user);
    await client.query('UPDATE leaderboard SET points = $1 WHERE user_id = $2', [points, user.id]);
  });
  entry.points = points;
  persistLocalFallback();
  return entry.points;
}

// Admin: ubah saldo Coins berdasarkan delta (+ / -) dengan atomic lock PostgreSQL
async function adjustUserPoints(userId, delta) {
  const amt = Math.trunc(Number(delta));
  if (!Number.isInteger(amt) || amt === 0) {
    return { error: 'Jumlah penyesuaian Coins harus bilangan bulat bukan nol.', status: 400 };
  }
  const user = findUser(userId);
  if (!user) return { error: 'Pengguna tidak ditemukan.', status: 404 };

  const entry = ensureLeaderboardEntry(user);
  const previous = Number(entry.points || 0);
  const next = previous + amt;
  if (next < 0) {
    return { error: `Saldo Coins tidak boleh negatif (saldo saat ini: ${previous}).`, status: 400 };
  }

  if (getPool()) {
    try {
      await runPgTransaction(async client => {
        await ensureGlobalLeaderboardRow(client, user);
        const res = await client.query('SELECT points FROM leaderboard WHERE user_id = $1 FOR UPDATE', [user.id]);
        const pgPrev = Number(res.rows[0]?.points || 0);
        const pgNext = pgPrev + amt;
        if (pgNext < 0) {
          const err = new Error(`Saldo Coins tidak mencukupi di database (saldo saat ini: ${pgPrev}).`);
          err.status = 400;
          throw err;
        }
        await client.query('UPDATE leaderboard SET points = $1 WHERE user_id = $2', [pgNext, user.id]);
      });
    } catch (err) {
      if (err.status) return { error: err.message, status: err.status };
      throw err;
    }
  }

  entry.points = next;
  persistLocalFallback();
  return { success: true, previous, current: next, user: sanitize(findUser(user.id)) };
}

// Tambah poin PlayGo ke saldo pemain (mis. hadiah +10 poin menang Monster Quiz Battle).
// Write-through: database ditulis dulu, memori berubah setelah berhasil. Jika database gagal, error
// dilempar ke pemanggil dan saldo memori tidak berubah. Return null bila tidak ada yang perlu ditambah.
async function awardUserPoints(userId, deltaPoints = 0) {
  const amount = Math.floor(Number(deltaPoints) || 0);
  if (!userId || amount <= 0) return null;
  const user = findUser(userId);
  if (!user) return null;

  await runPgTransaction(async client => {
    await ensureGlobalLeaderboardRow(client, user);
    await client.query(
      'UPDATE leaderboard SET points = points + $1 WHERE user_id = $2',
      [amount, user.id]
    );
  });

  const entry = ensureLeaderboardEntry(user);
  entry.points += amount;
  persistLocalFallback();

  return {
    userId: user.id,
    pointsAwarded: amount,
    totalPoints: entry.points,
    user: sanitize(findUser(user.id))
  };
}

const stateSlice = {
  name: 'leaderboard',
  dump: () => ({ leaderboard: Array.from(entries.values()) }),
  load: dump => {
    for (const e of dump.leaderboard || []) entries.set(e.userId, e);
  },
  fetch: activePool => activePool.query('SELECT * FROM leaderboard'),
  apply: res => {
    entries.clear();
    for (const r of res.rows) {
      entries.set(r.user_id, {
        userId: r.user_id,
        username: r.username,
        name: r.name,
        avatar: r.avatar,
        wins: Number(r.wins),
        matchesPlayed: Number(r.matches_played),
        points: Number(r.points),
        authType: r.auth_type,
        lastDailyBonus: r.last_daily_bonus || null
      });
    }
  }
};

module.exports = {
  STARTER_POINTS,
  rankPoints,
  bindUsers,
  stateSlice,
  getEntry,
  putEntry,
  deleteEntry,
  countEntries,
  ensureLeaderboardEntry,
  ensureGlobalLeaderboardRow,
  insertStarterRowTx,
  insertRowWithPointsTx,
  addPointsTx,
  spendPointsTx,
  setAvatarTx,
  setNameTx,
  setAdminFieldsTx,
  deleteRowTx,
  getUserPoints,
  adjustUserPointsInState,
  deductUserPoints,
  recordMatchResult,
  getLeaderboard,
  queryGlobalLeaderboard,
  checkIsLudoKing,
  setUserPoints,
  adjustUserPoints,
  awardUserPoints
};
