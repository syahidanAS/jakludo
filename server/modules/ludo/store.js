// State room di memori: broadcast ke klien, snapshot ke SQLite, dan siklus hidup room.
const roomRestore = require('../../core/rooms/restore');
const roomCodes = require('../../core/rooms/registry');
const inventory = require('./inventory');
const { publicSkinSkills, isPlayerInvisibleTo, migrateLegacyPlayerSkills, isSkinRadarActive } = require('./skinSkills');
const { computeRadar } = require('./radar');
const social = require('../social/store');
const events = require('../../core/events');
const { getMovablePawns, getBlackHoles, sortPlayersByColorOrder } = require('./rules');
const { ROOM_IDLE_TTL_MS, ROOM_SAVE_DELAY_MS, LOBBY_SEAT_GRACE_MS, MAX_HISTORY } = require('./config');

const rooms = new Map();
let io = null;
// true setelah shutdown: tidak ada timer baru yang dibuat (event yang masih tertunda tidak menghidupkan room lagi)
let stopped = false;

function init(socketServer) {
  io = socketServer;
}

function getIo() {
  return io;
}

// Timer milik room: dibatalkan otomatis jika room sudah dihapus, dan error tidak menjatuhkan proses
function roomTimeout(room, fn, ms) {
  if (stopped) return null;
  return setTimeout(() => {
    if (rooms.get(room.code) !== room) return;
    try {
      fn();
    } catch (err) {
      console.error(`[room ${room.code}] timer error`, err);
    }
  }, ms);
}

// ==========================================
// DATA UNTUK KLIEN
// ==========================================

// Data skin untuk tampilan saja; daftar skill tidak dikirim karena statusnya sudah ada di skinSkills
function publicEquippedSkin(skin) {
  if (!skin) return null;
  return { id: skin.id, name: skin.name, rarity: skin.rarity, assetKey: skin.assetKey, accentColor: skin.accentColor };
}

// withItems: hanya true untuk pemain yang menerima payload ini sendiri. Stok item pemain lain tidak dikirim.
function publicPlayer(p, room, { includeBotFlag = false, withItems = false } = {}) {
  // sessionId adalah rahasia reconnect; catatan dadu tidak dikirim agar lemparan tidak bisa dihitung;
  // stok item (hanya milik sendiri) dikirim dalam bentuk ringkasan; bot organik disamarkan bagi klien pemain
  const {
    sessionId,
    items,
    diceStats,
    organicBot,
    skinSkills,
    equippedSkin,
    ...rest
  } = p;
  const isBot = includeBotFlag ? Boolean(p.isBot) : (organicBot ? false : Boolean(p.isBot));
  const out = {
    ...rest,
    isBot,
    equippedSkin: publicEquippedSkin(equippedSkin),
    skinSkills: publicSkinSkills(p, room)
  };
  if (withItems) out.items = inventory.publicItems(p, room);
  return out;
}

