// Tes kode room lintas game lewat socket sungguhan: bentrok ditolak dan kode dilepas di setiap jalur penutupan.
// Pemulihan snapshot Ludo ada di room-codes.restore.test.js karena mengubah snapshot bersama.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-room-codes-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';
// Lobi chess dibuat kedaluwarsa cepat. Harus diset sebelum engine dimuat. Jangan terlalu kecil: tes lain
// butuh lobi Chess tetap hidup selama membuat room lain, dan CI bisa lambat.
process.env.CHESS_LOBBY_EXPIRE_MS = '1000';

const { io: ioClient } = require('socket.io-client');
const { server, shutdown } = require('../../index');
const registry = require('./registry');
const ludo = require('../../modules/ludo');
const chessEngine = require('../../modules/chess/engine');
const quizEngine = require('../../modules/quiz/engine');
const snakesEngine = require('../../modules/snakes/engine');

const { CODE_ALPHABET } = registry;
let url;
const clients = [];
let userCounter = 0;

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  setRandomIntForTest(null);
  clients.forEach(c => c.close());
  chessEngine.stopAllTimers();
  quizEngine.stopAllTimers();
  snakesEngine.stopAllTimers();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// Hanya pemanggilan registry yang dipengaruhi: crypto acak tetap dipakai untuk hal lain.
function setRandomIntForTest(fn) {
  return registry.setRandomIntForTest(fn);
}

// Memaksa generator kode mengeluarkan kode-kode tertentu berurutan, lalu kembali acak.
function forceNextCodes(codes) {
  const queue = codes.flatMap(code => [...code].map(ch => CODE_ALPHABET.indexOf(ch)));
  setRandomIntForTest((min, max) => (queue.length ? queue.shift() : crypto.randomInt(min, max)));
}

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('connect timeout')), 5000);
    c.on('connect', () => {
      clearTimeout(t);
      resolve(c);
    });
  });
}

function emitAck(c, event, payload) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
    c.emit(event, payload, res => {
      clearTimeout(t);
      resolve(res);
    });
  });
}

function once(c, event) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`event timeout: ${event}`)), 5000);
    c.once(event, payload => {
      clearTimeout(t);
      resolve(payload);
    });
  });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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
      name: `CodePlayer ${userCounter}`
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.token);
  return body;
}

// Buat room masing-masing game dan kembalikan kodenya. Setiap pembuatan memakai host baru.
async function createLudo(token) {
  const c = await connect();
  const joined = once(c, 'room:joined');
  c.emit('room:create', { token });
  return { client: c, code: (await joined).code };
}

async function createChess(token) {
  const c = await connect();
  const res = await emitAck(c, 'chess:room:create', { token, timeControl: '5+0' });
  assert.equal(res.ok, true);
  return { client: c, code: res.room.code };
}

async function createQuiz(token) {
  const c = await connect();
  const res = await emitAck(c, 'quiz:room:create', { token, monsterId: 'emberon' });
  assert.equal(res.ok, true);
  return { client: c, code: res.code };
}

async function createSnakes(token) {
  const c = await connect();
  await emitAck(c, 'social:identify', { token });
  const res = await emitAck(c, 'snakes:room:create', { token, maxPlayers: 2 });
  assert.equal(res.ok, true);
  return { client: c, code: res.roomCode };
}

// ==========================================
// BENTROK ANTAR GAME DITOLAK
// ==========================================

