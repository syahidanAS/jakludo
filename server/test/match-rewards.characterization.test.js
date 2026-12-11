// Karakterisasi saldo Coins per game lewat socket sungguhan. Dibuat SEBELUM B3 (match:finished dan
// siaran leaderboard:update) supaya perubahan bus event tidak mengubah saldo. Tes ini hanya mengunci
// nilai hadiah yang sudah berjalan; aturan hadiah sendiri tetap milik masing-masing game (B4).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-rewards-char-'));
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
const HUMAN_WIN_REWARD_COINS = require('../modules/rewards').getRule('snakes').win;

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

// Saldo Coins = kolom points di leaderboard (lihat modules/leaderboard/index.js)
const coins = userId => leaderboard.getUserPoints(userId);

// Satu pertandingan Ludo melawan bot matchmaking organik. Pemain manusia menang dengan satu langkah.
async function playLudoVsOrganicBot(u) {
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
  assert.equal(room.started, true);
  clearTimeout(room.turnTimer);
  clearTimeout(room.botTimeout);

  const humanPlayer = room.players[0];
  room.turn = 0;
  room.dice = 2;
  room.pawns[humanPlayer.id] = [42, 44, 44, 44];
  host.emit('game:move', { pawn: 0 });
  await wait(2 * 220 + 600);

  assert.equal(room.winner, humanPlayer.id);
}

test('Catur vs bot: 4+ langkah lalu menyerah (bawaan) tidak memberi Coins dan tidak mengubah Elo', async () => {
  const { Chess } = require('chess.js');
  chessEngine.setTimings({ botMatchmakingDelayMs: 80, botMoveDelayMinMs: 15, botMoveDelayMaxMs: 25 });
  try {
    const u = await registerUser('chbotc');
    const coinsBefore = coins(u.user.id);
    const ratingBefore = chessStore.getPlayerProfile(u.user.id).rating;

    const c = await connect();
    const start = await emitAck(c, 'chess:bot:play', { token: u.token, timeControl: '5+0', preferredSide: 'w', difficulty: 'easy' });
    assert.equal(start.ok, true);
    const local = new Chess();
    for (let ply = 0; ply < 4; ply += 1) {
      // Langkah manusia (putih) yang legal, lalu tunggu balasan bot (hitam)
      const legal = local.moves({ verbose: true })[0];
      const reply = new Promise(resolve => {
        const handler = payload => {
          if (payload?.roomCode === start.roomCode && payload?.move?.color === 'b') {
            c.off('ChessMoveMade', handler);
            resolve(payload);
          }
        };
        c.on('ChessMoveMade', handler);
      });
      const res = await emitAck(c, 'chess:move', { code: start.roomCode, matchId: start.matchId, token: u.token, from: legal.from, to: legal.to });
      assert.equal(res.ok, true, `langkah manusia ${ply} ditolak: ${res.error}`);
      local.move({ from: legal.from, to: legal.to, promotion: legal.promotion });
      const botMove = await reply;
      local.move(botMove.move.san);
    }

    const resign = await emitAck(c, 'chess:resign', { code: start.roomCode, token: u.token });
    assert.equal(resign.ok, true);
    assert.equal(coins(u.user.id) - coinsBefore, 0, 'lawan bot tidak memberi Coins walau 4 langkah');
    assert.equal(chessStore.getPlayerProfile(u.user.id).rating, ratingBefore, 'Elo tidak berubah untuk match lawan bot');
  } finally {
    chessEngine.setTimings();
  }
});

test('Ludo: menang lawan bot organik (bawaan) tidak memberi Coins, poin, atau tambahan menang', async () => {
  const u = await registerUser('ldc');
  const before = coins(u.user.id);
  const winsBefore = leaderboard.getEntry(u.user.id)?.wins || 0;
  await playLudoVsOrganicBot(u);
  assert.equal(coins(u.user.id), before);
  assert.equal(leaderboard.getEntry(u.user.id)?.wins || 0, winsBefore);
});

test('Ludo: menang lawan bot organik memberi 30 poin + bonus harian 5 (35 Coins) bila admin menyalakan countBotMatches', async () => {
  const rewards = require('../modules/rewards');
  await rewards.updateRules('ludo', { ...rewards.getDefaultRules('ludo'), countBotMatches: true });
  try {
    const u = await registerUser('ldc');
    const before = coins(u.user.id);
    await playLudoVsOrganicBot(u);
    assert.equal(coins(u.user.id), before + 35);
  } finally {
    await rewards.resetRules('ludo');
  }
});

