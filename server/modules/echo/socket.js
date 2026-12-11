// Event socket Balap Mobil Echo (echo:race:*). Dipasang oleh bootstrap/socket.js.
const echoRaceEngine = require('./raceEngine');
const { on, allowAction } = require('../../core/realtime/handlers');
const { createLimiter } = require('../../core/lib/limiter');
const invites = require('../social/invites');

// Adaptor undangan Balap Mobil Echo untuk layanan undangan lintas game (modules/social/invites.js).
invites.registerInviteGame({
  gameType: 'echo_race',
  linkGame: 'echo',
  gameName: 'Balap Mobil Echo',
  getRoom: socket =>
    (socket.data.echoRaceRoom && echoRaceEngine.raceRooms.get(socket.data.echoRaceRoom)) || null,
  getCode: room => room.code,
  getGroupId: () => null,
  getUserIds: room => room.players.map(p => p.userId).filter(Boolean),
  getSeats: room => ({ used: room.players.length, max: 2 }),
  isOpen: room => room.phase === 'lobby',
  findSenderUserId: (room, socket) =>
    room.players.find(p => !p.isBot && (p.socketId === socket.id || p.userId === socket.data.userId))?.userId || null
});

const echoRaceActionLimiter = createLimiter({ windowMs: 3000, max: 15 });
const echoRaceInputLimiter = createLimiter({ windowMs: 1000, max: 60 });

function register(_io, socket) {
  // Mini-game Balap Mobil ECHO (Multiplayer 2 Pemain)
  on(socket, 'echo:race:create', (payload, cb) => {
    if (!allowAction(echoRaceActionLimiter, socket, cb)) return;
    const res = echoRaceEngine.createRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'echo:race:join', (payload, cb) => {
    if (!allowAction(echoRaceActionLimiter, socket, cb)) return;
    const res = echoRaceEngine.joinRoom(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'echo:race:quick_match', (payload, cb) => {
    if (!allowAction(echoRaceActionLimiter, socket, cb)) return;
    const res = echoRaceEngine.quickMatch(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'echo:race:cancel_match', (_payload, cb) => {
    const res = echoRaceEngine.cancelQuickMatch(socket);
    if (cb) cb(res);
  });

  on(socket, 'echo:race:start', (payload, cb) => {
    if (!allowAction(echoRaceActionLimiter, socket, cb)) return;
    const res = echoRaceEngine.startRace(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'echo:race:input', (payload, cb) => {
    if (!echoRaceInputLimiter(socket.id)) return;
    const res = echoRaceEngine.handleInput(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'echo:race:rematch', (payload, cb) => {
    if (!allowAction(echoRaceActionLimiter, socket, cb)) return;
    const res = echoRaceEngine.requestRematch(socket, payload);
    if (cb) cb(res);
  });

  on(socket, 'echo:race:leave', (payload, cb) => {
    const res = echoRaceEngine.leaveRoom(socket, payload);
    if (cb) cb(res);
  });
}

module.exports = { register };