test('bentrok: kode room Ludo yang masih hidup tidak diberikan ke room Chess, dan Chess mendapat kode lain', async () => {
  const host = await registerUser('bnl');
  const ludoRoom = await createLudo(host.token);
  const ludoCode = ludoRoom.code;
  assert.equal(registry.gameOf(ludoCode), 'ludo');

  // Percobaan pertama Chess jatuh ke kode Ludo, percobaan berikutnya kode yang belum dipakai
  forceNextCodes([ludoCode, 'PQRST']);
  const chessHost = await registerUser('bnc');
  let chessRoom;
  try {
    chessRoom = await createChess(chessHost.token);
  } finally {
    setRandomIntForTest(null);
  }
  assert.equal(chessRoom.code, 'PQRST');
  assert.notEqual(chessRoom.code, ludoCode);
  assert.equal(registry.gameOf(ludoCode), 'ludo', 'kode Ludo tetap milik Ludo');
  assert.equal(registry.gameOf('PQRST'), 'chess');
  assert.equal(ludo.rooms.has(ludoCode), true);
  assert.equal(chessEngine.chessRooms.has('PQRST'), true);
});

test('bentrok: kode room Ular Tangga tidak diberikan ke room Quiz', async () => {
  const host = await registerUser('bns');
  const snakesRoom = await createSnakes(host.token);
  assert.equal(registry.gameOf(snakesRoom.code), 'snakes');

  forceNextCodes([snakesRoom.code, 'QRSTU']);
  const quizHost = await registerUser('bnq');
  let quizRoom;
  try {
    quizRoom = await createQuiz(quizHost.token);
  } finally {
    setRandomIntForTest(null);
  }
  assert.equal(quizRoom.code, 'QRSTU');
  assert.equal(registry.gameOf(snakesRoom.code), 'snakes');
  assert.equal(registry.gameOf('QRSTU'), 'quiz');
});

// ==========================================
// KODE DILEPAS: SEMUA KELUAR
// ==========================================

test('kode dilepas saat semua pemain keluar: Ludo, Chess, Quiz, dan Ular Tangga', async () => {
  const host = await registerUser('leave');

  const ludoRoom = await createLudo(host.token);
  ludoRoom.client.emit('room:leave', { code: ludoRoom.code });
  await sleep(50);
  assert.equal(ludo.rooms.has(ludoRoom.code), false);
  assert.equal(registry.has(ludoRoom.code), false);

  const chessRoom = await createChess(host.token);
  const chessLeave = await emitAck(chessRoom.client, 'chess:room:leave', { token: host.token, roomCode: chessRoom.code });
  assert.equal(chessLeave.ok, true);
  assert.equal(chessEngine.chessRooms.has(chessRoom.code), false);
  assert.equal(registry.has(chessRoom.code), false);

  const quizRoom = await createQuiz(host.token);
  const quizLeave = await emitAck(quizRoom.client, 'quiz:room:leave', { token: host.token, code: quizRoom.code });
  assert.equal(quizLeave.ok, true);
  assert.equal(quizEngine.quizRooms.has(quizRoom.code), false);
  assert.equal(registry.has(quizRoom.code), false);

  const snakesRoom = await createSnakes(host.token);
  const snakesLeave = await emitAck(snakesRoom.client, 'snakes:room:leave', { token: host.token, roomCode: snakesRoom.code });
  assert.equal(snakesLeave.ok, true);
  assert.equal(snakesEngine.snakesRooms.has(snakesRoom.code), false);
  assert.equal(registry.has(snakesRoom.code), false);
});

// ==========================================
// KODE DILEPAS: LOBI KEDALUWARSA
// ==========================================

test('kode dilepas saat lobi kedaluwarsa: Chess dan Ular Tangga', async () => {
  const host = await registerUser('exp');

  const chessRoom = await createChess(host.token);
  assert.equal(registry.gameOf(chessRoom.code), 'chess');
  // Lobi Chess kedaluwarsa setelah CHESS_LOBBY_EXPIRE_MS (1000 ms)
  await sleep(1500);
  assert.equal(chessEngine.chessRooms.has(chessRoom.code), false);
  assert.equal(registry.has(chessRoom.code), false);

  snakesEngine.setTimings({ lobbyExpireMs: 60 });
  try {
    const snakesRoom = await createSnakes(host.token);
    assert.equal(registry.gameOf(snakesRoom.code), 'snakes');
    await sleep(300);
    assert.equal(snakesEngine.snakesRooms.has(snakesRoom.code), false);
    assert.equal(registry.has(snakesRoom.code), false);
  } finally {
    snakesEngine.setTimings({ lobbyExpireMs: 5 * 60 * 1000 });
  }
});