// viewerId: id socket penerima. Hanya pemain dengan id itu yang stoknya ikut; tanpa viewerId tidak ada stok sama sekali.
function publicRoom(r, { includeBotFlag = false, viewerId = undefined, revealInvisible = false } = {}) {
  const current = r.players[r.turn];
  const shouldProject = !revealInvisible && viewerId !== undefined;
  const rawMovable = r.started && !r.winner && r.dice !== null && !r.rolling && !r.animatingMove && !r.pendingShield && current
    ? getMovablePawns(r, current, r.dice)
    : [];
  const movable = shouldProject && current && isPlayerInvisibleTo(current, viewerId, { revealInvisible })
    ? []
    : rawMovable;

  let projectedPawns = r.pawns;
  if (shouldProject && r.players.some(p => isPlayerInvisibleTo(p, viewerId, { revealInvisible }))) {
    projectedPawns = {};
    for (const p of r.players) {
      const list = r.pawns?.[p.id] || [0, 0, 0, 0];
      projectedPawns[p.id] = isPlayerInvisibleTo(p, viewerId, { revealInvisible })
        ? list.map(v => (v === 44 ? 44 : null))
        : list;
    }
  }

  let animatingMove = r.animatingMove || null;
  if (shouldProject && animatingMove) {
    const mover = r.players.find(p => p.id === animatingMove.playerId);
    if (isPlayerInvisibleTo(mover, viewerId, { revealInvisible })) animatingMove = null;
  }

  let lastBlackHole = r.lastBlackHole || null;
  if (shouldProject && lastBlackHole) {
    const victim = r.players.find(p => p.id === lastBlackHole.playerId);
    if (isPlayerInvisibleTo(victim, viewerId, { revealInvisible })) lastBlackHole = null;
  }

  return {
    code: r.code,
    group: r.groupId ? social.getGroupBasic(r.groupId) : null,
    host: r.host,
    players: r.players.map(p => publicPlayer(p, r, {
      includeBotFlag,
      withItems: viewerId !== undefined && p.id === viewerId
    })),
    started: r.started,
    turn: r.turn,
    dice: r.dice,
    movable,
    rolling: !!r.rolling,
    animatingMove,
    winner: r.winner,
    pawns: projectedPawns,
    message: r.message,
    matchmaking: r.matchmaking?.active
      ? {
          active: true,
          targetPlayers: r.matchmaking.targetPlayers,
          totalMs: r.matchmaking.totalMs,
          remainingMs: Math.max(0, r.matchmaking.expiresAt - Date.now())
        }
      : null,
    lastCapture: r.lastCapture || null,
    lastBlackHole,
    lastGoal: r.lastGoal || null,
    lastItemEvent: r.lastItemEvent || null,
    matchResult: r.winner ? r.matchResult || null : null,
    // Sisa waktu giliran pemain manusia (dihitung saat dikirim agar tidak bergantung jam klien)
    turnClock: r.turnClock && !r.pendingShield && !r.winner
      ? { id: r.turnClock.id, playerId: r.turnClock.playerId, totalMs: r.turnClock.totalMs, remainingMs: Math.max(0, r.turnClock.endsAt - Date.now()) }
      : null,
    // Keputusan perisai yang sedang ditunggu (data lanjutan permainan tidak dikirim ke klien)
    pendingShield: r.pendingShield
      ? {
          id: r.pendingShield.id,
          playerId: r.pendingShield.playerId,
          source: r.pendingShield.source || 'item',
          itemId: r.pendingShield.itemId,
          skinKey: r.pendingShield.skinKey || null,
          skinName: r.pendingShield.skinName || null,
          charges: r.pendingShield.charges ?? null,
          maxCharges: r.pendingShield.maxCharges ?? null,
          event: r.pendingShield.event,
          pawnIdx: r.pendingShield.pawnIdx,
          attackerId: r.pendingShield.attackerId,
          remainingMs: Math.max(0, r.pendingShield.expiresAt - Date.now())
        }
      : null,
    lastBlackHoleShift: r.lastBlackHoleShift || null,
    blackHoles: r.settings?.blackHole ? getBlackHoles(r) : [],
    // Mode acak: sisa pergantian giliran sampai Black Hole pindah (1 = pindah setelah giliran ini)
    blackHoleShiftIn: r.started && r.settings?.blackHole && r.settings.blackHoleMode === 'random'
      ? Math.max(1, r.players.filter(p => !p.isOut).length - (r.turnsSinceBlackHoleShift || 0))
      : null,
    history: r.history || [],
    settings: { blackHoleMode: 'static', ...(r.settings || { safeZones: true, blackHole: false }) }
  };
}

function emitRoom(room) {
  if (!room) return;
  // Satu room:update per penerima, karena stok item hanya boleh terlihat oleh pemiliknya (lihat publicRoom).
  // Setiap socket di room dapat satu payload; urutan dan frekuensi emit tidak berubah.
  const roomSockets = io?.sockets?.adapter?.rooms?.get(room.code);
  if (roomSockets) {
    for (const sid of roomSockets) {
      const sock = io.sockets.sockets.get(sid);
      if (sock) sock.emit('room:update', publicRoom(room, { viewerId: sid }));
    }
  }
  // Hasil Radar Ancaman hanya untuk pemiliknya, dihitung ulang tiap perubahan state selama radar aktif
  if (room.started && !room.winner) {
    for (const p of room.players) {
      if (isSkinRadarActive(p) && !p.isBot) io.to(p.id).emit('skin:radar', computeRadar(room, p));
    }
  }
  events.emit('spectator:state', {
    game: 'ludo',
    code: room.code,
    // lazy: serialisasi hanya dijalankan bila ada admin yang memantau
    getState: () => ({
      ...publicRoom(room, { includeBotFlag: true, revealInvisible: true }),
      chats: Array.isArray(room.chats) ? room.chats.slice(-50) : []
    })
  });
  markRoomDirty(room);
}

