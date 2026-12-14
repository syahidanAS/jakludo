// Engine Otoritatif Chess Master (PlayGo)
// Mengelola: Quick Matchmaking, Private Room, Validasi Langkah (chess.js),
// Jam Catur Otoritatif Server (Bullet/Blitz/Rapid + Increment), Draw Offer, Resign, Rematch, dan Reconnect.
const crypto = require('crypto');
const { Chess } = require('chess.js');
const usersApi = () => require('../users');
const authApi = () => require('../auth');
const shop = require('../shop');
const chessStore = require('./store');
const {
  isBotUserId,
  getBotProfile,
  buildQuickMatchBotForRating,
  evaluateBoard
} = require('./bot');
const { chooseBotMoveAsync } = require('./botPool');
const events = require('../../core/events');
const roomCodes = require('../../core/rooms/registry');
const roomRestore = require('../../core/rooms/restore');
const rewards = require('../rewards');

const DISCONNECT_GRACE_MS = Number(process.env.CHESS_DISCONNECT_GRACE_MS || 60_000);
const LOBBY_EXPIRE_MS = Number(process.env.CHESS_LOBBY_EXPIRE_MS || 5 * 60 * 1000);
const DRAW_OFFER_EXPIRE_MS = 30_000;
const CLOCK_TICK_MS = 250;
// Rekaman match 'active' yang tidak punya room hidup dan sudah lewat batas umur pemulihan ditutup (lihat sweepStaleMatches)
const STALE_MATCH_REASON = 'server_restart_expired';
const STALE_MATCH_FAILED_REASON = 'server_restart_failed';
// Match 'waiting' tanpa room hidup yang sudah lewat batas umur (lihat sweepStaleMatches)
const STALE_WAITING_REASON = 'waiting_expired';
// Room ditutup (admin, semua pemain keluar, lobi kedaluwarsa) sementara match belum selesai. Tanpa Coins atau Elo.
const ROOM_CLOSED_REASON = 'room_closed';
const STALE_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

const DEFAULT_TIMINGS = {
  botMatchmakingDelayMs: 5000,
  botMoveDelayMinMs: 450,
  botMoveDelayMaxMs: 950
};
let timings = { ...DEFAULT_TIMINGS };

function setTimings(overrides = {}) {
  timings = { ...DEFAULT_TIMINGS, ...overrides };
}

function getTimings() {
  return { ...timings };
}

let ioInstance = null;

// State aktif di memori
const chessRooms = new Map();        // roomCode -> RoomObject
const roomsByMatchId = new Map();    // matchId -> RoomObject
const userActiveRoom = new Map();    // userId -> roomCode
const matchmakingQueue = new Map();  // userId -> { userId, socketId, rating, timeControl, joinedAt }
const matchmakingTimers = new Map(); // userId -> Timeout

function clearMatchmakingTimer(userId) {
  const t = matchmakingTimers.get(userId);
  if (t) {
    clearTimeout(t);
    matchmakingTimers.delete(userId);
  }
}

function init(io) {
  ioInstance = io;
}

function socketRoomName(code) {
  return `chess:${code}`;
}

function resolveUser(socket, payload = {}) {
  const token = payload?.token || socket?.handshake?.auth?.token || socket?.data?.token || '';
  if (token) {
    const u = authApi().getUserByToken(token);
    if (u) {
      if (socket) {
        socket.data.userId = u.id;
        socket.data.token = token;
      }
      return u;
    }
  }
  if (socket?.data?.userId) {
    return usersApi().findUserById(socket.data.userId);
  }
  return null;
}

function findPlayerSocket(userId) {
  if (!ioInstance || !userId) return null;
  for (const [, sock] of ioInstance.of('/').sockets) {
    if (sock.data?.userId === userId) return sock;
  }
  return null;
}

function emitToRoom(room, event, payload) {
  if (!ioInstance || !room) return;
  ioInstance.to(socketRoomName(room.code)).emit(event, payload);
}

function emitToUser(userId, event, payload) {
  if (!ioInstance || !userId) return;
  ioInstance.to(`user:${userId}`).emit(event, payload);
  const sock = findPlayerSocket(userId);
  if (sock) sock.emit(event, payload);
}

function computeLiveClocks(room, now = Date.now()) {
  const m = room?.match;
  if (!m) {
    const tc = chessStore.getTimeControl(room?.timeControl || '5+0');
    return { whiteRemainingTimeMs: tc.initialMs, blackRemainingTimeMs: tc.initialMs };
  }
  if (m.status !== 'active' || !m.lastMoveAt) {
    return {
      whiteRemainingTimeMs: Math.max(0, m.whiteRemainingTimeMs),
      blackRemainingTimeMs: Math.max(0, m.blackRemainingTimeMs)
    };
  }
  const elapsed = Math.max(0, now - m.lastMoveAt);
  if (m.currentTurn === 'w') {
    return {
      whiteRemainingTimeMs: Math.max(0, m.whiteRemainingTimeMs - elapsed),
      blackRemainingTimeMs: Math.max(0, m.blackRemainingTimeMs)
    };
  }
  return {
    whiteRemainingTimeMs: Math.max(0, m.whiteRemainingTimeMs),
    blackRemainingTimeMs: Math.max(0, m.blackRemainingTimeMs - elapsed)
  };
}

// Status skak & skakmat dihitung sekali per versi langkah lalu dipakai ulang untuk semua penerima
// (sebelumnya dihitung ulang per pemain & per callback; chess.js lumayan mahal untuk ini).
// Daftar langkah legal tidak dikirim: klien menghitungnya sendiri dengan chess.js di ChessBoard.
const derivedByMatch = new WeakMap();
function derivedPosition(m) {
  const cached = derivedByMatch.get(m);
  if (cached && cached.moveVersion === m.moveVersion && cached.status === m.status) return cached;
  const inCheck = m.chess.inCheck();
  const derived = {
    moveVersion: m.moveVersion,
    status: m.status,
    inCheck,
    isCheckmate: inCheck && m.chess.isCheckmate()
  };
  derivedByMatch.set(m, derived);
  return derived;
}

function serializeRoomForUser(room, viewerUserId = null) {
  if (!room) return null;
  const now = Date.now();
  const clocks = computeLiveClocks(room, now);
  const m = room.match;

  // Bersihkan draw offer yang sudah kedaluwarsa
  if (m?.drawOffer && m.drawOffer.expiresAt <= now) {
    m.drawOffer = null;
  }

  const players = room.players.map(p => {
    const prof = p.isBot ? null : chessStore.getPlayerProfile(p.userId);
    return {
      userId: p.userId,
      username: p.username,
      name: p.name,
      avatar: p.avatar || '🎯',
      rating: p.isBot ? p.rating || chessStore.DEFAULT_RATING : prof?.rating || chessStore.DEFAULT_RATING,
      color: p.color || null,
      isBot: Boolean(p.isBot),
      difficulty: p.difficulty || null,
      ready: Boolean(p.ready),
      connected: Boolean(p.connected),
      disconnectedAt: p.disconnectedAt || null,
      graceEndsAt: p.graceEndsAt || null
    };
  });

  const derived = m && m.chess ? derivedPosition(m) : null;
  const inCheck = derived ? derived.inCheck : false;

  const myPlayer = viewerUserId ? players.find(p => p.userId === viewerUserId) : null;
  const whitePlayerObj = m ? players.find(p => p.userId === m.whitePlayerId) || null : null;
  const blackPlayerObj = m ? players.find(p => p.userId === m.blackPlayerId) || null : null;
  const rematchReqs = m ? Array.from(m.rematchRequests || []) : [];

  return {
    id: room.id,
    code: room.code,
    groupId: room.groupId || null,
    hostUserId: room.hostUserId,
    source: room.source,
    phase: room.phase === 'finished' ? 'completed' : room.phase, // 'lobby' | 'playing' | 'completed'
    timeControl: room.timeControl,
    colorPreference: room.colorPreference || 'random',
    preferredSide: room.colorPreference || 'random',
    players,
    chats: Array.isArray(room.chats) ? room.chats : [],
    rematchRequests: rematchReqs,
    myColor: myPlayer?.color || null,
    serverNow: now,
    match: m
      ? {
          id: m.id,
          matchType: m.matchType,
          timeControl: m.timeControl,
          initialFen: m.initialFen,
          currentFen: m.currentFen,
          fen: m.currentFen,
          currentTurn: m.currentTurn,
          turn: m.currentTurn,
          inCheck,
          isCheckmate: Boolean(derived?.isCheckmate),
          whitePlayerId: m.whitePlayerId,
          blackPlayerId: m.blackPlayerId,
          whitePlayer: whitePlayerObj,
          blackPlayer: blackPlayerObj,
          whiteRemainingTimeMs: clocks.whiteRemainingTimeMs,
          blackRemainingTimeMs: clocks.blackRemainingTimeMs,
          whiteTimeMs: clocks.whiteRemainingTimeMs,
          blackTimeMs: clocks.blackRemainingTimeMs,
          incrementSeconds: m.incrementSeconds,
          lastMoveAt: m.lastMoveAt,
          turnStartedAt: m.lastMoveAt,
          moveVersion: m.moveVersion,
          status: m.status,
          result: m.result,
          winnerUserId: m.winnerUserId,
          winnerId: m.winnerUserId,
          terminationReason: m.terminationReason,
          resultReason: m.terminationReason,
          rewardCoins: m.rewardCoins || 0,
          whiteRatingBefore: m.whiteRatingBefore,
          whiteRatingAfter: m.whiteRatingAfter,
          whiteRatingChange: m.whiteRatingChange || 0,
          blackRatingBefore: m.blackRatingBefore,
          blackRatingAfter: m.blackRatingAfter,
          blackRatingChange: m.blackRatingChange || 0,
          moves: m.moves || [],
          lastMove: m.moves && m.moves.length > 0 ? m.moves[m.moves.length - 1] : null,
          drawOffer: m.drawOffer
            ? {
                fromUserId: m.drawOffer.fromUserId,
                byUserId: m.drawOffer.fromUserId,
                fromColor: m.drawOffer.fromColor,
                offeredAt: m.drawOffer.offeredAt,
                expiresAt: m.drawOffer.expiresAt
              }
            : null,
          rematchRequests: rematchReqs,
          completedPayload: m.completedPayload || null,
          nextMatchId: m.nextMatchId || null,
          startedAt: m.startedAt,
          finishedAt: m.finishedAt
        }
      : null
  };
}

