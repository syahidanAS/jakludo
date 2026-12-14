// Event socket Ular Tangga (snakes:*). Dipasang oleh bootstrap/socket.js.
const snakesEngine = require('./engine');
const snakesStore = require('./store');
const { on, allowAction } = require('../../core/realtime/handlers');
const { chatLimiter, reactionLimiter } = require('../../core/realtime/limiters');
const { createLimiter } = require('../../core/lib/limiter');
const invites = require('../social/invites');

// Adaptor undangan Ular Tangga untuk layanan undangan lintas game (modules/social/invites.js).
invites.registerInviteGame({
  gameType: 'snakes',
  linkGame: 'snakes',
  gameName: 'Ular Tangga',
  getRoom: socket => (socket.data.snakesRoom && snakesEngine.snakesRooms.get(socket.data.snakesRoom)) || null,
  getCode: room => room.code,
  getGroupId: room => room.groupId || null,
  getUserIds: room => room.players.map(p => p.user_id).filter(Boolean),
  getSeats: room => ({ used: room.players.length, max: room.maxPlayers || 2 }),
  isOpen: room => room.status === 'waiting',
  findSenderUserId: (room, socket) =>
    room.players.find(p => p.player_type === 'human' && (p.socketId === socket.id || p.user_id === socket.data.userId))
      ?.user_id || null
});

const snakesActionLimiter = createLimiter({ windowMs: 3000, max: 12 });
const snakesPlayLimiter = createLimiter({ windowMs: 3000, max: 20 });

function register(_io, socket) {
  // ==========================================
  // SNAKES AND LADDERS (ULAR TANGGA) SOCKET EVENTS
  // ==========================================

  on(socket, 'snakes:matchmaking:join', (payload, cb) => {
    if (!allowAction(snakesActionLimiter, socket, cb)) return;
    const res = snakesEngine.joinMatchmaking(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:matchmaking:cancel', (payload, cb) => {
    if (!allowAction(snakesPlayLimiter, socket, cb)) return;
    const res = snakesEngine.cancelMatchmaking(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:matchmaking:leave', (payload, cb) => {
    if (!allowAction(snakesPlayLimiter, socket, cb)) return;
    const res = snakesEngine.cancelMatchmaking(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:room:create', (payload, cb) => {
    if (!allowAction(snakesActionLimiter, socket, cb)) return;
    const res = snakesEngine.createPrivateRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:room:join', (payload, cb) => {
    if (!allowAction(snakesActionLimiter, socket, cb)) return;
    const res = snakesEngine.joinPrivateRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:room:start', (payload, cb) => {
    if (!allowAction(snakesPlayLimiter, socket, cb)) return;
    const res = snakesEngine.startPrivateRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:roll', (payload, cb) => {
    if (!allowAction(snakesPlayLimiter, socket, cb)) return;
    const res = snakesEngine.handleRollDice(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:rematch', (payload, cb) => {
    if (!allowAction(snakesPlayLimiter, socket, cb)) return;
    const res = snakesEngine.requestRematch(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:room:leave', (payload, cb) => {
    const res = snakesEngine.leaveRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:chat', (payload, cb) => {
    if (!chatLimiter(socket.id)) {
      if (cb) cb({ ok: false, error: 'Terlalu cepat mengirim pesan. Tunggu sebentar.' });
      return;
    }
    const res = snakesEngine.sendChat(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:reaction', (payload, cb) => {
    if (!reactionLimiter(socket.id)) {
      if (cb) cb({ ok: false, error: 'Terlalu cepat mengirim reaksi.' });
      return;
    }
    const res = snakesEngine.sendReaction(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'snakes:leaderboard:get', (payload, cb) => {
    if (!allowAction(snakesPlayLimiter, socket, cb)) return;
    const lb = snakesStore.getSnakesLeaderboard(payload || {});
    socket.emit('snakes:leaderboard:update', lb);
    if (cb) cb({ ok: true, leaderboard: lb });
  });
}

module.exports = { register };
