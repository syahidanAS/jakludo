'use strict';

const usersApi = () => require('../users');
const authApi = () => require('../auth');
const events = require('../../core/events');
const { recordAdminAudit } = require('./middleware');

const SUPPORTED_GAMES = new Set(['ludo', 'quiz', 'chess', 'snakes']);
let io = null;
let unbindEvents = null;

// Penonton tidak boleh menjatuhkan gameplay, jadi siaran dipasang sebagai listener bus,
// bukan dipanggil langsung oleh engine. Idempoten: init ulang melepas listener lama.
function init(socketServer) {
  io = socketServer;
  if (unbindEvents) unbindEvents();
  const unbinds = [
    events.on('spectator:state', ({ game, code, getState } = {}) => {
      if (!hasWatchers(game, code)) return; // getState() baru dipanggil bila ada penonton
      const state = typeof getState === 'function' ? getState() : null;
      if (state == null) return;
      notifyState(game, code, state);
    }),
    events.on('spectator:chat', ({ game, code, message } = {}) => notifyChat(game, code, message)),
    events.on('spectator:reaction', ({ game, code, reaction } = {}) => notifyReaction(game, code, reaction)),
    events.on('spectator:closed', ({ game, code, reason } = {}) => notifyClosed(game, code, reason))
  ];
  unbindEvents = () => {
    for (const unbind of unbinds) unbind();
    unbindEvents = null;
  };
}

function watchChannel(game, code) {
  const g = String(game || '').trim().toLowerCase();
  const c = String(code || '').trim().toUpperCase();
  return `admin:watch:${g}:${c}`;
}

function getWatcherCount(game, code) {
  if (!io || !game || !code) return 0;
  const ch = watchChannel(game, code);
  const roomSet = io.sockets?.adapter?.rooms?.get(ch);
  return roomSet ? roomSet.size : 0;
}

function hasWatchers(game, code) {
  return getWatcherCount(game, code) > 0;
}

function notifyState(game, code, state) {
  if (!hasWatchers(game, code)) return;
  const cleanGame = String(game).trim().toLowerCase();
  const cleanCode = String(code).trim().toUpperCase();
  io.to(watchChannel(cleanGame, cleanCode)).emit('admin:watch:state', {
    game: cleanGame,
    code: cleanCode,
    state,
    serverNow: Date.now()
  });
}

function notifyChat(game, code, message) {
  if (!hasWatchers(game, code)) return;
  const cleanGame = String(game).trim().toLowerCase();
  const cleanCode = String(code).trim().toUpperCase();
  io.to(watchChannel(cleanGame, cleanCode)).emit('admin:watch:chat', {
    game: cleanGame,
    code: cleanCode,
    message,
    serverNow: Date.now()
  });
}

function notifyReaction(game, code, reaction) {
  if (!hasWatchers(game, code)) return;
  const cleanGame = String(game).trim().toLowerCase();
  const cleanCode = String(code).trim().toUpperCase();
  io.to(watchChannel(cleanGame, cleanCode)).emit('admin:watch:reaction', {
    game: cleanGame,
    code: cleanCode,
    reaction,
    serverNow: Date.now()
  });
}

function notifyClosed(game, code, reason = 'Room sudah ditutup.') {
  if (!hasWatchers(game, code)) return;
  const cleanGame = String(game).trim().toLowerCase();
  const cleanCode = String(code).trim().toUpperCase();
  const ch = watchChannel(cleanGame, cleanCode);
  io.to(ch).emit('admin:watch:closed', {
    game: cleanGame,
    code: cleanCode,
    reason,
    serverNow: Date.now()
  });
  io.in(ch).socketsLeave(ch);
}

// Bangun snapshot state room saat admin pertama kali membuka mode pantau senyap.
// Require modul game dilakukan lazy di dalam fungsi untuk menghindari circular dependency saat boot.
function buildSnapshot(game, code) {
  const cleanGame = String(game || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!SUPPORTED_GAMES.has(cleanGame) || !cleanCode) return null;

  if (cleanGame === 'ludo') {
    const ludo = require('../ludo');
    return ludo.buildAdminSnapshot(cleanCode);
  }

  if (cleanGame === 'quiz') {
    const quizEngine = require('../quiz/engine');
    const room = quizEngine.getRoom(cleanCode);
    if (!room) return null;
    return quizEngine.serializeRoomForAdmin(room);
  }

  if (cleanGame === 'chess') {
    const chessEngine = require('../chess/engine');
    const room = chessEngine.getRoom(cleanCode);
    if (!room) return null;
    return chessEngine.serializeRoomForUser(room, null);
  }

  if (cleanGame === 'snakes') {
    const snakesEngine = require('../snakes/engine');
    const room = snakesEngine.getRoom(cleanCode);
    if (!room) return null;
    return snakesEngine.serializeRoomForUser(room, null);
  }

  return null;
}

function leaveCurrentWatch(socket) {
  if (!socket?.data?.adminWatchChannel) return;
  const prev = socket.data.adminWatchChannel;
  delete socket.data.adminWatchChannel;
  socket.leave(prev);
}

// Admin bergabung ke channel terisolasi admin:watch:<game>:<CODE> tanpa menyentuh room atau daftar pemain.
function handleWatchJoin(socket, payload = {}, cb) {
  const reply = res => {
    if (typeof cb === 'function') cb(res);
  };

  const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
  const user = token ? authApi().getUserByToken(token) : null;
  if (!user || !usersApi().isUserAdmin(user)) {
    return reply({ ok: false, error: 'Akses ditolak: khusus admin.' });
  }

  const cleanGame = String(payload?.game || '').trim().toLowerCase();
  const cleanCode = String(payload?.code || '').trim().toUpperCase();
  if (!SUPPORTED_GAMES.has(cleanGame) || !cleanCode) {
    return reply({ ok: false, error: 'Parameter game atau kode room tidak valid.' });
  }

  leaveCurrentWatch(socket);

  const state = buildSnapshot(cleanGame, cleanCode);
  if (!state) {
    return reply({ ok: false, error: 'Room tidak ditemukan atau sudah ditutup.' });
  }

  const ch = watchChannel(cleanGame, cleanCode);
  socket.join(ch);
  socket.data.adminWatchChannel = ch;

  recordAdminAudit({
    adminUser: user,
    action: 'ROOM_STEALTH_WATCH',
    targetType: `room:${cleanGame}`,
    targetId: cleanCode,
    summary: `Memantau live (senyap) room ${cleanGame.toUpperCase()} #${cleanCode}`,
    meta: { game: cleanGame, code: cleanCode }
  });

  return reply({
    ok: true,
    game: cleanGame,
    code: cleanCode,
    state,
    serverNow: Date.now()
  });
}

function handleWatchLeave(socket, cb) {
  leaveCurrentWatch(socket);
  if (typeof cb === 'function') cb({ ok: true });
}

module.exports = {
  init,
  watchChannel,
  getWatcherCount,
  hasWatchers,
  buildSnapshot,
  handleWatchJoin,
  handleWatchLeave
};
