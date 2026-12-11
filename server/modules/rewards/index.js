// Aturan bersama pemberian Coins (hadiah pertandingan) untuk SEMUA game di PlayGo.
// Angka dan syarat per game ada di config.js (nilai awal dan cadangan). Aturan yang sudah diubah admin ada di
// store.js (database atau jakludo-state.json). Game tidak menulis angka hadiah sendiri: game menyalin aturan yang
// berlaku saat pertandingan mulai (getRules) ke room/match, lalu memanggil evaluateMatch(game, fakta, snapshot).
//
// Aturan bot (berlaku untuk semua game):
// - 2 pemain manusia atau lebih: pertandingan dihitung untuk pemain manusia, bot di dalamnya diabaikan;
// - hanya 1 pemain manusia (lawannya semua bot): tidak dihitung kecuali countBotMatches menyala dan
//   soloBots mengizinkan bot itu (lihat config.js). Tidak ada Coins, poin, atau tambahan menang.
// - pemenang bot tidak pernah mendapat hadiah;
// - pertandingan tidak berakhir karena lawan keluar/terputus (lihat exit di config.js).
//
// Fakta pertandingan (facts) yang dipakai evaluateMatch / isRewardable:
//   players:      [{ id, userId, isBot, isOut, left, hasAccount, lastDailyBonus }]
//                 id = kunci hasil (id pemain di game, atau userId bila game memakai userId)
//   winnerId:     id pemenang, null bila tidak ada
//   ranking:      id dari peringkat 1 ke bawah (Ludo); tanpa ranking, pemenang di urutan pertama
//   reason:       alasan selesai (endReason / terminationReason / finishReason)
//   steps:        jumlah langkah (catur: langkah; ular tangga: langkah lemparan)
//   turns:        jumlah giliran (ular tangga)
//   draw:         true bila seri
//   allowBotMatch: true bila match dari bot matchmaking Ludo
//   today:        tanggal WIB (YYYY-MM-DD) untuk bonus harian Ludo
//
// Parameter rules (opsional) adalah snapshot aturan milik pertandingan. Tanpa itu, dipakai aturan yang berlaku
// sekarang. Snapshot yang tidak valid (mis. dari format lama) juga memakai aturan yang berlaku sekarang.
'use strict';

const { GAMES } = require('./config');
const schema = require('./schema');
const store = require('./store');

// Bot = flag isBot atau userId berawalan 'bot_' (id bot tidak pernah dipakai akun manusia)
const isBotPlayer = p => !!p && (p.isBot === true || String(p.userId || '').startsWith('bot_'));

// Syarat dasar pemberian poin (dipertahankan untuk pemanggil lama; lihat quiz.test.js)
function canAwardPoints(players, { endReason = null, allowBotMatch = false } = {}) {
  if (!Array.isArray(players)) return false;
  if (endReason === 'forfeit') return false;
  const humans = players.filter(p => p && !isBotPlayer(p)).length;
  if (allowBotMatch) return players.length >= 2 && humans >= 1;
  return humans >= 2;
}

// Config kode (nilai awal dan cadangan). Dipakai tes dan pemanggil yang sengaja tidak mengikuti admin.
function getRule(game) {
  if (!GAMES[game]) throw new Error(`modules/rewards: game tidak dikenal: ${game}`);
  return GAMES[game];
}

// Aturan yang dipakai untuk satu perhitungan: snapshot bila valid, selain itu aturan yang berlaku sekarang.
function resolveRule(game, rules) {
  if (rules === undefined || rules === null) return store.getRules(game);
  const parsed = schema.parseStoredRules(game, rules);
  if (parsed) return parsed;
  console.error(`[rewards] snapshot aturan ${game} tidak valid, memakai aturan yang berlaku sekarang`);
  return store.getRules(game);
}

// Hadiah menurut peringkat. Jumlah pemain dibatasi 2..4; peringkat di luar tabel memakai batas terdekat.
function placementPoints(table, playerCount, rank) {
  const row = table[Math.min(Math.max(playerCount, 2), 4)];
  return row[Math.min(Math.max(rank, 0), row.length - 1)];
}

// Pertandingan berakhir karena pemain keluar DAN belum cukup langkah/giliran menurut aturan.
function isEarlyExitRule(rule, facts = {}) {
  const { exit } = rule;
  if (!exit.reasons.includes(facts.reason)) return false;
  const limits = [['minSteps', facts.steps], ['minTurns', facts.turns]].filter(([key]) => exit[key] !== undefined);
  if (limits.length === 0) return true;
  return limits.every(([key, value]) => Number(value || 0) < exit[key]);
}

