const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playgo-echo-race-test-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const usersApi = () => require('../users');
const authApi = () => require('../auth');
const coreDb = require('../../core/db');
const raceEngine = require('./raceEngine');

function createMockIo() {
  const emitted = [];
  return {
    emitted,
    to(roomName) {
      return {
        emit(event, payload) {
          emitted.push({ roomName, event, payload });
        }
      };
    }
  };
}

function createMockSocket(id) {
  return {
    id,
    data: {},
    disconnected: false,
    joined: new Set(),
    join(roomName) {
      this.joined.add(roomName);
    },
    leave(roomName) {
      this.joined.delete(roomName);
    }
  };
}

async function createTestPlayer(username) {
  const created = await usersApi().adminCreateUser({
    username,
    password: 'Password#123',
    name: username,
    email: `${username}@playgo.test`
  });
  assert.ok(created.user?.id, `User ${username} harus berhasil dibuat`);
  const loginRes = await authApi().loginUser({ username, password: 'Password#123' });
  assert.ok(loginRes.token, `Login ${username} harus menghasilkan token`);
  const socket = createMockSocket(`sock_${username}`);
  return { user: created.user, token: loginRes.token, socket };
}

test.after(() => {
  raceEngine.stopAllTimers();
  coreDb.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('1. Create 2P room, join 2nd player, and reject 3rd player', async () => {
  const mockIo = createMockIo();
  raceEngine.init(mockIo);

  const p1 = await createTestPlayer('racep1');
  const p2 = await createTestPlayer('racep2');
  const p3 = await createTestPlayer('racep3');

  const createRes = raceEngine.createRoom(p1.socket, {
    token: p1.token,
    speciesId: 'lumi',
    petName: 'LumiOne'
  });
  assert.equal(createRes.ok, true);
  assert.equal(createRes.room.players.length, 1);
  assert.equal(createRes.room.phase, 'lobby');
  const code = createRes.room.code;

  const joinRes2 = raceEngine.joinRoom(p2.socket, {
    code,
    token: p2.token,
    speciesId: 'pipi',
    petName: 'PipiTwo'
  });
  assert.equal(joinRes2.ok, true);
  assert.equal(joinRes2.room.players.length, 2);

  const joinRes3 = raceEngine.joinRoom(p3.socket, {
    code,
    token: p3.token,
    speciesId: 'momo',
    petName: 'MomoThree'
  });
  assert.equal(joinRes3.ok, false);
  assert.match(joinRes3.error, /penuh/i);

  raceEngine.leaveRoom(p1.socket, { code });
  raceEngine.leaveRoom(p2.socket, { code });
  raceEngine.stopAllTimers();
});

test('2. Quick match pairs 2 players and starts countdown automatically', async () => {
  const mockIo = createMockIo();
  raceEngine.init(mockIo);

  const p1 = await createTestPlayer('qm_alpha');
  const p2 = await createTestPlayer('qm_beta');

  const q1 = raceEngine.quickMatch(p1.socket, { token: p1.token, speciesId: 'lumi', petName: 'Alpha' });
  assert.equal(q1.ok, true);
  assert.equal(q1.queued, true);

  const q2 = raceEngine.quickMatch(p2.socket, { token: p2.token, speciesId: 'auri', petName: 'Beta' });
  assert.equal(q2.ok, true);
  assert.equal(q2.matched, true);
  assert.equal(q2.room.phase, 'countdown');
  assert.equal(q2.room.players.length, 2);
  assert.ok(q2.room.track.length > 10);

  raceEngine.stopAllTimers();
});

test('3. Physics tick: lane switch, nitro, star/boost collection, and finish ranking', async () => {
  const mockIo = createMockIo();
  raceEngine.init(mockIo);

  const p1 = await createTestPlayer('phys_p1');
  const p2 = await createTestPlayer('phys_p2');

  const createRes = raceEngine.createRoom(p1.socket, { token: p1.token, speciesId: 'lumi', petName: 'Kilat' });
  const code = createRes.room.code;
  raceEngine.joinRoom(p2.socket, { code, token: p2.token, speciesId: 'nox', petName: 'Bayang' });

  const startRes = raceEngine.startRace(p1.socket, { code });
  assert.equal(startRes.ok, true);
  assert.equal(startRes.room.phase, 'countdown');

  const room = raceEngine.raceRooms.get(code);
  assert.ok(room);

  // Alihkan ke fase racing secara deterministik dan pasang item uji di depan p1
  if (room.countdownTimer) {
    clearTimeout(room.countdownTimer);
    room.countdownTimer = null;
  }
  room.phase = 'racing';
  room.startedAt = 1000;
  room.lastTickAt = 1000;
  room.track = [
    { id: 'test_star', kind: 'star', variant: 'star', lane: 1, dist: 10 },
    { id: 'test_boost', kind: 'boost', variant: 'boost', lane: 1, dist: 16 }
  ];

  // Pemain 1 berpindah ke jalur 1 (tengah) untuk mengambil star & boost
  const steerRes = raceEngine.handleInput(p1.socket, { code, lane: 1 });
  assert.equal(steerRes.ok, true);

  let simNow = 1000;
  for (let i = 0; i < 45; i += 1) {
    simNow += 33;
    raceEngine.tickRoom(room, simNow);
  }

  const rp1 = room.players.find(p => p.userId === p1.user.id);
  const rp2 = room.players.find(p => p.userId === p2.user.id);
  assert.equal(rp1.targetLane, 1);
  assert.equal(rp1.stars, 1);
  assert.ok(rp1.dist > rp2.dist, 'P1 yang mendapat boost harus unggul jarak dibanding P2');

  // Beri nitro penuh dan aktifkan nitro pada P1
  rp1.nitro = 100;
  const nitroRes = raceEngine.handleInput(p1.socket, { code, nitro: true });
  assert.equal(nitroRes.ok, true);
  assert.ok(rp1.nitroTimer > 1.5);

  // Simulasikan sampai P1 mencapai garis finish 2000m (lalu P2 menyusul atau grace period selesai)
  let safety = 0;
  while (room.phase === 'racing' && safety < 1500) {
    simNow += 33;
    raceEngine.tickRoom(room, simNow);
    safety += 1;
  }

  assert.equal(room.phase, 'finished');
  assert.equal(room.winnerId, p1.user.id);
  assert.equal(room.rankings[0].rank, 1);
  assert.equal(room.rankings[0].userId, p1.user.id);

  raceEngine.stopAllTimers();
});

test('4. Disconnect mid-race awards opponent_left win to remaining player and cleans timers', async () => {
  const mockIo = createMockIo();
  raceEngine.init(mockIo);

  const p1 = await createTestPlayer('dc_p1');
  const p2 = await createTestPlayer('dc_p2');

  const createRes = raceEngine.createRoom(p1.socket, { token: p1.token, speciesId: 'lumi', petName: 'Stay' });
  const code = createRes.room.code;
  raceEngine.joinRoom(p2.socket, { code, token: p2.token, speciesId: 'momo', petName: 'Leave' });
  raceEngine.startRace(p1.socket, { code });

  const room = raceEngine.raceRooms.get(code);
  assert.equal(room.phase, 'countdown');

  raceEngine.handleDisconnect(p2.socket);
  assert.equal(room.phase, 'finished');
  assert.equal(room.finishReason, 'opponent_left');
  assert.equal(room.winnerId, p1.user.id);
  assert.equal(room.tickTimer, null);
  assert.equal(room.countdownTimer, null);

  raceEngine.leaveRoom(p1.socket, { code });
  assert.equal(raceEngine.raceRooms.has(code), false);
});

test('5. Continuous analog steering builds vx/yaw, decays with grip, clamps edges, and drag targetX converges smoothly', async () => {
  const mockIo = createMockIo();
  raceEngine.init(mockIo);

  const p1 = await createTestPlayer('steer_p1');
  const p2 = await createTestPlayer('steer_p2');

  const createRes = raceEngine.createRoom(p1.socket, { token: p1.token, speciesId: 'lumi', petName: 'Drift' });
  const code = createRes.room.code;
  raceEngine.joinRoom(p2.socket, { code, token: p2.token, speciesId: 'pipi', petName: 'Grip' });
  raceEngine.startRace(p1.socket, { code });

  const room = raceEngine.raceRooms.get(code);
  if (room.countdownTimer) {
    clearTimeout(room.countdownTimer);
    room.countdownTimer = null;
  }
  room.phase = 'racing';
  room.startedAt = 1000;
  room.lastTickAt = 1000;
  room.track = [];

  const rp1 = room.players.find(p => p.userId === p1.user.id);
  const rp2 = room.players.find(p => p.userId === p2.user.id);
  const startX = rp1.x;

  // Tahan kemudi ke kanan (analog steer = 1) -> membangun kecepatan lateral vx & rotasi yaw positif
  const steerRes = raceEngine.handleInput(p1.socket, { code, steer: 1 });
  assert.equal(steerRes.ok, true);

  let simNow = 1000;
  for (let i = 0; i < 8; i += 1) {
    simNow += 33;
    raceEngine.tickRoom(room, simNow);
  }
  assert.ok(rp1.vx > 0.5, `vx harus positif saat belok kanan (${rp1.vx})`);
  assert.ok(rp1.yaw > 0.05, `yaw harus miring positif saat belok kanan (${rp1.yaw})`);
  assert.ok(rp1.x > startX + 0.1, 'mobil harus bergerak kontinu ke kanan');

  // Lepas kemudi (steer = 0) -> kecepatan lateral melandai oleh grip ban
  const peakVx = rp1.vx;
  raceEngine.handleInput(p1.socket, { code, steer: 0 });
  for (let i = 0; i < 16; i += 1) {
    simNow += 33;
    raceEngine.tickRoom(room, simNow);
  }
  assert.ok(rp1.vx < peakVx * 0.25, `vx harus melandai setelah kemudi dilepas (${rp1.vx} vs peak ${peakVx})`);

  // Tahan kemudi kanan terus sampai batas tepi jalan (MAX_X = 2.24)
  raceEngine.handleInput(p1.socket, { code, steer: 1 });
  for (let i = 0; i < 45; i += 1) {
    simNow += 33;
    raceEngine.tickRoom(room, simNow);
  }
  assert.ok(rp1.x <= 2.24 && rp1.x >= 2.1, `x harus tertahan lembut di MAX_X=2.24 (${rp1.x})`);

  // Drag langsung ke targetX = 0.75 pada pemain 2
  const dragRes = raceEngine.handleInput(p2.socket, { code, targetX: 0.75 });
  assert.equal(dragRes.ok, true);
  for (let i = 0; i < 35; i += 1) {
    simNow += 33;
    raceEngine.tickRoom(room, simNow);
  }
  assert.ok(Math.abs(rp2.x - 0.75) < 0.05, `p2.x harus mendekati targetX 0.75 (${rp2.x})`);

  raceEngine.stopAllTimers();
});