function emitRoomState(room) {
  if (!ioInstance || !room) return;
  for (const p of room.players) {
    const sock = findPlayerSocket(p.userId);
    if (sock) {
      sock.emit('chess:room:state', serializeRoomForUser(room, p.userId));
    }
  }
  events.emit('spectator:state', {
    game: 'chess',
    code: room.code,
    getState: () => serializeRoomForUser(room, null)
  });
}

function clearRoomTimers(room) {
  if (!room) return;
  if (room.clockTimer) {
    clearInterval(room.clockTimer);
    room.clockTimer = null;
  }
  if (room.lobbyExpireTimer) {
    clearTimeout(room.lobbyExpireTimer);
    room.lobbyExpireTimer = null;
  }
  if (room.botMoveTimer) {
    clearTimeout(room.botMoveTimer);
    room.botMoveTimer = null;
  }
  if (room.botDrawTimer) {
    clearTimeout(room.botDrawTimer);
    room.botDrawTimer = null;
  }
  for (const p of room.players || []) {
    if (p.disconnectTimer) {
      clearTimeout(p.disconnectTimer);
      p.disconnectTimer = null;
    }
  }
}

function scheduleLobbyExpiration(room) {
  if (!room) return;
  if (room.lobbyExpireTimer) clearTimeout(room.lobbyExpireTimer);
  room.lobbyExpireTimer = setTimeout(() => {
    if (room.phase === 'lobby') {
      closeRoom(room, 'Room kedaluwarsa karena tidak aktif.');
    }
  }, LOBBY_EXPIRE_MS);
  if (room.lobbyExpireTimer.unref) room.lobbyExpireTimer.unref();
}

function closeRoom(room, reason = 'Room ditutup.') {
  if (!room) return;
  clearRoomTimers(room);
  emitToRoom(room, 'chess:room:closed', { roomCode: room.code, reason });
  events.emit('spectator:closed', { game: 'chess', code: room.code, reason });
  for (const p of room.players) {
    if (userActiveRoom.get(p.userId) === room.code) {
      userActiveRoom.delete(p.userId);
    }
    const sock = findPlayerSocket(p.userId);
    if (sock) sock.leave(socketRoomName(room.code));
  }
  if (room.match?.id) {
    // Pemain yang keluar dari match berjalan sudah diselesaikan lebih dulu sebagai resign (leaveRoom) atau
    // abandonment (armDisconnectTimer), jadi status 'active' yang masih tersisa di sini tidak punya hasil: dibatalkan.
    if (room.match.status === 'waiting' || room.match.status === 'active') {
      chessStore.cancelMatchRecord(room.match.id, ROOM_CLOSED_REASON);
    }
    roomsByMatchId.delete(room.match.id);
  }
  // Kode hanya dilepas bila room ini masih pemegangnya; objek room lama tidak boleh melepas kode room baru
  if (chessRooms.get(room.code) === room) {
    roomCodes.release(room.code);
    roomRestore.deleteRoomSnapshot(room.code);
  }
  chessRooms.delete(room.code);
}

// ==========================================
// START MATCH & CLOCK MANAGEMENT
// ==========================================

function assignColors(room) {
  const [p0, p1] = room.players;
  if (!p0 || !p1) return;

  const pref = room.colorPreference || 'random';
  let hostWhite;
  if (pref === 'w') hostWhite = true;
  else if (pref === 'b') hostWhite = false;
  else hostWhite = crypto.randomInt(0, 2) === 0;

  if (p0.userId === room.hostUserId) {
    p0.color = hostWhite ? 'w' : 'b';
    p1.color = hostWhite ? 'b' : 'w';
  } else {
    p1.color = hostWhite ? 'w' : 'b';
    p0.color = hostWhite ? 'b' : 'w';
  }
}

function startMatchInRoom(room, { matchType = 'quick', swapColors = false, customFen = null } = {}) {
  if (!room || room.players.length < 2) return null;

  if (swapColors && room.players[0].color && room.players[1].color) {
    const c0 = room.players[0].color;
    room.players[0].color = room.players[1].color;
    room.players[1].color = c0;
  } else if (!room.players[0].color || !room.players[1].color) {
    assignColors(room);
  }

  const whitePlayer = room.players.find(p => p.color === 'w') || room.players[0];
  const blackPlayer = room.players.find(p => p.color === 'b') || room.players[1];
  whitePlayer.color = 'w';
  blackPlayer.color = 'b';

  const tc = chessStore.getTimeControl(room.timeControl);
  const chess = customFen ? new Chess(customFen) : new Chess();
  const initialFen = chess.fen();
  const now = Date.now();
  const matchId = `chess_${now}_${crypto.randomBytes(4).toString('hex')}`;

  if (room.lobbyExpireTimer) {
    clearTimeout(room.lobbyExpireTimer);
    room.lobbyExpireTimer = null;
  }

  const dbRecord = chessStore.createMatchRecord({
    id: matchId,
    whitePlayerId: whitePlayer.userId,
    blackPlayerId: blackPlayer.userId,
    whiteBotRating: whitePlayer.isBot ? whitePlayer.rating : null,
    blackBotRating: blackPlayer.isBot ? blackPlayer.rating : null,
    roomCode: room.code,
    groupId: room.groupId || null,
    matchType,
    timeControl: tc.id,
    initialFen,
    whiteRemainingTimeMs: tc.initialMs,
    blackRemainingTimeMs: tc.initialMs,
    incrementSeconds: tc.incrementSeconds,
    status: 'active',
    startedAt: now
  });

  room.phase = 'playing';
  const wProfile = whitePlayer.isBot ? null : chessStore.getPlayerProfile(whitePlayer.userId);
  const bProfile = blackPlayer.isBot ? null : chessStore.getPlayerProfile(blackPlayer.userId);
  room.match = {
    ...dbRecord,
    whitePlayer: {
      userId: whitePlayer.userId,
      username: whitePlayer.username,
      name: whitePlayer.name,
      avatar: whitePlayer.avatar || '🎯',
      isBot: Boolean(whitePlayer.isBot),
      difficulty: whitePlayer.difficulty || null,
      rating: whitePlayer.isBot ? whitePlayer.rating || chessStore.DEFAULT_RATING : wProfile?.rating || chessStore.DEFAULT_RATING
    },
    blackPlayer: {
      userId: blackPlayer.userId,
      username: blackPlayer.username,
      name: blackPlayer.name,
      avatar: blackPlayer.avatar || '🎯',
      isBot: Boolean(blackPlayer.isBot),
      difficulty: blackPlayer.difficulty || null,
      rating: blackPlayer.isBot ? blackPlayer.rating || chessStore.DEFAULT_RATING : bProfile?.rating || chessStore.DEFAULT_RATING
    },
    winnerId: null,
    resultReason: null,
    // Aturan Coins yang berlaku saat match mulai (B9). Ikut snapshot match (serializeMatchSnapshot).
    rewardRules: rewards.getRules('chess'),
    chess,
    moves: [],
    drawOffer: null,
    rematchRequests: new Set(),
    nextMatchId: null
  };

  roomsByMatchId.set(matchId, room);
  startRoomClockTimer(room);
  saveSnapshot(room);

  const startedPayload = {
    roomCode: room.code,
    matchId,
    matchType,
    timeControl: tc.id,
    initialFen,
    currentFen: initialFen,
    currentTurn: chess.turn(),
    whitePlayerId: whitePlayer.userId,
    blackPlayerId: blackPlayer.userId,
    whiteRemainingTimeMs: tc.initialMs,
    blackRemainingTimeMs: tc.initialMs,
    incrementSeconds: tc.incrementSeconds,
    startedAt: now
  };

  emitToRoom(room, 'MatchStarted', startedPayload);
  emitRoomState(room);
  scheduleBotMoveIfNeeded(room);
  return room.match;
}

function startRoomClockTimer(room) {
  if (!room) return;
  if (room.clockTimer) clearInterval(room.clockTimer);

  room.clockTimer = setInterval(() => {
    const m = room.match;
    if (!m || m.status !== 'active') {
      clearInterval(room.clockTimer);
      room.clockTimer = null;
      return;
    }
    const now = Date.now();
    const clocks = computeLiveClocks(room, now);
    if (clocks.whiteRemainingTimeMs <= 0) {
      m.whiteRemainingTimeMs = 0;
      m.blackRemainingTimeMs = clocks.blackRemainingTimeMs;
      completeMatch(room, {
        result: '0-1',
        winnerUserId: m.blackPlayerId,
        terminationReason: 'timeout'
      });
    } else if (clocks.blackRemainingTimeMs <= 0) {
      m.whiteRemainingTimeMs = clocks.whiteRemainingTimeMs;
      m.blackRemainingTimeMs = 0;
      completeMatch(room, {
        result: '1-0',
        winnerUserId: m.whitePlayerId,
        terminationReason: 'timeout'
      });
    }
  }, CLOCK_TICK_MS);

  if (room.clockTimer.unref) room.clockTimer.unref();
}

// Pertandingan selesai: bagian di memori berjalan seketika, hadiah ditulis dulu lewat finalizeMatchRecord.
// Pemanggil tidak menunggu; galat ditangani di dalam dan dicatat.
function completeMatch(room, opts) {
  const settled = settleCompletedMatch(room, opts);
  settled.catch(err => console.error(`[chess room ${room?.code}] penyelesaian pertandingan gagal:`, err.message));
  return settled;
}

