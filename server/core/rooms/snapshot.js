// Snapshot room: tabel rooms dan cache room di memori. Dipakai semua game lewat saveRoom/loadRooms.
// Kolom game (migrasi 039) menandai pemilik snapshot. Baris tanpa game dianggap 'ludo' (format lama).
'use strict';

const core = require('../db');

const DEFAULT_GAME = 'ludo';
const rooms = new Map(); // code -> { code, game, state, updatedAt }

function saveRoom(code, roomState, game = DEFAULT_GAME) {
  if (core.isClosed()) return;
  const now = Date.now();
  rooms.set(code, { code, game, state: roomState, updatedAt: now });
  core.persistLocalFallback();
  core.execPg(
    `INSERT INTO rooms (code, state, updated_at, game) VALUES ($1, $2::jsonb, $3, $4)
     ON CONFLICT (code) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at, game = EXCLUDED.game`,
    [code, JSON.stringify(roomState), now, game]
  );
}

function deleteRoom(code) {
  if (core.isClosed()) return;
  rooms.delete(code);
  core.persistLocalFallback();
  core.execPg('DELETE FROM rooms WHERE code = $1', [code]);
}

// Snapshot milik satu game (atau semua bila game tidak diberikan), tanpa membuka isi game lain
function loadRooms(game) {
  const result = [];
  for (const row of rooms.values()) {
    const rowGame = row.game || DEFAULT_GAME;
    if (game && rowGame !== game) continue;
    try {
      const parsed = typeof row.state === 'string' ? JSON.parse(row.state) : row.state;
      result.push({ code: row.code, game: rowGame, state: JSON.parse(JSON.stringify(parsed)), updatedAt: row.updatedAt });
    } catch (err) {
      console.error(`[DB] Snapshot room ${row.code} rusak, dilewati:`, err.message);
      deleteRoom(row.code);
    }
  }
  return result;
}

// Dipakai impor state lokal (SQLite / JSON lama) di bootstrap/state.js
function putRoomInState(code, row) {
  rooms.set(code, { ...row, game: row.game || DEFAULT_GAME });
}

// Waktu simpan terakhir satu snapshot (null bila tidak ada). Dipakai sweep snapshot gagal untuk memastikan baris
// yang dihapus masih baris yang sama dengan yang dicatat saat gagal.
function roomUpdatedAt(code) {
  const row = rooms.get(code);
  return row ? row.updatedAt : null;
}

function countRooms() {
  return rooms.size;
}

const stateSlice = {
  name: 'rooms',
  dump: () => ({ rooms: Array.from(rooms.values()) }),
  load: dump => {
    for (const r of dump.rooms || []) rooms.set(r.code, { ...r, game: r.game || DEFAULT_GAME });
  },
  fetch: activePool => activePool.query('SELECT code, state, updated_at, game FROM rooms'),
  apply: res => {
    rooms.clear();
    for (const r of res.rows) {
      const parsed = typeof r.state === 'string' ? JSON.parse(r.state) : r.state;
      rooms.set(r.code, {
        code: r.code,
        game: r.game || DEFAULT_GAME,
        state: parsed,
        updatedAt: Number(r.updated_at)
      });
    }
  }
};

module.exports = { saveRoom, deleteRoom, loadRooms, putRoomInState, roomUpdatedAt, countRooms, stateSlice, DEFAULT_GAME };
