// Stok item (Ludo) dan stok hint (Monster Quiz) hanya boleh terlihat oleh pemiliknya. Tes ini memakai socket
// sungguhan dengan dua pemain dalam satu room. Setiap klien diperiksa atas semua event room yang ia terima: tidak
// boleh ada stok pemain lain, sementara stok miliknya sendiri tetap ada. Snapshot room tetap menyimpan stok semua
// pemain; yang disaring hanya payload ke klien.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-room-visibility-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';

const { io: ioClient } = require('socket.io-client');
const { server, rooms, shutdown } = require('../index');
const appConfig = require('../core/config');
const bootstrap = require('../bootstrap/state');
const ludo = require('../modules/ludo');
const ludoEngine = require('../modules/ludo/engine');
const ludoStore = require('../modules/ludo/store');
const registry = require('../core/rooms/registry');
const roomSnapshot = require('../core/rooms/snapshot');
const itemRegistry = require('../modules/shop/items');
const quizEngine = require('../modules/quiz/engine');

bootstrap.initLocal();

const ADMIN_USERNAME = 'visibility_admin';
const prevAdmins = process.env.ADMIN_USERNAMES;

let url;
let adminToken = null;
const clients = [];
const trace = { step: '' };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const once = (c, event) => new Promise(resolve => c.once(event, resolve));

