// Tes karakterisasi alur siklus hidup catur sebelum pemulihan dari snapshot (B6). Menguji perilaku yang HARUS tetap
// sama: menyerah dan remis mengakhiri pertandingan tepat sekali, penutupan room membatalkan match tanpa langkah
// dan melepas kode, dan sambung ulang ke room yang sedang main mengembalikan FEN serta riwayat langkah yang sama.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-chess-lifecycle-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const { io: ioClient } = require('socket.io-client');
const { server, shutdown } = require('../../index');
const chessEngine = require('./engine');
const chessStore = require('./store');
const roomCodes = require('../../core/rooms/registry');
const events = require('../../core/events');

let url;
const clients = [];

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach(c => c.close());
  chessEngine.stopAllTimers();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

function emitAck(c, event, payload) {
  return new Promise(resolve => c.emit(event, payload, res => resolve(res)));
}

function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() > deadline) return reject(new Error(`timeout: ${label}`));
      setTimeout(tick, 25);
    };
    tick();
  });
}

let userCounter = 0;
async function registerUser(prefix = 'lc') {
  userCounter += 1;
  const username = `${prefix}${userCounter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Password#123',
      name: `LifecyclePlayer ${userCounter}`
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  return body;
}

// Host (putih) dan tamu (hitam) siap main lewat jalur lobi privat biasa
async function startPrivateMatch() {
  const host = await registerUser('lh');
  const guest = await registerUser('lg');
  const hostC = await connect();
  const guestC = await connect();

  const created = await emitAck(hostC, 'chess:room:create', { token: host.token, timeControl: '5+0', preferredSide: 'w' });
  assert.equal(created.ok, true);
  const code = created.roomCode;
  const joined = await emitAck(guestC, 'chess:room:join', { code, token: guest.token });
  assert.equal(joined.ok, true);
  await emitAck(hostC, 'chess:player:ready', { code, token: host.token, ready: true });
  const started = await emitAck(guestC, 'chess:player:ready', { code, token: guest.token, ready: true });
  assert.equal(started.ok, true);
  const room = chessEngine.getRoom(code);
  assert.equal(room.phase, 'playing');
  return { host, guest, hostC, guestC, code, room };
}

test('karakterisasi: menyerah mengakhiri pertandingan tepat sekali, match:finished sekali, dan permintaan kedua ditolak', async () => {
  const { host, guest, hostC, guestC, code, room } = await startPrivateMatch();
  const matchId = room.match.id;

  const finished = [];
  const off = events.on('match:finished', payload => {
    if (payload.roomCode === code) finished.push(payload);
  });
  let completedEvents = 0;
  guestC.on('MatchCompleted', payload => {
    if (payload.roomCode === code) completedEvents += 1;
  });

  const moved = await emitAck(hostC, 'chess:move', { code, token: host.token, from: 'e2', to: 'e4' });
  assert.equal(moved.ok, true, moved.error);

  const resigned = await emitAck(guestC, 'chess:resign', { code, token: guest.token });
  assert.equal(resigned.ok, true, resigned.error);
  assert.equal(resigned.result, '1-0');

  const again = await emitAck(hostC, 'chess:resign', { code, token: host.token });
  assert.equal(again.ok, false, 'pertandingan yang sudah selesai tidak boleh menyerah lagi');

  await waitFor(() => completedEvents >= 1, 2000, 'MatchCompleted diterima');
  off();
  assert.equal(finished.length, 1, 'match:finished tepat sekali');
  assert.equal(finished[0].reason, 'resigned');
  assert.equal(completedEvents, 1, 'MatchCompleted tepat sekali');
  assert.equal(chessEngine.getRoom(code).match.id, matchId);
  assert.equal(chessEngine.getRoom(code).match.status, 'completed');
});

test('karakterisasi: tawaran remis yang diterima mengakhiri pertandingan dengan draw_agreement sekali', async () => {
  const { host, guest, hostC, guestC, code } = await startPrivateMatch();

  const finished = [];
  const off = events.on('match:finished', payload => {
    if (payload.roomCode === code) finished.push(payload);
  });

  const offered = await emitAck(hostC, 'chess:draw:offer', { code, token: host.token });
  assert.equal(offered.ok, true, offered.error);
  const accepted = await emitAck(guestC, 'chess:draw:accept', { code, token: guest.token });
  assert.equal(accepted.ok, true, accepted.error);

  const late = await emitAck(guestC, 'chess:draw:accept', { code, token: guest.token });
  assert.equal(late.ok, false);
  off();

  assert.equal(finished.length, 1, 'match:finished tepat sekali');
  assert.equal(finished[0].reason, 'draw_agreement');
  assert.equal(chessEngine.getRoom(code).match.result, '1/2-1/2');
});

test('karakterisasi: room lobi yang ditutup admin melepas kode dan membatalkan match tanpa langkah', async () => {
  const { code, room } = await startPrivateMatch();
  const matchId = room.match.id;
  assert.equal(roomCodes.gameOf(code), 'chess', 'kode room tercatat di registry');

  const closed = chessEngine.adminCloseRoom(code, 'uji karakterisasi');
  assert.equal(closed.ok, true);
  assert.equal(chessEngine.getRoom(code), undefined, 'room hilang dari Map');
  assert.equal(roomCodes.has(code), false, 'kode dilepas dari registry');
  assert.equal(chessEngine.getActiveRoomForUser(room.players[0].userId), null, 'userActiveRoom dibersihkan');

  const detail = chessStore.getMatchDetail(matchId);
  assert.equal(detail?.status, 'cancelled', 'match tanpa langkah dibatalkan saat room ditutup');
});

test('karakterisasi: sambung ulang ke room yang sedang main mengembalikan FEN dan riwayat langkah yang sama', async () => {
  const { host, hostC, code, room } = await startPrivateMatch();

  const moved = await emitAck(hostC, 'chess:move', { code, token: host.token, from: 'e2', to: 'e4' });
  assert.equal(moved.ok, true, moved.error);
  const before = chessEngine.getRoom(code).match;
  const beforeFen = before.currentFen;
  const beforeMoves = before.moves.length;

  // Putus koneksi host, tunggu engine menandainya terputus, lalu sambung ulang dengan token yang sama
  hostC.disconnect();
  await waitFor(() => room.players.find(p => p.userId === host.user.id).connected === false, 2000, 'host ditandai terputus');

  const rejoinC = await connect();
  const rejoined = await emitAck(rejoinC, 'chess:room:join', { code, token: host.token });
  assert.equal(rejoined.ok, true, rejoined.error);
  assert.equal(rejoined.reconnected, true);
  assert.equal(rejoined.room.match.currentFen, beforeFen);
  assert.equal(rejoined.room.match.moves.length, beforeMoves);
  assert.equal(rejoined.room.match.currentTurn, 'b');
});