async function settleCompletedMatch(room, { result, winnerUserId = null, terminationReason = 'checkmate' }) {
  if (!room || !room.match) return null;
  const m = room.match;
  if (m.status === 'completed') return m;

  if (room.clockTimer) {
    clearInterval(room.clockTimer);
    room.clockTimer = null;
  }
  if (room.botMoveTimer) {
    clearTimeout(room.botMoveTimer);
    room.botMoveTimer = null;
  }
  if (room.botDrawTimer) {
    clearTimeout(room.botDrawTimer);
    room.botDrawTimer = null;
  }

  for (const p of room.players) {
    if (p.disconnectTimer) {
      clearTimeout(p.disconnectTimer);
      p.disconnectTimer = null;
    }
    p.ready = false;
  }

  m.drawOffer = null;
  room.phase = 'completed';

  const finalized = await chessStore.finalizeMatchRecord({
    matchId: m.id,
    result,
    winnerUserId,
    terminationReason,
    whiteRemainingTimeMs: m.whiteRemainingTimeMs,
    blackRemainingTimeMs: m.blackRemainingTimeMs,
    currentFen: m.currentFen,
    rewardRules: m.rewardRules
  });

  if (finalized) {
    Object.assign(m, finalized.match);
  }
  m.winnerId = m.winnerUserId;
  m.resultReason = m.terminationReason;

  const completedPayload = {
    roomCode: room.code,
    matchId: m.id,
    result: m.result,
    winnerUserId: m.winnerUserId,
    winnerId: m.winnerUserId,
    terminationReason: m.terminationReason,
    resultReason: m.terminationReason,
    currentFen: m.currentFen,
    fen: m.currentFen,
    pgn: m.pgn,
    rewardCoins: m.rewardCoins || 0,
    whiteRatingBefore: m.whiteRatingBefore,
    whiteRatingAfter: m.whiteRatingAfter,
    whiteRatingChange: m.whiteRatingChange,
    blackRatingBefore: m.blackRatingBefore,
    blackRatingAfter: m.blackRatingAfter,
    blackRatingChange: m.blackRatingChange,
    finishedAt: m.finishedAt,
    serverNow: Date.now()
  };
  m.completedPayload = completedPayload;
  saveSnapshot(room);

  emitToRoom(room, 'MatchCompleted', completedPayload);
  emitRoomState(room);

  if (ioInstance) {
    ioInstance.emit('chess:leaderboard:update', chessStore.getChessLeaderboard({ limit: 50, page: 1 }));
  }

  // Setelah hadiah tercatat di finalizeMatchRecord. Penerima awards hanya akun manusia.
  const humanIds = [m.whitePlayerId, m.blackPlayerId].filter(id => id && !isBotUserId(id));
  const winnerIds = m.winnerUserId && humanIds.includes(m.winnerUserId) ? [m.winnerUserId] : [];
  events.emit('match:finished', {
    game: 'chess',
    roomCode: room.code,
    players: humanIds,
    winnerIds,
    reason: m.terminationReason,
    awards: finalized ? finalized.awards : {}
  });

  return m;
}

// ==========================================
// QUICK MATCHMAKING & BOT MATCHING SERVICE
// ==========================================

function matchUserWithBot(userId, timeControlId = '5+0') {
  clearMatchmakingTimer(userId);
  const qEntry = matchmakingQueue.get(userId);
  matchmakingQueue.delete(userId);

  // Pastikan user belum masuk ke room lain
  if (userActiveRoom.has(userId)) return null;

  const user = usersApi().findUserById(userId);
  if (!user) return null;

  const sock = findPlayerSocket(userId);
  if (!sock || !sock.connected) return null;

  const tc = chessStore.getTimeControl(qEntry?.timeControl || timeControlId || '5+0');
  const prof = chessStore.getPlayerProfile(user.id);
  const myRating = prof?.rating || chessStore.DEFAULT_RATING;
  const botInfo = buildQuickMatchBotForRating(myRating);

  const code = roomCodes.reserve('chess');
  const now = Date.now();
  const room = {
    id: `croom_${now}_${crypto.randomBytes(3).toString('hex')}`,
    code,
    groupId: null,
    hostUserId: user.id,
    source: 'quick',
    phase: 'lobby',
    timeControl: tc.id,
    colorPreference: 'random',
    players: [
      {
        userId: user.id,
        username: user.username,
        name: user.name || user.username,
        avatar: user.avatar || '🎯',
        isBot: false,
        difficulty: null,
        color: null,
        ready: true,
        connected: true,
        disconnectedAt: null,
        graceEndsAt: null
      },
      {
        userId: botInfo.userId,
        username: botInfo.username,
        name: botInfo.name,
        avatar: botInfo.avatar,
        rating: botInfo.rating,
        isBot: true,
        difficulty: botInfo.difficulty,
        color: null,
        ready: true,
        connected: true,
        disconnectedAt: null,
        graceEndsAt: null
      }
    ],
    match: null,
    createdAt: now
  };

  chessRooms.set(code, room);
  userActiveRoom.set(user.id, code);
  sock.join(socketRoomName(code));

  startMatchInRoom(room, { matchType: 'quick' });

  const matchFoundPayload = {
    roomCode: code,
    matchId: room.match.id,
    timeControl: tc.id,
    whitePlayerId: room.match.whitePlayerId,
    blackPlayerId: room.match.blackPlayerId,
    vsBot: true
  };

  emitToRoom(room, 'MatchFound', matchFoundPayload);
  emitRoomState(room);
  return room;
}

function playVsBot(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu untuk bermain Chess Master.' };

  clearMatchmakingTimer(user.id);
  matchmakingQueue.delete(user.id);

  // Jika masih di room lama yang sudah selesai, keluarkan dulu
  const prevCode = userActiveRoom.get(user.id);
  if (prevCode) {
    const prevRoom = chessRooms.get(prevCode);
    if (prevRoom && prevRoom.phase !== 'playing') {
      leaveRoom(socket, { token: payload.token });
    } else if (prevRoom && prevRoom.phase === 'playing') {
      if (socket) socket.join(socketRoomName(prevRoom.code));
      return {
        ok: true,
        matched: true,
        reconnected: true,
        roomCode: prevRoom.code,
        room: serializeRoomForUser(prevRoom, user.id)
      };
    }
  }

  const tc = chessStore.getTimeControl(payload.timeControl || '5+0');
  const rawPref = payload.preferredSide || payload.colorPreference;
  const pref = ['random', 'w', 'b'].includes(rawPref) ? rawPref : 'random';
  const prof = chessStore.getPlayerProfile(user.id);
  const myRating = prof?.rating || chessStore.DEFAULT_RATING;

  const botInfo = payload.fromQueue
    ? buildQuickMatchBotForRating(myRating)
    : (() => {
        const bp = getBotProfile(`bot_chess_${payload.difficulty || 'medium'}`) || getBotProfile('bot_chess_medium');
        return {
          userId: bp.id,
          username: bp.username,
          name: bp.name,
          avatar: bp.avatar,
          rating: bp.rating,
          difficulty: bp.difficulty,
          isBot: true
        };
      })();

  const code = roomCodes.reserve('chess');
  const now = Date.now();
  const room = {
    id: `croom_${now}_${crypto.randomBytes(3).toString('hex')}`,
    code,
    groupId: null,
    hostUserId: user.id,
    source: payload.fromQueue ? 'quick' : 'bot',
    phase: 'lobby',
    timeControl: tc.id,
    colorPreference: pref,
    players: [
      {
        userId: user.id,
        username: user.username,
        name: user.name || user.username,
        avatar: user.avatar || '🎯',
        isBot: false,
        difficulty: null,
        color: null,
        ready: true,
        connected: true,
        disconnectedAt: null,
        graceEndsAt: null
      },
      {
        userId: botInfo.userId,
        username: botInfo.username,
        name: botInfo.name,
        avatar: botInfo.avatar,
        rating: botInfo.rating,
        isBot: true,
        difficulty: botInfo.difficulty,
        color: null,
        ready: true,
        connected: true,
        disconnectedAt: null,
        graceEndsAt: null
      }
    ],
    match: null,
    createdAt: now
  };

  chessRooms.set(code, room);
  userActiveRoom.set(user.id, code);
  if (socket) socket.join(socketRoomName(code));

  startMatchInRoom(room, { matchType: payload.fromQueue ? 'quick' : 'bot' });

  const matchFoundPayload = {
    roomCode: code,
    matchId: room.match.id,
    timeControl: tc.id,
    whitePlayerId: room.match.whitePlayerId,
    blackPlayerId: room.match.blackPlayerId,
    vsBot: true
  };

  emitToRoom(room, 'MatchFound', matchFoundPayload);
  emitRoomState(room);

  return {
    ok: true,
    matched: true,
    vsBot: true,
    roomCode: code,
    matchId: room.match.id,
    room: serializeRoomForUser(room, user.id)
  };
}

