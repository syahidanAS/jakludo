// Karakterisasi pemulihan room Ludo dari snapshot. Tes ini dibuat sebelum kerangka room (core/rooms/restore.js)
// dipasang, dan harus tetap lulus sesudahnya: perilaku yang dikunci di sini tidak boleh berubah kecuali batas umur.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-ludo-restore-char-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const registry = require('./registry');
const roomSnapshot = require('./snapshot');
const ludo = require('../../modules/ludo');
const { LOBBY_SEAT_GRACE_MS, ROOM_IDLE_TTL_MS } = require('../../modules/ludo/config');

const RESTART_MESSAGE = '🔄 Server dimulai ulang. Menunggu pemain tersambung kembali...';

test.after(() => {
  roomSnapshot.stateSlice.apply({ rows: [] });
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function humanPlayer(id, color, extra = {}) {
  return { id, userId: `user-${id}`, name: `Pemain ${id}`, color, isBot: false, sessionId: `sess-${id}`, items: {}, ...extra };
}

function botPlayer(id, color) {
  return { id, userId: null, name: `Bot ${id}`, color, isBot: true, items: {} };
}

// Snapshot Ludo minimal yang memuat field yang dibaca restore (sama bentuknya dengan snapshotRoom di store)
function roomState({ started = false, winner = null, players, turnPlayerId = null, creatorUserId = null } = {}) {
  const list = players || [];
  const turnIdx = turnPlayerId ? list.findIndex(p => p.id === turnPlayerId) : 0;
  return {
    host: list[0] ? list[0].id : null,
    groupId: null,
    players: list,
    started,
    turn: turnIdx < 0 ? 0 : turnIdx,
    pawns: {},
    dice: started ? 4 : null,
    rolling: true,
    animatingMove: null,
    message: 'Uji karakterisasi',
    history: [],
    chats: [],
    settings: { safeZones: true, blackHole: false, blackHoleMode: 'static' },
    matchmaking: null,
    hasMatchmakingBots: false,
    winner,
    creatorUserId,
    creatorSessionId: null
  };
}

// Pelepasan kursi dan penutupan room memancarkan event; io sungguhan belum dipasang di tes ini
function stubIo() {
  ludo.init({
    to: () => ({ emit: () => {} }),
    in: () => ({ socketsLeave: () => {} }),
    sockets: { adapter: { rooms: new Map() }, sockets: new Map() }
  });
}

function restoreWith(rows, { onResume = () => {} } = {}) {
  roomSnapshot.stateSlice.apply({
    rows: rows.map(({ code, state }) => ({ code, state: { ...state, code }, updated_at: Date.now() }))
  });
  ludo.restoreRooms({ onResume });
}

function cleanupRoom(code) {
  const room = ludo.rooms.get(code);
  if (room) ludo.adminCloseRoom(code, 'uji');
  registry.release(code);
}

test('room yang sedang main dipulihkan: pemain manusia terputus, giliran tetap pada pemain yang sama, onResume sekali', t => {
  t.mock.method(console, 'log', () => {});
  stubIo();
  const players = [humanPlayer('h1', 'red'), botPlayer('b1', 'blue'), humanPlayer('h2', 'green')];
  const calls = [];
  restoreWith(
    [{ code: 'CHRS1', state: roomState({ started: true, players, turnPlayerId: 'b1' }) }],
    { onResume: room => calls.push(room.code) }
  );

  const room = ludo.rooms.get('CHRS1');
  assert.ok(room, 'room harus ada di Map');
  assert.equal(registry.gameOf('CHRS1'), 'ludo');
  assert.deepEqual(calls, ['CHRS1'], 'room yang sedang main harus melanjutkan giliran tepat sekali');
  assert.equal(room.players[room.turn].id, 'b1', 'giliran tetap pada pemain yang sama setelah pemulihan');
  assert.equal(room.rolling, false, 'animasi kocokan yang terpotong restart tidak boleh tersisa');
  assert.equal(room.history[0].text, RESTART_MESSAGE);
  for (const p of room.players.filter(pl => !pl.isBot)) {
    assert.equal(p.connected, false, `${p.id} harus ditandai terputus`);
    assert.equal(typeof p.disconnectedAt, 'number');
  }
  const bot = room.players.find(pl => pl.isBot);
  assert.equal(bot.connected, undefined, 'bot tidak mendapat status koneksi');
  cleanupRoom('CHRS1');
});

test('room lobi dipulihkan: kursi pembuat ditahan, kursi lain dilepas setelah masa tenggang, onResume tidak dipanggil', t => {
  t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  stubIo();
  const creator = humanPlayer('h1', 'red');
  const guest = humanPlayer('h2', 'green');
  const calls = [];
  restoreWith(
    [{ code: 'CHLBY', state: roomState({ players: [creator, guest], creatorUserId: creator.userId }) }],
    { onResume: () => calls.push('resume') }
  );

  const room = ludo.rooms.get('CHLBY');
  assert.deepEqual(calls, [], 'lobi belum mulai, jadi tidak ada giliran yang dilanjutkan');
  assert.equal(room.players.length, 2);
  assert.ok(room.cleanupTimer, 'lobi harus punya timer pembersihan');

  t.mock.timers.tick(LOBBY_SEAT_GRACE_MS);
  const remaining = ludo.rooms.get('CHLBY');
  assert.ok(remaining, 'pembuat room ditahan selama room masih ada');
  assert.deepEqual(remaining.players.map(p => p.id), ['h1'], 'kursi tamu dilepas setelah masa tenggang');
  assert.match(remaining.history[0].text, /meninggalkan ruang tunggu/);
  cleanupRoom('CHLBY');
});

test('room selesai dipulihkan: onResume tidak dipanggil, room tetap ada sampai TTL', t => {
  t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  stubIo();
  const players = [humanPlayer('h1', 'red'), humanPlayer('h2', 'green')];
  const calls = [];
  restoreWith(
    [{ code: 'CHDON', state: roomState({ started: true, winner: 'red', players }) }],
    { onResume: () => calls.push('resume') }
  );

  assert.deepEqual(calls, []);
  assert.equal(ludo.rooms.has('CHDON'), true);
  t.mock.timers.tick(ROOM_IDLE_TTL_MS);
  assert.equal(ludo.rooms.has('CHDON'), false);
  assert.equal(registry.has('CHDON'), false);
  roomSnapshot.stateSlice.apply({ rows: [] });
});

// Satu-satunya perubahan perilaku Ludo di kerangka: snapshot yang lebih tua dari batas umur ditutup, tidak dipulihkan
test('snapshot Ludo yang lebih tua dari batas umur (default 30 menit) ditutup dan tidak dipulihkan', t => {
  t.mock.method(console, 'log', () => {});
  const players = [humanPlayer('h1', 'red'), humanPlayer('h2', 'green')];
  const calls = [];
  const old = Date.now() - (30 * 60 * 1000 + 5000);
  roomSnapshot.stateSlice.apply({
    rows: [{ code: 'CHTUA', game: 'ludo', state: { ...roomState({ started: true, players }), code: 'CHTUA' }, updated_at: old }]
  });
  ludo.restoreRooms({ onResume: () => calls.push('resume') });
  assert.equal(ludo.rooms.has('CHTUA'), false);
  assert.equal(registry.has('CHTUA'), false);
  assert.deepEqual(calls, []);
  assert.equal(roomSnapshot.loadRooms('ludo').some(r => r.code === 'CHTUA'), false, 'snapshot tua ditutup');
  roomSnapshot.stateSlice.apply({ rows: [] });
});

test('snapshot tanpa field game (format lama) dipulihkan sebagai room Ludo', t => {
  t.mock.method(console, 'log', () => {});
  const players = [humanPlayer('h1', 'red'), humanPlayer('h2', 'green')];
  // Baris lama tidak punya kolom game; pemulihan Ludo harus tetap mengambilnya
  roomSnapshot.stateSlice.apply({
    rows: [{ code: 'CHOLD', state: { ...roomState({ players, creatorUserId: 'user-h1' }), code: 'CHOLD' }, updated_at: Date.now() }]
  });
  ludo.restoreRooms({ onResume: () => {} });
  assert.equal(ludo.rooms.has('CHOLD'), true);
  assert.equal(registry.gameOf('CHOLD'), 'ludo');
  cleanupRoom('CHOLD');
  roomSnapshot.stateSlice.apply({ rows: [] });
});
