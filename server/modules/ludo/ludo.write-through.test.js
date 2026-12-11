// Tes write-through JakLudo: bila tulisan PostgreSQL gagal, pertandingan tetap selesai tanpa hadiah yang
// gagal (error dicatat), dan item yang stoknya gagal ditulis tidak ikut dipakai. Pool pengganti yang
// selalu gagal dipasang sementara (tanpa PostgreSQL sungguhan).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-ludo-wt-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const { io: ioClient } = require('socket.io-client');
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const coreDb = require('../../core/db');
const events = require('../../core/events');
const leaderboardApi = () => require('../leaderboard');
const shopApi = () => require('../shop');
const inventory = require('./inventory');
const engine = require('./engine');

let url;
const clients = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
const once = (c, event) => new Promise(resolve => c.once(event, resolve));

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach(c => c.close());
  shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

let userSeq = 0;
async function register() {
  const uname = `pemain_ludo_wt_${++userSeq}`;
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uname, email: `${uname}@playgo.test`, password: 'Rahasia#123' })
  });
  return res.json();
}

function failingPool() {
  const fail = async () => {
    throw new Error('gagal tulis (uji)');
  };
  return { query: fail, connect: fail };
}

async function withFailingPool(fn) {
  coreDb.attachPool(failingPool());
  try {
    return await fn();
  } finally {
    coreDb.attachPool(null);
  }
}

// Room 2 pemain (A login, B tamu) yang sudah dimulai; giliran A
async function startedRoom() {
  const a = await register();
  const host = await connect();
  host.emit('room:create', { token: a.token });
  const { code } = await once(host, 'room:joined');
  const guest = await connect();
  guest.emit('room:join', { code, name: 'B' });
  await once(guest, 'room:joined');
  await wait(30);
  host.emit('game:start');
  await wait(80);
  const room = rooms.get(code);
  clearTimeout(room.turnTimer);
  return { a, host, room, pa: room.players[0], pb: room.players[1] };
}

test('pertandingan tetap selesai saat tulisan hadiah gagal: pemenang dan match:finished tetap, awards kosong', async () => {
  const { a, room, pa } = await startedRoom();
  const pointsBefore = leaderboardApi().getUserPoints(a.user.id);

  const finished = [];
  const stop = events.on('match:finished', payload => {
    if (payload.roomCode === room.code) finished.push(payload);
  });
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args.map(String).join(' '));
  try {
    await withFailingPool(() => engine.declareWinner(room, pa));
  } finally {
    console.error = originalError;
    stop();
  }

  assert.equal(room.winner, pa.id, 'pertandingan selesai dengan pemenang');
  assert.deepEqual(room.matchResult.awards, {}, 'hasil layar tidak memuat hadiah yang gagal');
  assert.equal(finished.length, 1, 'match:finished sekali');
  assert.deepEqual(finished[0].awards, {});
  assert.equal(leaderboardApi().getUserPoints(a.user.id), pointsBefore, 'saldo tidak berubah');
  assert.ok(logged.some(line => line.includes('hadiah pertandingan gagal dicatat')), 'galat dicatat ke log');
});

test('pakai item saat stok gagal ditulis: item tidak dipakai, bidak tidak berubah, klien diberi error', async () => {
  const { a, host, room, pa, pb } = await startedRoom();
  await shopApi().setUserItemQuantities(a.user.id, { forceReturn: 1 });
  inventory.loadOwned(pa, shopApi().getUserItems(a.user.id));
  room.pawns[pb.id] = [12, 0, 0, 0];
  room.pawns[pa.id] = [5, 0, 0, 0];

  const errors = [];
  host.on('room:error', message => errors.push(message));
  await withFailingPool(async () => {
    host.emit('game:use_item', { itemId: 'forceReturn', target: { playerId: pb.id, pawnIdx: 0 } });
    await wait(100);
  });

  assert.equal(room.pawns[pb.id][0], 12, 'bidak lawan tidak dipulangkan');
  assert.equal(pa.items.forceReturn.owned, 1, 'stok di room tidak berkurang');
  assert.equal(shopApi().getUserItems(a.user.id).forceReturn, 1, 'stok di memori toko tidak berkurang');
  assert.ok(errors.some(m => m.includes('gagal dipakai')), 'klien menerima pesan gagal');
  assert.equal(room.turn, 0, 'giliran tidak berpindah');
});

test('lempar dadu yang datang saat tulisan item masih berjalan dijadwalkan ulang, bukan dibuang', async () => {
  const { room } = await startedRoom();
  const current = room.players[room.turn];
  room.dice = null;
  room.itemBusy = true;
  engine.handleRoll(room, current.id, true);
  assert.equal(room.dice, null, 'dadu belum dilempar selama kunci dipegang');
  assert.ok(room.lockRetryTimer, 'percobaan ulang dijadwalkan');
  room.itemBusy = false;
  await wait(1200);
  assert.ok(room.dice !== null || room.turn !== room.players.indexOf(current), 'dadu akhirnya dilempar setelah kunci dilepas');
  assert.equal(room.lockRetryTimer, null);
});
