// Kontrak match:finished (core/events) dan siaran leaderboard:update global lewat socket sungguhan.
// Saldo Coins sendiri dikunci di match-rewards.characterization.test.js; file ini hanya memeriksa event.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-match-finished-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';

const { io: ioClient } = require('socket.io-client');
const { server, rooms, shutdown } = require('../index');
const lobby = require('../modules/ludo/lobby');
const events = require('../core/events');
const quizEngine = require('../modules/quiz/engine');
const chessEngine = require('../modules/chess/engine');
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

// Mencatat setiap match:finished selama tes berjalan. Pendengar tes dilepas di akhir tes.
function captureFinished(t) {
  const seen = [];
  const off = events.on('match:finished', payload => seen.push(payload));
  t.after(off);
  return seen;
}

// Penghitung leaderboard:update yang diterima satu klien pengamat (siaran global).
async function observeLeaderboard() {
  const c = await connect();
  const counter = { count: 0 };
  c.on('leaderboard:update', () => {
    counter.count += 1;
  });
  return counter;
}

let counter = 0;
async function registerUser(prefix) {
  counter += 1;
  const username = `${prefix}${counter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.token);
  return body;
}

test('Ludo: lawan bot organik saja (bawaan): match:finished tanpa awards dan tanpa leaderboard:update', async t => {
  const seen = captureFinished(t);
  const observer = await observeLeaderboard();
  const u = await registerUser('mfl');

  const host = await connect();
  host.emit('room:create', { token: u.token });
  const { code } = await once(host, 'room:joined');

  lobby.setMatchmakingTimeoutMs(50);
  try {
    await emitAck(host, 'room:find_random', { targetPlayers: 2 });
    await wait(180);
  } finally {
    lobby.setMatchmakingTimeoutMs(null);
  }

  const room = rooms.get(code);
  clearTimeout(room.turnTimer);
  clearTimeout(room.botTimeout);
  const humanPlayer = room.players[0];
  const botPlayer = room.players[1];
  room.turn = 0;
  room.dice = 2;
  room.pawns[humanPlayer.id] = [42, 44, 44, 44];
  host.emit('game:move', { pawn: 0 });
  await wait(2 * 220 + 600);

  assert.equal(room.winner, humanPlayer.id);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    game: 'ludo',
    roomCode: code,
    players: [u.user.id],
    winnerIds: [u.user.id],
    reason: 'finished',
    awards: {}
  });
  assert.ok(!seen[0].players.includes(botPlayer.userId));

  // Lawan bot saja tidak mengubah Coins atau leaderboard, jadi tidak ada siaran leaderboard:update
  await wait(150);
  assert.equal(observer.count, 0, 'tanpa hadiah leaderboard tidak berubah, tidak perlu siaran');
});

test('Catur: match:finished dengan awards pemenang, dan leaderboard:update tepat sekali', async t => {
  const seen = captureFinished(t);
  const observer = await observeLeaderboard();
  const u1 = await registerUser('mfcw');
  const u2 = await registerUser('mfcb');
  const c1 = await connect();
  const c2 = await connect();

  await emitAck(c1, 'chess:matchmaking:join', { token: u1.token, timeControl: '5+0' });
  const matchRes = await emitAck(c2, 'chess:matchmaking:join', { token: u2.token, timeControl: '5+0' });
  assert.equal(matchRes.matched, true);

  const { code } = matchRes.room;
  const matchId = matchRes.room.match.id;
  const white = matchRes.room.match.whitePlayerId === u1.user.id ? u1 : u2;
  const black = white === u1 ? u2 : u1;
  const sockets = new Map([[u1.user.id, c1], [u2.user.id, c2]]);
  const moves = [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6']];
  for (let i = 0; i < moves.length; i += 1) {
    const mover = i % 2 === 0 ? white : black;
    const [from, to] = moves[i];
    const res = await emitAck(sockets.get(mover.user.id), 'chess:move', {
      code, matchId, token: mover.token, from, to, moveVersion: i
    });
    assert.equal(res.ok, true);
  }
  await emitAck(sockets.get(white.user.id), 'chess:resign', { code, token: white.token });

  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    game: 'chess',
    roomCode: code,
    players: [white.user.id, black.user.id],
    winnerIds: [black.user.id],
    reason: 'resigned',
    awards: { [black.user.id]: { points: 15 } }
  });

  await wait(150);
  assert.equal(observer.count, 1);
});

test('Catur vs bot: match:finished tanpa awards dan tanpa pemenang bot, dan tanpa leaderboard:update', async t => {
  chessEngine.setTimings({
    botMatchmakingDelayMs: 80,
    botMoveDelayMinMs: 25,
    botMoveDelayMaxMs: 35
  });
  const seen = captureFinished(t);
  const observer = await observeLeaderboard();
  const u = await registerUser('mfcbot');
  const c = await connect();
  const foundP = new Promise(resolve => c.once('MatchFound', resolve));
  await emitAck(c, 'chess:matchmaking:join', { token: u.token, timeControl: '5+0' });
  const found = await foundP;

  const res = await emitAck(c, 'chess:resign', { code: found.roomCode, token: u.token });
  assert.equal(res.ok, true);

  assert.equal(seen.length, 1);
  assert.equal(seen[0].game, 'chess');
  assert.deepEqual(seen[0].players, [u.user.id]);
  assert.deepEqual(seen[0].winnerIds, []);
  assert.deepEqual(seen[0].awards, {});

  await wait(150);
  assert.equal(observer.count, 0, 'lawan bot saja tidak mengubah leaderboard');
});

test('Ular Tangga: match:finished dengan awards pemenang setelah lawan keluar, dan leaderboard:update tepat sekali', async t => {
  snakesEngine.setTimings({ humanSearchTimeoutMs: 15000, turnTimeoutMs: 30000 });
  const seen = captureFinished(t);
  const observer = await observeLeaderboard();
  const host = await registerUser('mfsh');
  const guest = await registerUser('mfsg');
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

  snakesEngine.setTestDiceSequence([1, 1, 1, 1, 1, 1]);
  for (let i = 0; i < 6; i += 1) {
    const live = snakesEngine.snakesRooms.get(roomCode);
    const active = live.players[live.turnIndex];
    const mover = active.user_id === host.user.id ? { s: cHost, u: host } : { s: cGuest, u: guest };
    const roll = await emitAck(mover.s, 'snakes:roll', { token: mover.u.token, roomCode });
    assert.equal(roll.ok, true);
  }
  await emitAck(cGuest, 'snakes:room:leave', { token: guest.token, roomCode });

  assert.equal(seen.length, 1);
  assert.equal(seen[0].game, 'snakes');
  assert.equal(seen[0].roomCode, roomCode);
  assert.deepEqual(seen[0].players, [host.user.id, guest.user.id]);
  assert.deepEqual(seen[0].winnerIds, [host.user.id]);
  assert.deepEqual(seen[0].awards, { [host.user.id]: { points: 15 } });

  await wait(150);
  assert.equal(observer.count, 1);
});

test('Monster Quiz knockout: match:finished dengan awards pemenang, dan leaderboard:update tepat sekali', async t => {
  quizEngine.setTimings({ countdownMs: 30, questionDurationMs: 2000, roundTransitionMs: 40, maxRounds: 3 });
  const seen = captureFinished(t);
  const observer = await observeLeaderboard();
  const u1 = await registerUser('mfqw');
  const u2 = await registerUser('mfql');
  const s1 = await connect();
  const s2 = await connect();

  const createAck = await emitAck(s1, 'quiz:room:create', { token: u1.token, monsterId: 'emberon' });
  const code = createAck.code;
  await emitAck(s2, 'quiz:room:join', { token: u2.token, code, monsterId: 'frostbite' });
  const started1 = once(s1, 'question.started');
  const started2 = once(s2, 'question.started');
  await emitAck(s1, 'quiz:player:ready', { token: u1.token, code, ready: true });
  await emitAck(s2, 'quiz:player:ready', { token: u2.token, code, ready: true });
  await Promise.all([started1, started2]);

  const internalRoom = quizEngine.quizRooms.get(code);
  internalRoom.players[1].hp = 10;
  const correct = internalRoom.match.currentRound.shuffledCorrectIndex;
  const finishedP = once(s1, 'game.finished');
  await emitAck(s1, 'quiz:answer:submit', { token: u1.token, code, roundNo: 1, selectedIndex: correct });
  await emitAck(s2, 'quiz:answer:submit', { token: u2.token, code, roundNo: 1, selectedIndex: (correct + 1) % 4 });
  await finishedP;

  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    game: 'quiz',
    roomCode: code,
    players: [u1.user.id, u2.user.id],
    winnerIds: [u1.user.id],
    reason: 'knockout',
    awards: { [u1.user.id]: { points: 10 } }
  });

  await wait(150);
  assert.equal(observer.count, 1);
});

test('Monster Quiz forfeit: match:finished tanpa awards, dan tanpa leaderboard:update', async t => {
  quizEngine.setTimings({ countdownMs: 30, questionDurationMs: 2000, roundTransitionMs: 40, maxRounds: 3 });
  const seen = captureFinished(t);
  const observer = await observeLeaderboard();
  const u1 = await registerUser('mfqfw');
  const u2 = await registerUser('mfqfl');
  const s1 = await connect();
  const s2 = await connect();

  const createAck = await emitAck(s1, 'quiz:room:create', { token: u1.token, monsterId: 'emberon' });
  const code = createAck.code;
  await emitAck(s2, 'quiz:room:join', { token: u2.token, code, monsterId: 'aquaris' });
  const started = once(s1, 'question.started');
  await emitAck(s1, 'quiz:player:ready', { token: u1.token, code, ready: true });
  await emitAck(s2, 'quiz:player:ready', { token: u2.token, code, ready: true });
  await started;

  const finishedP = once(s1, 'game.finished');
  await emitAck(s2, 'quiz:room:leave', { token: u2.token, code });
  await finishedP;

  assert.equal(seen.length, 1);
  assert.equal(seen[0].game, 'quiz');
  assert.deepEqual(seen[0].winnerIds, [u1.user.id]);
  assert.equal(seen[0].reason, 'forfeit');
  assert.deepEqual(seen[0].awards, {});

  await wait(150);
  assert.equal(observer.count, 0, 'tanpa hadiah leaderboard tidak berubah');
});

test('error pendengar match:finished tidak menggagalkan alur game dan hadiah tetap tercatat', async t => {
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  t.after(() => {
    console.error = originalError;
  });
  const offBroken = events.on('match:finished', () => {
    throw new Error('pendengar rusak');
  });
  t.after(offBroken);

  quizEngine.setTimings({ countdownMs: 30, questionDurationMs: 2000, roundTransitionMs: 40, maxRounds: 3 });
  const seen = captureFinished(t);
  const observer = await observeLeaderboard();
  const u1 = await registerUser('mfeqw');
  const u2 = await registerUser('mfeql');
  const s1 = await connect();
  const s2 = await connect();
  const createAck = await emitAck(s1, 'quiz:room:create', { token: u1.token, monsterId: 'emberon' });
  const code = createAck.code;
  await emitAck(s2, 'quiz:room:join', { token: u2.token, code, monsterId: 'frostbite' });
  const started1 = once(s1, 'question.started');
  const started2 = once(s2, 'question.started');
  await emitAck(s1, 'quiz:player:ready', { token: u1.token, code, ready: true });
  await emitAck(s2, 'quiz:player:ready', { token: u2.token, code, ready: true });
  await Promise.all([started1, started2]);

  const internalRoom = quizEngine.quizRooms.get(code);
  internalRoom.players[1].hp = 10;
  const correct = internalRoom.match.currentRound.shuffledCorrectIndex;
  const finishedP = once(s1, 'game.finished');
  await emitAck(s1, 'quiz:answer:submit', { token: u1.token, code, roundNo: 1, selectedIndex: correct });
  await emitAck(s2, 'quiz:answer:submit', { token: u2.token, code, roundNo: 1, selectedIndex: (correct + 1) % 4 });
  const finished = await finishedP;

  assert.equal(finished.winnerUserId, u1.user.id);
  assert.equal(seen.length, 1);
  assert.ok(logged.some(args => String(args[0]).includes('match:finished')), 'error pendengar dicatat, bukan dilempar');
  await wait(150);
  assert.equal(observer.count, 1);
});
