// Aturan Coins yang diubah admin (B9) berlaku untuk pertandingan BARU. Pertandingan yang sudah mulai tetap
// memakai aturan saat mulai (snapshot di room/match). Tes ini mengubah aturan lewat API admin di tengah pertandingan.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-rewards-match-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';

const { io: ioClient } = require('socket.io-client');
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const authApi = () => require('../../modules/auth');
const usersApi = () => require('../../modules/users');
const lobby = require('../ludo/lobby');
const ludoStore = require('../ludo/store');
const leaderboard = require('../leaderboard');
const chessEngine = require('../chess/engine');
const rewards = require('./index');

let url = '';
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

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const coins = userId => leaderboard.getUserPoints(userId);

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

function emitAck(c, event, payload) {
  return new Promise(resolve => c.emit(event, payload, res => resolve(res)));
}

let counter = 0;
async function registerUser(prefix, { admin = false } = {}) {
  counter += 1;
  const username = `${prefix}${counter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  if (admin) await usersApi().setUserRole(body.user.id, 'admin');
  return body;
}

async function adminPut(token, game, rules) {
  const res = await fetch(`${url}/api/admin/rewards/rules/${game}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ rules })
  });
  return { status: res.status, body: await res.json() };
}

// ---------- Catur: hadiah menang 15 (bawaan) ----------

async function startChessMatch() {
  const host = await registerUser('rmh');
  const guest = await registerUser('rmg');
  const hostC = await connect();
  const guestC = await connect();
  const created = await emitAck(hostC, 'chess:room:create', { token: host.token, timeControl: '5+0', preferredSide: 'w' });
  assert.equal(created.ok, true, created.error);
  const code = created.roomCode;
  const joined = await emitAck(guestC, 'chess:room:join', { code, token: guest.token });
  assert.equal(joined.ok, true, joined.error);
  await emitAck(hostC, 'chess:player:ready', { code, token: host.token, ready: true });
  const started = await emitAck(guestC, 'chess:player:ready', { code, token: guest.token, ready: true });
  assert.equal(started.ok, true, started.error);
  return { host, guest, hostC, guestC, code };
}

// Empat langkah (putih menang dengan hitam menyerah setelah empat langkah, syarat minimal hadiah menyerah)
async function playFourMoves({ host, guest, hostC, guestC, code }) {
  const steps = [
    [hostC, host, 'e2', 'e4'],
    [guestC, guest, 'e7', 'e5'],
    [hostC, host, 'g1', 'f3'],
    [guestC, guest, 'b8', 'c6']
  ];
  for (const [c, user, from, to] of steps) {
    const res = await emitAck(c, 'chess:move', { code, token: user.token, from, to });
    assert.equal(res.ok, true, res.error);
  }
}

function resignAndWaitReward(guestC, guest, code) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('MatchCompleted tidak datang')), 3000);
    guestC.once('MatchCompleted', payload => {
      if (payload.roomCode !== code) return;
      clearTimeout(timer);
      resolve(payload);
    });
    emitAck(guestC, 'chess:resign', { code, token: guest.token }).then(res => assert.equal(res.ok, true, res.error));
  });
}

test('catur: menang di tengah pertandingan tetap memakai aturan saat mulai; pertandingan baru memakai aturan baru', async () => {
  const admin = await registerUser('rmadmin', { admin: true });
  const m1 = await startChessMatch();
  const room1 = chessEngine.getRoom(m1.code);
  assert.equal(room1.match.rewardRules.win, 15, 'snapshot memuat aturan bawaan saat mulai');

  await playFourMoves(m1);
  const changed = await adminPut(admin.token, 'chess', { ...rewards.getRules('chess'), win: 40 });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(rewards.getRules('chess').win, 40);
  assert.equal(chessEngine.getRoom(m1.code).match.rewardRules.win, 15, 'snapshot pertandingan berjalan tidak berubah');

  const before1 = coins(m1.host.user.id);
  const done1 = await resignAndWaitReward(m1.guestC, m1.guest, m1.code);
  assert.equal(done1.rewardCoins, 15, 'pertandingan yang sudah berjalan memakai nilai lama');
  assert.equal(coins(m1.host.user.id) - before1, 15);

  const m2 = await startChessMatch();
  assert.equal(chessEngine.getRoom(m2.code).match.rewardRules.win, 40, 'pertandingan baru memakai nilai baru');
  await playFourMoves(m2);
  const done2 = await resignAndWaitReward(m2.guestC, m2.guest, m2.code);
  assert.equal(done2.rewardCoins, 40);

  await rewards.resetRules('chess');
  assert.equal(rewards.getRules('chess').win, 15);
});