function joinMatchmaking(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu untuk bermain Chess Master.' };

  // Cek apakah sudah berada di room aktif
  const existingCode = userActiveRoom.get(user.id);
  if (existingCode) {
    const existingRoom = chessRooms.get(existingCode);
    if (existingRoom && existingRoom.phase !== 'completed' && existingRoom.phase !== 'finished') {
      if (socket) socket.join(socketRoomName(existingRoom.code));
      return {
        ok: true,
        matched: true,
        reconnected: true,
        roomCode: existingRoom.code,
        room: serializeRoomForUser(existingRoom, user.id)
      };
    }
    userActiveRoom.delete(user.id);
  }

  const tc = chessStore.getTimeControl(payload.timeControl || '5+0');
  const prof = chessStore.getPlayerProfile(user.id);
  const myRating = prof?.rating || chessStore.DEFAULT_RATING;

  // Bersihkan entri antrean yang sudah putus koneksi
  for (const [qUserId] of matchmakingQueue.entries()) {
    if (qUserId === user.id) continue;
    const sock = findPlayerSocket(qUserId);
    if (!sock || !sock.connected) {
      clearMatchmakingTimer(qUserId);
      matchmakingQueue.delete(qUserId);
    }
  }

  // Prioritas 1: Cari akun orang sungguhan (human) dengan timeControl yang sama dan rating terdekat
  let bestCandidate = null;
  let bestDiff = Infinity;
  for (const [qUserId, entry] of matchmakingQueue.entries()) {
    if (qUserId === user.id) continue;
    if (entry.timeControl !== tc.id) continue;
    const diff = Math.abs((entry.rating || chessStore.DEFAULT_RATING) - myRating);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestCandidate = entry;
    }
  }

  // Prioritas 2: Jika tidak ada yang timeControl-nya persis sama, tetap prioritaskan akun orang sungguhan yang sedang mengantre
  if (!bestCandidate) {
    for (const [qUserId, entry] of matchmakingQueue.entries()) {
      if (qUserId === user.id) continue;
      const diff = Math.abs((entry.rating || chessStore.DEFAULT_RATING) - myRating);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestCandidate = entry;
      }
    }
  }

  if (bestCandidate) {
    clearMatchmakingTimer(bestCandidate.userId);
    clearMatchmakingTimer(user.id);
    matchmakingQueue.delete(bestCandidate.userId);
    matchmakingQueue.delete(user.id);

    const otherUser = usersApi().findUserById(bestCandidate.userId);
    const otherSock = findPlayerSocket(bestCandidate.userId);
    const activeTc = chessStore.getTimeControl(bestCandidate.timeControl || tc.id);

    if (otherUser) {
      const code = roomCodes.reserve('chess');
      const now = Date.now();
      const room = {
        id: `croom_${now}_${crypto.randomBytes(3).toString('hex')}`,
        code,
        groupId: null,
        hostUserId: otherUser.id,
        source: 'quick',
        phase: 'lobby',
        timeControl: activeTc.id,
        colorPreference: 'random',
        players: [
          {
            userId: otherUser.id,
            username: otherUser.username,
            name: otherUser.name || otherUser.username,
            avatar: otherUser.avatar || '🎯',
            isBot: false,
            difficulty: null,
            color: null,
            ready: true,
            connected: Boolean(otherSock?.connected),
            disconnectedAt: null,
            graceEndsAt: null
          },
          {
            userId: user.id,
            username: user.username,
            name: user.name || user.username,
            avatar: user.avatar || '🎯',
            isBot: false,
            difficulty: null,
            color: null,
            ready: true,
            connected: true,
            disconnectedAt: null,
            graceEndsAt: null
          }
        ],
        match: null,
        createdAt: now
      };

      chessRooms.set(code, room);
      userActiveRoom.set(otherUser.id, code);
      userActiveRoom.set(user.id, code);

      if (otherSock) otherSock.join(socketRoomName(code));
      if (socket) socket.join(socketRoomName(code));

      startMatchInRoom(room, { matchType: 'quick' });

      const matchFoundPayload = {
        roomCode: code,
        matchId: room.match.id,
        timeControl: activeTc.id,
        whitePlayerId: room.match.whitePlayerId,
        blackPlayerId: room.match.blackPlayerId,
        vsBot: false
      };

      emitToRoom(room, 'MatchFound', matchFoundPayload);
      emitRoomState(room);

      return {
        ok: true,
        matched: true,
        vsBot: false,
        roomCode: code,
        matchId: room.match.id,
        room: serializeRoomForUser(room, user.id)
      };
    }
  }

  // Belum ada lawan manusia saat ini: masukkan ke antrean & pasang timer fallback ke Bot
  clearMatchmakingTimer(user.id);
  matchmakingQueue.set(user.id, {
    userId: user.id,
    socketId: socket?.id || null,
    rating: myRating,
    timeControl: tc.id,
    joinedAt: Date.now()
  });

  if (timings.botMatchmakingDelayMs > 0) {
    const botTimer = setTimeout(() => {
      matchmakingTimers.delete(user.id);
      if (matchmakingQueue.has(user.id)) {
        matchUserWithBot(user.id, tc.id);
      }
    }, timings.botMatchmakingDelayMs);
    if (botTimer.unref) botTimer.unref();
    matchmakingTimers.set(user.id, botTimer);
  }

  return {
    ok: true,
    matched: false,
    queued: true,
    searching: true,
    timeControl: tc.id,
    rating: myRating,
    botFallbackMs: timings.botMatchmakingDelayMs
  };
}

function leaveMatchmaking(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };
  clearMatchmakingTimer(user.id);
  const removed = matchmakingQueue.delete(user.id);
  return { ok: true, removed };
}

// ==========================================
// PRIVATE ROOM SERVICE
// ==========================================

function createRoom(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu untuk membuat room Chess Master.' };

  matchmakingQueue.delete(user.id);

  // Jika masih di room lama yang sudah selesai, keluarkan dulu
  const prevCode = userActiveRoom.get(user.id);
  if (prevCode) {
    const prevRoom = chessRooms.get(prevCode);
    if (prevRoom && prevRoom.phase !== 'playing') {
      leaveRoom(socket, { token: payload.token });
    } else if (prevRoom && prevRoom.phase === 'playing') {
      if (socket) socket.join(socketRoomName(prevRoom.code));
      return {
        ok: true,
        reconnected: true,
        roomCode: prevRoom.code,
        room: serializeRoomForUser(prevRoom, user.id)
      };
    }
  }

  const tc = chessStore.getTimeControl(payload.timeControl || '5+0');
  const rawPref = payload.preferredSide || payload.colorPreference;
  const pref = ['random', 'w', 'b'].includes(rawPref) ? rawPref : 'random';
  const code = roomCodes.reserve('chess');
  const now = Date.now();

  const room = {
    id: `croom_${now}_${crypto.randomBytes(3).toString('hex')}`,
    code,
    groupId: payload.groupId || null,
    hostUserId: user.id,
    source: 'private',
    phase: 'lobby',
    timeControl: tc.id,
    colorPreference: pref,
    players: [
      {
        userId: user.id,
        username: user.username,
        name: user.name || user.username,
        avatar: user.avatar || '🎯',
        color: pref === 'w' ? 'w' : pref === 'b' ? 'b' : null,
        ready: false,
        connected: true,
        disconnectedAt: null,
        graceEndsAt: null
      }
    ],
    match: null,
    createdAt: now
  };

  chessRooms.set(code, room);
  userActiveRoom.set(user.id, code);
  scheduleLobbyExpiration(room);
  saveSnapshot(room);

  if (socket) socket.join(socketRoomName(code));

  const statePayload = serializeRoomForUser(room, user.id);
  emitRoomState(room);

  return {
    ok: true,
    roomCode: code,
    room: statePayload
  };
}

function joinRoom(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu untuk bergabung ke room.' };

  const cleanCode = String(payload.roomCode || payload.code || '')
    .trim()
    .toUpperCase();
  if (!cleanCode) return { ok: false, error: 'Kode room wajib diisi.' };

  const room = chessRooms.get(cleanCode);
  if (!room) return { ok: false, error: 'Room Chess Master tidak ditemukan atau sudah berakhir.' };

  matchmakingQueue.delete(user.id);

  // Cek apakah pemain adalah anggota room yang sedang reconnect
  const existingPlayer = room.players.find(p => p.userId === user.id);
  if (existingPlayer) {
    existingPlayer.connected = true;
    existingPlayer.disconnectedAt = null;
    existingPlayer.graceEndsAt = null;
    existingPlayer.name = user.name || user.username;
    existingPlayer.avatar = user.avatar || '🎯';
    if (existingPlayer.disconnectTimer) {
      clearTimeout(existingPlayer.disconnectTimer);
      existingPlayer.disconnectTimer = null;
    }
    userActiveRoom.set(user.id, room.code);
    if (socket) socket.join(socketRoomName(room.code));

    emitToRoom(room, 'PlayerReconnected', {
      roomCode: room.code,
      userId: user.id,
      username: user.username,
      name: existingPlayer.name
    });
    emitRoomState(room);

    return {
      ok: true,
      reconnected: true,
      roomCode: room.code,
      room: serializeRoomForUser(room, user.id)
    };
  }

  // Tolak pihak ketiga jika room sudah penuh atau pertandingan sedang berlangsung
  if (room.players.length >= 2 || room.phase !== 'lobby') {
    return { ok: false, error: 'Room sudah penuh atau pertandingan sedang berlangsung.' };
  }

  // Keluar dari room lobi lain bila ada
  const prevCode = userActiveRoom.get(user.id);
  if (prevCode && prevCode !== room.code) {
    leaveRoom(socket, { token: payload.token });
  }

  const hostPlayer = room.players[0];
  let guestColor = null;
  if (hostPlayer?.color === 'w') guestColor = 'b';
  else if (hostPlayer?.color === 'b') guestColor = 'w';

  room.players.push({
    userId: user.id,
    username: user.username,
    name: user.name || user.username,
    avatar: user.avatar || '🎯',
    color: guestColor,
    ready: false,
    connected: true,
    disconnectedAt: null,
    graceEndsAt: null
  });

  userActiveRoom.set(user.id, room.code);
  scheduleLobbyExpiration(room);
  saveSnapshot(room);

  if (socket) socket.join(socketRoomName(room.code));

  emitToRoom(room, 'PlayerJoined', {
    roomCode: room.code,
    userId: user.id,
    username: user.username,
    name: user.name || user.username,
    avatar: user.avatar || '🎯'
  });
  emitRoomState(room);

  return {
    ok: true,
    reconnected: false,
    roomCode: room.code,
    room: serializeRoomForUser(room, user.id)
  };
}

function configureRoom(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const roomCode = payload.code || payload.roomCode || userActiveRoom.get(user.id);
  const room = chessRooms.get(String(roomCode || '').toUpperCase());
  if (!room) return { ok: false, error: 'Room tidak ditemukan.' };
  if (room.phase !== 'lobby') return { ok: false, error: 'Pengaturan tidak bisa diubah saat pertandingan berlangsung.' };
  if (room.hostUserId !== user.id) return { ok: false, error: 'Hanya pembuat room yang dapat mengubah pengaturan.' };

  if (payload.timeControl) {
    const tc = chessStore.getTimeControl(payload.timeControl);
    room.timeControl = tc.id;
  }
  const nextPref = payload.preferredSide || payload.colorPreference;
  if (nextPref && ['random', 'w', 'b'].includes(nextPref)) {
    room.colorPreference = nextPref;
    room.preferredSide = nextPref;
    const hostP = room.players.find(p => p.userId === room.hostUserId);
    const guestP = room.players.find(p => p.userId !== room.hostUserId);
    if (room.colorPreference === 'w') {
      if (hostP) hostP.color = 'w';
      if (guestP) guestP.color = 'b';
    } else if (room.colorPreference === 'b') {
      if (hostP) hostP.color = 'b';
      if (guestP) guestP.color = 'w';
    } else {
      if (hostP) hostP.color = null;
      if (guestP) guestP.color = null;
    }
  }

  saveSnapshot(room);
  emitRoomState(room);
  return { ok: true, room: serializeRoomForUser(room, user.id) };
}