function addHistory(room, text) {
  room.history.unshift({
    id: Date.now() + Math.random(),
    text,
    time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  });
  if (room.history.length > MAX_HISTORY) room.history.pop();
}

function resetRoomEvents(r) {
  r.dice = null;
  r.rolling = false;
  r.animatingMove = null;
  r.winner = null;
  r.consecutiveSixes = 0;
  r.lastCapture = null;
  r.lastBlackHole = null;
  r.lastGoal = null;
  r.pendingShield = null;
  r.lastItemEvent = null;
  r.lastBlackHoleShift = null;
  r.matchResult = null;
}

function clearRoomTimers(r) {
  if (!r) return;
  for (const key of ['botTimeout', 'rollTimer', 'passTimer', 'moveTimer', 'turnTimer', 'shieldTimer', 'matchmakingTimer', 'lockRetryTimer']) {
    if (r[key]) clearTimeout(r[key]);
    r[key] = null;
  }
  r.turnClock = null;
}

// ==========================================
// PERSISTENSI: snapshot ke SQLite agar permainan selamat dari restart/deploy
// ==========================================

const RUNTIME_KEYS = new Set(['botTimeout', 'rollTimer', 'passTimer', 'moveTimer', 'turnTimer', 'shieldTimer', 'matchmakingTimer', 'cleanupTimer', 'lobbyRemovals', 'itemBusy', 'lockRetryTimer']);
const dirtyRooms = new Set();
let saveTimer = null;

function snapshotRoom(room) {
  const state = {};
  for (const [key, value] of Object.entries(room)) {
    if (!RUNTIME_KEYS.has(key)) state[key] = value;
  }
  return state;
}

function flushRooms() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  for (const code of dirtyRooms) {
    const room = rooms.get(code);
    try {
      if (room) roomRestore.saveRoomSnapshot('ludo', room);
      else roomRestore.deleteRoomSnapshot(code);
    } catch (err) {
      console.error(`[room ${code}] gagal menyimpan snapshot`, err);
    }
  }
  dirtyRooms.clear();
}

function queueRoomSave(code) {
  dirtyRooms.add(code);
  if (!saveTimer && !stopped) saveTimer = setTimeout(flushRooms, ROOM_SAVE_DELAY_MS);
}

function markRoomDirty(room) {
  room.updatedAt = Date.now();
  queueRoomSave(room.code);
}

// Bangun room dari snapshot terakhir dan pasang ke Map. Semua socket lama sudah tidak ada, jadi pemain manusia
// ditandai terputus dan tinggal tersambung ulang (lewat token / sessionId) ke kursinya.
// Kode sudah diklaim oleh kerangka core/rooms/restore.js sebelum fungsi ini dipanggil.
function restoreRoom({ code, state }) {
  const now = Date.now();
  const room = {
    ...state,
    lobbyRemovals: new Map(),
    botTimeout: null,
    rollTimer: null,
    passTimer: null,
    moveTimer: null,
    turnTimer: null,
    matchmakingTimer: null,
    cleanupTimer: null
  };
  room.matchmaking = null;
  const activeTurnId = room.started ? room.players[room.turn]?.id : null;
  for (const p of room.players) {
    inventory.normalizeLegacy(p);
    migrateLegacyPlayerSkills(p);
    if (!p.isBot) {
      p.connected = false;
      p.disconnectedAt = now;
    }
  }
  sortPlayersByColorOrder(room.players);
  if (activeTurnId) {
    const idx = room.players.findIndex(p => p.id === activeTurnId);
    if (idx !== -1) room.turn = idx;
  }
  delete room.lastShieldProtect;
  delete room.lastForceReturnReady;
  delete room.lastForceReturnUse;
  // Animasi/kocokan yang terpotong restart: langkah bidak sudah tercatat, giliran dilanjutkan
  room.rolling = false;
  if (room.animatingMove) {
    room.animatingMove = null;
    room.dice = null;
  }
  rooms.set(code, room);
  addHistory(room, '🔄 Server dimulai ulang. Menunggu pemain tersambung kembali...');
  return room;
}

