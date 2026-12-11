// Restart server sungguhan untuk room Ular Tangga. Setiap "server" adalah proses anak yang menjalankan jalur start
// yang sama dengan produksi: bootstrap (PostgreSQL bila ada), pemulihan room sebelum listen, lalu listen.
// Dua mode:
// - lokal (tanpa PostgreSQL): state dan snapshot di JAKLUDO_DATA_DIR sementara.
// - PostgreSQL: hanya jalan bila JAKLUDO_TEST_DATABASE_URL diisi, yaitu lewat `npm run test:pg`.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Client: PgClient } = require('pg');
const { io: ioClient } = require('socket.io-client');

const SERVER_ROOT = path.join(__dirname, '..', '..');
const PG_URL = process.env.JAKLUDO_TEST_DATABASE_URL || '';
const TURN_TIMEOUT_SECONDS_AFTER_RESTART = 3;

// Proses anak: bootstrap dulu (sama seperti index.js saat start), lalu index memulihkan room, lalu listen
const CHILD_SCRIPT = `
  const path = require('path');
  const root = process.env.JAKLUDO_TEST_SERVER_ROOT;
  const bootstrap = require(path.join(root, 'bootstrap/state'));
  bootstrap.init().then(() => {
    const { server } = require(path.join(root, 'index'));
    server.listen(0, '127.0.0.1', () => console.log('LISTENING ' + server.address().port));
  }).catch(err => {
    console.error(err);
    process.exit(1);
  });
`;

function startServer(dataDir, extraEnv = {}) {
  const env = Object.fromEntries(
    ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP']
      .filter(key => process.env[key] !== undefined)
      .map(key => [key, process.env[key]])
  );
  Object.assign(env, {
    NODE_ENV: 'test',
    JAKLUDO_DATA_DIR: dataDir,
    JAKLUDO_TEST_SERVER_ROOT: SERVER_ROOT,
    ...extraEnv
  });

  const child = spawn(process.execPath, ['-e', CHILD_SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server anak belum siap: ${output}`)), 30000);
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/LISTENING (\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve({
          url: `http://127.0.0.1:${match[1]}`,
          // SIGTERM memicu jalur shutdown produksi: snapshot di-flush sebelum proses berhenti
          stop: () => new Promise(done => {
            if (child.exitCode !== null) return done();
            child.once('exit', done);
            child.kill('SIGTERM');
          })
        });
      }
    });
    child.stderr.on('data', chunk => {
      output += chunk;
    });
    child.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`server anak keluar sebelum siap (kode ${code}): ${output}`));
    });
  });
}

function connect(url) {
  const client = ioClient(url, { forceNew: true, transports: ['websocket'] });
  return new Promise(resolve => client.on('connect', () => resolve(client))).then(() => client);
}

function emitAck(client, event, payload) {
  return new Promise(resolve => client.emit(event, payload, res => resolve(res)));
}

function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() > deadline) return reject(new Error(`timeout: ${label}`));
      setTimeout(tick, 50);
    };
    tick();
  });
}

