// Karakterisasi B4: kasus hadiah Coins yang belum dikunci match-rewards.characterization.test.js.
// Dibuat SEBELUM aturan hadiah dipindah ke modules/rewards. Nilai yang dikunci di sini harus sama
// sebelum dan sesudah refactor. Tes dijalankan dengan data sementara (JAKLUDO_DATA_DIR).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-rewards-edge-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';

const { io: ioClient } = require('socket.io-client');
const { server, rooms, shutdown } = require('../index');
const lobby = require('../modules/ludo/lobby');
const leaderboard = require('../modules/leaderboard');
const chessEngine = require('../modules/chess/engine');
const chessStore = require('../modules/chess/store');
const quizEngine = require('../modules/quiz/engine');
const snakesEngine = require('../modules/snakes/engine');

let url;
const clients = [];

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach(c => c.close());
  chessEngine.stopAllTimers();
  quizEngine.stopAllTimers();
  snakesEngine.stopAllTimers();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const once = (c, event) => new Promise(resolve => c.once(event, resolve));

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

function emitAck(c, event, payload) {
  return new Promise(resolve => c.emit(event, payload, res => resolve(res)));
}

let counter = 0;
async function registerUser(prefix) {
  counter += 1;
  const username = `${prefix}${counter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Rahasia#123',
      name: username
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.token);
  return body;
}

// Saldo Coins = kolom points di leaderboard
const coins = userId => leaderboard.getUserPoints(userId);

// Dua pemain manusia di room catur yang sudah dimulai
async function chessPair(prefix) {
  const u1 = await registerUser(`${prefix}a`);
  const u2 = await registerUser(`${prefix}b`);
  const c1 = await connect();
  const c2 = await connect();
  await emitAck(c1, 'chess:matchmaking:join', { token: u1.token, timeControl: '5+0' });
  const matchRes = await emitAck(c2, 'chess:matchmaking:join', { token: u2.token, timeControl: '5+0' });
  assert.equal(matchRes.matched, true);
  const white = matchRes.room.match.whitePlayerId === u1.user.id ? u1 : u2;
  const black = white === u1 ? u2 : u1;
  const sockets = new Map([[u1.user.id, c1], [u2.user.id, c2]]);
  return { code: matchRes.room.code, white, black, sockets };
}

const CHESS_MOVES = [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6'], ['f1', 'c4'], ['f8', 'c5']];

async function playChess(pair, count) {
  for (let i = 0; i < count; i += 1) {
    const mover = i % 2 === 0 ? pair.white : pair.black;
    const [from, to] = CHESS_MOVES[i];
    const res = await emitAck(pair.sockets.get(mover.user.id), 'chess:move', {
      code: pair.code,
      token: mover.token,
      from,
      to,
      moveVersion: i
    });
    assert.equal(res.ok, true, `langkah ${i} ditolak: ${res.error}`);
  }
}

test('Catur seri setelah 6 langkah memberi 5 Coins ke kedua pemain', async () => {
  const pair = await chessPair('cds');
  await playChess(pair, 6);
  const wBefore = coins(pair.white.user.id);
  const bBefore = coins(pair.black.user.id);

  const offer = await emitAck(pair.sockets.get(pair.white.user.id), 'chess:draw:offer', { code: pair.code, token: pair.white.token });
  assert.equal(offer.ok, true);
  const accept = await emitAck(pair.sockets.get(pair.black.user.id), 'chess:draw:accept', { code: pair.code, token: pair.black.token });
  assert.equal(accept.ok, true);

  assert.equal(coins(pair.white.user.id) - wBefore, chessStore.DRAW_REWARD_COINS);
  assert.equal(coins(pair.black.user.id) - bBefore, chessStore.DRAW_REWARD_COINS);
  assert.equal(chessStore.DRAW_REWARD_COINS, 5);
});

test('Catur seri sebelum 6 langkah tidak memberi Coins', async () => {
  const pair = await chessPair('cdn');
  await playChess(pair, 4);
  const wBefore = coins(pair.white.user.id);
  const bBefore = coins(pair.black.user.id);

  await emitAck(pair.sockets.get(pair.white.user.id), 'chess:draw:offer', { code: pair.code, token: pair.white.token });
  const accept = await emitAck(pair.sockets.get(pair.black.user.id), 'chess:draw:accept', { code: pair.code, token: pair.black.token });
  assert.equal(accept.ok, true);

  assert.equal(coins(pair.white.user.id) - wBefore, 0);
  assert.equal(coins(pair.black.user.id) - bBefore, 0);
});

test('Catur: menyerah setelah 2 langkah (kurang dari 4) tidak memberi Coins ke siapa pun', async () => {
  const pair = await chessPair('cer');
  await playChess(pair, 2);
  const wBefore = coins(pair.white.user.id);
  const bBefore = coins(pair.black.user.id);

  const resign = await emitAck(pair.sockets.get(pair.white.user.id), 'chess:resign', { code: pair.code, token: pair.white.token });
  assert.equal(resign.ok, true);

  assert.equal(coins(pair.black.user.id) - bBefore, 0, 'pemenang karena lawan menyerah tetap tidak dapat');
  assert.equal(coins(pair.white.user.id) - wBefore, 0);
});

test('Ular Tangga: lawan keluar setelah 1 giliran (sebelum 6 giliran) tidak memberi Coins', async () => {
  snakesEngine.setTimings({ humanSearchTimeoutMs: 15000, turnTimeoutMs: 30000 });
  const host = await registerUser('snqh');
  const guest = await registerUser('snqg');
  const cHost = await connect();
  const cGuest = await connect();
  await emitAck(cHost, 'social:identify', { token: host.token });
  await emitAck(cGuest, 'social:identify', { token: guest.token });

  const createRes = await fetch(`${url}/api/games/snakes-and-ladders/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
    body: JSON.stringify({ maxPlayers: 2 })
  });
  const { room: created } = await createRes.json();
  const roomCode = created.roomCode;

  const joinRes = await fetch(`${url}/api/games/snakes-and-ladders/rooms/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest.token}` },
    body: JSON.stringify({ code: roomCode })
  });
  assert.equal(joinRes.status, 200);
  const startAck = await emitAck(cHost, 'snakes:room:start', { token: host.token, roomCode });
  assert.equal(startAck.ok, true);

  const hostBefore = coins(host.user.id);
  const guestBefore = coins(guest.user.id);

  snakesEngine.setTestDiceSequence([1, 1, 1, 1, 1, 1]);
  const live = snakesEngine.snakesRooms.get(roomCode);
  const active = live.players[live.turnIndex];
  const mover = active.user_id === host.user.id ? { s: cHost, u: host } : { s: cGuest, u: guest };
  const roll = await emitAck(mover.s, 'snakes:roll', { token: mover.u.token, roomCode });
  assert.equal(roll.ok, true, `lemparan ditolak: ${roll.error}`);

  // Yang keluar adalah pemain yang TIDAK sedang melempar; pemain yang melempar tersisa sebagai pemenang
  const other = mover.u === host ? { s: cGuest, u: guest } : { s: cHost, u: host };
  const leave = await emitAck(other.s, 'snakes:room:leave', { token: other.u.token, roomCode });
  assert.equal(leave.ok, true);

  assert.equal(coins(host.user.id) - hostBefore, 0);
  assert.equal(coins(guest.user.id) - guestBefore, 0);
});

