// Tes kontrak: jaring pengaman sebelum socket.js, routes.js, dan db.js dipecah (rencana Jalur A langkah 1).
// Angka diambil dari runtime (eventNames() socket, stack router Express, respons HTTP sungguhan), bukan
// dari regex di source. Snapshot di server/contract/ hanya memuat BENTUK (nama key dan tipe), bukan nilai.
//
// Memperbarui snapshot harus eksplisit, tidak ikut npm test (run-tests.cjs menyaring env):
//   UPDATE_CONTRACT=1 node --test server/test/contract.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const UPDATE = process.env.UPDATE_CONTRACT === '1';
const CONTRACT_DIR = path.join(__dirname, '..', 'contract');
const UPDATE_HINT = 'Bila perubahan ini disengaja: UPDATE_CONTRACT=1 node --test server/test/contract.test.js';

// Isolasi: data sementara, dan konfigurasi DB/CORS dari lingkungan pemanggil tidak ikut masuk.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-contract-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.REGISTER_RATE_LIMIT = '200';
delete process.env.CORS_ORIGIN;
delete process.env.DATABASE_URL;
for (const key of Object.keys(process.env)) if (key.startsWith('PG')) delete process.env[key];

// Socket.IO mengganti listener 'request' milik http server, jadi app Express diambil saat
// http.createServer dipanggil di index.js. Pembungkus langsung dipulihkan setelah require.
const realCreateServer = http.createServer;
let expressApp = null;
http.createServer = function (...args) {
  if (!expressApp && typeof args[0] === 'function') expressApp = args[0];
  return realCreateServer.apply(this, args);
};
const { io: ioClient } = require('socket.io-client');
const { server, io, shutdown } = require('../index');
const appConfig = require('../core/config');
// Fungsi pemilik data (pengganti fasad db.js); index.js sudah memuat state lokal.
const usersApi = () => require('../modules/users');
const authApi = () => require('../modules/auth');
const leaderboardApi = () => require('../modules/leaderboard');
const shopApi = () => require('../modules/shop');
const coreDb = require('../core/db');
http.createServer = realCreateServer;
const chatKeyFixture = require('../testing/chatKeyFixture');

const adminSpectator = require('../modules/admin/spectator');
const social = require('../modules/social/store');
const quizEngine = require('../modules/quiz/engine');
const chessEngine = require('../modules/chess/engine');
const snakesEngine = require('../modules/snakes/engine');
const echoRaceEngine = require('../modules/echo/raceEngine');
const lobby = require('../modules/ludo/lobby');

let url;
const clients = [];

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach(c => c.close());
  chessEngine.stopAllTimers();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ==========================================
// NORMALISASI BENTUK
// ==========================================
// - Primitif jadi tipenya ('string', 'number', 'boolean'). Nilai acak, tanggal, dan token tidak terbaca.
// - null jadi 'null' dan jadi wildcard: cocok dengan tipe apa pun di kedua sisi.
// - Array jadi { $array: bentuk elemen }, gabungan dari semua item. Array kosong jadi { $array: null}
//   (elemen belum diketahui), jadi kosong vs berisi tidak membuat flaky.
// - Objek yang semua key-nya id acak (socket id, user_..., qmatch_...) jadi { $map: bentuk nilai }.
//   Id acak selalu panjang, jadi key itu tidak bergantung pada isi acaknya (socket id kadang tanpa angka).
//   Objek kosong jadi { $map: null }.
// - Key yang hanya muncul di sebagian item array diberi '?' (opsional). Key wajib yang hilang,
//   key baru, dan tipe yang berubah tetap menggagalkan test.
const NULL = 'null';
const RANDOM_ID_KEY = /^[A-Za-z0-9_-]{16,}$/;

function isEmptyMap(x) {
  return x !== null && typeof x === 'object' && '$map' in x && x.$map === null;
}

function isObjectShape(x) {
  return x !== null && typeof x === 'object' && !('$array' in x);
}

function kindOf(x) {
  if (typeof x === 'string') return 'prim';
  if ('$array' in x) return 'array';
  if ('$map' in x) return 'map';
  return 'record';
}

function shapeOf(value) {
  if (value === null) return NULL;
  if (Array.isArray(value)) {
    return { $array: value.length ? value.map(shapeOf).reduce(mergeShape) : null };
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 0) return { $map: null };
    if (keys.every(k => RANDOM_ID_KEY.test(k))) {
      return { $map: keys.map(k => shapeOf(value[k])).reduce(mergeShape) };
    }
    const shape = {};
    for (const k of keys.sort()) shape[k] = shapeOf(value[k]);
    return shape;
  }
  return typeof value;
}

