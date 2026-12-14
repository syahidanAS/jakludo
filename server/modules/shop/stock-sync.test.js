// Koreksi stok item oleh admin harus langsung terlihat di room JakLudo yang sedang berjalan dan di room
// Monster Quiz (tanpa pemain me-reload halaman). Dikunci sebelum route shop dilepas dari ludo dan quiz.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-stock-test-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const { io: ioClient } = require('socket.io-client');
const { server, rooms, shutdown } = require('../../index');
const appConfig = require('../../core/config');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const quizEngine = require('../quiz/engine');

let url;
const clients = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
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

function emitAck(c, event, payload) {
  return new Promise(resolve => c.emit(event, payload, res => resolve(res)));
}

let userSeq = 0;
async function register(prefix) {
  const username = `${prefix}_${++userSeq}`;
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123' })
  });
  return res.json();
}

// Patch stok sebagai admin. Admin dikenali dari ADMIN_USERNAMES, seperti tes item lainnya.
function adminPatch(admin, username, body) {
  return fetch(`${url}/api/admin/users/${username}/items`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
    body: JSON.stringify(body)
  }).then(async r => ({ status: r.status, data: await r.json().catch(() => ({})) }));
}

// Room 2 pemain JakLudo yang sudah dimulai; a = pemilik akun, giliran diberikan ke host
async function startedLudoRoom(a) {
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
  return { host, room, pa: room.players[0] };
}

test('koreksi stok admin langsung terlihat di room JakLudo yang sedang berjalan', async () => {
  const a = await register('stok_ludo_a');
  const admin = await register('stok_ludo_admin');
  const prevAdmins = process.env.ADMIN_USERNAMES;
  process.env.ADMIN_USERNAMES = admin.user.username;
  appConfig.reload();
  try {
    const { pa } = await startedLudoRoom(a);
    assert.equal(pa.items.forceReturn.owned, 0);

    const res = await adminPatch(admin, a.user.username, { items: { forceReturn: 3 } });
    assert.equal(res.status, 200);
    assert.equal(res.data.items.forceReturn, 3);
    assert.equal(pa.items.forceReturn.owned, 3, 'stok di room langsung berubah tanpa reload');
  } finally {
    if (prevAdmins === undefined) delete process.env.ADMIN_USERNAMES;
    else process.env.ADMIN_USERNAMES = prevAdmins;
    appConfig.reload();
  }
});

test('koreksi stok admin langsung terlihat di room Monster Quiz yang sedang berjalan', async () => {
  const a = await register('stok_quiz_a');
  const admin = await register('stok_quiz_admin');
  const prevAdmins = process.env.ADMIN_USERNAMES;
  process.env.ADMIN_USERNAMES = admin.user.username;
  appConfig.reload();
  try {
    const s1 = await connect();
    const created = await emitAck(s1, 'quiz:room:create', { token: a.token, monsterId: 'emberon' });
    assert.ok(created.code, 'room kuis harus terbuat');
    const meBefore = () => {
      const state = quizEngine.serializeRoomForUser(quizEngine.quizRooms.get(created.code), a.user.id);
      return state.players.find(p => p.userId === a.user.id);
    };
    assert.equal(meBefore().hintCount, 0);

    // Siaran state ke pemain harus membawa stok baru
    const pushed = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('quiz:room:state dengan stok baru tidak datang')), 3000);
      const listener = state => {
        const me = state.players.find(p => p.userId === a.user.id);
        if (me && me.hintCount === 2) {
          clearTimeout(timer);
          s1.off('quiz:room:state', listener);
          resolve(me.hintCount);
        }
      };
      s1.on('quiz:room:state', listener);
    });

    const res = await adminPatch(admin, a.user.username, { items: { quizHint: 2 } });
    assert.equal(res.status, 200);
    assert.equal(await pushed, 2);
    assert.equal(meBefore().hintCount, 2, 'stok di room kuis langsung berubah');

    await emitAck(s1, 'quiz:room:leave', { token: a.token, code: created.code });
  } finally {
    if (prevAdmins === undefined) delete process.env.ADMIN_USERNAMES;
    else process.env.ADMIN_USERNAMES = prevAdmins;
    appConfig.reload();
  }
});