// Pasang ulang timer room yang baru dipulihkan. onResume(room) dipanggil untuk permainan yang masih berjalan
// agar giliran dilanjutkan.
function resumeRestoredRoom(room, { onResume }) {
  if (!room.started) {
    for (const p of room.players) if (!p.isBot) holdLobbySeat(room, p);
    scheduleCleanup(room);
  } else if (room.winner) {
    scheduleCleanup(room);
  } else {
    onResume(room);
  }
}

// Pulihkan semua room Ludo dari snapshot (dipakai tes; server memakai restoreAllRooms di core/rooms/restore.js)
function restoreRooms({ onResume } = {}) {
  return roomRestore.restoreRooms('ludo', { resume: room => resumeRestoredRoom(room, { onResume }) });
}

// ==========================================
// SIKLUS HIDUP ROOM
// ==========================================

// Melepas room dari Map dan dari registry kode. Kode hanya dilepas bila room ini masih pemegangnya.
function forgetRoom(room) {
  if (rooms.get(room.code) === room) roomCodes.release(room.code);
  rooms.delete(room.code);
  queueRoomSave(room.code);
}

// reason: pesan untuk pemain yang masih membuka room ini, agar layarnya tidak membeku
function deleteRoom(room, reason = 'Room sudah ditutup.') {
  clearRoomTimers(room);
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  for (const timer of room.lobbyRemovals.values()) clearTimeout(timer);
  forgetRoom(room);
  if (io) {
    io.to(room.code).emit('room:closed', { code: room.code, reason });
    io.in(room.code).socketsLeave(room.code);
    events.emit('spectator:closed', { game: 'ludo', code: room.code, reason });
  }
}

function removeRoomQuietly(room) {
  if (!room) return;
  clearRoomTimers(room);
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  room.cleanupTimer = null;
  for (const timer of room.lobbyRemovals.values()) clearTimeout(timer);
  room.lobbyRemovals.clear();
  forgetRoom(room);
}

function isCreator(room, player) {
  return player.userId ? player.userId === room.creatorUserId : !!player.sessionId && player.sessionId === room.creatorSessionId;
}

function hasConnectedHuman(room) {
  return room.players.some(p => !p.isBot && p.connected && !p.left);
}

// Room yang sedang berjalan hanya dihapus jika semua pemain manusia sudah OUT
function deleteIfAllHumansOut(room, reason = 'Room ditutup karena semua pemain sudah keluar atau OUT.') {
  if (room.players.some(p => !p.isBot && !p.isOut)) return false;
  deleteRoom(room, reason);
  return true;
}

// Hapus room 5 menit setelah permainan selesai (memberi waktu untuk "Main Lagi"),
// atau jika lobby tidak punya satu pun pemain manusia yang tersambung selama 5 menit.
function scheduleCleanup(room) {
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  if (stopped) return;
  room.cleanupTimer = setTimeout(() => {
    room.cleanupTimer = null;
    if (rooms.get(room.code) !== room) return;
    if (room.winner || (!room.started && !hasConnectedHuman(room))) deleteRoom(room, 'Room ditutup karena sudah tidak aktif.');
  }, ROOM_IDLE_TTL_MS);
  room.cleanupTimer.unref();
}

function cancelCleanup(room) {
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  room.cleanupTimer = null;
}

function reassignHost(room) {
  const next =
    room.players.find(p => !p.isBot && p.connected && !p.isOut && !p.left) ||
    room.players.find(p => !p.isBot && p.connected);
  if (!next) return;
  room.players.forEach(p => { p.isHost = p === next; });
  room.host = next.id;
}

function removeLobbyPlayer(room, player) {
  room.players = room.players.filter(p => p !== player);
  delete room.pawns[player.id];
  if (!room.players.some(p => !p.isBot)) {
    deleteRoom(room);
    return;
  }
  if (room.host === player.id) reassignHost(room);
  emitRoom(room);
}

function cancelLobbyRemoval(room, player) {
  const timer = room.lobbyRemovals.get(player);
  if (timer) clearTimeout(timer);
  room.lobbyRemovals.delete(player);
}