// ==========================================
// KODE DILEPAS: SELESAI
// ==========================================

test('kode dilepas saat pertandingan Ular Tangga selesai karena lawan manusia keluar dan tinggal bot', async () => {
  const human = await registerUser('fin');
  snakesEngine.setTimings({
    humanSearchTimeoutMs: 60,
    botActionDelayMinMs: 20,
    botActionDelayMaxMs: 40,
    turnTimeoutMs: 30000
  });
  try {
    const c = await connect();
    await emitAck(c, 'social:identify', { token: human.token });
    const before = new Set(snakesEngine.snakesRooms.keys());
    await emitAck(c, 'snakes:matchmaking:join', { token: human.token });

    // Menunggu bot pengganti dan pertandingan berjalan
    let code = null;
    for (let i = 0; i < 100 && !code; i++) {
      await sleep(20);
      for (const room of snakesEngine.snakesRooms.values()) {
        if (!before.has(room.code) && room.status === 'playing') code = room.code;
      }
    }
    assert.ok(code, 'pertandingan melawan bot harus berjalan');
    assert.equal(registry.gameOf(code), 'snakes');

    const left = await emitAck(c, 'snakes:room:leave', { token: human.token, roomCode: code });
    assert.equal(left.ok, true);
    assert.equal(snakesEngine.snakesRooms.has(code), false);
    assert.equal(registry.has(code), false);
  } finally {
    snakesEngine.setTimings({
      humanSearchTimeoutMs: 15000,
      botActionDelayMinMs: 80,
      botActionDelayMaxMs: 120,
      turnTimeoutMs: 30000
    });
  }
});

// ==========================================
// KODE DILEPAS: DIBATALKAN (ADMIN DAN RESTART)
// ==========================================

test('kode dilepas saat room dibatalkan admin: Ludo, Chess, Quiz, dan Ular Tangga', async () => {
  const host = await registerUser('adm');

  const ludoRoom = await createLudo(host.token);
  assert.equal(ludo.adminCloseRoom(ludoRoom.code, 'uji').ok, true);
  assert.equal(registry.has(ludoRoom.code), false);

  const chessRoom = await createChess(host.token);
  assert.equal(chessEngine.adminCloseRoom(chessRoom.code, 'uji').ok, true);
  assert.equal(registry.has(chessRoom.code), false);

  const quizRoom = await createQuiz(host.token);
  assert.equal(quizEngine.adminCloseRoom(quizRoom.code, 'uji').ok, true);
  assert.equal(registry.has(quizRoom.code), false);

  const snakesRoom = await createSnakes(host.token);
  assert.equal(snakesEngine.adminCloseRoom(snakesRoom.code, 'uji').ok, true);
  assert.equal(registry.has(snakesRoom.code), false);
});

test('kode dilepas saat server dimatikan: room Chess, Quiz, dan Ular Tangga yang masih hidup', async () => {
  const host = await registerUser('shut');

  const chessRoom = await createChess(host.token);
  const quizRoom = await createQuiz(host.token);
  const snakesRoom = await createSnakes(host.token);
  assert.equal(registry.has(chessRoom.code), true);
  assert.equal(registry.has(quizRoom.code), true);
  assert.equal(registry.has(snakesRoom.code), true);

  chessEngine.closeAllRoomsForShutdown();
  quizEngine.closeAllRoomsForShutdown();
  snakesEngine.closeAllRoomsForShutdown();

  assert.equal(registry.has(chessRoom.code), false);
  assert.equal(registry.has(quizRoom.code), false);
  assert.equal(registry.has(snakesRoom.code), false);
});