function setPlayerReady(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const roomCode = payload.code || payload.roomCode || userActiveRoom.get(user.id);
  const room = chessRooms.get(String(roomCode || '').toUpperCase());
  if (!room) return { ok: false, error: 'Room tidak ditemukan.' };
  if (room.phase !== 'lobby') return { ok: false, error: 'Pertandingan sudah dimulai.' };

  const player = room.players.find(p => p.userId === user.id);
  if (!player) return { ok: false, error: 'Kamu bukan anggota room ini.' };

  player.ready = payload.ready !== undefined ? Boolean(payload.ready) : !player.ready;

  if (room.players.length === 2 && room.players.every(p => p.ready)) {
    startMatchInRoom(room, { matchType: 'private' });
  } else {
    saveSnapshot(room);
    emitRoomState(room);
  }

  return { ok: true, room: serializeRoomForUser(room, user.id) };
}

// ==========================================
// SERVER-AUTHORITATIVE MOVE VALIDATION
// ==========================================

function resolveRoomForAction(user, payload = {}) {
  if (payload.matchId && roomsByMatchId.has(payload.matchId)) {
    return roomsByMatchId.get(payload.matchId);
  }
  const code = String(payload.code || payload.roomCode || userActiveRoom.get(user.id) || '').toUpperCase();
  if (code && chessRooms.has(code)) {
    return chessRooms.get(code);
  }
  return null;
}

function detectTerminalCondition(chess) {
  if (chess.isCheckmate()) {
    // Pemain yang baru saja melangkah menang (lawan skakmat)
    const winnerColor = chess.turn() === 'w' ? 'b' : 'w';
    return {
      ended: true,
      result: winnerColor === 'w' ? '1-0' : '0-1',
      winnerColor,
      terminationReason: 'checkmate'
    };
  }
  if (chess.isStalemate()) {
    return { ended: true, result: '1/2-1/2', winnerColor: null, terminationReason: 'stalemate' };
  }
  if (chess.isThreefoldRepetition()) {
    return { ended: true, result: '1/2-1/2', winnerColor: null, terminationReason: 'threefold_repetition' };
  }
  if (chess.isInsufficientMaterial()) {
    return { ended: true, result: '1/2-1/2', winnerColor: null, terminationReason: 'insufficient_material' };
  }
  if (chess.isDraw()) {
    return { ended: true, result: '1/2-1/2', winnerColor: null, terminationReason: 'fifty_move_rule' };
  }
  return { ended: false };
}

function scheduleBotMoveIfNeeded(room) {
  if (!room || room.phase !== 'playing' || !room.match || room.match.status !== 'active') return;
  const m = room.match;
  const activeTurn = m.chess.turn();
  const activePlayer = room.players.find(p => p.color === activeTurn);
  if (!activePlayer || !activePlayer.isBot) return;

  if (room.botMoveTimer) {
    clearTimeout(room.botMoveTimer);
    room.botMoveTimer = null;
  }

  const minMs = Math.max(20, Number(timings.botMoveDelayMinMs ?? 450));
  const maxMs = Math.max(minMs, Number(timings.botMoveDelayMaxMs ?? 950));
  const delayMs = minMs === maxMs ? minMs : crypto.randomInt(minMs, maxMs + 1);
  const expectedMatchId = m.id;
  const expectedMoveVersion = m.moveVersion;

  const stillBotTurn = () =>
    room.match &&
    room.match.id === expectedMatchId &&
    room.match.status === 'active' &&
    room.match.moveVersion === expectedMoveVersion &&
    room.match.chess.turn() === activePlayer.color;

  room.botMoveTimer = setTimeout(async () => {
    room.botMoveTimer = null;
    if (!stillBotTurn()) return;

    // Pencarian di worker thread agar server tidak membeku (lihat botPool.js)
    const chosen = await chooseBotMoveAsync(room.match.currentFen, activePlayer.difficulty || 'medium');
    // Keadaan bisa berubah selama bot berpikir (lawan menyerah, waktu habis, room ditutup)
    if (!chosen || !stillBotTurn()) return;

    executeMoveForPlayer(room, activePlayer, {
      from: chosen.from,
      to: chosen.to,
      promotion: chosen.promotion || 'q',
      moveVersion: expectedMoveVersion
    });
  }, delayMs);

  if (room.botMoveTimer.unref) room.botMoveTimer.unref();
}

function executeMoveForPlayer(room, player, payload = {}) {
  if (!room || !room.match) {
    return { ok: false, error: 'Pertandingan tidak ditemukan.' };
  }

  const m = room.match;
  if (m.status !== 'active') {
    return { ok: false, error: 'Pertandingan sudah berakhir atau belum aktif.' };
  }

  if (!player) {
    return { ok: false, error: 'Akses ditolak: kamu bukan peserta dalam pertandingan ini.' };
  }

  // Validasi giliran pemain
  const activeTurn = m.chess.turn();
  if (player.color !== activeTurn) {
    return { ok: false, error: 'Bukan giliranmu untuk melangkah.' };
  }

  // Optimistic locking / moveVersion check untuk mencegah duplicate atau race condition
  if (payload.moveVersion !== undefined && payload.moveVersion !== null) {
    if (Number(payload.moveVersion) !== m.moveVersion) {
      return { ok: false, error: 'Langkah ditolak: versi state tidak sesuai (duplicate atau out-of-sync).' };
    }
  }

  // Cek apakah waktu pemain sudah habis di sisi server sebelum langkah diproses
  const now = Date.now();
  const elapsed = Math.max(0, now - (m.lastMoveAt || now));
  if (activeTurn === 'w' && m.whiteRemainingTimeMs - elapsed <= 0) {
    m.whiteRemainingTimeMs = 0;
    completeMatch(room, {
      result: '0-1',
      winnerUserId: m.blackPlayerId,
      terminationReason: 'timeout'
    });
    return { ok: false, error: 'Waktu habis! Pertandingan berakhir dengan timeout.' };
  }
  if (activeTurn === 'b' && m.blackRemainingTimeMs - elapsed <= 0) {
    m.blackRemainingTimeMs = 0;
    completeMatch(room, {
      result: '1-0',
      winnerUserId: m.whitePlayerId,
      terminationReason: 'timeout'
    });
    return { ok: false, error: 'Waktu habis! Pertandingan berakhir dengan timeout.' };
  }

  const from = String(payload.from || '').trim().toLowerCase();
  const to = String(payload.to || '').trim().toLowerCase();
  const promotion = payload.promotion ? String(payload.promotion).trim().toLowerCase() : undefined;

  if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) {
    return { ok: false, error: 'Koordinat petak tidak valid.' };
  }
  if (promotion && !['q', 'r', 'b', 'n'].includes(promotion)) {
    return { ok: false, error: 'Pilihan promosi bidak tidak valid.' };
  }

  // Validasi langkah menggunakan chess.js
  let moveResult;
  try {
    moveResult = m.chess.move({ from, to, promotion: promotion || 'q' });
  } catch {
    moveResult = null;
  }

  if (!moveResult) {
    return { ok: false, error: 'Langkah tidak sah menurut aturan catur.' };
  }

  // Hitung pembaruan jam catur + increment
  const incrementMs = (m.incrementSeconds || 0) * 1000;
  if (activeTurn === 'w') {
    m.whiteRemainingTimeMs = Math.max(1, m.whiteRemainingTimeMs - elapsed + incrementMs);
  } else {
    m.blackRemainingTimeMs = Math.max(1, m.blackRemainingTimeMs - elapsed + incrementMs);
  }

  const nextTurn = m.chess.turn();
  const fenAfter = m.chess.fen();
  const nextMoveVersion = m.moveVersion + 1;
  const moveNumber = m.moves.length + 1;

  // Langkah baru otomatis membatalkan tawaran remis yang menggantung dari lawan
  m.drawOffer = null;

  const recordedMove = chessStore.recordMove({
    matchId: m.id,
    moveNumber,
    playerId: player.userId,
    color: activeTurn,
    from: moveResult.from,
    to: moveResult.to,
    promotion: moveResult.promotion || null,
    piece: moveResult.piece,
    captured: moveResult.captured || null,
    flags: moveResult.flags || null,
    san: moveResult.san,
    fenAfter,
    nextTurn,
    elapsedTimeMs: elapsed,
    whiteRemainingTimeMs: m.whiteRemainingTimeMs,
    blackRemainingTimeMs: m.blackRemainingTimeMs,
    moveVersion: nextMoveVersion,
    now
  });

  m.currentFen = fenAfter;
  m.currentTurn = nextTurn;
  m.lastMoveAt = now;
  m.moveVersion = nextMoveVersion;
  m.moves.push(recordedMove);
  saveSnapshot(room);

  const inCheck = m.chess.inCheck();

  emitToRoom(room, 'ChessMoveMade', {
    roomCode: room.code,
    matchId: m.id,
    move: recordedMove,
    currentFen: fenAfter,
    fen: fenAfter,
    currentTurn: nextTurn,
    turn: nextTurn,
    inCheck,
    moveVersion: nextMoveVersion,
    whiteRemainingTimeMs: m.whiteRemainingTimeMs,
    blackRemainingTimeMs: m.blackRemainingTimeMs,
    whiteTimeMs: m.whiteRemainingTimeMs,
    blackTimeMs: m.blackRemainingTimeMs,
    serverNow: now
  });

  emitToRoom(room, 'TurnChanged', {
    roomCode: room.code,
    matchId: m.id,
    currentTurn: nextTurn,
    turn: nextTurn,
    moveVersion: nextMoveVersion,
    serverNow: now
  });

  emitToRoom(room, 'ClockUpdated', {
    roomCode: room.code,
    matchId: m.id,
    whiteRemainingTimeMs: m.whiteRemainingTimeMs,
    blackRemainingTimeMs: m.blackRemainingTimeMs,
    whiteTimeMs: m.whiteRemainingTimeMs,
    blackTimeMs: m.blackRemainingTimeMs,
    turn: nextTurn,
    lastMoveAt: now,
    serverNow: now
  });

  // Cek kondisi akhir permainan (Checkmate, Stalemate, Threefold, Insufficient, 50-move)
  const terminal = detectTerminalCondition(m.chess);
  if (terminal.ended) {
    const winnerUserId =
      terminal.winnerColor === 'w'
        ? m.whitePlayerId
        : terminal.winnerColor === 'b'
        ? m.blackPlayerId
        : null;
    completeMatch(room, {
      result: terminal.result,
      winnerUserId,
      terminationReason: terminal.terminationReason
    });
  } else {
    emitRoomState(room);
    scheduleBotMoveIfNeeded(room);
  }

  return {
    ok: true,
    move: recordedMove,
    currentFen: fenAfter,
    currentTurn: nextTurn,
    inCheck,
    moveVersion: nextMoveVersion,
    status: m.status,
    result: m.result,
    terminationReason: m.terminationReason
    // State room lengkap tidak ikut di balasan langkah: klien sudah menerima ChessMoveMade & chess:room:state
  };
}

