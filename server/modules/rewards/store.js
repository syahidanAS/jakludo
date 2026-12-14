// Penyimpanan aturan hadiah Coins yang sudah diubah admin (tahap 2, B9).
// Game tanpa override memakai config kode (config.js), sehingga nilai awal dan cadangan selalu config.
// - PostgreSQL: tabel reward_rules (satu baris per game yang di-override). Tulisan di-await; gagal = error ke admin
//   dan memori tidak berubah.
// - Mode lokal: override ikut di jakludo-state.json lewat slice. Kunci rewardRules hanya ditulis bila ada override,
//   sehingga file tanpa perubahan admin tetap berbentuk sama seperti sebelumnya.
'use strict';

const coreDb = require('../../core/db');
const { GAMES } = require('./config');
const schema = require('./schema');

const overrides = new Map(); // game -> { rules (beku), updatedAt, updatedBy }
const defaults = new Map(); // game -> config kode sebagai objek beku
// game -> override tersimpan yang dibuang saat dibaca karena tidak valid lagi (mis. struktur aturan berubah).
// Game itu memakai config kode, dan admin melihat peringatan ini di panel. Dihapus saat aturan disimpan atau direset.
const droppedOverrides = new Map(); // game -> { reason, droppedAt, savedAt }

function assertGame(game) {
  if (!Object.prototype.hasOwnProperty.call(GAMES, game)) {
    throw new schema.RewardRulesError(`game tidak dikenal: ${game}`, 404);
  }
}

function getDefaultRules(game) {
  assertGame(game);
  if (!defaults.has(game)) defaults.set(game, schema.deepFreeze(schema.defaultTemplate(game)));
  return defaults.get(game);
}

// Aturan yang berlaku sekarang: override dari database/lokal, atau config kode bila tidak ada override.
function getRules(game) {
  assertGame(game);
  const override = overrides.get(game);
  return override ? override.rules : getDefaultRules(game);
}

function isOverridden(game) {
  return overrides.has(game);
}

function describeRule(game) {
  const override = overrides.get(game);
  const dropped = droppedOverrides.get(game);
  return {
    game,
    rules: getRules(game),
    defaults: getDefaultRules(game),
    source: override ? 'database' : 'config',
    updatedAt: override ? override.updatedAt : null,
    updatedBy: override ? override.updatedBy : null,
    // Override yang dibuang dan nilai default dipakai. null bila tidak ada.
    droppedOverride: dropped ? { ...dropped } : null
  };
}

function describeRules() {
  return Object.keys(GAMES).map(describeRule);
}

function getPool() {
  return coreDb.getPool();
}

async function persistUpsert(game, rules, updatedBy) {
  const pool = getPool();
  if (!pool) return;
  await pool.query(
    `INSERT INTO reward_rules (game, rules, updated_at, updated_by)
     VALUES ($1, $2::jsonb, NOW(), $3)
     ON CONFLICT (game) DO UPDATE SET rules = EXCLUDED.rules, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [game, JSON.stringify(rules), updatedBy]
  );
}

async function persistDelete(game) {
  const pool = getPool();
  if (!pool) return;
  await pool.query('DELETE FROM reward_rules WHERE game = $1', [game]);
}

// Ubah aturan satu game. Input divalidasi dulu (RewardRulesError status 400 bila salah).
// Mengembalikan nilai lama dan baru untuk audit. Pertandingan yang sudah berjalan memegang salinannya sendiri.
async function updateRules(game, input, { adminUser = null } = {}) {
  const rules = schema.validateRules(game, input);
  const previous = getRules(game);
  const updatedBy = adminUser?.id || null;
  await persistUpsert(game, rules, updatedBy);
  overrides.set(game, { rules, updatedAt: new Date().toISOString(), updatedBy });
  droppedOverrides.delete(game);
  coreDb.persistLocalFallback();
  return { previous, current: rules };
}

// Kembali ke config kode untuk satu game: baris override dihapus (termasuk override yang sempat dibuang).
async function resetRules(game) {
  const previous = getRules(game);
  await persistDelete(game);
  overrides.delete(game);
  droppedOverrides.delete(game);
  coreDb.persistLocalFallback();
  return { previous, current: getDefaultRules(game) };
}

// Isi override dari sebuah baris/objek yang tersimpan. Baris yang tidak valid dibuang: game memakai config kode,
// alasannya dicatat di log dan di droppedOverrides supaya admin melihatnya.
function loadOverride(game, rules, updatedAt, updatedBy) {
  if (!Object.prototype.hasOwnProperty.call(GAMES, game)) return false;
  const savedAt = updatedAt ? new Date(updatedAt).toISOString() : null;
  const { rules: parsed, reason } = schema.readStoredRules(game, rules);
  if (!parsed) {
    console.error(`[rewards] aturan ${game} di penyimpanan tidak valid, memakai config kode: ${reason}`);
    overrides.delete(game);
    droppedOverrides.set(game, { reason, droppedAt: new Date().toISOString(), savedAt });
    return false;
  }
  droppedOverrides.delete(game);
  overrides.set(game, {
    rules: parsed,
    updatedAt: savedAt,
    updatedBy: updatedBy || null
  });
  return true;
}

const stateSlice = {
  name: 'rewards',
  dump: () => {
    if (overrides.size === 0) return {};
    const rewardRules = {};
    for (const [game, override] of overrides) {
      rewardRules[game] = { rules: override.rules, updatedAt: override.updatedAt, updatedBy: override.updatedBy };
    }
    return { rewardRules };
  },
  load: dump => {
    const raw = dump && dump.rewardRules;
    if (!raw || typeof raw !== 'object') return;
    for (const [game, entry] of Object.entries(raw)) {
      if (entry) loadOverride(game, entry.rules, entry.updatedAt, entry.updatedBy);
    }
  },
  fetch: activePool => activePool.query('SELECT game, rules, updated_at, updated_by FROM reward_rules'),
  apply: res => {
    overrides.clear();
    droppedOverrides.clear();
    for (const row of res.rows) {
      loadOverride(row.game, row.rules, row.updated_at, row.updated_by);
    }
  }
};

function resetForTests() {
  overrides.clear();
  droppedOverrides.clear();
}

module.exports = {
  stateSlice,
  getDefaultRules,
  getRules,
  isOverridden,
  describeRule,
  describeRules,
  updateRules,
  resetRules,
  resetForTests
};
