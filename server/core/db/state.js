// Registri potongan state in-memory (slice). Setiap modul mendaftarkan slice-nya sendiri:
//   seed()          isi default (katalog, paket) saat start
//   dump()          kunci-kunci untuk jakludo-state.json (mode lokal)
//   load(dump)      memuat kembali kunci-kunci itu saat start
//   fetch(pool)     query hidrasi dari PostgreSQL (dijalankan bersamaan)
//   apply(data)     menerapkan hasil query ke memori, berurutan sesuai urutan daftar
// core/db hanya mengatur urutan dan file. Ia tidak tahu isi slice dan tidak mengimpor modul domain.
'use strict';

const fs = require('fs');
const { LOCAL_STATE_FILE } = require('./paths');
const pool = require('./pool');

// Urutan kunci di jakludo-state.json. Kunci lama tidak boleh berubah; kunci baru hanya boleh ditambahkan di akhir.
// rewardRules hanya ditulis bila admin pernah mengubah aturan Coins (modules/rewards).
const DUMP_KEYS = ['users', 'userItems', 'sessions', 'leaderboard', 'rooms', 'referrals', 'itemPurchases', 'rewardRules'];

const slices = [];
const hydrators = [];

function registerStateSlice(slice) {
  slices.push(slice);
}

// Hidrator tambahan yang dijalankan setelah semua slice (mis. store game lama), berurutan.
function registerHydrator(fn) {
  hydrators.push(fn);
}

function seedDefaults() {
  for (const slice of slices) {
    if (slice.seed) slice.seed();
  }
}

function loadLocalDump(dump) {
  for (const slice of slices) {
    if (slice.load) slice.load(dump);
  }
}

function buildDump() {
  const merged = {};
  for (const slice of slices) {
    if (slice.dump) Object.assign(merged, slice.dump());
  }
  const out = {};
  for (const key of DUMP_KEYS) {
    if (key in merged) out[key] = merged[key];
  }
  return out;
}

// Cadangan lokal saat berjalan tanpa PostgreSQL (dev/test). Satu file gabungan.
function persistLocalFallback() {
  if (!pool.isLocalMode()) return;
  try {
    fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify(buildDump()));
  } catch (err) {
    console.error('[DB LOCAL]', err.message);
  }
}

// Query semua slice dikirim bersamaan, lalu hasilnya diterapkan berurutan; kemudian hidrator tambahan.
async function hydrate(activePool) {
  const fetched = await Promise.all(slices.map(slice => (slice.fetch ? slice.fetch(activePool) : null)));
  slices.forEach((slice, i) => {
    if (slice.apply) slice.apply(fetched[i]);
  });
  for (const fn of hydrators) {
    await fn();
  }
}

module.exports = {
  DUMP_KEYS,
  registerStateSlice,
  registerHydrator,
  seedDefaults,
  loadLocalDump,
  buildDump,
  persistLocalFallback,
  hydrate
};