function submitMove(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const room = resolveRoomForAction(user, payload);
  if (!room || !room.match) {
    return { ok: false, error: 'Pertandingan tidak ditemukan.' };
  }

  const player = room.players.find(p => p.userId === user.id);
  if (!player) {
    return { ok: false, error: 'Akses ditolak: kamu bukan peserta dalam pertandingan ini.' };
  }

  return executeMoveForPlayer(room, player, payload);
}

// Item "Hint Langkah": analisis posisi saat ini di worker thread lalu kirim langkah terbaik.
// Item baru dipotong setelah analisis selesai dan posisi belum berubah, jadi pemain tidak rugi
// bila analisis gagal atau lawan/waktu mengubah keadaan selama menunggu.
async function useHint(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const room = resolveRoomForAction(user, payload);
  const m = room?.match;
  if (!m || m.status !== 'active') return { ok: false, error: 'Hint hanya bisa dipakai saat pertandingan berjalan.' };

  const player = room.players.find(p => p.userId === user.id);
  if (!player) return { ok: false, error: 'Akses ditolak: kamu bukan peserta dalam pertandingan ini.' };
  if (m.chess.turn() !== player.color) return { ok: false, error: 'Hint hanya bisa dipakai saat giliranmu.' };
  if ((shop.getUserItems(user.id).chessHint || 0) <= 0) {
    return { ok: false, error: 'Kamu tidak memiliki item Hint Langkah. Beli dulu di Toko Item!' };
  }

  const matchId = m.id;
  const moveVersion = m.moveVersion;
  const best = await chooseBotMoveAsync(m.currentFen, 'analysis');
  if (!best) return { ok: false, error: 'Tidak ada langkah yang bisa direkomendasikan.' };
  if (room.match?.id !== matchId || room.match.moveVersion !== moveVersion || room.match.status !== 'active') {
    return { ok: false, error: 'Posisi papan sudah berubah, hint tidak terpakai.' };
  }
  if (!(await shop.consumeUserItem({ userId: user.id, itemId: 'chessHint' }))) {
    return { ok: false, error: 'Kamu tidak memiliki item Hint Langkah. Beli dulu di Toko Item!' };
  }

  const updatedUser = usersApi().sanitizeUser(usersApi().findUserById(user.id));
  return {
    ok: true,
    hint: { from: best.from, to: best.to, promotion: best.promotion || null, san: best.san, moveVersion },
    remainingHints: Number(updatedUser?.inventory?.chessHint || 0),
    user: updatedUser
  };
}

// ==========================================
// DRAW, RESIGN, REMATCH
// ==========================================

function offerDraw(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const room = resolveRoomForAction(user, payload);
  if (!room || !room.match || room.match.status !== 'active') {
    return { ok: false, error: 'Pertandingan tidak sedang berlangsung.' };
  }

  const player = room.players.find(p => p.userId === user.id);
  if (!player) return { ok: false, error: 'Bukan peserta pertandingan ini.' };

  const m = room.match;
  const now = Date.now();
  if (m.drawOffer && m.drawOffer.expiresAt > now) {
    return { ok: false, error: 'Masih ada tawaran remis yang aktif.' };
  }

  m.drawOffer = {
    fromUserId: user.id,
    byUserId: user.id,
    fromColor: player.color,
    offeredAt: now,
    expiresAt: now + DRAW_OFFER_EXPIRE_MS
  };
  saveSnapshot(room);

  emitToRoom(room, 'DrawOffered', {
    roomCode: room.code,
    matchId: m.id,
    fromUserId: user.id,
    byUserId: user.id,
    fromName: player.name,
    byName: player.name,
    fromColor: player.color,
    expiresAt: m.drawOffer.expiresAt,
    serverNow: now
  });
  emitRoomState(room);

  // Jika lawan adalah Bot, Bot merespons tawaran remis secara otomatis
  const opponent = room.players.find(p => p.userId !== user.id);
  if (opponent && opponent.isBot) scheduleBotDrawDecision(room, opponent);

  return { ok: true, drawOffer: m.drawOffer };
}

// Keputusan Bot atas tawaran remis dari lawan manusia. Dipakai saat tawaran dibuat dan saat pemulihan.
function scheduleBotDrawDecision(room, opponent) {
  if (room.botDrawTimer) clearTimeout(room.botDrawTimer);
  room.botDrawTimer = setTimeout(() => {
    room.botDrawTimer = null;
    if (!room.match || room.match.status !== 'active' || !room.match.drawOffer) return;
    const whiteScore = evaluateBoard(room.match.chess);
    const botScore = opponent.color === 'w' ? whiteScore : -whiteScore;
    // Bot menerima remis bila tertinggal cukup jauh atau langkah sudah panjang & seimbang
    if (botScore <= -250 || (room.match.moves.length >= 50 && Math.abs(botScore) <= 100)) {
      const clocks = computeLiveClocks(room, Date.now());
      room.match.whiteRemainingTimeMs = clocks.whiteRemainingTimeMs;
      room.match.blackRemainingTimeMs = clocks.blackRemainingTimeMs;
      emitToRoom(room, 'DrawAccepted', {
        roomCode: room.code,
        matchId: room.match.id,
        acceptedByUserId: opponent.userId
      });
      completeMatch(room, {
        result: '1/2-1/2',
        winnerUserId: null,
        terminationReason: 'draw_agreement'
      });
    } else {
      room.match.drawOffer = null;
      saveSnapshot(room);
      emitToRoom(room, 'DrawDeclined', {
        roomCode: room.code,
        matchId: room.match.id,
        declinedByUserId: opponent.userId
      });
      emitRoomState(room);
    }
  }, 350);
  if (room.botDrawTimer.unref) room.botDrawTimer.unref();
}

function acceptDraw(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const room = resolveRoomForAction(user, payload);
  if (!room || !room.match || room.match.status !== 'active') {
    return { ok: false, error: 'Pertandingan tidak sedang berlangsung.' };
  }

  const m = room.match;
  const now = Date.now();
  if (!m.drawOffer || m.drawOffer.expiresAt <= now) {
    m.drawOffer = null;
    return { ok: false, error: 'Tidak ada tawaran remis yang aktif.' };
  }
  if (m.drawOffer.fromUserId === user.id) {
    return { ok: false, error: 'Hanya lawan yang dapat menerima tawaran remis.' };
  }

  const clocks = computeLiveClocks(room, now);
  m.whiteRemainingTimeMs = clocks.whiteRemainingTimeMs;
  m.blackRemainingTimeMs = clocks.blackRemainingTimeMs;

  emitToRoom(room, 'DrawAccepted', {
    roomCode: room.code,
    matchId: m.id,
    acceptedByUserId: user.id
  });

  completeMatch(room, {
    result: '1/2-1/2',
    winnerUserId: null,
    terminationReason: 'draw_agreement'
  });

  return { ok: true, room: serializeRoomForUser(room, user.id) };
}

function declineDraw(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const room = resolveRoomForAction(user, payload);
  if (!room || !room.match || room.match.status !== 'active') {
    return { ok: false, error: 'Pertandingan tidak sedang berlangsung.' };
  }

  const m = room.match;
  if (!m.drawOffer) {
    return { ok: false, error: 'Tidak ada tawaran remis yang aktif.' };
  }
  if (m.drawOffer.fromUserId === user.id) {
    return { ok: false, error: 'Hanya lawan yang dapat menolak tawaran remis.' };
  }

  m.drawOffer = null;
  saveSnapshot(room);
  emitToRoom(room, 'DrawDeclined', {
    roomCode: room.code,
    matchId: m.id,
    declinedByUserId: user.id
  });
  emitRoomState(room);

  return { ok: true };
}

function resignMatch(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const room = resolveRoomForAction(user, payload);
  if (!room || !room.match || room.match.status !== 'active') {
    return { ok: false, error: 'Pertandingan tidak sedang berlangsung.' };
  }

  const player = room.players.find(p => p.userId === user.id);
  if (!player) return { ok: false, error: 'Bukan peserta pertandingan ini.' };

  const m = room.match;
  const now = Date.now();
  const clocks = computeLiveClocks(room, now);
  m.whiteRemainingTimeMs = clocks.whiteRemainingTimeMs;
  m.blackRemainingTimeMs = clocks.blackRemainingTimeMs;

  const winnerColor = player.color === 'w' ? 'b' : 'w';
  const result = winnerColor === 'w' ? '1-0' : '0-1';
  const winnerUserId = winnerColor === 'w' ? m.whitePlayerId : m.blackPlayerId;

  emitToRoom(room, 'PlayerResigned', {
    roomCode: room.code,
    matchId: m.id,
    resignedUserId: user.id,
    resignedName: player.name,
    resignedColor: player.color,
    winnerUserId,
    winnerId: winnerUserId,
    result
  });

  completeMatch(room, {
    result,
    winnerUserId,
    terminationReason: 'resigned'
  });

  return { ok: true, result, winnerUserId, room: serializeRoomForUser(room, user.id) };
}

function requestRematch(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const room = resolveRoomForAction(user, payload);
  if (!room || !room.match) {
    return { ok: false, error: 'Room tidak ditemukan.' };
  }

  const m = room.match;
  if (m.status !== 'completed') {
    return { ok: false, error: 'Rematch hanya dapat diminta setelah pertandingan selesai.' };
  }

  const player = room.players.find(p => p.userId === user.id);
  if (!player) return { ok: false, error: 'Bukan peserta pertandingan ini.' };
  if (room.players.length < 2) {
    return { ok: false, error: 'Lawan sudah meninggalkan room.' };
  }

  m.rematchRequests.add(user.id);
  for (const p of room.players) {
    if (p.isBot) m.rematchRequests.add(p.userId);
  }

  emitToRoom(room, 'RematchRequested', {
    roomCode: room.code,
    matchId: m.id,
    fromUserId: user.id,
    byUserId: user.id,
    fromName: player.name,
    byName: player.name,
    rematchRequests: Array.from(m.rematchRequests)
  });

  // Jika kedua pemain setuju rematch, buat match baru dengan ID baru dan tukar warna bidak
  if (room.players.every(p => m.rematchRequests.has(p.userId))) {
    const oldMatch = m;
    const hasBotOpponent = room.players.some(p => p.isBot);
    const newMatch = startMatchInRoom(room, { matchType: hasBotOpponent ? 'bot' : 'rematch', swapColors: true });
    if (oldMatch && newMatch) {
      oldMatch.nextMatchId = newMatch.id;
    }
    return {
      ok: true,
      started: true,
      newMatchId: newMatch?.id || null,
      room: serializeRoomForUser(room, user.id)
    };
  }

  saveSnapshot(room);
  emitRoomState(room);
  return {
    ok: true,
    started: false,
    rematchRequests: Array.from(m.rematchRequests),
    room: serializeRoomForUser(room, user.id)
  };
}

