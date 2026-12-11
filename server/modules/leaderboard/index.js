// API publik modul leaderboard: satu-satunya pintu bagi kode di luar modules/leaderboard/.
// Tabel leaderboard (termasuk Coins di kolom points) hanya ditulis lewat sini. Fungsi *Tx menerima
// client transaksi pemanggil, supaya perubahan lintas tabel tetap satu transaksi.
'use strict';

const repo = require('./repository');
const events = require('../../core/events');

// Siaran leaderboard global setelah pertandingan selesai di game mana pun (event match:finished).
// Didaftarkan sekali dari server/index.js; game tidak mengimpor modul ini untuk siaran tersebut.
// Pendengar hanya membaca: tidak menulis Coins. Error pendengar ditelan bus event (core/events).
// Siaran hanya dikirim bila pertandingan itu memberi hadiah (payload.awards berisi). Pertandingan tanpa hadiah,
// termasuk yang hanya melawan bot, tidak mengubah leaderboard sehingga tidak perlu disiarkan.
let unbindMatchFinished = null;

module.exports = {
  init(io) {
    if (unbindMatchFinished) unbindMatchFinished();
    unbindMatchFinished = events.on('match:finished', payload => {
      const awarded = payload && payload.awards && Object.keys(payload.awards).length > 0;
      if (!awarded) return;
      io.emit('leaderboard:update', repo.getLeaderboard());
    });
  },

  // Penyusunan (bootstrap/state.js): data user disuntik sekali dan potongan state didaftarkan ke core/db
  bindUsers: repo.bindUsers,
  stateSlice: repo.stateSlice,

  STARTER_POINTS: repo.STARTER_POINTS,
  rankPoints: repo.rankPoints,

  // Baris leaderboard di memori (dipakai bootstrap/state.js untuk pengguna)
  getEntry: repo.getEntry,
  putEntry: repo.putEntry,
  deleteEntry: repo.deleteEntry,
  countEntries: repo.countEntries,
  ensureLeaderboardEntry: repo.ensureLeaderboardEntry,

  // Fungsi tulis yang menerima client transaksi
  ensureGlobalLeaderboardRow: repo.ensureGlobalLeaderboardRow,
  insertStarterRowTx: repo.insertStarterRowTx,
  insertRowWithPointsTx: repo.insertRowWithPointsTx,
  addPointsTx: repo.addPointsTx,
  spendPointsTx: repo.spendPointsTx,
  setAvatarTx: repo.setAvatarTx,
  setNameTx: repo.setNameTx,
  setAdminFieldsTx: repo.setAdminFieldsTx,
  deleteRowTx: repo.deleteRowTx,

  // Coins pemain dan pertandingan
  getUserPoints: repo.getUserPoints,
  adjustUserPointsInState: repo.adjustUserPointsInState,
  deductUserPoints: repo.deductUserPoints,
  recordMatchResult: repo.recordMatchResult,
  setUserPoints: repo.setUserPoints,
  adjustUserPoints: repo.adjustUserPoints,
  awardUserPoints: repo.awardUserPoints,

  // Peringkat
  getLeaderboard: repo.getLeaderboard,
  queryGlobalLeaderboard: repo.queryGlobalLeaderboard,
  checkIsLudoKing: repo.checkIsLudoKing,

  // Route HTTP dan event socket (dimuat saat dipakai)
  registerLeaderboardRoutes: (api, deps) => require('./routes').registerLeaderboardRoutes(api, deps),
  registerSocket: (io, socket) => require('./socket').register(io, socket)
};
