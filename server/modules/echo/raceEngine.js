'use strict';

const usersApi = () => require('../users');
const authApi = () => require('../auth');

const TRACK_LENGTH = 2000;
const TICK_MS = 33;
const COUNTDOWN_MS = 2700;
const FINISH_GRACE_MS = 3000;

const BASE_SPEED = 56;
const MAX_CRUISE_SPEED = 78;
const ACCEL = 18;
const BOOST_BONUS = 30;
const NITRO_BONUS = 42;
// Kemudi analog kontinu: 0/1/2 tetap pusat jalur, mobil bebas meliuk di antara jalur
const MIN_X = -0.24;
const MAX_X = 2.24;
const STEER_ACCEL = 11.8;
const MAX_VX = 2.55;
const GRIP_DAMP = 10.5;

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const raceRooms = new Map(); // code -> room
const quickMatchQueue = []; // [{ socket, user, speciesId, petName }]
let io = null;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function init(ioInstance) {
  io = ioInstance;
}

function resolveUser(socket, token) {
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (cleanToken) {
    const u = authApi().getUserByToken(cleanToken);
    if (u) {
      if (socket && socket.data) socket.data.userId = u.id;
      return u;
    }
  }
  const uid = socket?.data?.userId;
  if (uid) {
    return usersApi().findUserById(uid) || null;
  }
  return null;
}