let userCounter = 0;
async function registerUser(url, prefix) {
  userCounter += 1;
  const username = `${prefix}${userCounter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Password#123',
      name: `RestartPlayer ${userCounter}`
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200, `registrasi gagal: ${JSON.stringify(body)}`);
  return body;
}

function summarize(room) {
  return {
    status: room.status,
    turnNumber: room.turnNumber,
    currentTurnUserId: room.currentTurnUserId,
    players: room.players.map(p => ({ id: p.id, userId: p.user_id, position: p.position })),
    moveCount: room.moveLog?.length ?? 0
  };
}

// Skenario lengkap: main beberapa giliran, server berhenti, server baru pulih, pemain tersambung ulang,
// permainan lanjut dari posisi yang sama, dan giliran berikutnya berjalan otomatis lewat timer yang dipasang ulang.
async function runRestartScenario({ dataDir, pgUrl }) {
  const first = await startServer(dataDir, pgUrl ? { DATABASE_URL: pgUrl } : {});
  const clients = [];
  const track = c => {
    clients.push(c);
    return c;
  };

  let second = null;
  try {
    const host = await registerUser(first.url, 'rsthost');
    const guest = await registerUser(first.url, 'rstguest');
    const accounts = { [host.user.id]: host, [guest.user.id]: guest };
    const hostC = track(await connect(first.url));
    const guestC = track(await connect(first.url));

    const created = await emitAck(hostC, 'snakes:room:create', { token: host.token });
    assert.equal(created.ok, true, created.error);
    const roomCode = created.roomCode;

    const joined = await emitAck(guestC, 'snakes:room:join', { token: guest.token, roomCode });
    assert.equal(joined.ok, true, joined.error);
    const started = await emitAck(hostC, 'snakes:room:start', { token: host.token, roomCode });
    assert.equal(started.ok, true, started.error);

    // Giliran pertama diacak server, jadi state awal diambil dari jalur join (tidak mengubah apa pun)
    const initial = await emitAck(hostC, 'snakes:room:join', { token: host.token, roomCode });
    assert.equal(initial.ok, true, initial.error);

    // Beberapa giliran sebelum server berhenti
    let latest = initial.room;
    for (let i = 0; i < 4; i++) {
      const actor = accounts[latest.currentTurnUserId];
      const socket = actor === host ? hostC : guestC;
      const rolled = await emitAck(socket, 'snakes:roll', { token: actor.token, roomCode });
      assert.equal(rolled.ok, true, rolled.error);
      latest = rolled.room;
    }
    const before = summarize(latest);
    assert.equal(before.turnNumber, 5);
    clients.splice(0).forEach(c => c.close());

    // Berhenti seperti deploy/listrik padam: shutdown memflush snapshot
    await first.stop();

    if (pgUrl) {
      const db = new PgClient({ connectionString: pgUrl });
      await db.connect();
      try {
        const row = await db.query('SELECT game FROM rooms WHERE code = $1', [roomCode]);
        assert.equal(row.rows[0]?.game, 'snakes', 'snapshot tersimpan di PostgreSQL dengan game snakes');
        const mig = await db.query('SELECT version FROM schema_migrations WHERE version = 39');
        assert.equal(mig.rows.length, 1, 'migrasi 039 tercatat');

        // Migrasi 039 idempotent, dan baris snapshot format lama (tanpa game) dibaca sebagai ludo
        const migrationSql = fs.readFileSync(path.join(SERVER_ROOT, 'core', 'db', 'migrations', '039_room_snapshot_game.sql'), 'utf8');
        await db.query(migrationSql);
        await db.query(`INSERT INTO rooms (code, state, updated_at) VALUES ('LEGAC', '{}'::jsonb, $1)`, [Date.now()]);
        const legacy = await db.query(`SELECT game FROM rooms WHERE code = 'LEGAC'`);
        assert.equal(legacy.rows[0].game, 'ludo', 'baris tanpa kolom game dianggap ludo');
        await db.query(`DELETE FROM rooms WHERE code = 'LEGAC'`);
      } finally {
        await db.end();
      }
    }

    // Server baru: giliran dibuat pendek agar timer yang dipasang ulang bisa dibuktikan berjalan
    second = await startServer(dataDir, {
      SNAKES_TURN_TIMEOUT: String(TURN_TIMEOUT_SECONDS_AFTER_RESTART),
      ...(pgUrl ? { DATABASE_URL: pgUrl } : {})
    });

    const hostBack = track(await connect(second.url));
    const guestBack = track(await connect(second.url));

    const hostJoin = await emitAck(hostBack, 'snakes:room:join', { token: host.token, roomCode });
    assert.equal(hostJoin.ok, true, hostJoin.error);
    assert.equal(hostJoin.reconnected, true, 'host kembali ke kursinya lewat jalur reconnect');
    const guestJoin = await emitAck(guestBack, 'snakes:room:join', { token: guest.token, roomCode });
    assert.equal(guestJoin.reconnected, true, 'tamu kembali ke kursinya lewat jalur reconnect');

    // Permainan lanjut dari titik yang sama (posisi, giliran, jumlah langkah)
    const resumed = summarize(guestJoin.room);
    assert.equal(resumed.status, 'playing');
    assert.equal(resumed.turnNumber, before.turnNumber, 'nomor giliran tidak berubah setelah restart');
    assert.equal(resumed.currentTurnUserId, before.currentTurnUserId);
    assert.deepEqual(
      resumed.players.map(p => [p.id, p.position]),
      before.players.map(p => [p.id, p.position]),
      'posisi bidak tidak berubah setelah restart'
    );
    assert.equal(resumed.moveCount, before.moveCount);

    // Timer giliran terpasang ulang: tanpa aksi pemain, nomor giliran harus naik sendiri
    let seenTurn = resumed.turnNumber;
    hostBack.on('snakes:room:state', state => {
      if (state && state.roomCode === roomCode) seenTurn = Math.max(seenTurn, state.turnNumber);
    });
    await waitFor(() => seenTurn > before.turnNumber, 10000, 'giliran otomatis setelah restart');
    assert.ok(seenTurn > before.turnNumber, 'giliran berikutnya berjalan setelah restart');

    return { roomCode, before, resumed, finalTurn: seenTurn };
  } finally {
    clients.forEach(c => c.close());
    if (second) await second.stop();
    if (first) await first.stop().catch(() => {});
  }
}

const LOCAL_TIMEOUT_MS = 90000;

test('restart server lokal: room Ular Tangga yang sedang main lanjut dari posisi yang sama, giliran dan timer berjalan lagi', { timeout: LOCAL_TIMEOUT_MS }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-snakes-restart-'));
  try {
    const result = await runRestartScenario({ dataDir, pgUrl: '' });
    assert.ok(result.roomCode);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// Database sendiri di container yang sama, agar room dari tes PostgreSQL lain tidak ikut dipulihkan saat start
async function withIsolatedDatabase(fn) {
  const name = `jakludo_test_restart_${crypto.randomBytes(4).toString('hex')}`;
  const admin = new PgClient({ connectionString: PG_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const isolatedUrl = new URL(PG_URL);
  isolatedUrl.pathname = `/${name}`;
  try {
    return await fn(isolatedUrl.toString());
  } finally {
    const cleanup = new PgClient({ connectionString: PG_URL });
    await cleanup.connect();
    await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await cleanup.end();
  }
}

test('restart server dengan PostgreSQL: room Ular Tangga pulih dari tabel rooms dengan game snakes', {
  timeout: LOCAL_TIMEOUT_MS,
  skip: PG_URL ? false : 'JAKLUDO_TEST_DATABASE_URL belum diset (jalankan: npm run test:pg)'
}, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-snakes-restart-pg-'));
  try {
    const result = await withIsolatedDatabase(pgUrl => runRestartScenario({ dataDir, pgUrl }));
    assert.ok(result.roomCode);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