// Gabungkan dua bentuk (dari dua item atau dua kemunculan event) jadi bentuk yang cocok dengan keduanya.
function mergeShape(a, b) {
  if (a == null) return b;
  if (b == null) return a;
  if (a === NULL) return b;
  if (b === NULL) return a;
  if (isEmptyMap(a) && isObjectShape(b)) return b;
  if (isEmptyMap(b) && isObjectShape(a)) return a;
  if (typeof a === 'string' && typeof b === 'string') {
    return [...new Set(`${a}|${b}`.split('|'))].sort().join('|');
  }
  if (kindOf(a) !== kindOf(b)) {
    throw new Error(`bentuk campuran (${kindOf(a)} vs ${kindOf(b)}) di normalisasi; tambahkan penanganan`);
  }
  if (kindOf(a) === 'array') return { $array: mergeShape(a.$array, b.$array) };
  if (kindOf(a) === 'map') return { $map: mergeShape(a.$map, b.$map) };
  const fa = entriesOf(a);
  const fb = entriesOf(b);
  const out = {};
  for (const name of [...new Set([...fa.keys(), ...fb.keys()])].sort()) {
    const ea = fa.get(name);
    const eb = fb.get(name);
    const optional = !ea || !eb || ea.optional || eb.optional;
    out[optional ? `${name}?` : name] = mergeShape(ea?.shape, eb?.shape);
  }
  return out;
}

// Pecah key 'nama?' menjadi nama dan penanda opsional.
function entriesOf(record) {
  return new Map(Object.entries(record).map(([key, shape]) => [
    key.replace(/\?$/, ''),
    { optional: key.endsWith('?'), shape }
  ]));
}

function describeShape(shape) {
  if (typeof shape === 'string') return shape;
  return { array: 'array', map: 'objek ber-id', record: 'objek' }[kindOf(shape)];
}

// Bandingkan bentuk harapan (snapshot) dengan bentuk runtime. Hanya selisih yang masuk ke out.
// Penanda: '-' key wajib hilang, '+' key baru, '~' tipe berubah.
function diffShape(expected, actual, where, out) {
  if (expected == null || actual == null || expected === NULL || actual === NULL) return;
  const at = name => (where ? `${where}.${name}` : name);
  if (isEmptyMap(expected) && isObjectShape(actual)) return;
  let act = actual;
  if (isEmptyMap(act) && kindOf(expected) === 'record') act = {};
  if (isEmptyMap(act) && kindOf(expected) === 'map') return;
  const ek = kindOf(expected);
  const ak = kindOf(act);
  if (ek !== ak) {
    out.push(`~ ${where || '(root)'}: diharapkan ${describeShape(expected)}, didapat ${describeShape(act)}`);
    return;
  }
  if (ek === 'prim') {
    const allowed = new Set(expected.split('|'));
    if (act.split('|').some(t => !allowed.has(t))) {
      out.push(`~ ${where}: diharapkan ${expected}, didapat ${act}`);
    }
    return;
  }
  if (ek === 'array') return diffShape(expected.$array, act.$array, `${where}[]`, out);
  if (ek === 'map') return diffShape(expected.$map, act.$map, `${where}{}`, out);
  const fe = entriesOf(expected);
  const fa = entriesOf(act);
  for (const [name, field] of fe) {
    if (!fa.has(name)) {
      if (!field.optional) out.push(`- ${at(name)}  (hilang)`);
      continue;
    }
    diffShape(field.shape, fa.get(name).shape, at(name), out);
  }
  for (const name of fa.keys()) {
    if (!fe.has(name)) out.push(`+ ${at(name)}  (baru)`);
  }
}

// Bandingkan dua daftar berurutan. Selisih berupa baris yang ditambah, dihapus, atau pindah urutan.
function diffList(expected, actual, label) {
  const keyOf = item => (typeof item === 'string' ? item : JSON.stringify(item));
  const count = list => {
    const m = new Map();
    for (const item of list) m.set(keyOf(item), (m.get(keyOf(item)) || 0) + 1);
    return m;
  };
  const cExp = count(expected);
  const cAct = count(actual);
  const out = [];
  for (const [k, n] of cAct) for (let i = cExp.get(k) || 0; i < n; i++) out.push(`+ ${label}: ${k}`);
  for (const [k, n] of cExp) for (let i = cAct.get(k) || 0; i < n; i++) out.push(`- ${label}: ${k}`);
  if (out.length === 0) {
    const i = expected.findIndex((item, idx) => keyOf(item) !== keyOf(actual[idx]));
    if (i !== -1) {
      out.push(`> ${label}: urutan berubah di posisi ${i}: harapkan ${keyOf(expected[i])}, didapat ${keyOf(actual[i])}`);
    }
  }
  return out;
}