// ==========================================
// LEAVE ROOM & DISCONNECT / RECONNECT
// ==========================================

function leaveRoom(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  clearMatchmakingTimer(user.id);
  matchmakingQueue.delete(user.id);
  const code = String(payload.roomCode || userActiveRoom.get(user.id) || '').toUpperCase();
  const room = chessRooms.get(code);
  if (!room) {
    userActiveRoom.delete(user.id);
    return { ok: true };
  }

  // Jika meninggalkan saat pertandingan masih aktif, dianggap menyerah (resign)
  if (room.phase === 'playing' && room.match && room.match.status === 'active') {
    resignMatch(socket, { roomCode: room.code, token: payload.token });
  }

  userActiveRoom.delete(user.id);
  if (socket) socket.leave(socketRoomName(room.code));

  room.players = room.players.filter(p => p.userId !== user.id);

  if (room.players.length === 0 || room.players.every(p => p.isBot)) {
    closeRoom(room, 'Semua pemain telah keluar.');
  } else {
    if (room.hostUserId === user.id) {
      room.hostUserId = room.players[0].userId;
    }
    saveSnapshot(room);
    emitRoomState(room);
  }

  return { ok: true };
}

function handleDisconnect(socket) {
  const socketUserId = socket?.data?.userId;
  let userId = socketUserId;
  // social.detachSocket() menghapus socket.data.userId sebelum event 'disconnect' diteruskan ke
  // engine, tetapi token sesi tetap tersimpan. Pakai token sebagai fallback agar forfeit/grace
  // tetap berjalan saat pemain menutup tab atau koneksinya putus.
  if (!userId) {
    const token = socket?.data?.token || socket?.handshake?.auth?.token || '';
    const tokenUser = token ? authApi().getUserByToken(token) : null;
    if (tokenUser) userId = tokenUser.id;
  }

  const room = userId ? chessRooms.get(userActiveRoom.get(userId)) : null;
  const player = room && userId ? room.players.find(p => p.userId === userId) : null;

  // Hapus dari antrean matchmaking bila sedang mengantre
  if (userId) {
    clearMatchmakingTimer(userId);
    matchmakingQueue.delete(userId);
  }
  for (const [queuedUserId, entry] of matchmakingQueue) {
    if (entry?.socketId && entry.socketId === socket?.id) {
      clearMatchmakingTimer(queuedUserId);
      matchmakingQueue.delete(queuedUserId);
    }
  }

  if (!userId || !room || !player) return;

  // Cek apakah pemain masih punya socket lain yang terhubung
  const otherSock = findPlayerSocket(userId);
  if (otherSock && otherSock.id !== socket.id && otherSock.connected) {
    return;
  }

  const now = Date.now();
  player.connected = false;
  player.disconnectedAt = now;
  player.graceEndsAt = now + DISCONNECT_GRACE_MS;

  emitToRoom(room, 'PlayerDisconnected', {
    roomCode: room.code,
    userId,
    username: player.username,
    name: player.name,
    graceEndsAt: player.graceEndsAt
  });
  emitRoomState(room);

  armDisconnectTimer(room, player);
}

// Masa tenggang pemain yang terputus. Dipakai saat koneksi putus dan saat pemulihan dari snapshot.
function armDisconnectTimer(room, player) {
  const userId = player.userId;
  if (player.disconnectTimer) clearTimeout(player.disconnectTimer);
  player.disconnectTimer = setTimeout(() => {
    if (player.connected) return;
    if (room.phase === 'playing' && room.match && room.match.status === 'active') {
      const winnerColor = player.color === 'w' ? 'b' : 'w';
      const result = winnerColor === 'w' ? '1-0' : '0-1';
      const winnerUserId = winnerColor === 'w' ? room.match.whitePlayerId : room.match.blackPlayerId;
      completeMatch(room, {
        result,
        winnerUserId,
        terminationReason: 'abandonment'
      });
    } else if (room.phase === 'lobby') {
      room.players = room.players.filter(p => p.userId !== userId);
      userActiveRoom.delete(userId);
      if (room.players.length === 0) {
        closeRoom(room, 'Pemain terputus dari lobi.');
      } else {
        if (room.hostUserId === userId) room.hostUserId = room.players[0].userId;
        saveSnapshot(room);
        emitRoomState(room);
      }
    } else if (!room.players.some(p => p.connected)) {
      // Pertandingan sudah selesai dan tidak ada pemain yang terhubung lagi:
      // lepaskan room dari memori agar tidak menumpuk selamanya.
      closeRoom(room, 'Semua pemain terputus.');
    }
  }, DISCONNECT_GRACE_MS);

  if (player.disconnectTimer.unref) player.disconnectTimer.unref();
}

const ALLOWED_REACTIONS = ['🎲', '🔥', '👏', '😂', '😭', '👑', '⚡', '🎯'];
const MAX_CHESS_CHATS = 50;

function playerThemeColor(room, player) {
  if (!player) return 'blue';
  if (player.color === 'w') return 'blue';
  if (player.color === 'b') return 'red';
  const idx = room?.players?.findIndex(p => p.userId === player.userId) ?? 0;
  return idx === 0 ? 'blue' : 'red';
}

function sendReaction(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const emoji = String(payload?.emoji || '').trim();
  if (!ALLOWED_REACTIONS.includes(emoji)) {
    return { ok: false, error: 'Reaksi tidak valid.' };
  }

  const room = resolveRoomForAction(user, payload);
  if (!room) return { ok: false, error: 'Room tidak ditemukan.' };

  const player = room.players.find(p => p.userId === user.id);
  if (!player) return { ok: false, error: 'Kamu bukan peserta room ini.' };

  const color = playerThemeColor(room, player);
  const reactionPayload = {
    id: Date.now() + Math.random(),
    playerId: user.id,
    playerName: player.name,
    color,
    emoji
  };
  emitToRoom(room, 'room:reaction', reactionPayload);
  events.emit('spectator:reaction', { game: 'chess', code: room.code, reaction: reactionPayload });
  return { ok: true };
}

function sendChat(socket, payload = {}) {
  const user = resolveUser(socket, payload);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const room = resolveRoomForAction(user, payload);
  if (!room) return { ok: false, error: 'Room tidak ditemukan.' };

  const player = room.players.find(p => p.userId === user.id);
  if (!player) return { ok: false, error: 'Kamu bukan peserta room ini.' };

  const cleanText = String(payload?.text || '').trim().slice(0, 140);
  if (!cleanText) return { ok: false, error: 'Pesan tidak boleh kosong.' };

  if (!Array.isArray(room.chats)) room.chats = [];

  let replyTo = null;
  if (payload?.replyToId !== undefined && payload?.replyToId !== null && payload?.replyToId !== '') {
    const target = room.chats.find(c => String(c.id) === String(payload.replyToId));
    if (target) {
      replyTo = {
        id: target.id,
        senderId: target.senderId,
        senderName: target.senderName,
        senderColor: target.senderColor,
        text: String(target.text || '').slice(0, 90)
      };
    }
  }

  const color = playerThemeColor(room, player);
  const chatMsg = {
    id: Date.now() + Math.random(),
    senderId: user.id,
    senderName: player.name,
    senderAvatar: player.avatar || '♟️',
    senderColor: color,
    text: cleanText,
    replyTo,
    time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  };

  room.chats.push(chatMsg);
  if (room.chats.length > MAX_CHESS_CHATS) room.chats.shift();
  emitToRoom(room, 'chess:chat_message', chatMsg);
  events.emit('spectator:chat', { game: 'chess', code: room.code, message: chatMsg });
  return { ok: true, message: chatMsg };
}

function getActiveRoomForUser(userId) {
  if (!userId) return null;
  const code = userActiveRoom.get(userId);
  if (!code) return null;
  const room = chessRooms.get(code);
  if (!room) {
    userActiveRoom.delete(userId);
    return null;
  }
  return serializeRoomForUser(room, userId);
}

function getRoomByMatchId(matchId, viewerUserId = null) {
  const room = roomsByMatchId.get(matchId);
  if (!room) return null;
  return serializeRoomForUser(room, viewerUserId);
}

function stopAllTimers() {
  stopStaleMatchSweep();
  for (const t of matchmakingTimers.values()) {
    clearTimeout(t);
  }
  matchmakingTimers.clear();
  for (const room of chessRooms.values()) {
    clearRoomTimers(room);
  }
}

// Shutdown tidak menutup room seperti closeRoom: snapshot ditulis ulang (sisa jam terkini) lalu dibiarkan, dan
// rekaman match tidak dibatalkan, supaya proses berikutnya bisa melanjutkan pertandingan (lihat restoreRoomSnapshot).
function closeAllRoomsForShutdown() {
  for (const t of matchmakingTimers.values()) {
    clearTimeout(t);
  }
  matchmakingTimers.clear();
  for (const room of Array.from(chessRooms.values())) {
    saveSnapshot(room);
    clearRoomTimers(room);
    roomCodes.release(room.code);
  }
  chessRooms.clear();
  roomsByMatchId.clear();
  matchmakingQueue.clear();
  userActiveRoom.clear();
}

function adminCloseRoom(code, reason = 'Room ditutup oleh admin.') {
  const cleanCode = String(code || '').trim().toUpperCase();
  const room = chessRooms.get(cleanCode);
  if (!room) {
    return { ok: false, error: 'Room Chess Master tidak ditemukan.' };
  }
  closeRoom(room, reason);
  return { ok: true, code: room.code };
}

// Baca room untuk admin: daftar dan satu room, tanpa membuka Map mentah
function listRooms() {
  return Array.from(chessRooms.values());
}

