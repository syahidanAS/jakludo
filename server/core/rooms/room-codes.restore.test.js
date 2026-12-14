// Pemulihan room Ludo dari snapshot dan kode room-nya. Kode snapshot harus diklaim di registry sebelum room
// baru boleh dibuat, dan kode dilepas saat room yang dipulihkan ditutup (TTL tanpa pemain, atau sudah selesai).
// File ini terpisah karena mengubah snapshot bersama; room hidup dari tes lain tidak boleh ikut terpulihkan.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-room-restore-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';

const { io: ioClient } = require('socket.io-client');
const { server, shutdown } = require('../../index');
const registry = require('./registry');
const roomSnapshot = require('./snapshot');
const ludo = require('../../modules/ludo');
const { ROOM_IDLE_TTL_MS } = require('../../modules/ludo/config');
const chessEngine = require('../../modules/chess/engine');

const { CODE_ALPHABET } = registry;
let url;
const clients = [];

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  registry.setRandomIntForTest(null);
  clients.forEach(c => c.close());
  chessEngine.stopAllTimers();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function forceNextCodes(codes) {
  const queue = codes.flatMap(code => [...code].map(ch => CODE_ALPHABET.indexOf(ch)));
  registry.setRandomIntForTest((min, max) => (queue.length ? queue.shift() : crypto.randomInt(min, max)));
}

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

function emitAck(c, event, payload) {
  return new Promise(resolve => c.emit(event, payload, res => resolve(res)));
}

let userCounter = 0;
async function registerUser(prefix) {
  userCounter += 1;
  const username = `${prefix}${userCounter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Password#123',
      name: `RestorePlayer ${userCounter}`
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  return body;
}

// Snapshot room Ludo minimal. Tanpa pemain, room lobi dan room selesai bisa diuji tanpa socket.
function snapshotState({ started = false, winner = null } = {}) {
  return {
    host: null,
    groupId: null,
    players: [],
    started,
    turn: 0,
    pawns: {},
    message: 'Uji pemulihan',
    history: [],
    chats: [],
    settings: { safeZones: true, blackHole: false, blackHoleMode: 'static' },
    matchmaking: null,
    hasMatchmakingBots: false,
    winner,
    creatorUserId: null,
    creatorSessionId: null
  };
}

// Mengganti isi snapshot dengan room yang diberikan, lalu memulihkannya seperti saat start.
// state wajib memuat code, seperti snapshot sungguhan (snapshotRoom menyalin seluruh field room).
function restoreSnapshot(rooms) {
  roomSnapshot.stateSlice.apply({
    rows: rooms.map(({ code, state }) => ({ code, state: { ...state, code }, updated_at: Date.now() }))
  });
  ludo.restoreRooms({ onResume: () => {} });
}

test('kode snapshot Ludo di-claim saat restore, sehingga room Chess yang dibuat sesudahnya tidak memakainya', async t => {
  t.mock.method(console, 'log', () => {});
  const host = await registerUser('rst');
  const cHost = await connect();

  restoreSnapshot([{ code: 'KLMNP', state: snapshotState() }]);
  assert.equal(ludo.rooms.has('KLMNP'), true);
  assert.equal(registry.gameOf('KLMNP'), 'ludo');

  // Percobaan pertama Chess jatuh ke kode hasil restore, percobaan berikutnya kode lain
  forceNextCodes(['KLMNP', 'RSTUV']);
  let created;
  try {
    created = await emitAck(cHost, 'chess:room:create', { token: host.token, timeControl: '5+0' });
  } finally {
    registry.setRandomIntForTest(null);
  }
  assert.equal(created.ok, true);
  assert.equal(created.room.code, 'RSTUV');
  assert.equal(registry.gameOf('KLMNP'), 'ludo');

  // Bersihkan room restore agar tidak memengaruhi tes berikutnya
  ludo.adminCloseRoom('KLMNP', 'uji');
  chessEngine.adminCloseRoom('RSTUV', 'uji');
  roomSnapshot.stateSlice.apply({ rows: [] });
});

test('snapshot dengan kode yang sudah dipakai game lain dilewati dan tidak mengganggu game itu', t => {
  const errors = t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  registry.claim('ZYXWV', 'chess');

  restoreSnapshot([{ code: 'ZYXWV', state: snapshotState() }]);

  assert.equal(ludo.rooms.has('ZYXWV'), false, 'room Ludo tidak boleh menimpa kode milik chess');
  assert.equal(registry.gameOf('ZYXWV'), 'chess');
  assert.equal(errors.mock.callCount(), 1);
  registry.release('ZYXWV');
  roomSnapshot.stateSlice.apply({ rows: [] });
});

test('kode dilepas saat room Ludo dari snapshot ditutup karena lobi tidak punya pemain tersambung setelah TTL', t => {
  t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });

  restoreSnapshot([{ code: 'LOBBY', state: snapshotState() }]);
  assert.equal(ludo.rooms.has('LOBBY'), true);
  assert.equal(registry.gameOf('LOBBY'), 'ludo');

  t.mock.timers.tick(ROOM_IDLE_TTL_MS);
  assert.equal(ludo.rooms.has('LOBBY'), false);
  assert.equal(registry.has('LOBBY'), false);
  roomSnapshot.stateSlice.apply({ rows: [] });
});

test('kode dilepas saat room Ludo dari snapshot yang sudah selesai ditutup setelah TTL', t => {
  t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });

  restoreSnapshot([{ code: 'DONEX', state: snapshotState({ started: true, winner: 'red' }) }]);
  assert.equal(ludo.rooms.has('DONEX'), true);
  assert.equal(registry.gameOf('DONEX'), 'ludo');

  t.mock.timers.tick(ROOM_IDLE_TTL_MS);
  assert.equal(ludo.rooms.has('DONEX'), false);
  assert.equal(registry.has('DONEX'), false);
  roomSnapshot.stateSlice.apply({ rows: [] });
});