function sortedObject(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// ==========================================
// SNAPSHOT
// ==========================================
// Dengan UPDATE_CONTRACT=1 snapshot ditulis dari runtime. Tanpa itu, snapshot wajib ada dan harus cocok.
function checkSnapshot(file, actual, compare) {
  const fullPath = path.join(CONTRACT_DIR, file);
  const rel = path.relative(process.cwd(), fullPath);
  if (UPDATE) {
    fs.mkdirSync(CONTRACT_DIR, { recursive: true });
    fs.writeFileSync(fullPath, `${JSON.stringify(actual, null, 2)}\n`);
    return;
  }
  assert.ok(
    fs.existsSync(fullPath),
    `Snapshot ${rel} belum ada. Buat dengan: UPDATE_CONTRACT=1 node --test server/test/contract.test.js`
  );
  const expected = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const lines = compare(expected, actual);
  assert.deepEqual(lines, [], `${rel} berbeda dari runtime (hanya selisih):\n${lines.join('\n')}\n${UPDATE_HINT}`);
}

// ==========================================
// KLIEN SOCKET
// ==========================================
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function connect() {
  return new Promise(resolve => {
    const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
    clients.push(c);
    c.recv = [];
    c.onAny((event, payload) => c.recv.push([event, payload]));
    c.on('connect', () => resolve(c));
  });
}

function waitFor(c, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout menunggu event ${event}`)), timeout);
    c.once(event, payload => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function callAck(c, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout menunggu ack ${event}`)), 5000);
    c.emit(event, payload, res => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

let userCounter = 0;
async function registerUser(prefix) {
  userCounter += 1;
  const username = `${prefix}_${userCounter}`;
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email: `${username}@playgo.test`, password: 'Rahasia#123', name: username })
  });
  return res.json();
}

// ==========================================
// TES 1: DAFTAR EVENT SOCKET
// ==========================================
test('daftar event yang didaftarkan server pada satu koneksi sesuai snapshot', async () => {
  const c = await connect();
  const serverSocket = io.sockets.sockets.get(c.id);
  assert.ok(serverSocket, 'socket server untuk koneksi ini tidak ditemukan');

  // Socket.IO memasang listener 'error' bawaan (noop) di setiap socket. Itu bukan event aplikasi.
  const builtinOnly = serverSocket.listeners('error').every(fn => fn.name === 'noop');
  const names = [...new Set(serverSocket.eventNames().map(String))]
    .filter(name => !(name === 'error' && builtinOnly))
    .sort();

  checkSnapshot('socket-events.json', names, (expected, actual) => diffList(expected, actual, 'event'));
});