// Koneksi putus di lobby: kursi ditahan agar bisa tersambung ulang.
// Kursi pembuat room ditahan selama room masih ada; kursi pemain lain dilepas setelah masa tenggang.
function holdLobbySeat(room, player) {
  player.connected = false;
  player.disconnectedAt = player.disconnectedAt || Date.now();
  cancelLobbyRemoval(room, player);
  if (isCreator(room, player) || stopped) return;
  room.lobbyRemovals.set(player, setTimeout(() => {
    room.lobbyRemovals.delete(player);
    if (rooms.get(room.code) !== room || room.started || player.connected) return;
    addHistory(room, `${player.name} meninggalkan ruang tunggu.`);
    removeLobbyPlayer(room, player);
  }, LOBBY_SEAT_GRACE_MS));
}

// Hentikan semua timer room tanpa menghapus room (snapshot tetap ada untuk dipulihkan)
function stopAllTimers() {
  stopped = true;
  for (const room of rooms.values()) {
    clearRoomTimers(room);
    cancelCleanup(room);
    for (const timer of room.lobbyRemovals.values()) clearTimeout(timer);
    room.lobbyRemovals.clear();
  }
}

function isUserInActiveMatch(userId) {
  if (!userId) return false;
  for (const room of rooms.values()) {
    if (!room.started || room.winner) continue;
    const p = (room.players || []).find(pl => pl.userId === userId);
    if (p && !p.isOut) return true;
  }
  return false;
}

function syncPlayerSkin(userId, equippedSkin) {
  if (!userId) return;
  for (const room of rooms.values()) {
    if (room.started && !room.winner) continue;
    let changed = false;
    for (const p of room.players || []) {
      if (p.userId === userId) {
        p.equippedSkin = equippedSkin || null;
        changed = true;
      }
    }
    if (changed) {
      emitRoom(room);
    }
  }
}

// ==========================================
// API BACA & AKSI ADMIN (dipakai admin lewat modules/ludo/index.js)
// ==========================================

function listRooms() {
  return Array.from(rooms.values());
}

// Kembalikan { ok, error } seperti adminCloseRoom milik game lain
function adminCloseRoom(code, reason) {
  const room = rooms.get(code);
  if (!room) return { ok: false, error: 'Room JakLudo tidak ditemukan.' };
  deleteRoom(room, reason);
  return { ok: true };
}

// Snapshot penuh untuk mode pantau admin: pemain dan 50 chat terakhir
function buildAdminSnapshot(code) {
  const room = rooms.get(code);
  if (!room) return null;
  return {
    ...publicRoom(room, { includeBotFlag: true, revealInvisible: true }),
    chats: Array.isArray(room.chats) ? room.chats.slice(-50) : []
  };
}

// Sinkron stok item pemain ke room yang sedang ia ikuti (setelah stok berubah di luar permainan)
function syncOwnedItems(userId, owned) {
  for (const r of rooms.values()) {
    const p = (r.players || []).find(pl => pl.userId === userId);
    if (p) {
      inventory.loadOwned(p, owned);
      emitRoom(r);
    }
  }
}

// Sinkron nama pemain ke room yang sedang ia ikuti (setelah nama diubah admin)
function syncPlayerName(userId, nextName) {
  if (!nextName) return;
  for (const r of rooms.values()) {
    const p = (r.players || []).find(pl => pl.userId === userId);
    if (p && p.name !== nextName) {
      p.name = nextName;
      emitRoom(r);
    }
  }
}

module.exports = {
  rooms,
  snapshotRoom,
  restoreRoom,
  resumeRestoredRoom,
  listRooms,
  adminCloseRoom,
  buildAdminSnapshot,
  syncOwnedItems,
  syncPlayerName,
  stopAllTimers,
  init,
  getIo,
  roomTimeout,
  publicRoom,
  emitRoom,
  addHistory,
  resetRoomEvents,
  clearRoomTimers,
  flushRooms,
  markRoomDirty,
  restoreRooms,
  deleteRoom,
  removeRoomQuietly,
  isCreator,
  hasConnectedHuman,
  deleteIfAllHumansOut,
  scheduleCleanup,
  cancelCleanup,
  reassignHost,
  removeLobbyPlayer,
  cancelLobbyRemoval,
  holdLobbySeat,
  syncPlayerSkin,
  isUserInActiveMatch
};