test('Ludo: pemain tersisa setelah lawan keluar (forfeit) tidak mendapat poin', async () => {
  const host = await registerUser('ldfh');
  const guest = await registerUser('ldfg');
  const cHost = await connect();
  const cGuest = await connect();

  cHost.emit('room:create', { token: host.token });
  const { code } = await once(cHost, 'room:joined');
  cGuest.emit('room:join', { code, token: guest.token, name: guest.user.name });
  await once(cGuest, 'room:joined');

  const before = coins(host.user.id);
  cHost.emit('game:start');
  await wait(120);
  const room = rooms.get(code);
  assert.equal(room.started, true);

  cGuest.emit('room:leave', { code });
  await wait(120);

  const hostPlayer = room.players.find(p => p.userId === host.user.id);
  assert.equal(room.winner, hostPlayer.id, 'pemain tersisa dinyatakan menang karena forfeit');
  assert.deepEqual(room.matchResult.awards, {});
  assert.equal(coins(host.user.id), before);
});

test('Ludo: lawan bot non-matchmaking tidak memberi poin; bot matchmaking juga tidak (bawaan), sampai admin menyalakan countBotMatches', async () => {
  const rewards = require('../modules/rewards');
  const u = await registerUser('ldbot');
  const before = coins(u.user.id);
  const players = [{ id: 'h', userId: u.user.id }, { id: 'bot1', isBot: true, userId: null }];

  const denied = await leaderboard.recordMatchResult({ winnerPlayerId: 'h', players, allowBotMatch: false });
  assert.deepEqual(denied, {});
  assert.equal(coins(u.user.id), before);

  // Bawaan: bot matchmaking saja tidak memberi poin
  const defaultAllowed = await leaderboard.recordMatchResult({ winnerPlayerId: 'h', players, allowBotMatch: true });
  assert.deepEqual(defaultAllowed, {});
  assert.equal(coins(u.user.id), before);

  await rewards.updateRules('ludo', { ...rewards.getDefaultRules('ludo'), countBotMatches: true });
  try {
    const allowed = await leaderboard.recordMatchResult({ winnerPlayerId: 'h', players, allowBotMatch: true });
    assert.equal(allowed.h.points, 30);
    assert.equal(coins(u.user.id) - before, 30 + allowed.h.dailyBonus);
  } finally {
    await rewards.resetRules('ludo');
  }
});

