// Tes karakterisasi: perilaku buat dan join room tiap game lewat socket, sebelum kode room dipusatkan di
// core/rooms/registry.js. Hanya kontrak yang tidak boleh berubah yang diperiksa: kode room 5 karakter (irisan
// format lama), join dengan kode yang benar berhasil, dan kode yang tidak ada ditolak.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-room-char-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';

const { io: ioClient } = require('socket.io-client');
const { server, shutdown } = require('../../index');

// Kode Ludo lama memakai base36 (0-9A-Z). Kode game lain memakai 32 karakter tanpa I, O, 0, dan 1.
const LUDO_CODE = /^[A-Z0-9]{5}$/;
const STRICT_CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/;
// Kode yang tidak mungkin dipakai room mana pun (6 karakter, tidak lolos format kode mana pun)
const UNKNOWN_CODE = 'ZZZZZZ';

let url;
const clients = [];
let userCounter = 0;

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach(c => c.close());
  await shutdown();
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

function once(c, event) {
  return new Promise(resolve => c.once(event, resolve));
}

async function registerUser(prefix) {
  userCounter += 1;
  const username = `${prefix}${userCounter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Password#123',
      name: `CharPlayer ${userCounter}`
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.token);
  return body;
}

test('Ludo: room:create memberi kode 5 karakter, room:join dengan kode itu berhasil, kode asing ditolak', async () => {
  const host = await registerUser('lch');
  const guest = await registerUser('lcg');
  const cHost = await connect();
  const cGuest = await connect();

  const hostJoined = once(cHost, 'room:joined');
  cHost.emit('room:create', { token: host.token });
  const { code } = await hostJoined;
  assert.match(code, LUDO_CODE);

  const guestJoined = once(cGuest, 'room:joined');
  cGuest.emit('room:join', { code, token: guest.token });
  const joined = await guestJoined;
  assert.equal(joined.code, code);

  const guestError = once(cGuest, 'room:error');
  cGuest.emit('room:join', { code: UNKNOWN_CODE, token: guest.token });
  assert.match(await guestError, /Room tidak ditemukan/);
});

test('Chess: chess:room:create memberi kode 5 karakter, chess:room:join berhasil, kode asing ditolak', async () => {
  const host = await registerUser('cch');
  const guest = await registerUser('ccg');
  const cHost = await connect();
  const cGuest = await connect();

  const created = await emitAck(cHost, 'chess:room:create', { token: host.token, timeControl: '5+0' });
  assert.equal(created.ok, true);
  const code = created.room.code;
  assert.match(code, STRICT_CODE);

  const joined = await emitAck(cGuest, 'chess:room:join', { code, token: guest.token });
  assert.equal(joined.ok, true);
  assert.equal(joined.room.code, code);

  const missing = await emitAck(cGuest, 'chess:room:join', { code: UNKNOWN_CODE, token: guest.token });
  assert.equal(missing.ok, false);
});

test('Quiz: quiz:room:create memberi kode 5 karakter, quiz:room:join berhasil, kode asing ditolak', async () => {
  const host = await registerUser('qch');
  const guest = await registerUser('qcg');
  const cHost = await connect();
  const cGuest = await connect();

  const created = await emitAck(cHost, 'quiz:room:create', { token: host.token, monsterId: 'emberon' });
  assert.equal(created.ok, true);
  const code = created.code;
  assert.match(code, STRICT_CODE);

  const joined = await emitAck(cGuest, 'quiz:room:join', { token: guest.token, code, monsterId: 'aquaris' });
  assert.equal(joined.ok, true);
  assert.equal(joined.code, code);

  const missing = await emitAck(cGuest, 'quiz:room:join', { token: guest.token, code: UNKNOWN_CODE });
  assert.equal(missing.ok, false);
});

test('Ular Tangga: snakes:room:create memberi kode 5 karakter, snakes:room:join berhasil, kode asing ditolak', async () => {
  const host = await registerUser('sch');
  const guest = await registerUser('scg');
  const cHost = await connect();
  const cGuest = await connect();
  await emitAck(cHost, 'social:identify', { token: host.token });
  await emitAck(cGuest, 'social:identify', { token: guest.token });

  const created = await emitAck(cHost, 'snakes:room:create', { token: host.token, maxPlayers: 2 });
  assert.equal(created.ok, true);
  const code = created.roomCode;
  assert.match(code, STRICT_CODE);

  const joined = await emitAck(cGuest, 'snakes:room:join', { token: guest.token, code });
  assert.equal(joined.ok, true);

  const missing = await emitAck(cGuest, 'snakes:room:join', { token: guest.token, code: UNKNOWN_CODE });
  assert.equal(missing.ok, false);
});