function generateRoomCode() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!raceRooms.has(code)) return code;
  }
  return `ER${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

function generateTrack() {
  const items = [];
  let seq = 1;
  let dist = 140;
  let prevOpenLane = 1;
  const variants = ['car', 'cone', 'rock'];

  while (dist <= 1920) {
    // Selalu jamin minimal 1 jalur bebas agar lintasan tetap fair untuk kedua pemain
    const openLane = Math.floor(Math.random() * 3);
    const numObstacles = dist > 450 && Math.random() < 0.55 ? 2 : 1;
    const candidateLanes = [0, 1, 2].filter(l => l !== openLane);

    for (let i = 0; i < numObstacles && candidateLanes.length > 0; i += 1) {
      const pickIdx = Math.floor(Math.random() * candidateLanes.length);
      const lane = candidateLanes.splice(pickIdx, 1)[0];
      items.push({
        id: `t_${seq++}`,
        kind: 'obstacle',
        variant: variants[(seq + lane) % variants.length],
        lane,
        dist
      });
    }

    // Sesekali tambahkan Turbo Pad atau Star di jalur bebas
    const bonusRoll = Math.random();
    if (bonusRoll < 0.34) {
      items.push({
        id: `t_${seq++}`,
        kind: bonusRoll < 0.16 ? 'boost' : 'star',
        variant: bonusRoll < 0.16 ? 'boost' : 'star',
        lane: openLane,
        dist: dist + 8
      });
    }

    prevOpenLane = openLane;
    dist += 54 + Math.floor(Math.random() * 21);
  }
  void prevOpenLane;
  return items;
}

function makePlayer({ userId, name, avatar, speciesId = 'lumi', petName = 'Echo', socketId = null, isBot = false, slotIdx = 0 }) {
  const lane = slotIdx === 0 ? 0 : 2;
  return {
    userId,
    name: String(name || 'Pemain').slice(0, 28),
    avatar: avatar || '🏎️',
    speciesId: speciesId || 'lumi',
    petName: String(petName || 'Echo').slice(0, 24),
    socketId,
    isBot,
    color: slotIdx === 0 ? '#8B5CF6' : '#F97316',
    lane,
    targetLane: lane,
    targetX: lane,
    steerMode: 'target',
    steer: 0,
    vx: 0,
    yaw: 0,
    x: lane,
    dist: 0,
    speed: 0,
    nitro: 25,
    hitTimer: 0,
    boostTimer: 0,
    nitroTimer: 0,
    stars: 0,
    finishedAt: null,
    rematchReady: false,
    collectedSet: new Set()
  };
}

function serializePlayer(p) {
  return {
    userId: p.userId,
    name: p.name,
    avatar: p.avatar,
    speciesId: p.speciesId,
    petName: p.petName,
    isBot: Boolean(p.isBot),
    color: p.color,
    lane: p.lane,
    x: Number(p.x.toFixed(3)),
    vx: Number(p.vx.toFixed(2)),
    yaw: Number(p.yaw.toFixed(3)),
    dist: Number(p.dist.toFixed(1)),
    speed: Math.round(p.speed),
    nitro: Math.round(p.nitro),
    stars: p.stars,
    finishedAt: p.finishedAt,
    rematchReady: Boolean(p.rematchReady),
    hitTimer: Number(p.hitTimer.toFixed(2)),
    boostTimer: Number(p.boostTimer.toFixed(2)),
    nitroTimer: Number(p.nitroTimer.toFixed(2))
  };
}

function serializeTickPlayer(p) {
  return {
    userId: p.userId,
    lane: p.targetLane,
    x: Number(p.x.toFixed(3)),
    vx: Number(p.vx.toFixed(2)),
    yaw: Number(p.yaw.toFixed(3)),
    dist: Number(p.dist.toFixed(1)),
    speed: Math.round(p.speed),
    nitro: Math.round(p.nitro),
    hitTimer: Number(p.hitTimer.toFixed(2)),
    boostTimer: Number(p.boostTimer.toFixed(2)),
    nitroTimer: Number(p.nitroTimer.toFixed(2)),
    stars: p.stars,
    finishedAt: p.finishedAt,
    collected: Array.from(p.collectedSet)
  };
}

function serializeRoom(room) {
  return {
    code: room.code,
    hostUserId: room.hostUserId,
    phase: room.phase,
    trackLength: room.trackLength,
    track: room.phase === 'lobby' ? [] : room.track,
    players: room.players.map(serializePlayer),
    countdownEndsAt: room.countdownEndsAt,
    startedAt: room.startedAt,
    winnerId: room.winnerId,
    finishReason: room.finishReason,
    rankings: room.rankings || null
  };
}

function emitRoomState(room) {
  if (!io) return;
  io.to(`echo_race:${room.code}`).emit('echo:race:state', serializeRoom(room));
}

function clearRoomTimers(room) {
  if (!room) return;
  if (room.tickTimer) {
    clearInterval(room.tickTimer);
    room.tickTimer = null;
  }
  if (room.countdownTimer) {
    clearTimeout(room.countdownTimer);
    room.countdownTimer = null;
  }
}

function removeFromQueue(socket) {
  for (let i = quickMatchQueue.length - 1; i >= 0; i -= 1) {
    const entry = quickMatchQueue[i];
    if (!entry.socket || entry.socket.id === socket?.id || entry.socket.disconnected) {
      quickMatchQueue.splice(i, 1);
    }
  }
}

function findPlayerBySocket(room, socket) {
  if (!room || !socket) return null;
  const uid = socket.data?.userId;
  return room.players.find(p => !p.isBot && (p.socketId === socket.id || (uid && p.userId === uid))) || null;
}

function appendBotPlayer(room) {
  const host = room.players[0];
  const botSpecies = host?.speciesId === 'lumi' ? 'pipi' : 'lumi';
  room.players.push(
    makePlayer({
      userId: `bot_race_${room.code}`,
      name: 'Bot Turbo',
      avatar: '🤖',
      speciesId: botSpecies,
      petName: 'Turbo Bot',
      socketId: null,
      isBot: true,
      slotIdx: room.players.length
    })
  );
}

function beginCountdown(room) {
  clearRoomTimers(room);
  room.phase = 'countdown';
  room.track = generateTrack();
  room.countdownEndsAt = Date.now() + COUNTDOWN_MS;
  room.startedAt = null;
  room.finishDeadline = null;
  room.winnerId = null;
  room.finishReason = null;
  room.rankings = null;
  room.lastTickAt = null;

  room.players.forEach((p, idx) => {
    const lane = idx === 0 ? 0 : 2;
    p.lane = lane;
    p.targetLane = lane;
    p.targetX = lane;
    p.steerMode = 'target';
    p.steer = 0;
    p.vx = 0;
    p.yaw = 0;
    p.x = lane;
    p.dist = 0;
    p.speed = 0;
    p.nitro = 25;
    p.hitTimer = 0;
    p.boostTimer = 0;
    p.nitroTimer = 0;
    p.stars = 0;
    p.finishedAt = null;
    p.rematchReady = false;
    p.collectedSet = new Set();
  });

  emitRoomState(room);

  room.countdownTimer = setTimeout(() => {
    room.countdownTimer = null;
    if (!raceRooms.has(room.code) || room.phase !== 'countdown') return;
    room.phase = 'racing';
    room.startedAt = Date.now();
    room.lastTickAt = room.startedAt;
    emitRoomState(room);
    room.tickTimer = setInterval(() => tickRoom(room), TICK_MS);
  }, COUNTDOWN_MS);
}

function updateBotAi(room, p) {
  const aheadObstacles = new Set();
  const aheadBonus = new Map();

  for (const item of room.track) {
    const delta = item.dist - p.dist;
    if (delta < 16 || delta > 88) continue;
    if (item.kind === 'obstacle') {
      aheadObstacles.add(item.lane);
    } else if (!p.collectedSet.has(item.id) && delta < 75) {
      if (!aheadBonus.has(item.lane)) aheadBonus.set(item.lane, item.kind);
    }
  }

  if (aheadObstacles.has(p.targetLane)) {
    const safeLanes = [0, 1, 2].filter(l => !aheadObstacles.has(l));
    if (safeLanes.length > 0) {
      safeLanes.sort((a, b) => {
        const bonusScore = lane => (aheadBonus.get(lane) === 'boost' ? -2 : aheadBonus.get(lane) === 'star' ? -1 : 0);
        const diff = bonusScore(a) - bonusScore(b);
        if (diff !== 0) return diff;
        return Math.abs(a - p.targetLane) - Math.abs(b - p.targetLane);
      });
      p.targetLane = safeLanes[0];
    }
  } else if (aheadBonus.size > 0 && Math.random() < 0.35) {
    for (const [lane] of aheadBonus.entries()) {
      if (!aheadObstacles.has(lane) && Math.abs(lane - p.targetLane) === 1) {
        p.targetLane = lane;
        break;
      }
    }
  }
  // Bot juga bermanuver halus dengan momentum lateral
  p.targetX = p.targetLane;
  p.steerMode = 'target';

  if (p.nitro >= 100 && p.nitroTimer <= 0 && p.hitTimer <= 0) {
    p.nitro = 0;
    p.nitroTimer = 1.9;
  }
}

function finishRace(room, reason = 'completed', forcedWinnerId = null) {
  if (!room || room.phase === 'finished') return;
  clearRoomTimers(room);
  room.phase = 'finished';
  room.finishReason = reason;

  const sorted = [...room.players].sort((a, b) => {
    if (forcedWinnerId) {
      if (a.userId === forcedWinnerId) return -1;
      if (b.userId === forcedWinnerId) return 1;
    }
    const fa = a.finishedAt != null ? a.finishedAt : Number.MAX_SAFE_INTEGER;
    const fb = b.finishedAt != null ? b.finishedAt : Number.MAX_SAFE_INTEGER;
    if (fa !== fb) return fa - fb;
    return b.dist - a.dist;
  });

  room.winnerId = forcedWinnerId || sorted[0]?.userId || null;
  room.rankings = sorted.map((p, idx) => ({
    rank: idx + 1,
    userId: p.userId,
    name: p.name,
    petName: p.petName,
    speciesId: p.speciesId,
    isBot: Boolean(p.isBot),
    color: p.color,
    dist: Number(p.dist.toFixed(1)),
    stars: p.stars,
    finishedAt: p.finishedAt
  }));

  if (io) {
    io.to(`echo_race:${room.code}`).emit('echo:race:finished', {
      code: room.code,
      winnerId: room.winnerId,
      reason: room.finishReason,
      rankings: room.rankings
    });
  }
  emitRoomState(room);
}

function tickRoom(room, nowMs = Date.now()) {
  if (!room || room.phase !== 'racing') return;
  const prevAt = room.lastTickAt || nowMs - TICK_MS;
  const dt = clamp((nowMs - prevAt) / 1000, 0.02, 0.06);
  room.lastTickAt = nowMs;

  let allFinished = room.players.length > 0;

  for (const p of room.players) {
    if (p.finishedAt != null) continue;
    allFinished = false;

    if (p.isBot) {
      updateBotAi(room, p);
    }

    // Fisika lateral organik: kecepatan menyamping + grip ban (bukan teleport antar jalur)
    if (p.steerMode === 'target' && p.targetX != null) {
      const err = p.targetX - p.x;
      const desiredVx = clamp(err * 6.8, -MAX_VX, MAX_VX);
      p.vx += (desiredVx - p.vx) * Math.min(1, 13 * dt);
      if (Math.abs(err) < 0.015 && Math.abs(p.vx) < 0.08) {
        p.x = p.targetX;
        p.vx = 0;
      }
    } else if (Math.abs(p.steer) > 0.02) {
      p.vx = clamp(p.vx + p.steer * STEER_ACCEL * dt, -MAX_VX, MAX_VX);
    } else {
      p.vx *= Math.exp(-GRIP_DAMP * dt);
      if (Math.abs(p.vx) < 0.02) p.vx = 0;
    }

    p.x += p.vx * dt;
    if (p.x < MIN_X) {
      p.x = MIN_X;
      p.vx = Math.max(0, -p.vx * 0.25);
    } else if (p.x > MAX_X) {
      p.x = MAX_X;
      p.vx = Math.min(0, -p.vx * 0.25);
    }
    p.lane = clamp(Math.round(p.x), 0, 2);

    const targetYaw = clamp(p.vx * 0.145, -0.36, 0.36);
    p.yaw += (targetYaw - p.yaw) * Math.min(1, 14 * dt);

    if (p.hitTimer > 0) p.hitTimer = Math.max(0, p.hitTimer - dt);
    if (p.boostTimer > 0) p.boostTimer = Math.max(0, p.boostTimer - dt);
    if (p.nitroTimer > 0) p.nitroTimer = Math.max(0, p.nitroTimer - dt);

    let targetMax = MAX_CRUISE_SPEED;
    if (p.boostTimer > 0) targetMax += BOOST_BONUS;
    if (p.nitroTimer > 0) targetMax += NITRO_BONUS;
    if (p.hitTimer > 0) targetMax = 28;

    if (p.speed < BASE_SPEED && p.hitTimer <= 0) {
      p.speed = Math.min(targetMax, p.speed + ACCEL * 2.2 * dt);
    } else if (p.speed < targetMax) {
      p.speed = Math.min(targetMax, p.speed + ACCEL * (p.nitroTimer > 0 || p.boostTimer > 0 ? 3.5 : 1) * dt);
    } else if (p.speed > targetMax) {
      p.speed = Math.max(targetMax, p.speed - ACCEL * 2.4 * dt);
    }

    if (p.nitroTimer <= 0) {
      p.nitro = Math.min(100, p.nitro + 8.5 * dt);
    }

    p.dist = Math.min(room.trackLength, p.dist + p.speed * dt);

    for (const item of room.track) {
      if (Math.abs(item.dist - p.dist) < 12 && Math.abs(item.lane - p.x) < 0.45) {
        if (item.kind === 'obstacle') {
          if (p.hitTimer <= 0 && !p.collectedSet.has(item.id)) {
            p.collectedSet.add(item.id);
            p.hitTimer = 0.65;
            p.speed = Math.max(24, p.speed * 0.45);
            p.boostTimer = 0;
            p.nitroTimer = 0;
          }
        } else if (item.kind === 'boost') {
          if (!p.collectedSet.has(item.id)) {
            p.collectedSet.add(item.id);
            p.boostTimer = 1.25;
            p.nitro = Math.min(100, p.nitro + 24);
          }
        } else if (item.kind === 'star') {
          if (!p.collectedSet.has(item.id)) {
            p.collectedSet.add(item.id);
            p.stars += 1;
            p.nitro = Math.min(100, p.nitro + 22);
          }
        }
      }
    }

    if (p.dist >= room.trackLength && p.finishedAt == null) {
      p.finishedAt = Math.max(1, nowMs - (room.startedAt || nowMs));
      if (!room.finishDeadline) {
        room.finishDeadline = nowMs + FINISH_GRACE_MS;
      }
    }
  }

  if (room.players.every(p => p.finishedAt != null)) {
    allFinished = true;
  }

  if (io) {
    io.to(`echo_race:${room.code}`).emit('echo:race:tick', {
      code: room.code,
      t: Math.max(0, nowMs - (room.startedAt || nowMs)),
      players: room.players.map(serializeTickPlayer)
    });
  }

  if (allFinished || (room.finishDeadline && nowMs >= room.finishDeadline)) {
    finishRace(room, 'completed');
  }
}

function createRoom(socket, payload = {}) {
  const user = resolveUser(socket, payload.token);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu untuk bermain Balap Mobil Echo.' };

  removeFromQueue(socket);
  if (socket.data?.echoRaceRoom) {
    leaveRoom(socket);
  }

  const code = generateRoomCode();
  const hostPlayer = makePlayer({
    userId: user.id,
    name: user.name || user.username,
    avatar: user.avatar,
    speciesId: payload.speciesId || 'lumi',
    petName: payload.petName || 'Echo',
    socketId: socket.id,
    isBot: false,
    slotIdx: 0
  });

  const room = {
    code,
    hostUserId: user.id,
    phase: 'lobby',
    trackLength: TRACK_LENGTH,
    track: [],
    players: [hostPlayer],
    countdownEndsAt: null,
    startedAt: null,
    finishDeadline: null,
    winnerId: null,
    finishReason: null,
    rankings: null,
    lastTickAt: null,
    tickTimer: null,
    countdownTimer: null
  };

  raceRooms.set(code, room);
  if (socket.data) {
    socket.data.echoRaceRoom = code;
    socket.data.userId = user.id;
  }
  socket.join(`echo_race:${code}`);

  if (payload.vsBot) {
    appendBotPlayer(room);
    beginCountdown(room);
  } else {
    emitRoomState(room);
  }

  return { ok: true, room: serializeRoom(room) };
}

function joinRoom(socket, payload = {}) {
  const user = resolveUser(socket, payload.token);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  const code = String(payload.code || '').trim().toUpperCase();
  if (!code) return { ok: false, error: 'Masukkan kode room Balap Mobil.' };

  const room = raceRooms.get(code);
  if (!room) return { ok: false, error: `Room ${code} tidak ditemukan.` };

  const existing = room.players.find(p => p.userId === user.id);
  if (existing) {
    existing.socketId = socket.id;
    if (socket.data) {
      socket.data.echoRaceRoom = code;
      socket.data.userId = user.id;
    }
    socket.join(`echo_race:${code}`);
    emitRoomState(room);
    return { ok: true, room: serializeRoom(room) };
  }

  if (room.phase !== 'lobby') {
    return { ok: false, error: 'Balapan di room tersebut sudah dimulai.' };
  }
  if (room.players.length >= 2) {
    return { ok: false, error: 'Room Balap Mobil sudah penuh (maksimal 2 pemain).' };
  }

  removeFromQueue(socket);
  if (socket.data?.echoRaceRoom && socket.data.echoRaceRoom !== code) {
    leaveRoom(socket);
  }

  const p2 = makePlayer({
    userId: user.id,
    name: user.name || user.username,
    avatar: user.avatar,
    speciesId: payload.speciesId || 'lumi',
    petName: payload.petName || 'Echo',
    socketId: socket.id,
    isBot: false,
    slotIdx: room.players.length
  });

  room.players.push(p2);
  if (socket.data) {
    socket.data.echoRaceRoom = code;
    socket.data.userId = user.id;
  }
  socket.join(`echo_race:${code}`);
  emitRoomState(room);

  return { ok: true, room: serializeRoom(room) };
}

function quickMatch(socket, payload = {}) {
  const user = resolveUser(socket, payload.token);
  if (!user) return { ok: false, error: 'Silakan login terlebih dahulu.' };

  // Bersihkan antrean dari koneksi mati atau user yang sama
  for (let i = quickMatchQueue.length - 1; i >= 0; i -= 1) {
    const q = quickMatchQueue[i];
    if (!q.socket || q.socket.disconnected || q.socket.id === socket.id || q.user?.id === user.id) {
      quickMatchQueue.splice(i, 1);
    }
  }

  if (socket.data?.echoRaceRoom) {
    leaveRoom(socket);
  }

  if (quickMatchQueue.length > 0) {
    const opponent = quickMatchQueue.shift();
    const code = generateRoomCode();
    const p1 = makePlayer({
      userId: opponent.user.id,
      name: opponent.user.name || opponent.user.username,
      avatar: opponent.user.avatar,
      speciesId: opponent.speciesId || 'lumi',
      petName: opponent.petName || 'Echo',
      socketId: opponent.socket.id,
      isBot: false,
      slotIdx: 0
    });
    const p2 = makePlayer({
      userId: user.id,
      name: user.name || user.username,
      avatar: user.avatar,
      speciesId: payload.speciesId || 'lumi',
      petName: payload.petName || 'Echo',
      socketId: socket.id,
      isBot: false,
      slotIdx: 1
    });

    const room = {
      code,
      hostUserId: opponent.user.id,
      phase: 'lobby',
      trackLength: TRACK_LENGTH,
      track: [],
      players: [p1, p2],
      countdownEndsAt: null,
      startedAt: null,
      finishDeadline: null,
      winnerId: null,
      finishReason: null,
      rankings: null,
      lastTickAt: null,
      tickTimer: null,
      countdownTimer: null
    };

    raceRooms.set(code, room);
    if (opponent.socket.data) {
      opponent.socket.data.echoRaceRoom = code;
      opponent.socket.data.userId = opponent.user.id;
    }
    if (socket.data) {
      socket.data.echoRaceRoom = code;
      socket.data.userId = user.id;
    }
    opponent.socket.join(`echo_race:${code}`);
    socket.join(`echo_race:${code}`);

    beginCountdown(room);
    return { ok: true, matched: true, room: serializeRoom(room) };
  }

  quickMatchQueue.push({
    socket,
    user,
    speciesId: payload.speciesId || 'lumi',
    petName: payload.petName || 'Echo'
  });
  return { ok: true, queued: true };
}

function cancelQuickMatch(socket) {
  removeFromQueue(socket);
  return { ok: true };
}

function startRace(socket, payload = {}) {
  const code = String(payload.code || socket.data?.echoRaceRoom || '').trim().toUpperCase();
  const room = raceRooms.get(code);
  if (!room) return { ok: false, error: 'Room Balap Mobil tidak ditemukan.' };
  const player = findPlayerBySocket(room, socket);
  if (!player) return { ok: false, error: 'Kamu bukan peserta room ini.' };
  if (room.hostUserId !== player.userId) {
    return { ok: false, error: 'Hanya pembuat room yang dapat memulai balapan.' };
  }
  if (room.phase !== 'lobby') {
    return { ok: false, error: 'Balapan sudah dimulai.' };
  }

  if (room.players.length < 2) {
    if (payload.withBot) {
      appendBotPlayer(room);
    } else {
      return { ok: false, error: 'Menunggu pemain kedua bergabung (atau pilih Balap vs Bot).' };
    }
  }

  beginCountdown(room);
  return { ok: true, room: serializeRoom(room) };
}

function handleInput(socket, payload = {}) {
  const code = String(payload.code || socket.data?.echoRaceRoom || '').trim().toUpperCase();
  const room = raceRooms.get(code);
  if (!room || room.phase !== 'racing') return { ok: false };
  const player = findPlayerBySocket(room, socket);
  if (!player || player.finishedAt != null) return { ok: false };

  if (typeof payload.steer === 'number' && Number.isFinite(payload.steer)) {
    player.steer = clamp(payload.steer, -1, 1);
    player.steerMode = 'analog';
    player.targetX = null;
  } else if (typeof payload.targetX === 'number' && Number.isFinite(payload.targetX)) {
    player.targetX = clamp(payload.targetX, MIN_X, MAX_X);
    player.steerMode = 'target';
    player.steer = 0;
  } else if (payload.lane === 0 || payload.lane === 1 || payload.lane === 2) {
    player.targetLane = payload.lane;
    player.targetX = payload.lane;
    player.steerMode = 'target';
    player.steer = 0;
  }
  if (payload.nitro === true && player.nitro >= 100 && player.nitroTimer <= 0) {
    player.nitro = 0;
    player.nitroTimer = 1.9;
  }
  return { ok: true };
}

function requestRematch(socket, payload = {}) {
  const code = String(payload.code || socket.data?.echoRaceRoom || '').trim().toUpperCase();
  const room = raceRooms.get(code);
  if (!room) return { ok: false, error: 'Room tidak ditemukan.' };
  if (room.phase !== 'finished') return { ok: false, error: 'Balapan belum selesai.' };
  const player = findPlayerBySocket(room, socket);
  if (!player) return { ok: false, error: 'Kamu bukan peserta room ini.' };

  player.rematchReady = true;
  const allHumansReady = room.players.filter(p => !p.isBot).every(p => p.rematchReady);
  if (allHumansReady) {
    beginCountdown(room);
  } else {
    emitRoomState(room);
  }
  return { ok: true, room: serializeRoom(room) };
}

function leaveRoom(socket, payload = {}) {
  removeFromQueue(socket);
  const code = String(payload.code || socket.data?.echoRaceRoom || '').trim().toUpperCase();
  const room = raceRooms.get(code);
  if (socket?.data && socket.data.echoRaceRoom === code) {
    socket.data.echoRaceRoom = null;
  }
  if (socket && code) {
    socket.leave?.(`echo_race:${code}`);
  }
  if (!room) return { ok: true };

  const player = findPlayerBySocket(room, socket);
  if (!player) return { ok: true };

  const remainingHumans = room.players.filter(p => !p.isBot && p.userId !== player.userId);

  if (room.phase === 'countdown' || room.phase === 'racing') {
    if (remainingHumans.length > 0) {
      room.players = room.players.filter(p => p.userId !== player.userId);
      finishRace(room, 'opponent_left', remainingHumans[0].userId);
      if (room.hostUserId === player.userId) {
        room.hostUserId = remainingHumans[0].userId;
      }
      return { ok: true };
    }
    clearRoomTimers(room);
    raceRooms.delete(code);
    return { ok: true };
  }

  room.players = room.players.filter(p => p.userId !== player.userId);
  if (remainingHumans.length === 0) {
    clearRoomTimers(room);
    raceRooms.delete(code);
    return { ok: true };
  }

  if (room.hostUserId === player.userId) {
    room.hostUserId = remainingHumans[0].userId;
  }
  emitRoomState(room);
  return { ok: true };
}

function handleDisconnect(socket) {
  return leaveRoom(socket);
}

function stopAllTimers() {
  quickMatchQueue.length = 0;
  for (const room of raceRooms.values()) {
    clearRoomTimers(room);
  }
  raceRooms.clear();
}

module.exports = {
  TRACK_LENGTH,
  init,
  raceRooms,
  createRoom,
  joinRoom,
  quickMatch,
  cancelQuickMatch,
  startRace,
  handleInput,
  requestRematch,
  leaveRoom,
  handleDisconnect,
  stopAllTimers,
  tickRoom
};
