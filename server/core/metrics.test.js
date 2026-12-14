// Tes pengukuran runtime (core/metrics.js dan pembungkus emit di core/realtime/io.js).
// Data sementara di folder tmp; server dan endpoint diuji lewat index.js seperti server.test.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-metrics-test-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';

const { io: ioClient } = require('socket.io-client');
const metrics = require('./metrics');
const { createIo } = require('./realtime/io');

const { RingBuffer, HISTORY_MINUTES, MAX_EVENT_NAMES, OVERFLOW_EVENT } = metrics;

// Menjalankan fungsi dengan pengukuran aktif dan state bersih. Pengukuran dimatikan lagi setelahnya.
function withMeasuring(fn) {
  metrics.reset();
  metrics.start();
  try {
    return fn();
  } finally {
    metrics.stop();
  }
}

// ==========================================
// RING BUFFER
// ==========================================
test('ring buffer menyimpan entri terbaru berurutan dan membuang yang terlama', () => {
  const ring = new RingBuffer(3);
  ring.push(1);
  ring.push(2);
  assert.deepEqual(ring.toArray(), [1, 2]);
  for (const n of [3, 4, 5]) ring.push(n);
  assert.deepEqual(ring.toArray(), [3, 4, 5]);
  ring.push(6);
  assert.deepEqual(ring.toArray(), [4, 5, 6]);
});

test('riwayat per menit dibatasi 1440 entri (24 jam)', () => {
  assert.equal(HISTORY_MINUTES, 1440);
  metrics.reset();
  for (let i = 0; i < HISTORY_MINUTES + 60; i += 1) metrics.collectMinute();
  const { history } = metrics.snapshot();
  assert.equal(history.capacity, 1440);
  assert.equal(history.entries.length, 1440);
  metrics.reset();
});

// ==========================================
// PENGHITUNGAN BYTE
// ==========================================
test('ukuran payload: JSON UTF-8, Buffer apa adanya, callback ack diabaikan, dan payload kosong 0', () => {
  assert.equal(metrics.payloadBytes(['ev', { a: 'é' }]), Buffer.byteLength(JSON.stringify({ a: 'é' })));
  assert.equal(metrics.payloadBytes(['ev', Buffer.alloc(7)]), 7);
  assert.equal(metrics.payloadBytes(['ev', new Uint8Array(5).buffer]), 5);
  assert.equal(metrics.payloadBytes(['ev', { a: 1 }, () => {}]), JSON.stringify({ a: 1 }).length);
  assert.equal(metrics.payloadBytes(['ev', () => {}]), 0);
  assert.equal(metrics.payloadBytes(['ev']), 0);
  assert.equal(metrics.payloadBytes(['ev', undefined]), 0);
  assert.equal(metrics.payloadBytes(['ev', 1, 'dua']), JSON.stringify([1, 'dua']).length);
});

test('payload yang gagal diserialisasi dihitung 0 dan tidak melempar', () => {
  const circular = {};
  circular.self = circular;
  assert.equal(metrics.payloadBytes(['ev', circular]), 0);
});

test('byte dan jumlah emit dihitung per nama event, lalu total dan urutan teratas', () => {
  withMeasuring(() => {
    metrics.recordEmit('room:update', 100);
    metrics.recordEmit('room:update', 100);
    metrics.recordEmit('chat', 5);
    const snap = metrics.snapshot();
    assert.equal(snap.traffic.totalBytes, 205);
    assert.equal(snap.traffic.totalEmits, 3);
    assert.deepEqual(snap.traffic.byEvent[0], { event: 'room:update', bytes: 200, emits: 2 });
    assert.deepEqual(snap.traffic.byEvent[1], { event: 'chat', bytes: 5, emits: 1 });
  });
});

test('sampling: 50 emit pertama diukur penuh, lalu 1 dari 10 dengan bobot 10; emit tetap dihitung pasti', () => {
  withMeasuring(() => {
    const size = 1000;
    let measured = 0;
    for (let i = 0; i < 200; i += 1) {
      const weight = metrics.sampleWeight('room:update');
      const bytes = weight > 0 ? size : 0;
      if (weight > 0) measured += 1;
      metrics.recordEmit('room:update', bytes, weight);
    }
    assert.equal(measured, metrics.SAMPLE_WARMUP + 15, 'warmup 50 + indeks 50..190 tiap 10');
    const ev = metrics.snapshot().traffic.byEvent.find(e => e.event === 'room:update');
    assert.equal(ev.emits, 200, 'jumlah emit harus pasti');
    assert.equal(ev.bytes, 200 * size, 'payload berukuran tetap: estimasi harus persis');
  });
});