async function waitFor(check, ms, what) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timeout menunggu ${what}`);
    await wait(25);
  }
}

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
  process.env.ADMIN_USERNAMES = ADMIN_USERNAME;
  appConfig.reload();
  const admin = await register(ADMIN_USERNAME, { raw: true });
  adminToken = admin.token;
});

test.after(async () => {
  clients.forEach(c => c.close());
  shutdown();
  await new Promise(resolve => server.close(resolve));
  if (prevAdmins === undefined) delete process.env.ADMIN_USERNAMES;
  else process.env.ADMIN_USERNAMES = prevAdmins;
  appConfig.reload();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// Setiap klien mencatat semua event yang ia terima beserta langkah tes saat itu
function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  c.events = [];
  c.onAny((event, payload) => c.events.push({ step: trace.step, event, payload }));
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

function emitAck(c, event, payload) {
  return new Promise(resolve => c.emit(event, payload, res => resolve(res)));
}

let userSeq = 0;
async function register(prefix, { raw = false } = {}) {
  const username = raw ? prefix : `${prefix}_${++userSeq}_${Date.now().toString(36).slice(-3)}`;
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123' })
  });
  const body = await res.json();
  return { token: body.token, user: body.user || { id: null, username } };
}

// Stok diatur lewat jalur koreksi admin yang sama dengan sungguhan (sinkron ke room yang sedang berjalan)
async function adminSetItems(username, items) {
  const res = await fetch(`${url}/api/admin/users/${username}/items`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ items })
  });
  assert.equal(res.status, 200, 'koreksi stok admin harus berhasil');
}

// ---------- Ludo ----------

function ludoUpdates(c) {
  return c.events.filter(e => e.event === 'room:update');
}

function lastLudoUpdate(c) {
  const list = ludoUpdates(c);
  return list.length ? list[list.length - 1].payload : null;
}

// Semua room:update yang diterima klien `c` (pemain `c.playerId`) harus memuat stok sendiri dan tidak memuat stok lain
function assertStockVisibility(c, label) {
  assert.ok(ludoUpdates(c).length > 0, `${label}: tidak ada room:update yang diterima`);
  for (const { step, event, payload } of ludoUpdates(c)) {
    const me = (payload.players || []).find(p => p.id === c.playerId);
    assert.ok(me, `[${step}] ${event}: pemain sendiri tidak ada di payload`);
    assert.ok(me.items && typeof me.items === 'object', `[${step}] ${event}: stok sendiri hilang dari payload`);
    for (const p of payload.players) {
      if (p.id === c.playerId) continue;
      assert.equal(
        Object.prototype.hasOwnProperty.call(p, 'items'),
        false,
        `[${step}] ${event}: stok item ${p.name} terkirim ke ${label}`
      );
    }
  }
}

test('Ludo: stok sendiri tetap lengkap dan utuh di payload pemain', async () => {
  const a = await register('vis_char_a');
  await adminSetItems(a.user.username, { forceReturn: 2 });
  const cA = await connect();
  trace.step = 'char-create';
  const created = once(cA, 'room:joined');
  cA.emit('room:create', { token: a.token });
  const { code, playerId } = await created;

  const me = lastLudoUpdate(cA).players.find(p => p.id === playerId);
  assert.deepEqual(Object.keys(me.items).sort(), itemRegistry.list().map(i => i.id).sort());
  assert.equal(me.items.forceReturn.count, 2);
  assert.equal(me.items.forceReturn.owned, 2);
  assert.equal(me.items.forceReturn.earned, 0);
  assert.ok('blocked' in me.items.forceReturn);
  assert.equal(me.items.blackholeShield.count, 0);

  // Room tes karakterisasi dilepas agar tidak ikut dipulihkan di tes berikutnya
  ludoStore.deleteRoom(rooms.get(code));
  cA.close();
});

test('Ludo: pemain A tidak menerima stok item B di setiap room:update (join, start, giliran, pakai item, koreksi admin, reconnect, restore)', async () => {
  const a = await register('vis_a');
  const b = await register('vis_b');
  await adminSetItems(b.user.username, { forceReturn: 1 });

  const cA = await connect();
  const cB = await connect();

  trace.step = 'join';
  const createdA = once(cA, 'room:joined');
  cA.emit('room:create', { token: a.token });
  const { code, playerId: aId } = await createdA;
  cA.playerId = aId;
  const joinedB = once(cB, 'room:joined');
  cB.emit('room:join', { code, token: b.token });
  const { playerId: bId } = await joinedB;
  cB.playerId = bId;
  await wait(80);

  trace.step = 'start';
  cA.emit('game:start');
  await waitFor(() => lastLudoUpdate(cA)?.started === true, 3000, 'permainan dimulai');

  // Giliran: pemilik giliran melempar dadu dan, bila bisa, melangkah
  const turnSock = () => {
    const u = lastLudoUpdate(cA);
    return u.players[u.turn].id === aId ? cA : cB;
  };
  trace.step = 'giliran-a';
  turnSock().emit('game:roll');
  await waitFor(() => lastLudoUpdate(cA)?.dice !== null, 3000, 'dadu pertama');
  const firstMovable = lastLudoUpdate(cA).movable;
  if (firstMovable.length > 0) {
    trace.step = 'giliran-a-langkah';
    turnSock().emit('game:move', { pawn: firstMovable[0] });
    await wait(2000);
  }

  // Pakai item oleh B. Giliran dan posisi bidak disiapkan langsung di memori agar syarat Force Return terpenuhi.
  trace.step = 'pakai-item';
  const room = rooms.get(code);
  ludoStore.clearRoomTimers(room);
  room.turn = room.players.findIndex(p => p.id === bId);
  room.dice = null;
  room.rolling = false;
  room.animatingMove = null;
  room.pendingShield = null;
  room.pawns[bId] = [5, 0, 0, 0];
  room.pawns[aId] = [12, 0, 0, 0];
  cB.emit('game:use_item', { itemId: 'forceReturn', target: { playerId: aId, pawnIdx: 0 } });
  await waitFor(() => lastLudoUpdate(cA)?.lastItemEvent?.itemId === 'forceReturn', 3000, 'item terpakai');

  trace.step = 'giliran-b';
  cB.emit('game:roll');
  await waitFor(() => lastLudoUpdate(cA)?.dice !== null, 3000, 'dadu B');

  trace.step = 'koreksi-admin';
  await adminSetItems(b.user.username, { forceReturn: 3 });
  await waitFor(() => lastLudoUpdate(cB)?.players.find(p => p.id === bId)?.items?.forceReturn?.owned === 3, 3000, 'koreksi stok admin sampai ke room');

  trace.step = 'reconnect';
  cB.close();
  await wait(150);
  const cB2 = await connect();
  const rejoined = once(cB2, 'room:joined');
  cB2.emit('room:join', { code, token: b.token });
  cB2.playerId = (await rejoined).playerId;
  await wait(80);

  // Restore: snapshot ditulis, room dilepas dari memori dan semua socket diputus, lalu dipulihkan seperti restart
  trace.step = 'restore';
  ludo.flushRooms();
  const snap = roomSnapshot.loadRooms('ludo').find(r => r.code === code);
  assert.ok(snap, 'snapshot room harus tersimpan');
  assert.equal(snap.state.players.find(p => p.userId === b.user.id).items.forceReturn.owned, 3, 'snapshot menyimpan stok B');
  assert.equal(snap.state.players.find(p => p.userId === a.user.id).items.forceReturn.owned, 0, 'snapshot menyimpan stok A');

  cA.close();
  cB2.close();
  await wait(100);
  rooms.delete(code);
  registry.release(code);
  ludo.restoreRooms({ onResume: ludoEngine.triggerTurn });

  trace.step = 'restore-join';
  const cA2 = await connect();
  const cB3 = await connect();
  const aBack = once(cA2, 'room:joined');
  cA2.emit('room:join', { code, token: a.token });
  cA2.playerId = (await aBack).playerId;
  const bBack = once(cB3, 'room:joined');
  cB3.emit('room:join', { code, token: b.token });
  cB3.playerId = (await bBack).playerId;
  await wait(120);

  // Setiap klien: semua event room yang ia terima harus bebas stok pemain lain dan memuat stok sendiri
  assertStockVisibility(cA, 'pemain A');
  assertStockVisibility(cB, 'pemain B');
  assertStockVisibility(cA2, 'pemain A (setelah restore)');
  assertStockVisibility(cB2, 'pemain B (reconnect)');
  assertStockVisibility(cB3, 'pemain B (setelah restore)');

  // Nilai stok sendiri tetap benar di event terakhir
  assert.equal(lastLudoUpdate(cB3).players.find(p => p.id === cB3.playerId).items.forceReturn.owned, 3);
  assert.equal(lastLudoUpdate(cA2).players.find(p => p.id === cA2.playerId).items.forceReturn.owned, 0);
  assert.ok(lastLudoUpdate(cA2).lastItemEvent, 'catatan item terakhir tetap dikirim');

  // Room di memori tetap menyimpan stok semua pemain; yang disaring hanya payload ke klien
  const inRoom = rooms.get(code).players;
  assert.equal(inRoom.find(p => p.id === cB3.playerId).items.forceReturn.owned, 3);

  cA2.close();
  cB3.close();
});

// ---------- Monster Quiz ----------

function quizPlayersOf(payload) {
  if (Array.isArray(payload?.players)) return payload.players;
  if (Array.isArray(payload?.room?.players)) return payload.room.players;
  return [];
}

test('Monster Quiz: pemain A tidak menerima stok hint B di setiap event room (join, ready, soal, jawaban, reconnect, koreksi admin)', async () => {
  const a = await register('qvis_a');
  const b = await register('qvis_b');
  await adminSetItems(b.user.username, { quizHint: 2 });

  const cA = await connect();
  const cB = await connect();

  trace.step = 'quiz-join';
  const created = await emitAck(cA, 'quiz:room:create', { token: a.token, monsterId: 'emberon' });
  assert.equal(created.ok, true);
  const { code } = created;
  const joined = await emitAck(cB, 'quiz:room:join', { token: b.token, code, monsterId: 'aquaris' });
  assert.equal(joined.ok, true);

  trace.step = 'quiz-ready';
  await emitAck(cA, 'quiz:player:ready', { token: a.token, code, ready: true });
  await emitAck(cB, 'quiz:player:ready', { token: b.token, code, ready: true });

  trace.step = 'quiz-soal';
  await waitFor(() => cA.events.some(e => e.event === 'question.started'), 12000, 'soal pertama');
  const question = cA.events.find(e => e.event === 'question.started').payload;

  trace.step = 'quiz-jawab';
  const answer = await emitAck(cA, 'quiz:answer:submit', { token: a.token, code, roundNo: question.roundNo, selectedIndex: 0 });
  assert.equal(answer.ok, true);
  await wait(150);

  trace.step = 'quiz-reconnect';
  cB.close();
  await wait(100);
  const cB2 = await connect();
  const back = await emitAck(cB2, 'quiz:room:join', { token: b.token, code, monsterId: 'aquaris' });
  assert.equal(back.ok, true);
  await wait(120);

  trace.step = 'quiz-koreksi-admin';
  await adminSetItems(b.user.username, { quizHint: 5 });
  await wait(120);

  // Klien A: hint sendiri ada, hint B tidak ada
  const aEvents = cA.events.filter(e => quizPlayersOf(e.payload).length > 0);
  assert.ok(aEvents.length >= 4, `event room kuis untuk A terlalu sedikit (${aEvents.length})`);
  for (const { step, event, payload } of aEvents) {
    for (const p of quizPlayersOf(payload)) {
      if (p.userId === a.user.id) {
        // room.joined yang disiarkan ke room memang membawa null untuk semua, termasuk pemiliknya (perilaku lama);
        // angka pemilik dikirim lewat quiz:room:state yang menyusul
        if (event === 'quiz:room:state') assert.equal(typeof p.hintCount, 'number', `[${step}] ${event}: stok hint sendiri hilang`);
      } else {
        assert.ok(p.hintCount === null || p.hintCount === undefined, `[${step}] ${event}: stok hint ${p.username} terkirim ke pemain A`);
      }
    }
  }

  // Klien B (sebelum dan sesudah reconnect): hint sendiri ada
  for (const c of [cB, cB2]) {
    for (const { step, event, payload } of c.events.filter(e => quizPlayersOf(e.payload).length > 0)) {
      const me = quizPlayersOf(payload).find(p => p.userId === b.user.id);
      if (me && event === 'quiz:room:state') assert.equal(typeof me.hintCount, 'number', `[${step}] ${event}: stok hint sendiri hilang`);
    }
  }

  // Stok di memori kuis tetap utuh; hanya pemiliknya yang melihat angkanya
  const room = quizEngine.quizRooms.get(code);
  assert.equal(quizEngine.serializeRoomForUser(room, b.user.id).players.find(p => p.userId === b.user.id).hintCount, 5);
  assert.equal(quizEngine.serializeRoomForUser(room, a.user.id).players.find(p => p.userId === b.user.id).hintCount, null);

  cA.close();
  cB2.close();
});