function getRoom(code) {
  return chessRooms.get(code);
}

// ==========================================
// PEMULIHAN DARI SNAPSHOT (core/rooms/restore.js)
// Room lobi, pertandingan berjalan, dan pertandingan selesai dipulihkan setelah server restart. Pemain manusia
// ditandai terputus dan tersambung ulang lewat chess:room:join (jalur reconnect yang sudah ada).
// Jam dijeda selama server mati: snapshot menyimpan sisa waktu kedua pemain, dan saat pulih jam pemain yang
// sedang jalan dihitung dari waktu pemulihan. Antrean matchmaking tidak dipulihkan (hilang saat restart).
// ==========================================

function saveSnapshot(room) {
  // Room yang sudah tidak terdaftar (sudah ditutup) tidak boleh menulis snapshot lagi: snapshot itu akan
  // menghidupkan kembali room yang sudah ditutup.
  if (!room || chessRooms.get(room.code) !== room) return;
  roomRestore.saveRoomSnapshot('chess', room);
}

function serializeMatchSnapshot(room, now) {
  const m = room.match;
  const rest = { ...m };
  // chess.js tidak bisa disimpan sebagai JSON; posisi dibangun ulang dari riwayat langkah saat pulih
  delete rest.chess;
  const clocks = computeLiveClocks(room, now);
  return {
    ...rest,
    rematchRequests: Array.from(m.rematchRequests || []),
    whiteRemainingTimeMs: clocks.whiteRemainingTimeMs,
    blackRemainingTimeMs: clocks.blackRemainingTimeMs
  };
}

// Timer tidak ikut disimpan. Jam disimpan sebagai sisa waktu saat ini (sudah dikurangi waktu berjalan).
// Hasilnya disalin lewat JSON agar cache snapshot tidak ikut berubah saat array room (riwayat, chat) berubah.
function serializeRoomSnapshot(room) {
  const now = Date.now();
  return JSON.parse(
    JSON.stringify({
      id: room.id,
      code: room.code,
      groupId: room.groupId || null,
      hostUserId: room.hostUserId,
      source: room.source,
      phase: room.phase,
      timeControl: room.timeControl,
      colorPreference: room.colorPreference || 'random',
      preferredSide: room.preferredSide,
      createdAt: room.createdAt,
      chats: Array.isArray(room.chats) ? room.chats : [],
      players: room.players.map(({ disconnectTimer, ...p }) => p),
      match: room.match ? serializeMatchSnapshot(room, now) : null
    })
  );
}

function restoreSnapshotPlayer(p, now) {
  const restored = { ...p, disconnectTimer: null };
  if (p.isBot) return restored;
  // Socket sudah tidak ada: pemain manusia dianggap terputus sampai tersambung ulang atau masa tenggang habis
  restored.connected = false;
  restored.disconnectedAt = now;
  restored.graceEndsAt = now + DISCONNECT_GRACE_MS;
  return restored;
}

// Bangun ulang match dari snapshot. Posisi dihitung ulang dengan memutar ulang riwayat langkah (bukan dari FEN
// saja, karena pengulangan posisi bergantung pada riwayat). Mengembalikan null bila data tidak konsisten.
function restoreMatchSnapshot(data, now) {
  if (!data || !data.id || !data.initialFen || !data.currentFen || !Array.isArray(data.moves)) return null;
  // Finalisasi hadiah dan match:finished hanya jalan bila match ada di penyimpanan dengan status yang sama.
  // Snapshot yang tertinggal di belakang penyimpanan (mis. mati di antara finalisasi dan snapshot) ditolak.
  if (chessStore.getStoredMatchStatus(data.id) !== data.status) return null;

  const chess = new Chess(data.initialFen);
  for (const mv of data.moves) {
    const applied = chess.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
    if (!applied) return null;
  }
  if (chess.fen() !== data.currentFen) return null;

  const rest = { ...data };
  delete rest.rematchRequests;
  const drawOffer = data.drawOffer && data.drawOffer.expiresAt > now ? data.drawOffer : null;
  return {
    ...rest,
    chess,
    rematchRequests: new Set(Array.isArray(data.rematchRequests) ? data.rematchRequests : []),
    drawOffer,
    // Jam pemain yang sedang jalan dihitung ulang dari waktu pemulihan; waktu server mati tidak dihitung
    lastMoveAt: data.status === 'active' && data.lastMoveAt ? now : data.lastMoveAt
  };
}

function restoreRoomSnapshot({ code, state }) {
  if (!state || !state.id || !Array.isArray(state.players) || state.players.length === 0) return null;
  const now = Date.now();
  const match = state.match ? restoreMatchSnapshot(state.match, now) : null;
  if (state.match && !match) return null;
  if (!match && state.phase !== 'lobby') return null;

  const room = {
    ...state,
    code,
    chats: Array.isArray(state.chats) ? state.chats : [],
    players: state.players.map(p => restoreSnapshotPlayer(p, now)),
    match,
    clockTimer: null,
    lobbyExpireTimer: null,
    botMoveTimer: null,
    botDrawTimer: null
  };

  chessRooms.set(code, room);
  if (match) roomsByMatchId.set(match.id, room);
  for (const p of room.players) {
    if (!p.isBot) userActiveRoom.set(p.userId, code);
  }
  return room;
}

// Pasang ulang timer: kedaluwarsa lobi untuk lobi, jam dan giliran bot untuk pertandingan berjalan (bot
// diminta berpikir ulang lewat worker), dan masa tenggang untuk setiap pemain manusia yang belum tersambung ulang.
function resumeRestoredRoom(room) {
  if (room.phase === 'lobby') scheduleLobbyExpiration(room);
  const m = room.match;
  if (m && m.status === 'active') {
    startRoomClockTimer(room);
    scheduleBotMoveIfNeeded(room);
    if (m.drawOffer) {
      const opponent = room.players.find(p => p.userId !== m.drawOffer.fromUserId);
      if (opponent && opponent.isBot) scheduleBotDrawDecision(room, opponent);
    }
  }
  for (const p of room.players) {
    if (!p.isBot && !p.connected) armDisconnectTimer(room, p);
  }
}

// ==========================================
// REKAMAN MATCH YANG TERTINGGAL 'ACTIVE'
// Snapshot yang ditutup karena terlalu tua atau gagal dipulihkan membawa rekaman match-nya ikut ditutup. Sisa match
// 'active' lain (room-nya sudah tidak ada, atau match-nya di luar 300 match yang dimuat saat start) dibersihkan
// oleh sweep terjadwal. Tidak ada Coins atau Elo untuk match yang dibatalkan seperti ini.
// ==========================================

function discardSnapshotMatch({ state, reason }) {
  const matchId = state?.match?.id;
  if (!matchId) return;
  const cancelReason = reason === 'failed' ? STALE_MATCH_FAILED_REASON : STALE_MATCH_REASON;
  chessStore.expireStoredMatch(matchId, cancelReason).catch(err => {
    console.error(`[chess match ${matchId}] gagal menutup rekaman (${cancelReason}):`, err.message);
  });
}

// Tutup match 'active' dan 'waiting' yang tidak punya room hidup dan belum diperbarui sejak batas umur pemulihan.
// Dipanggil saat start (setelah room dipulihkan) dan tiap jam. Match yang masih punya room (roomsByMatchId atau
// room di chessRooms) tidak disentuh. Mengembalikan jumlah match yang ditutup.
async function sweepStaleMatches({ now = Date.now(), maxAgeMs = roomRestore.getRestoreMaxAgeMs() } = {}) {
  const rows = await chessStore.listStaleOpenMatches(now - maxAgeMs);
  if (rows.length === 0) return { expired: 0 };
  const liveMatchIds = new Set(roomsByMatchId.keys());
  for (const room of chessRooms.values()) {
    if (room.match?.id) liveMatchIds.add(room.match.id);
  }
  let expired = 0;
  for (const { id, status } of rows) {
    if (liveMatchIds.has(id)) continue;
    const reason = status === 'waiting' ? STALE_WAITING_REASON : STALE_MATCH_REASON;
    await chessStore.expireStoredMatch(id, reason);
    expired += 1;
  }
  if (expired > 0) console.log(`[chess] ${expired} rekaman match tanpa room ditutup (active: ${STALE_MATCH_REASON}, waiting: ${STALE_WAITING_REASON}).`);
  return { expired };
}

let staleSweepTimer = null;

// Jalankan sweep sekali sekarang lalu tiap STALE_SWEEP_INTERVAL_MS. Timer di-unref agar tidak menahan proses,
// dan dihentikan lewat stopAllTimers (shutdown dan tes).
function startStaleMatchSweep(intervalMs = STALE_SWEEP_INTERVAL_MS) {
  stopStaleMatchSweep();
  const run = () => {
    sweepStaleMatches().catch(err => console.error('[chess sweep]', err.message));
  };
  run();
  staleSweepTimer = setInterval(run, intervalMs);
  staleSweepTimer.unref?.();
}

function stopStaleMatchSweep() {
  if (staleSweepTimer) clearInterval(staleSweepTimer);
  staleSweepTimer = null;
}

roomRestore.registerRoomGame({
  game: 'chess',
  serialize: serializeRoomSnapshot,
  restore: restoreRoomSnapshot,
  resume: resumeRestoredRoom,
  onDiscard: discardSnapshotMatch
});

module.exports = {
  serializeRoomSnapshot,
  restoreRoomSnapshot,
  resumeRestoredRoom,
  listRooms,
  getRoom,
  chessRooms,
  roomsByMatchId,
  matchmakingQueue,
  init,
  setTimings,
  getTimings,
  joinMatchmaking,
  leaveMatchmaking,
  playVsBot,
  createRoom,
  joinRoom,
  configureRoom,
  setPlayerReady,
  submitMove,
  useHint,
  offerDraw,
  acceptDraw,
  declineDraw,
  resignMatch,
  requestRematch,
  sendChat,
  sendReaction,
  leaveRoom,
  handleDisconnect,
  getActiveRoomForUser,
  getRoomByMatchId,
  serializeRoomForUser,
  startMatchInRoom,
  stopAllTimers,
  startStaleMatchSweep,
  stopStaleMatchSweep,
  sweepStaleMatches,
  closeAllRoomsForShutdown,
  adminCloseRoom
};