test('nama event di atas batas dikumpulkan ke bucket lainnya supaya Map tidak tumbuh tanpa batas', () => {
  withMeasuring(() => {
    for (let i = 0; i < MAX_EVENT_NAMES + 5; i += 1) metrics.recordEmit(`ev:${i}`, 1);
    const snap = metrics.snapshot();
    assert.equal(snap.traffic.trackedEvents, MAX_EVENT_NAMES + 1);
    assert.equal(snap.traffic.totalEmits, MAX_EVENT_NAMES + 5);
    const overflow = metrics.snapshot().traffic.byEvent.find(e => e.event === OVERFLOW_EVENT);
    assert.ok(overflow, 'bucket lainnya harus ada');
    assert.equal(overflow.emits, 5);
  });
});

test('tidak ada yang dicatat saat pengukuran dimatikan', () => {
  metrics.reset();
  assert.equal(metrics.measuring(), false);
  metrics.recordEmit('room:update', 999);
  assert.equal(metrics.snapshot().traffic.totalEmits, 0);
});

// ==========================================
// RINGKASAN PER MENIT
// ==========================================
test('collectMinute menyimpan ringkasan menit lalu mereset byte dan emit menit berjalan', () => {
  withMeasuring(() => {
    metrics.registerGauge('tes.gauge', () => 7);
    metrics.recordEmit('chat', 40);
    const first = metrics.collectMinute();
    assert.equal(first.bytes, 40);
    assert.equal(first.emits, 1);
    assert.equal(first.gauges['tes.gauge'], 7);
    for (const key of ['p50Ms', 'p99Ms', 'maxMs']) assert.equal(typeof first[key], 'number');
    for (const key of ['rssMb', 'heapUsedMb']) assert.ok(first[key] > 0, `${key} harus terisi`);

    const second = metrics.collectMinute();
    assert.equal(second.bytes, 0, 'byte menit berikutnya dimulai dari nol');
    assert.equal(metrics.snapshot().history.entries.length, 2);
  });
});

test('penyedia gauge yang melempar tidak menjatuhkan snapshot dan ditandai null', () => {
  metrics.reset();
  metrics.registerGauge('tes.rusak', () => {
    throw new Error('penyedia gagal');
  });
  const snap = metrics.snapshot();
  assert.equal(snap.gauges['tes.rusak'], null);
  assert.throws(() => metrics.registerGauge('bukan-fungsi', 5), TypeError);
});

test('start dan stop: timer di-unref sehingga proses tidak tertahan', () => {
  const script = `require(${JSON.stringify(path.join(__dirname, 'metrics.js'))}).start();`;
  const result = spawnSync(process.execPath, ['-e', script], { timeout: 15000 });
  assert.equal(result.signal, null, 'proses tidak boleh dihentikan paksa karena timer');
  assert.equal(result.status, 0, String(result.stderr));
});

test('markListening mencatat lama start dalam milidetik', () => {
  metrics.reset();
  const ms = metrics.markListening();
  assert.ok(Number.isInteger(ms) && ms >= 0);
  assert.equal(metrics.snapshot().startupMs, ms);
});