// Pertandingan dengan 2 pemain manusia atau lebih selalu dihitung. Pertandingan dengan satu manusia dihitung
// hanya bila countBotMatches menyala dan soloBots mengizinkan lawannya (bot matchmaking Ludo, atau bot mana pun).
function botRuleOk(rule, facts) {
  const players = Array.isArray(facts.players) ? facts.players : [];
  const humans = players.filter(p => p && !isBotPlayer(p)).length;
  if (humans >= 2) return true;
  if (humans < 1 || !rule.countBotMatches) return false;
  switch (rule.soloBots) {
    case 'matchmaking':
      return Boolean(facts.allowBotMatch) && players.length >= 2;
    case 'allowed':
      return players.length >= 2;
    case 'never':
      return false;
    default:
      throw new Error(`modules/rewards: soloBots tidak dikenal: ${rule.soloBots}`);
  }
}

// Pertandingan berakhir karena pemain keluar dan belum cukup langkah/giliran menurut aturan (rules = snapshot).
function isEarlyExit(game, facts = {}, rules) {
  return isEarlyExitRule(resolveRule(game, rules), facts);
}

// Apakah pertandingan ini memenuhi syarat hadiah sama sekali (sebelum menghitung jumlahnya)
function isRewardable(game, facts = {}, rules) {
  const rule = resolveRule(game, rules);
  if (isEarlyExitRule(rule, facts)) return false;
  return botRuleOk(rule, facts);
}

// Ludo: hadiah menurut peringkat + bonus harian. Pemain tanpa akun atau bot tidak dapat entri.
function placementAwards(rule, facts) {
  const players = Array.isArray(facts.players) ? facts.players : [];
  const order = facts.ranking || [facts.winnerId, ...players.map(p => p.id).filter(id => id !== facts.winnerId)];
  const awards = {};
  for (const p of players) {
    if (p.isBot || !p.hasAccount) continue;
    const points = p.left ? 0 : placementPoints(rule.placement, players.length, order.indexOf(p.id));
    const dailyBonus = !p.isOut && !p.left && p.lastDailyBonus !== facts.today ? rule.dailyBonus : 0;
    awards[p.id] = { points, dailyBonus };
  }
  return awards;
}

// Quiz, catur, dan ular tangga: hadiah untuk pemenang; catur juga punya hadiah seri.
function winnerAwards(rule, facts) {
  const players = Array.isArray(facts.players) ? facts.players : [];
  const awards = {};
  if (facts.winnerId) {
    const winner = players.find(p => p.id === facts.winnerId);
    const winnerIsBot = isBotPlayer(winner || { userId: facts.winnerId });
    // Pemenang bot tidak pernah mendapat hadiah
    if (!winnerIsBot) {
      awards[facts.winnerId] = { points: rule.win };
      return awards;
    }
  }
  if (rule.draw && facts.draw && facts.steps >= rule.draw.minSteps) {
    for (const p of players) {
      if (p.id && !isBotPlayer(p)) awards[p.id] = { points: rule.draw.amount };
    }
  }
  return awards;
}

// Hasil hadiah pertandingan: { awards: { [id]: { points, dailyBonus? } } }. Kosong bila tidak memenuhi syarat.
// Pemanggil yang mencatat Coins (awardUserPoints atau recordMatchResult) yang mengubah saldo.
function evaluateMatch(game, facts = {}, rules) {
  const rule = resolveRule(game, rules);
  if (isEarlyExitRule(rule, facts) || !botRuleOk(rule, facts)) return { awards: {} };
  const awards = rule.kind === 'placement' ? placementAwards(rule, facts) : winnerAwards(rule, facts);
  return { awards };
}

module.exports = {
  canAwardPoints,
  isBotPlayer,
  getRule,
  placementPoints,
  isEarlyExit,
  isRewardable,
  evaluateMatch,
  // Aturan yang berlaku (override atau config) dan config kode. Game menyalin getRules() saat pertandingan mulai.
  getRules: store.getRules,
  getDefaultRules: store.getDefaultRules,
  describeRules: store.describeRules,
  describeRule: store.describeRule,
  isOverridden: store.isOverridden,
  updateRules: store.updateRules,
  resetRules: store.resetRules,
  validateRules: schema.validateRules,
  RewardRulesError: schema.RewardRulesError,
  MAX_REWARD_VALUE: schema.MAX_REWARD_VALUE,
  stateSlice: store.stateSlice,
  resetForTests: store.resetForTests
};