// ---------- Ludo: hadiah 30 untuk juara di dua pemain, plus bonus harian 5 ----------

async function startLudoMatch(token) {
  const host = await connect();
  host.emit('room:create', { token });
  const { code } = await new Promise(resolve => host.once('room:joined', resolve));
  lobby.setMatchmakingTimeoutMs(50);
  try {
    await emitAck(host, 'room:find_random', { targetPlayers: 2 });
    await wait(180);
  } finally {
    lobby.setMatchmakingTimeoutMs(null);
  }
  const room = rooms.get(code);
  assert.equal(room.started, true);
  return { host, code, room };
}

// Menang dengan satu langkah: bidak manusia tinggal satu langkah dari garis akhir.
async function finishLudoByWinning({ host, code, room }) {
  const human = room.players[0];
  clearTimeout(room.turnTimer);
  clearTimeout(room.botTimeout);
  room.turn = 0;
  room.dice = 2;
  room.pawns[human.id] = [42, 44, 44, 44];
  host.emit('game:move', { pawn: 0 });
  await wait(2 * 220 + 600);
  assert.equal(room.winner, human.id);
  return human;
}

test('Ludo: aturan yang diubah saat pertandingan berjalan tidak mengubah hadiah pertandingan itu, pertandingan berikutnya memakai nilai baru', async () => {
  const admin = await registerUser('rmladmin', { admin: true });
  const player = await registerUser('rmlud');
  // Lawan bot matchmaking tidak dihitung kecuali admin menyalakan countBotMatches. Dinyalakan dulu supaya
  // pertandingan ini (lawan bot) tetap memberi hadiah dan snapshot yang diuji tetap bermakna.
  const enable = await adminPut(admin.token, 'ludo', { ...rewards.getRules('ludo'), countBotMatches: true });
  assert.equal(enable.status, 200, JSON.stringify(enable.body));
  const match1 = await startLudoMatch(player.token);
  assert.equal(match1.room.rewardRules.placement[2][0], 30, 'snapshot Ludo memuat aturan bawaan saat mulai');
  assert.equal(match1.room.rewardRules.countBotMatches, true, 'snapshot memuat flag yang berlaku saat mulai');

  const changed = await adminPut(admin.token, 'ludo', {
    ...rewards.getRules('ludo'),
    placement: { 2: [50, 5], 3: [30, 15, 5], 4: [30, 20, 15, 5] },
    dailyBonus: 5
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(match1.room.rewardRules.placement[2][0], 30, 'pertandingan berjalan tetap memakai nilai lama');

  // Snapshot room ikut tersimpan ke snapshot Ludo (B5), jadi pemulihan memakai nilai yang sama
  const stored = ludoStore.snapshotRoom(match1.room);
  assert.equal(stored.rewardRules.placement[2][0], 30);

  const before1 = coins(player.user.id);
  await finishLudoByWinning(match1);
  assert.equal(coins(player.user.id) - before1, 35, 'hadiah pertandingan 1: 30 + bonus harian 5 (aturan lama)');

  const player2 = await registerUser('rmlud2');
  const match2 = await startLudoMatch(player2.token);
  assert.equal(match2.room.rewardRules.placement[2][0], 50, 'pertandingan baru memakai nilai baru');
  const before2 = coins(player2.user.id);
  await finishLudoByWinning(match2);
  assert.equal(coins(player2.user.id) - before2, 55, 'hadiah pertandingan 2: 50 + bonus harian 5');

  await rewards.resetRules('ludo');
  assert.equal(rewards.getRules('ludo').placement[2][0], 30);
});
