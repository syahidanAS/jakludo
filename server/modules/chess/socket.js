// Event socket Chess Master (chess:*). Dipasang oleh bootstrap/socket.js.
const chessEngine = require('./engine');
const chessStore = require('./store');
const { on, allowAction } = require('../../core/realtime/handlers');
const { chatLimiter, reactionLimiter } = require('../../core/realtime/limiters');
const { createLimiter } = require('../../core/lib/limiter');
const invites = require('../social/invites');

// Adaptor undangan Chess Master untuk layanan undangan lintas game (modules/social/invites.js).
invites.registerInviteGame({
  gameType: 'chess',
  linkGame: 'chess',
  gameName: 'Chess Master',
  // Chess tidak menyimpan kode room di socket.data; room diikuti lewat socket.join('chess:<kode>').
  getRoom: socket => {
    for (const name of socket.rooms || []) {
      if (!name.startsWith('chess:')) continue;
      const room = chessEngine.chessRooms.get(name.slice('chess:'.length));
      if (room) return room;
    }
    return null;
  },
  getCode: room => room.code,
  getGroupId: room => room.groupId || null,
  getUserIds: room => room.players.map(p => p.userId).filter(Boolean),
  getSeats: room => ({ used: room.players.length, max: 2 }),
  isOpen: room => room.phase === 'lobby',
  findSenderUserId: (room, socket) =>
    room.players.find(p => p.socketId === socket.id || p.userId === socket.data.userId)?.userId || null
});

const chessActionLimiter = createLimiter({ windowMs: 3000, max: 12 });
const chessPlayLimiter = createLimiter({ windowMs: 3000, max: 25 });

function register(_io, socket) {
  // ==========================================
  // CHESS MASTER SOCKET EVENTS
  // ==========================================

  on(socket, 'chess:matchmaking:join', (payload, cb) => {
    if (!allowAction(chessActionLimiter, socket, cb)) return;
    const res = chessEngine.joinMatchmaking(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:matchmaking:leave', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.leaveMatchmaking(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:room:create', (payload, cb) => {
    if (!allowAction(chessActionLimiter, socket, cb)) return;
    const res = chessEngine.createRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:room:join', (payload, cb) => {
    if (!allowAction(chessActionLimiter, socket, cb)) return;
    const res = chessEngine.joinRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:room:config', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.configureRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:player:ready', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.setPlayerReady(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:move', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.submitMove(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:hint:use', (payload, cb) => {
    if (!allowAction(chessActionLimiter, socket, cb)) return;
    chessEngine
      .useHint(socket, payload)
      .then(res => cb && cb(res))
      .catch(err => {
        console.error('[chess hint]', err);
        if (cb) cb({ ok: false, error: 'Gagal menganalisis posisi. Coba lagi.' });
      });
  });

  on(socket, 'chess:draw:offer', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.offerDraw(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:draw:accept', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.acceptDraw(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:draw:decline', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.declineDraw(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:resign', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.resignMatch(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:rematch', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.requestRematch(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:room:leave', (payload, cb) => {
    const res = chessEngine.leaveRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:bot:play', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const res = chessEngine.playVsBot(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:chat', (payload, cb) => {
    if (!chatLimiter(socket.id)) {
      if (cb) cb({ ok: false, error: 'Terlalu cepat mengirim pesan. Tunggu sebentar.' });
      return;
    }
    const res = chessEngine.sendChat(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:reaction', (payload, cb) => {
    if (!reactionLimiter(socket.id)) {
      if (cb) cb({ ok: false, error: 'Terlalu cepat mengirim reaksi.' });
      return;
    }
    const res = chessEngine.sendReaction(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'chess:leaderboard:get', (payload, cb) => {
    if (!allowAction(chessPlayLimiter, socket, cb)) return;
    const lb = chessStore.getChessLeaderboard(payload || {});
    socket.emit('chess:leaderboard:update', lb);
    if (cb) cb({ ok: true, leaderboard: lb });
  });
}

module.exports = { register };