// ==========================================
// PEMBUNGKUS EMIT SOCKET
// ==========================================
function waitForEvent(client, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout menunggu ${event}`)), timeout);
    client.once(event, (...args) => {
      clearTimeout(timer);
      resolve(args);
    });
  });
}

test('pembungkus emit meneruskan payload, ack, dan return value persis seperti tanpa pengukuran', async t => {
  metrics.reset();
  const server = http.createServer();
  const io = createIo(server, {});
  await new Promise(resolve => server.listen(0, resolve));
  const url = `http://localhost:${server.address().port}`;
  const clients = [];
  t.after(async () => {
    clients.forEach(c => c.close());
    io.close();
    metrics.stop();
  });

  const payload = {
    code: 'TEST1',
    players: [{ id: 'p1', name: 'Budi é', items: { shield: 2 } }, { id: 'p2', name: 'Sari', items: {} }],
    history: [{ id: 1, text: 'lempar dadu 6' }]
  };

  let serverSocket = null;
  io.on('connection', socket => {
    serverSocket = socket;
    socket.join('room1');
  });

  const client = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(client);
  await waitForEvent(client, 'connect');
  await new Promise(resolve => setTimeout(resolve, 50));
  // Klien menjawab ack dari server dengan nilai yang bergantung pada payload.
  client.on('ask', (received, ack) => ack({ echoed: received.code }));

  // Satu putaran: emit lewat io, lewat room, dan lewat socket, dengan dan tanpa pengukuran.
  const run = async () => {
    const got = waitForEvent(client, 'room:update');
    const roomGot = waitForEvent(client, 'room:notice');
    const returns = [];
    returns.push(io.to('room1').emit('room:update', payload));
    returns.push(io.emit('room:notice', { ok: true }));
    const acks = [];
    returns.push(serverSocket.emit('ask', payload, (...res) => acks.push(res)));
    const [[update], [notice]] = [await got, await roomGot];
    await new Promise(resolve => setTimeout(resolve, 100));
    return { update, notice, returns, acks };
  };

  metrics.stop();
  const plain = await run();

  metrics.reset();
  metrics.start();
  const metered = await run();
  const bytesBefore = metrics.snapshot().traffic;

  assert.deepEqual(metered.update, plain.update, 'payload yang diterima klien harus sama');
  assert.deepEqual(metered.notice, plain.notice);
  assert.deepEqual(metered.returns, plain.returns, 'return value emit harus sama');
  assert.deepEqual(metered.acks, plain.acks, 'ack harus diteruskan apa adanya');
  assert.deepEqual(metered.acks, [[{ echoed: 'TEST1' }]]);

  const roomBytes = Buffer.byteLength(JSON.stringify(payload));
  const byEvent = Object.fromEntries(bytesBefore.byEvent.map(e => [e.event, e]));
  assert.equal(byEvent['room:update'].bytes, roomBytes, 'satu emit room dihitung sekali, bukan per penerima');
  assert.equal(byEvent['room:update'].emits, 1);
  assert.equal(byEvent.ask.bytes, roomBytes);
  assert.equal(byEvent.ask.emits, 1, 'emit ke socket dihitung sekali');
  assert.equal(byEvent['room:notice'].bytes, Buffer.byteLength(JSON.stringify({ ok: true })));

  metrics.stop();
});

test('emit yang ditolak socket.io (nama reserved) tetap melempar dan tidak dihitung', async t => {
  metrics.reset();
  const server = http.createServer();
  const io = createIo(server, {});
  await new Promise(resolve => server.listen(0, resolve));
  t.after(() => {
    io.close();
    metrics.stop();
  });

  let serverSocket = null;
  io.on('connection', socket => {
    serverSocket = socket;
  });
  const client = ioClient(`http://localhost:${server.address().port}`, { forceNew: true, transports: ['websocket'] });
  t.after(() => client.close());
  await waitForEvent(client, 'connect');

  metrics.start();
  assert.throws(() => serverSocket.emit('disconnect', { a: 1 }), /reserved event name/);
  assert.equal(metrics.snapshot().traffic.totalEmits, 0);
  metrics.stop();
});

// ==========================================
// ENDPOINT ADMIN
// ==========================================
let url;
let server;
let shutdown;
let usersApi;

test.before(async () => {
  const index = require('../index');
  server = index.server;
  shutdown = index.shutdown;
  require('../bootstrap/state').initLocal();
  usersApi = () => require('../modules/users');
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  metrics.stop();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function apiGet(route, token = '') {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${url}${route}`, { headers });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function registerAccount(username) {
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username })
  });
  return res.json();
}

test('endpoint /api/admin/metrics menolak anonim dan pemain biasa, dan melayani admin', async () => {
  const anon = await apiGet('/api/admin/metrics');
  assert.equal(anon.status, 401);

  const player = await registerAccount('metrics_pemain');
  const denied = await apiGet('/api/admin/metrics', player.token);
  assert.equal(denied.status, 403);

  const admin = await registerAccount('metrics_admin');
  await usersApi().setUserRole(admin.user.id, 'admin');
  const ok = await apiGet('/api/admin/metrics', admin.token);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.success, true);
  assert.ok(Array.isArray(ok.data.history.entries));
  assert.equal(ok.data.history.capacity, 1440);
  assert.ok(Array.isArray(ok.data.traffic.byEvent));
  assert.equal(typeof ok.data.gauges['rooms.ludo'], 'number', 'penyedia room Ludo terdaftar dari index.js');
  assert.equal(typeof ok.data.gauges.connections, 'number');
  assert.ok(ok.data.memory.rssMb > 0);
});