// ==========================================
// TES 2: DAFTAR ROUTE HTTP
// ==========================================
function joinPath(base, part) {
  const joined = `${base}${part}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') || '/' : joined;
}

// Path mount Express 4 disimpan sebagai regex. Dikonversi balik hanya untuk pola sederhana (/api, /assets).
function mountPath(layer) {
  if (layer.regexp.fast_slash) return '/';
  const source = layer.regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/');
  return source || '/';
}

// Telusuri stack router secara rekursif, mengikuti urutan pendaftaran.
function describeStack(stack, prefix, out) {
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods)
        .filter(method => layer.route.methods[method])
        .map(method => (method === '_all' ? 'ALL' : method.toUpperCase()));
      const routePath = layer.route.path;
      out.push({
        kind: 'route',
        method: methods.join(','),
        path: Array.isArray(routePath) ? routePath.map(p => joinPath(prefix, p)) : joinPath(prefix, routePath),
        handlers: layer.route.stack.map(handler => handler.name)
      });
    } else if (layer.handle && layer.handle.stack) {
      const mount = joinPath(prefix, mountPath(layer));
      out.push({ kind: 'router', path: mount });
      describeStack(layer.handle.stack, mount, out);
    } else {
      out.push({ kind: 'middleware', path: joinPath(prefix, mountPath(layer)), handler: layer.name });
    }
  }
  return out;
}

test('daftar route HTTP dan middleware sesuai snapshot, dengan urutan pendaftaran', () => {
  assert.ok(expressApp && expressApp._router, 'app Express tidak tertangkap saat index.js dimuat');
  const entries = describeStack(expressApp._router.stack, '', []);
  const asText = entries.map(entry => JSON.stringify(entry));
  checkSnapshot('http-routes.json', entries, expected => {
    const expectedText = expected.map(entry => JSON.stringify(entry));
    return diffList(expectedText, asText, 'route');
  });
});

// ==========================================
// TES 3: BENTUK PAYLOAD SOCKET UNTUK ALUR UTAMA
// ==========================================
// Dadu, pemilihan soal, dan kode room memakai angka acak. Bila dibiarkan, cabang seperti
// "ladder_triggered" atau jawaban benar/salah memunculkan nama event yang berbeda antar-run.
// Karena itu selama satu alur angka acak diganti generator bersemai tetap, lalu dipulihkan.
// Ini hanya di proses tes; kode produksi tidak berubah.
const FLOW_SEED = 20261211;

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Mengembalikan fungsi pemulih. Pemanggilan dengan callback dibiarkan ke implementasi asli.
function seedRandom(seed) {
  const nextFloat = seededRandom(seed);
  const originalRandom = Math.random;
  const originalRandomInt = crypto.randomInt;
  Math.random = nextFloat;
  crypto.randomInt = (min, max) => {
    if (typeof min === 'function' || typeof max === 'function') return originalRandomInt(min, max);
    const [low, high] = max === undefined ? [0, min] : [min, max];
    return low + Math.floor(nextFloat() * (high - low));
  };
  return () => {
    Math.random = originalRandom;
    crypto.randomInt = originalRandomInt;
  };
}

// Tiap alur menjalankan satu aksi nyata. Semua event yang diterima semua klien dan ack yang dicatat
// digabung menjadi bentuk. Ack dari aksi yang gagal di salah satu pemain tidak ikut dicatat.
async function runFlow(steps) {
  const restoreRandom = seedRandom(FLOW_SEED);
  try {
    return await runFlowSteps(steps);
  } finally {
    restoreRandom();
  }
}

async function runFlowSteps(steps) {
  const flowClients = [];
  const acks = {};
  const record = (event, res) => {
    acks[event] = mergeShape(acks[event], shapeOf(res));
  };
  const newClient = async () => {
    const c = await connect();
    flowClients.push(c);
    return c;
  };
  const ackOf = async (c, event, payload) => {
    const res = await callAck(c, event, payload);
    record(event, res);
    return res;
  };
  await steps({ newClient, ackOf, record });
  await wait(300);

  const events = {};
  for (const c of flowClients) {
    for (const [event, payload] of c.recv) {
      try {
        events[event] = mergeShape(events[event], shapeOf(payload));
      } catch (err) {
        throw new Error(`event ${event}: ${err.message}`);
      }
    }
  }
  flowClients.forEach(c => c.close());
  return { events: sortedObject(events), acks: sortedObject(acks) };
}

const FLOWS = {
  ludo: async ({ newClient }) => {
    const host = await registerUser('ludo_host');
    const guest = await registerUser('ludo_guest');
    const hostC = await newClient();
    const guestC = await newClient();
    const joined = waitFor(hostC, 'room:joined');
    hostC.emit('room:create', { token: host.token });
    const { code } = await joined;
    const guestJoined = waitFor(guestC, 'room:joined');
    guestC.emit('room:join', { code, token: guest.token });
    await guestJoined;
    const started = waitFor(hostC, 'room:update');
    hostC.emit('game:start');
    await started;
    // Satu aksi: lempar dadu. Server mengabaikan permintaan dari pemain yang tidak sedang giliran.
    hostC.emit('game:roll');
    guestC.emit('game:roll');
  },

  chess: async ({ newClient, ackOf }) => {
    const white = await registerUser('chess_w');
    const black = await registerUser('chess_b');
    const whiteC = await newClient();
    const blackC = await newClient();
    const created = await ackOf(whiteC, 'chess:room:create', { token: white.token, timeControl: '5+0', preferredSide: 'w' });
    assert.equal(created.ok, true, 'chess:room:create harus berhasil');
    const joined = await ackOf(blackC, 'chess:room:join', { code: created.roomCode, token: black.token });
    assert.equal(joined.ok, true, 'chess:room:join harus berhasil');
    await ackOf(whiteC, 'chess:player:ready', { code: created.roomCode, token: white.token, ready: true });
    const started = await ackOf(blackC, 'chess:player:ready', { code: created.roomCode, token: black.token, ready: true });
    assert.equal(started.ok, true, 'chess:player:ready harus memulai pertandingan');
    const move = await ackOf(whiteC, 'chess:move', {
      code: created.roomCode,
      matchId: started.room.match.id,
      token: white.token,
      from: 'f2',
      to: 'f3',
      moveVersion: 0
    });
    assert.equal(move.ok, true, 'chess:move harus berhasil');
  },

  quiz: async ({ newClient, ackOf }) => {
    const host = await registerUser('quiz_host');
    const guest = await registerUser('quiz_guest');
    const hostC = await newClient();
    const guestC = await newClient();
    const created = await ackOf(hostC, 'quiz:room:create', { token: host.token, monsterId: 'emberon' });
    assert.equal(created.ok, true, 'quiz:room:create harus berhasil');
    const joined = await ackOf(guestC, 'quiz:room:join', { token: guest.token, code: created.code, monsterId: 'aquaris' });
    assert.equal(joined.ok, true, 'quiz:room:join harus berhasil');
    await ackOf(hostC, 'quiz:player:ready', { token: host.token, code: created.code, ready: true });
    await ackOf(guestC, 'quiz:player:ready', { token: guest.token, code: created.code, ready: true });
    // Pertanyaan pertama muncul setelah hitung mundur, jadi tunggu event-nya.
    const question = await waitFor(hostC, 'question.started', 10000);
    const answer = await ackOf(hostC, 'quiz:answer:submit', {
      token: host.token,
      code: created.code,
      roundNo: question.roundNo,
      selectedIndex: 0
    });
    assert.equal(answer.ok, true, 'quiz:answer:submit harus berhasil');
  },

  snakes: async ({ newClient, ackOf, record }) => {
    const host = await registerUser('snakes_host');
    const guest = await registerUser('snakes_guest');
    const hostC = await newClient();
    const guestC = await newClient();
    const created = await ackOf(hostC, 'snakes:room:create', { token: host.token });
    assert.equal(created.ok, true, 'snakes:room:create harus berhasil');
    const { roomCode } = created;
    const joined = await ackOf(guestC, 'snakes:room:join', { token: guest.token, roomCode });
    assert.equal(joined.ok, true, 'snakes:room:join harus berhasil');
    const started = await ackOf(hostC, 'snakes:room:start', { token: host.token, roomCode });
    assert.equal(started.ok, true, 'snakes:room:start harus berhasil');
    await wait(200);
    // Satu aksi: lempar dadu. Hanya pemain yang sedang giliran yang berhasil, jadi ack yang dicatat
    // selalu dari pemain itu. Dadu dikunci ke 2 (petak 0 -> 2, bukan tangga atau ular) supaya event yang
    // muncul selalu sama; dadu acak 4 memicu tangga di petak 4 dan membuat snapshot berbeda (flaky).
    snakesEngine.setTestDiceSequence([2]);
    let roll;
    try {
      const hostRoll = await callAck(hostC, 'snakes:roll', { token: host.token, roomCode });
      roll = hostRoll.ok ? hostRoll : await callAck(guestC, 'snakes:roll', { token: guest.token, roomCode });
    } finally {
      snakesEngine.setTestDiceSequence([]);
    }
    assert.equal(roll.ok, true, 'salah satu pemain harus bisa melempar dadu saat gilirannya');
    record('snakes:roll', roll);
  }
};

test('bentuk payload event dan ack untuk alur utama Ludo, catur, quiz, dan Ular Tangga sesuai snapshot', async () => {
  const actual = {};
  for (const [name, steps] of Object.entries(FLOWS)) {
    actual[name] = await runFlow(steps);
  }
  checkSnapshot('socket-payloads.json', actual, expected => {
    const out = [];
    for (const name of Object.keys(FLOWS)) {
      if (!(name in expected)) {
        out.push(`+ ${name}  (alur baru, belum ada di snapshot)`);
        continue;
      }
      diffShape(expected[name], actual[name], name, out);
    }
    for (const name of Object.keys(expected)) {
      if (!(name in FLOWS)) out.push(`- ${name}  (alur hilang dari tes)`);
    }
    return out;
  });
});

// ==========================================
// TES 4: BENTUK RESPONS HTTP UTAMA
// ==========================================
test('bentuk respons HTTP utama (register, login, profil, leaderboard, shop, health) sesuai snapshot', async () => {
  const call = async (label, path, init) => {
    const res = await fetch(`${url}${path}`, init);
    assert.equal(res.status, 200, `${label} harus 200`);
    return res.json();
  };
  const jsonPost = payload => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const username = 'http_contract';
  const password = 'Rahasia#123';

  const register = await call('POST /api/auth/register', '/api/auth/register', jsonPost({
    username, email: `${username}@playgo.test`, password, name: 'Kontrak'
  }));
  const login = await call('POST /api/auth/login', '/api/auth/login', jsonPost({ username, password }));
  const me = await call('GET /api/auth/me', '/api/auth/me', { headers: { Authorization: `Bearer ${login.token}` } });
  const leaderboard = await call('GET /api/leaderboard', '/api/leaderboard');
  const shop = await call('GET /api/shop/items', '/api/shop/items');
  const health = await call('GET /health', '/health');

  const actual = sortedObject({
    'POST /api/auth/register': shapeOf(register),
    'POST /api/auth/login': shapeOf(login),
    'GET /api/auth/me': shapeOf(me),
    'GET /api/leaderboard': shapeOf(leaderboard),
    'GET /api/shop/items': shapeOf(shop),
    'GET /health': shapeOf(health)
  });
  checkSnapshot('http-payloads.json', actual, expected => {
    const out = [];
    for (const key of Object.keys(actual)) diffShape(expected[key], actual[key], key, out);
    for (const key of Object.keys(expected)) {
      if (!(key in actual)) out.push(`- ${key}  (respons hilang dari tes)`);
    }
    return out;
  });
});

// ==========================================
// TES 5: URUTAN PENANGANAN DISCONNECT
// ==========================================
// socket.js memanggil fungsi-fungsi ini lewat objek modulnya, jadi pembungkus di properti ikut terpanggil.
// Setiap pembungkus dipulihkan di finally, termasuk bila test gagal.
test('urutan penanganan disconnect sesuai snapshot', async () => {
  const targets = [
    ['adminSpectator.handleWatchLeave', adminSpectator, 'handleWatchLeave'],
    ['social.detachSocket', social, 'detachSocket'],
    ['quiz.handleDisconnect', quizEngine, 'handleDisconnect'],
    ['chess.handleDisconnect', chessEngine, 'handleDisconnect'],
    ['snakes.handleDisconnect', snakesEngine, 'handleDisconnect'],
    ['echoRace.handleDisconnect', echoRaceEngine, 'handleDisconnect'],
    ['lobby.handleDeparture', lobby, 'handleDeparture']
  ];
  const calls = [];
  const restore = [];
  let clientId = null;
  try {
    for (const [label, mod, fn] of targets) {
      const original = mod[fn];
      restore.push([mod, fn, original]);
      mod[fn] = function (...args) {
        if (args[0] && args[0].id === clientId) calls.push(label);
        return original.apply(this, args);
      };
    }
    const c = await connect();
    clientId = c.id;
    // Pemain berada di dalam room Ludo, supaya lobby.handleDeparture ikut terpanggil.
    const joined = waitFor(c, 'room:joined');
    c.emit('room:create', { name: 'Kontrak' });
    await joined;
    const serverSocket = io.sockets.sockets.get(clientId);
    assert.ok(serverSocket, 'socket server untuk koneksi ini tidak ditemukan');
    const done = new Promise(resolve => serverSocket.on('disconnect', resolve));
    c.disconnect();
    // Listener kita dipasang setelah listener socket.js, jadi resolve di sini berarti semua handler sudah jalan.
    await Promise.race([
      done,
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('disconnect tidak sampai ke server dalam 5 detik')), 5000).unref();
      })
    ]);
  } finally {
    for (const [mod, fn, original] of restore) mod[fn] = original;
  }

  checkSnapshot('disconnect-order.json', calls, (expected, actual) => diffList(expected, actual, 'handler'));
});

// ==========================================
// TES 6: PEMBANDING KONTRAK
// ==========================================
// Memastikan pembanding bentuk benar: key wajib hilang dan tipe berubah harus gagal,
// sedangkan null dan objek/array kosong tidak boleh membuat gagal.
test('pembanding kontrak menangkap key hilang dan tipe berubah, tetapi memaafkan null dan kosong', () => {
  const diff = (expected, actual) => {
    const out = [];
    diffShape(expected, actual, '', out);
    return out;
  };
  const idKey = 'user_91b52331-20da-4fa8-b564-10a79042ab8f';
  const base = shapeOf({ a: 1, b: 'x', c: null, d: [{ id: 's', n: 1 }], e: [], f: {}, g: { [idKey]: { x: true } } });

  assert.deepEqual(
    diff(base, shapeOf({ a: 2, b: 'y', c: 'z', d: [{ id: 't', n: 3 }], e: [{ id: 'q' }], f: { Kx9dQ2pL7rT4vZ1wB: { x: false } }, g: {} })),
    []
  );
  assert.deepEqual(
    diff(base, shapeOf({ a: 1, b: 'x', c: null, d: [{ n: 1 }], e: [], f: {}, g: {} })),
    ['- d[].id  (hilang)']
  );
  assert.deepEqual(
    diff(base, shapeOf({ a: '1', b: 'x', c: null, d: [{ id: 's', n: 1 }], e: [], f: {}, g: {} })),
    ['~ a: diharapkan number, didapat string']
  );
  assert.deepEqual(
    diff(base, shapeOf({ a: 1, b: 'x', c: null, d: [{ id: 's', n: 1 }], e: [], f: {}, g: {}, baru: 1 })),
    ['+ baru  (baru)']
  );
});

// ==========================================
// TES 7: MODE FALLBACK LOKAL (jakludo-state.json)
// ==========================================
// Tanpa PostgreSQL, db.js menyimpan state ke jakludo-state.json. Bentuk file dan hasil baca setelah
// proses dimuat ulang harus tetap. Bentuk file dikunci di snapshot local-state.json.
test('mode fallback lokal: bentuk jakludo-state.json dan hasil baca setelah restart sesuai snapshot', async () => {
  const reg = await authApi().registerUser({
    username: 'local_snap',
    email: 'local_snap@playgo.test',
    password: 'Rahasia#123',
    name: 'Lokal',
    requireEmailVerification: false
  });
  assert.equal(reg.error, undefined, 'registrasi lokal harus berhasil');
  const userId = reg.user.id;
  await leaderboardApi().awardUserPoints(userId, 25);
  await shopApi().setUserItemQuantities(userId, { blackholeShield: 2 });
  await coreDb.flush();

  const dump = JSON.parse(fs.readFileSync(path.join(dataDir, 'jakludo-state.json'), 'utf8'));
  checkSnapshot('local-state.json', shapeOf(dump), (expected, actual) => {
    const out = [];
    diffShape(expected, actual, '', out);
    return out;
  });

  // Baca yang sama di proses baru: file dimuat ulang saat modul db.js dimuat.
  const readBack = () => {
    const user = usersApi().findUserById(userId);
    return {
      username: user.username,
      email: user.email,
      points: leaderboardApi().getLeaderboard().find(e => e.userId === userId).points,
      items: shopApi().getUserItems(userId),
      tokenValid: Boolean(authApi().getUserByToken(reg.token))
    };
  };
  const before = readBack();
  const script = `const bootstrap = require(${JSON.stringify(path.join(__dirname, '..', 'bootstrap', 'state.js'))});
    bootstrap.initLocal();
    const users = require(${JSON.stringify(path.join(__dirname, '..', 'modules', 'users'))});
    const auth = require(${JSON.stringify(path.join(__dirname, '..', 'modules', 'auth'))});
    const leaderboard = require(${JSON.stringify(path.join(__dirname, '..', 'modules', 'leaderboard'))});
    const shop = require(${JSON.stringify(path.join(__dirname, '..', 'modules', 'shop'))});
    const id = ${JSON.stringify(userId)};
    const token = ${JSON.stringify(reg.token)};
    const user = users.findUserById(id);
    console.log('@@' + JSON.stringify({
      username: user.username,
      email: user.email,
      points: leaderboard.getLeaderboard().find(e => e.userId === id).points,
      items: shop.getUserItems(id),
      tokenValid: Boolean(auth.getUserByToken(token))
    }));`;
  const child = spawnSync(process.execPath, ['-e', script], { env: process.env, encoding: 'utf8' });
  assert.equal(child.status, 0, `proses baru gagal: ${child.stderr}`);
  const line = child.stdout.split('\n').find(l => l.startsWith('@@'));
  assert.deepEqual(JSON.parse(line.slice(2)), before, 'hasil baca setelah restart harus sama');
});

// ==========================================
// TES 8: BENTUK RESPONS HTTP LAIN
// ==========================================
// Mencakup top-up (simulasi), toko, ekonomi, sosial, referral, weekly rewards, echo, dan admin utama.
// Kredensial pembayaran dan email dihapus selama tes ini agar tidak ada panggilan layanan sungguhan.
const EXTERNAL_SERVICE_ENV = [
  'MIDTRANS_SERVER_KEY', 'MIDTRANS_CLIENT_KEY', 'MIDTRANS_MERCHANT_ID', 'MIDTRANS_IS_PRODUCTION',
  'DOKU_API_KEY', 'DOKU_CLIENT_ID', 'DOKU_SECRET_KEY', 'DOKU_MERCHANT_CODE',
  'DUITKU_API_KEY', 'DUITKU_MERCHANT_CODE', 'PAYMENT_GATEWAY',
  'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_DRIVER', 'ALLOW_REAL_EMAIL_IN_TEST'
];

test('bentuk respons HTTP top-up, toko, ekonomi, sosial, referral, weekly rewards, echo, dan admin sesuai snapshot', async () => {
  const saved = {};
  for (const key of EXTERNAL_SERVICE_ENV) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  appConfig.reload();
  try {
      const call = async (label, method, urlPath, token, body) => {
      const init = { method, headers: {} };
      if (token) init.headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      const res = await fetch(`${url}${urlPath}`, init);
      const json = await res.json();
      assert.equal(res.status, 200, `${label} harus 200, didapat ${res.status}: ${JSON.stringify(json)}`);
      return json;
    };

    const player = await registerUser('ext_player');
    const friend = await registerUser('ext_friend');
    const admin = await registerUser('ext_admin');
    await usersApi().setUserRole(admin.user.id, 'admin');
    const pt = player.token;
    const actual = {};
    const record = (label, json) => {
      actual[label] = shapeOf(json);
    };

    // Top-up (simulasi karena NODE_ENV=test dan tanpa kredensial gateway)
    record('GET /api/topup/config', await call('config', 'GET', '/api/topup/config'));
    const created = await call('POST /api/topup/create', 'POST', '/api/topup/create', pt, {
      packageId: 'diamond_50',
      paymentMethod: 'snap'
    });
    record('POST /api/topup/create', created);
    record('GET /api/topup/history', await call('history', 'GET', '/api/topup/history', pt));
    record(
      'POST /api/topup/verify',
      await call('verify', 'POST', '/api/topup/verify', pt, { orderId: created.orderId })
    );
    record(
      'POST /api/topup/simulate',
      await call('simulate', 'POST', '/api/topup/simulate', pt, { orderId: created.orderId })
    );

    // Toko
    record('POST /api/shop/buy', await call('shop/buy', 'POST', '/api/shop/buy', pt, { itemId: 'blackholeShield' }));

    // Ekonomi: konversi Coins ke Diamonds (arah Diamonds ke Coins ditutup, jadi tidak diuji di sini)
    leaderboardApi().setUserPoints(player.user.id, 5000);
    record('GET /api/economy/wallet', await call('wallet', 'GET', '/api/economy/wallet', pt));
    record('GET /api/economy/skins', await call('skins', 'GET', '/api/economy/skins', pt));
    record('GET /api/economy/skins/inventory', await call('inventory', 'GET', '/api/economy/skins/inventory', pt));
    record(
      'POST /api/economy/convert',
      await call('convert', 'POST', '/api/economy/convert', pt, { diamonds: 10, direction: 'coins_to_diamonds' })
    );
    record('GET /api/economy/transactions', await call('transactions', 'GET', '/api/economy/transactions', pt));

    // Sosial: pertemanan, pesan langsung, dan grup
    record(
      'POST /api/friends/request',
      await call('friend request', 'POST', '/api/friends/request', pt, { username: friend.user.username })
    );
    record(
      'POST /api/friends/:userId/accept',
      await call('accept', 'POST', `/api/friends/${player.user.id}/accept`, friend.token)
    );
    record('GET /api/friends', await call('friends', 'GET', '/api/friends', pt));
    // Pesan DM wajib terenkripsi (tahap 1 E2EE): body membawa ciphertext dan versi kunci
    const dmBody = await chatKeyFixture.encryptedDmText(route => call('dm key', 'GET', route, pt), friend.user.id);
    record('POST /api/friends/:userId/messages', await call('dm send', 'POST', `/api/friends/${friend.user.id}/messages`, pt, dmBody.body));
    record(
      'GET /api/friends/:userId/messages',
      await call('dm list', 'GET', `/api/friends/${friend.user.id}/messages`, pt)
    );
    record('POST /api/groups', await call('group create', 'POST', '/api/groups', pt, { name: 'Klub Kontrak' }));
    record('GET /api/groups', await call('groups', 'GET', '/api/groups', pt));

    // Referral dan weekly rewards
    record('GET /api/referral/info', await call('referral info', 'GET', '/api/referral/info', pt));
    record('GET /api/weekly-rewards/status', await call('weekly', 'GET', '/api/weekly-rewards/status', pt));

    // Echo: state utama pemain
    record('GET /api/echo/profile', await call('echo profile', 'GET', '/api/echo/profile', pt));
    record(
      'POST /api/echo/onboarding',
      await call('echo onboarding', 'POST', '/api/echo/onboarding', pt, { speciesId: 'lumi', companionName: 'Echo' })
    );
    record('GET /api/echo/companion', await call('echo companion', 'GET', '/api/echo/companion', pt));

    // Admin utama
    const at = admin.token;
    record('GET /api/admin/overview', await call('admin overview', 'GET', '/api/admin/overview', at));
    record('GET /api/admin/users', await call('admin users', 'GET', '/api/admin/users', at));
    record('GET /api/admin/rooms', await call('admin rooms', 'GET', '/api/admin/rooms', at));
    record('GET /api/admin/finance/summary', await call('admin finance', 'GET', '/api/admin/finance/summary', at));

    checkSnapshot('http-payloads-extra.json', sortedObject(actual), (expected, current) => {
      const out = [];
      for (const key of Object.keys(current)) diffShape(expected[key], current[key], key, out);
      for (const key of Object.keys(expected)) {
        if (!(key in current)) out.push(`- ${key}  (respons hilang dari tes)`);
      }
      return out;
    });
  } finally {
    for (const key of EXTERNAL_SERVICE_ENV) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    appConfig.reload();
  }
});