test('Ludo campuran: 2 manusia + bot tetap dihitung untuk manusia, bot diabaikan', async () => {
  const a = await registerUser('ldmixa');
  const b = await registerUser('ldmixb');
  const before = coins(a.user.id);
  const players = [
    { id: 'a', userId: a.user.id },
    { id: 'b', userId: b.user.id },
    { id: 'bot1', isBot: true, userId: null }
  ];
  const awards = await leaderboard.recordMatchResult({ winnerPlayerId: 'a', players, ranking: ['a', 'b', 'bot1'], now: Date.UTC(2031, 2, 1, 10, 0) });
  assert.equal(awards.a.points, 30);
  assert.equal(awards.b.points, 15);
  assert.equal(awards.bot1, undefined);
  assert.equal(coins(a.user.id) - before, 30 + awards.a.dailyBonus);
});

test('Ludo: bonus harian hanya sekali pada hari WIB yang sama', async () => {
  const a = await registerUser('ldha');
  const b = await registerUser('ldhb');
  const players = [{ id: 'a', userId: a.user.id }, { id: 'b', userId: b.user.id }];
  const day = Date.UTC(2031, 0, 1, 10, 0); // 1 Jan 17.00 WIB

  const first = await leaderboard.recordMatchResult({ winnerPlayerId: 'a', players, now: day });
  assert.deepEqual(first.a, { points: 30, dailyBonus: 5 });

  const sameDay = await leaderboard.recordMatchResult({ winnerPlayerId: 'a', players, now: day + 2 * 3600 * 1000 });
  assert.deepEqual(sameDay.a, { points: 30, dailyBonus: 0 });
  assert.deepEqual(sameDay.b, { points: 5, dailyBonus: 0 });
});

test('Monster Quiz vs bot: menang melawan bot tidak memberi poin', async () => {
  quizEngine.setTimings({
    countdownMs: 30,
    questionDurationMs: 2000,
    roundTransitionMs: 40,
    disconnectGraceMs: 2000,
    botMatchmakingDelayMs: 50,
    maxRounds: 3
  });
  const u = await registerUser('qzbot');
  const s = await connect();

  const joinedP = once(s, 'room.joined');
  await emitAck(s, 'quiz:matchmaking:join', { token: u.token, monsterId: 'emberon' });
  const joined = await joinedP;
  const code = joined.roomCode;
  const internal = quizEngine.quizRooms.get(code);
  assert.ok(internal.players[1].isBot);

  const startedP = once(s, 'question.started');
  await emitAck(s, 'quiz:player:ready', { token: u.token, code, ready: true });
  await startedP;

  internal.players[1].hp = 10;
  const correct = internal.match.currentRound.shuffledCorrectIndex;
  const before = coins(u.user.id);
  const finishedP = once(s, 'game.finished');
  await emitAck(s, 'quiz:answer:submit', { token: u.token, code, roundNo: 1, selectedIndex: correct });
  const finished = await finishedP;

  // Bot ikut menjawab otomatis, jadi alasan selesai bisa knockout atau habis soal; yang dikunci adalah
  // pemenang melawan bot tetap tidak dapat poin
  assert.equal(finished.winnerUserId, u.user.id);
  assert.equal(finished.rewardPoints, 0);
  assert.equal(finished.winnerReward, null);
  assert.equal(coins(u.user.id), before);
});

test('Ular Tangga (kontrol): lawan keluar setelah 6 giliran memberi 15 Coins ke pemain tersisa', async () => {
  snakesEngine.setTimings({ humanSearchTimeoutMs: 15000, turnTimeoutMs: 30000 });
  const host = await registerUser('snkh');
  const guest = await registerUser('snkg');
  const cHost = await connect();
  const cGuest = await connect();
  await emitAck(cHost, 'social:identify', { token: host.token });
  await emitAck(cGuest, 'social:identify', { token: guest.token });

  const createRes = await fetch(`${url}/api/games/snakes-and-ladders/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
    body: JSON.stringify({ maxPlayers: 2 })
  });
  const { room: created } = await createRes.json();
  const roomCode = created.roomCode;
  await fetch(`${url}/api/games/snakes-and-ladders/rooms/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest.token}` },
    body: JSON.stringify({ code: roomCode })
  });
  await emitAck(cHost, 'snakes:room:start', { token: host.token, roomCode });

  const hostBefore = coins(host.user.id);
  snakesEngine.setTestDiceSequence([1, 1, 1, 1, 1, 1]);
  for (let i = 0; i < 6; i += 1) {
    const live = snakesEngine.snakesRooms.get(roomCode);
    const active = live.players[live.turnIndex];
    const mover = active.user_id === host.user.id ? { s: cHost, u: host } : { s: cGuest, u: guest };
    const roll = await emitAck(mover.s, 'snakes:roll', { token: mover.u.token, roomCode });
    assert.equal(roll.ok, true, `lemparan ${i} ditolak: ${roll.error}`);
  }
  await emitAck(cGuest, 'snakes:room:leave', { token: guest.token, roomCode });
  assert.equal(coins(host.user.id) - hostBefore, 15);
});
