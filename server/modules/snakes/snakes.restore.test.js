// Pemulihan room Ular Tangga dari snapshot (core/rooms/restore.js). "Restart" di sini memakai pola yang sama dengan
// tes room-codes.restore: state memori dibuang (closeAllRoomsForShutdown, seperti proses berhenti), lalu snapshot
// dipulihkan. Restart sungguhan lewat proses anak ada di snakes.restart.test.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-snakes-restore-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
delete process.env.ROOM_RESTORE_MAX_AGE_MS;

const { server, shutdown } = require('../../index');
const appConfig = require('../../core/config');
const leaderboard = require('../leaderboard');
const events = require('../../core/events');
const registry = require('../../core/rooms/registry');
const roomSnapshot = require('../../core/rooms/snapshot');
const roomRestore = require('../../core/rooms/restore');
const snakesEngine = require('./engine');

const MINUTE = 60 * 1000;
let url;
let userCounter = 0;

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  snakesEngine.stopAllTimers();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function registerUser(prefix) {
  userCounter += 1;
  const username = `${prefix}${userCounter}${Date.now().toString(36).slice(-3)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Password#123',
      name: `SnakesRestore ${userCounter}`
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.token);
  return body;
}

function createLobby(host, guest) {
  const created = snakesEngine.createPrivateRoom(null, { token: host.token, maxPlayers: 2 });
  assert.equal(created.ok, true, created.error);
  const joined = snakesEngine.joinPrivateRoom(null, { token: guest.token, code: created.roomCode });
  assert.equal(joined.ok, true, joined.error);
  return created.roomCode;
}

function startGame(host, code) {
  const started = snakesEngine.startPrivateRoom(null, { token: host.token, code });
  assert.equal(started.ok, true, started.error);
}

function roomOf(code) {
  return snakesEngine.snakesRooms.get(code);
}

// Pemain yang giliannya sekarang, dipetakan ke akun yang memegang token-nya
function currentAccount(code, accounts) {
  const room = roomOf(code);
  const current = room.players[room.turnIndex];
  return accounts.find(a => a.user.id === current.user_id);
}

function rollAsCurrent(code, accounts) {
  const account = currentAccount(code, accounts);
  const res = snakesEngine.handleRollDice(null, { token: account.token, roomCode: code });
  assert.equal(res.ok, true, res.error);
  return res;
}

// Simulasi restart: state memori dibuang seperti saat proses berhenti, lalu snapshot dipulihkan
function restartInProcess(opts = {}) {
  snakesEngine.closeAllRoomsForShutdown();
  return roomRestore.restoreRooms('snakes', opts);
}

function positionsOf(room) {
  return room.players.map(p => [p.id, p.position]);
}

test('lobi dipulihkan: kode dan id room tetap, pemain ditandai terputus, dan keduanya bisa tersambung ulang', async () => {
  const host = await registerUser('lbhost');
  const guest = await registerUser('lbguest');
  const code = createLobby(host, guest);
  const idBefore = roomOf(code).id;

  restartInProcess();

  const room = roomOf(code);
  assert.ok(room, 'room lobi harus kembali');
  assert.equal(room.status, 'waiting');
  assert.equal(room.id, idBefore);
  assert.equal(room.players.length, 2);
  assert.ok(room.players.every(p => p.connected === false), 'belum ada pemain yang tersambung ulang');
  assert.equal(registry.gameOf(code), 'snakes', 'kode diklaim untuk ular tangga');

  const hostBack = snakesEngine.joinPrivateRoom(null, { token: host.token, code });
  assert.equal(hostBack.ok, true, hostBack.error);
  assert.equal(hostBack.reconnected, true);
  const guestBack = snakesEngine.joinPrivateRoom(null, { token: guest.token, code });
  assert.equal(guestBack.reconnected, true);
  assert.ok(roomOf(code).players.every(p => p.connected === true));
  assert.equal(snakesEngine.userActiveRoom.get(host.user.id), code, 'userActiveRoom dibangun ulang');

  snakesEngine.adminCloseRoom(code, 'uji');
});

test('menutup room menghapus snapshot, sedangkan shutdown tidak', async () => {
  const host = await registerUser('shdhost');
  const guest = await registerUser('shdguest');
  const code = createLobby(host, guest);
  const hasSnapshot = () => roomSnapshot.loadRooms('snakes').some(r => r.code === code);

  snakesEngine.closeAllRoomsForShutdown();
  assert.equal(hasSnapshot(), true, 'shutdown tidak boleh menghapus snapshot');

  roomRestore.restoreRooms('snakes');
  snakesEngine.adminCloseRoom(code, 'uji');
  assert.equal(hasSnapshot(), false, 'room yang ditutup tidak boleh meninggalkan snapshot');
  assert.equal(registry.has(code), false);
});

test('permainan berjalan: posisi, giliran, dan riwayat lanjut dari titik yang sama, lalu giliran dan timer berjalan lagi', async () => {
  const host = await registerUser('rsthost');
  const guest = await registerUser('rstguest');
  const accounts = [host, guest];
  const code = createLobby(host, guest);
  startGame(host, code);
  for (let i = 0; i < 4; i++) rollAsCurrent(code, accounts);

  const before = roomOf(code);
  const expected = {
    status: before.status,
    turnNumber: before.turnNumber,
    turnIndex: before.turnIndex,
    currentTurnPlayerId: before.currentTurnPlayerId,
    positions: positionsOf(before),
    moveLog: before.moveLog.map(m => m.id)
  };

  // Timer giliran dipersingkat sebelum restart supaya giliran berikutnya bisa dibuktikan berjalan
  const previousTimings = snakesEngine.getTimings();
  snakesEngine.setTimings({ ...previousTimings, turnTimeoutMs: 150 });
  try {
    restartInProcess();
    const after = roomOf(code);
    assert.equal(after.status, expected.status);
    assert.equal(after.turnNumber, expected.turnNumber);
    assert.equal(after.turnIndex, expected.turnIndex);
    assert.equal(after.currentTurnPlayerId, expected.currentTurnPlayerId);
    assert.deepEqual(positionsOf(after), expected.positions, 'posisi bidak tidak berubah');
    assert.ok(after.players.filter(p => p.player_type === 'human').every(p => p.status === 'disconnected' && !p.connected),
      'pemain manusia ditandai terputus sampai tersambung ulang');
    assert.deepEqual(after.moveLog.map(m => m.id), expected.moveLog, 'riwayat langkah tidak berubah');
    assert.equal(after.rollingLock, false);

    // Timer giliran terpasang ulang: tanpa aksi pemain, giliran berpindah otomatis
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.ok(roomOf(code).turnNumber > expected.turnNumber, 'giliran harus berjalan lagi setelah pemulihan');
  } finally {
    snakesEngine.setTimings(previousTimings);
  }

  snakesEngine.adminCloseRoom(code, 'uji');
});

test('permainan selesai: hadiah dan match:finished tepat sekali, dan tidak diulang oleh pemulihan', async () => {
  const host = await registerUser('finhost');
  const guest = await registerUser('finguest');
  const accounts = [host, guest];
  const code = createLobby(host, guest);
  startGame(host, code);

  const finished = [];
  const stopListening = events.on('match:finished', payload => {
    if (payload.roomCode === code) finished.push(payload);
  });
  try {
    // Alasan keluar hanya memenuhi syarat hadiah bila sudah ada cukup giliran dan langkah
    while (roomOf(code).status === 'playing' && roomOf(code).turnNumber < 8) rollAsCurrent(code, accounts);
    assert.equal(roomOf(code).status, 'playing', 'pertandingan belum boleh selesai saat uji');

    const pointsBefore = leaderboard.getUserPoints(host.user.id);
    const leave = snakesEngine.leaveRoom(null, { token: guest.token, roomCode: code });
    assert.equal(leave.ok, true);
    // Penyelesaian (hadiah ke database) berjalan setelah giliran event loop berikutnya
    await new Promise(resolve => setImmediate(resolve));

    const done = roomOf(code);
    assert.equal(done.status, 'finished');
    assert.equal(done.finishReason, 'opponent_left');
    assert.equal(done.winnerUserId, host.user.id);
    assert.equal(done.rewardCoins, 15, 'hadiah menang melawan manusia sesuai config rewards');
    assert.equal(finished.length, 1, 'match:finished sekali saat selesai');
    assert.equal(finished[0].awards[host.user.id].points, 15);
    assert.equal(leaderboard.getUserPoints(host.user.id) - pointsBefore, 15, 'poin pemenang bertambah sekali');

    restartInProcess();
    const restored = roomOf(code);
    assert.equal(restored.status, 'finished');
    assert.equal(restored.historyRecorded, true, 'tanda sudah dicatat ikut tersimpan di snapshot');
    assert.equal(restored.rewardCoins, 15);
    assert.equal(finished.length, 1, 'pemulihan tidak boleh memicu match:finished lagi');
    assert.equal(leaderboard.getUserPoints(host.user.id) - pointsBefore, 15, 'pemulihan tidak boleh menambah poin lagi');

    // Pemain yang masih di room menutupnya: tidak ada penyelesaian ulang
    const hostLeft = snakesEngine.leaveRoom(null, { token: host.token, roomCode: code });
    assert.equal(hostLeft.ok, true);
    assert.equal(finished.length, 1);
    assert.equal(roomOf(code), undefined, 'room selesai ditutup setelah pemain terakhir keluar');
    assert.equal(roomSnapshot.loadRooms('snakes').some(r => r.code === code), false);
  } finally {
    stopListening();
  }
});

test('snapshot ular tangga yang lebih tua dari batas pemulihan ditutup dan tidak dipulihkan', async () => {
  const host = await registerUser('agehost');
  const guest = await registerUser('ageguest');
  const code = createLobby(host, guest);

  snakesEngine.closeAllRoomsForShutdown();
  const summary = roomRestore.restoreRooms('snakes', { now: Date.now() + 31 * MINUTE });

  assert.equal(roomOf(code), undefined, 'room yang terlalu tua tidak boleh kembali');
  assert.equal(registry.has(code), false, 'kodenya tidak diklaim');
  assert.equal(roomSnapshot.loadRooms('snakes').some(r => r.code === code), false, 'snapshot ditutup');
  assert.ok(summary.closed >= 1);
});

test('batas umur ular tangga bisa diatur lewat ROOM_RESTORE_MAX_AGE_MS', async () => {
  const host = await registerUser('envhost');
  const guest = await registerUser('envguest');
  const code = createLobby(host, guest);
  const saved = process.env.ROOM_RESTORE_MAX_AGE_MS;
  process.env.ROOM_RESTORE_MAX_AGE_MS = String(10 * MINUTE);
  appConfig.reload();
  try {
    snakesEngine.closeAllRoomsForShutdown();
    // Masih dalam batas 10 menit: dipulihkan
    roomRestore.restoreRooms('snakes', { now: Date.now() + 5 * MINUTE });
    assert.ok(roomOf(code), 'snapshot 5 menit masih dipulihkan saat batas 10 menit');
    snakesEngine.closeAllRoomsForShutdown();
    // Melewati 10 menit: ditutup
    roomRestore.restoreRooms('snakes', { now: Date.now() + 11 * MINUTE });
    assert.equal(roomOf(code), undefined);
  } finally {
    if (saved === undefined) delete process.env.ROOM_RESTORE_MAX_AGE_MS;
    else process.env.ROOM_RESTORE_MAX_AGE_MS = saved;
    appConfig.reload();
  }
});