test('Catur: menang resign lawan manusia setelah 4 langkah +WIN_REWARD_COINS, kalah tanpa hadiah', async () => {
  const u1 = await registerUser('chw');
  const u2 = await registerUser('chb');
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
  const whiteBefore = coins(white.user.id);
  const blackBefore = coins(black.user.id);

  const moves = [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6']];
  for (let i = 0; i < moves.length; i += 1) {
    const mover = i % 2 === 0 ? white : black;
    const [from, to] = moves[i];
    const res = await emitAck(sockets.get(mover.user.id), 'chess:move', {
      code,
      matchId,
      token: mover.token,
      from,
      to,
      moveVersion: i
    });
    assert.equal(res.ok, true, `langkah ${i} ditolak: ${res.error}`);
  }

  const resign = await emitAck(sockets.get(white.user.id), 'chess:resign', { code, token: white.token });
  assert.equal(resign.ok, true);

  assert.equal(coins(black.user.id) - blackBefore, chessStore.WIN_REWARD_COINS);
  assert.equal(coins(white.user.id) - whiteBefore, 0);
});

test('Catur vs bot: menyerah sebelum 4 langkah tidak memberi Coins', async () => {
  chessEngine.setTimings({
    botMatchmakingDelayMs: 80,
    botMoveDelayMinMs: 25,
    botMoveDelayMaxMs: 35
  });
  const u = await registerUser('chbot');
  const c = await connect();
  const foundP = new Promise(resolve => c.once('MatchFound', resolve));
  await emitAck(c, 'chess:matchmaking:join', { token: u.token, timeControl: '5+0' });
  const found = await foundP;
  const before = coins(u.user.id);

  const res = await emitAck(c, 'chess:resign', { code: found.roomCode, token: u.token });
  assert.equal(res.ok, true);
  assert.equal(coins(u.user.id), before);
});

test('Ular Tangga: lawan keluar setelah 6 giliran (bukan forfeit awal) memberi 15 Coins ke pemain tersisa', async () => {
  snakesEngine.setTimings({ humanSearchTimeoutMs: 15000, turnTimeoutMs: 30000 });
  const host = await registerUser('snh');
  const guest = await registerUser('sng');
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

  // Dadu 1 selalu: tidak ada lemparan bonus, jadi 6 lemparan = 6 giliran
  snakesEngine.setTestDiceSequence([1, 1, 1, 1, 1, 1]);
  for (let i = 0; i < 6; i += 1) {
    const live = snakesEngine.snakesRooms.get(roomCode);
    const active = live.players[live.turnIndex];
    const mover = active.user_id === host.user.id ? { s: cHost, u: host } : { s: cGuest, u: guest };
    const roll = await emitAck(mover.s, 'snakes:roll', { token: mover.u.token, roomCode });
    assert.equal(roll.ok, true, `lemparan ${i} ditolak: ${roll.error}`);
  }

  const leave = await emitAck(cGuest, 'snakes:room:leave', { token: guest.token, roomCode });
  assert.equal(leave.ok, true);

  assert.equal(coins(host.user.id) - hostBefore, HUMAN_WIN_REWARD_COINS);
  assert.equal(coins(guest.user.id), guestBefore);
});

test('Monster Quiz: menang knockout 1 vs 1 memberi 10 poin, kalah tanpa poin', async () => {
  quizEngine.setTimings({ countdownMs: 30, questionDurationMs: 2000, roundTransitionMs: 40, maxRounds: 3 });
  const u1 = await registerUser('qzw');
  const u2 = await registerUser('qzl');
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
  const wrong = (correct + 1) % 4;

  const w0 = coins(u1.user.id);
  const l0 = coins(u2.user.id);
  const finishedP = once(s1, 'game.finished');
  await emitAck(s1, 'quiz:answer:submit', { token: u1.token, code, roundNo: 1, selectedIndex: correct });
  await emitAck(s2, 'quiz:answer:submit', { token: u2.token, code, roundNo: 1, selectedIndex: wrong });
  const finished = await finishedP;

  assert.equal(finished.endReason, 'knockout');
  assert.equal(finished.winnerUserId, u1.user.id);
  assert.equal(finished.rewardPoints, quizEngine.WIN_REWARD_POINTS);
  assert.equal(quizEngine.WIN_REWARD_POINTS, 10);
  assert.equal(coins(u1.user.id) - w0, 10);
  assert.equal(coins(u2.user.id), l0);
});

test('Monster Quiz: menang karena lawan keluar (forfeit) tidak memberi poin', async () => {
  quizEngine.setTimings({ countdownMs: 30, questionDurationMs: 2000, roundTransitionMs: 40, maxRounds: 3 });
  const u1 = await registerUser('qfw');
  const u2 = await registerUser('qfl');
  const s1 = await connect();
  const s2 = await connect();

  const createAck = await emitAck(s1, 'quiz:room:create', { token: u1.token, monsterId: 'emberon' });
  const code = createAck.code;
  await emitAck(s2, 'quiz:room:join', { token: u2.token, code, monsterId: 'aquaris' });
  const started = once(s1, 'question.started');
  await emitAck(s1, 'quiz:player:ready', { token: u1.token, code, ready: true });
  await emitAck(s2, 'quiz:player:ready', { token: u2.token, code, ready: true });
  await started;

  const before = coins(u1.user.id);
  const finishedP = once(s1, 'game.finished');
  await emitAck(s2, 'quiz:room:leave', { token: u2.token, code });
  const finished = await finishedP;

  assert.equal(finished.endReason, 'forfeit');
  assert.equal(finished.winnerUserId, u1.user.id);
  assert.equal(finished.rewardPoints, 0);
  assert.equal(coins(u1.user.id), before);
});
