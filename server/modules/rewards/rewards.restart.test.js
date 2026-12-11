// Restart server sungguhan dengan PostgreSQL (npm run test:pg): aturan Coins dari tabel reward_rules tetap berlaku
// setelah restart, dan room catur yang dipulihkan tetap memakai snapshot aturan saat pertandingan mulai.
// Setiap "server" adalah proses anak yang menjalankan jalur start produksi (bootstrap, lalu pemulihan room, lalu listen).
// Tanpa JAKLUDO_TEST_DATABASE_URL tes di-skip. Database dibuat sendiri dan dihapus setelah tes.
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
const SKIP = PG_URL ? false : 'JAKLUDO_TEST_DATABASE_URL belum diset (jalankan: npm run test:pg)';
const TEST_TIMEOUT_MS = 120000;
const ADMIN_USERNAME = 'rwadmin';

// Proses anak: bootstrap (PostgreSQL bila ada, termasuk aturan Coins), lalu index memulihkan room, lalu listen.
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

function startServer(dataDir, pgUrl) {
  const env = Object.fromEntries(
    ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP']
      .filter(key => process.env[key] !== undefined)
      .map(key => [key, process.env[key]])
  );
  Object.assign(env, {
    NODE_ENV: 'test',
    JAKLUDO_DATA_DIR: dataDir,
    JAKLUDO_TEST_SERVER_ROOT: SERVER_ROOT,
    ADMIN_USERNAMES: ADMIN_USERNAME,
    REGISTER_RATE_LIMIT: '200',
    DATABASE_URL: pgUrl
  });

  const child = spawn(process.execPath, ['-e', CHILD_SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const exited = new Promise(resolve => child.once('exit', resolve));
  const isRunning = () => child.exitCode === null && child.signalCode === null;

  const server = {
    url: null,
    output: () => output,
    // SIGTERM memicu jalur shutdown produksi: snapshot room ditulis dan koneksi database ditutup
    stop: () => {
      if (isRunning()) child.kill('SIGTERM');
      return exited;
    }
  };

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server anak belum siap: ${output}`)), 30000);
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/LISTENING (\d+)/);
      if (match && !server.url) {
        clearTimeout(timer);
        server.url = `http://127.0.0.1:${match[1]}`;
        resolve(server);
      }
    });
    child.stderr.on('data', chunk => {
      output += chunk;
    });
    child.on('exit', code => {
      clearTimeout(timer);
      if (!server.url) reject(new Error(`server anak keluar sebelum siap (kode ${code}): ${output}`));
    });
  });
}

// Database sendiri di container yang sama, agar room dari tes PostgreSQL lain tidak ikut dipulihkan saat start
async function withIsolatedDatabase(fn) {
  const name = `jakludo_test_rewards_restart_${crypto.randomBytes(4).toString('hex')}`;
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

async function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function connect(url) {
  const client = ioClient(url, { forceNew: true, transports: ['websocket'] });
  return new Promise(resolve => client.on('connect', () => resolve(client)));
}

function emitAck(client, event, payload) {
  return new Promise(resolve => client.emit(event, payload, res => resolve(res)));
}

let userCounter = 0;
async function registerUser(url, username) {
  userCounter += 1;
  const name = username || `rwr${userCounter}${Date.now().toString(36).slice(-4)}`;
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: name, email: `${name}@playgo.test`, password: 'Password#123', name })
  });
  const body = await res.json();
  assert.equal(res.status, 200, `registrasi gagal: ${JSON.stringify(body)}`);
  return body;
}

async function adminRequest(url, token, method, route, body) {
  const res = await fetch(`${url}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  return { status: res.status, body: await res.json() };
}

// Host (putih) dan tamu (hitam) main empat langkah di room privat (syarat hadiah menyerah di catur)
async function startAndPlayFourMoves(url, track) {
  const host = await registerUser(url);
  const guest = await registerUser(url);
  const hostC = track(await connect(url));
  const guestC = track(await connect(url));

  const created = await emitAck(hostC, 'chess:room:create', { token: host.token, timeControl: '5+0', preferredSide: 'w' });
  assert.equal(created.ok, true, created.error);
  const code = created.roomCode;
  const joined = await emitAck(guestC, 'chess:room:join', { code, token: guest.token });
  assert.equal(joined.ok, true, joined.error);
  await emitAck(hostC, 'chess:player:ready', { code, token: host.token, ready: true });
  const started = await emitAck(guestC, 'chess:player:ready', { code, token: guest.token, ready: true });
  assert.equal(started.ok, true, started.error);

  const steps = [
    [hostC, host, 'e2', 'e4'],
    [guestC, guest, 'e7', 'e5'],
    [hostC, host, 'g1', 'f3'],
    [guestC, guest, 'b8', 'c6']
  ];
  for (const [c, user, from, to] of steps) {
    const res = await emitAck(c, 'chess:move', { code, token: user.token, from, to });
    assert.equal(res.ok, true, res.error);
  }
  return { host, guest, hostC, guestC, code };
}

// Menyerah oleh tamu; menunggu MatchCompleted dan mengembalikan hadiah yang tercatat
function resignAndGetReward(guestC, guest, code) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('MatchCompleted tidak datang')), 5000);
    guestC.once('MatchCompleted', payload => {
      if (payload.roomCode !== code) return;
      clearTimeout(timer);
      resolve(payload.rewardCoins);
    });
    emitAck(guestC, 'chess:resign', { code, token: guest.token }).then(res => {
      if (!res.ok) reject(new Error(res.error));
    });
  });
}

test('restart dengan PostgreSQL: aturan dari tabel reward_rules tetap berlaku, dan room yang dipulihkan memakai snapshot', {
  timeout: TEST_TIMEOUT_MS,
  skip: SKIP
}, async () => {
  await withTempDir('jakludo-rewards-restart-', dataDir =>
    withIsolatedDatabase(async pgUrl => {
      const tracked = [];
      const track = c => {
        tracked.push(c);
        return c;
      };
      let first = null;
      let second = null;
      try {
        // Proses pertama: admin mengubah hadiah menyerah/menang catur saat ada pertandingan berjalan
        first = await startServer(dataDir, pgUrl);
        const admin = await registerUser(first.url, ADMIN_USERNAME);
        const running = await startAndPlayFourMoves(first.url, track);
        const put = await adminRequest(first.url, admin.token, 'PUT', '/api/admin/rewards/rules/chess', {
          rules: { kind: 'winner', win: 40, draw: { amount: 5, minSteps: 6 }, botOpponent: 'none', winnerMustBeHuman: true, exit: { reasons: ['resigned', 'abandonment'], minSteps: 4 } }
        });
        assert.equal(put.status, 200, JSON.stringify(put.body));
        await first.stop();
        tracked.forEach(c => c.close());
        tracked.length = 0;

        // Proses kedua: aturan dibaca dari PostgreSQL, room catur dipulihkan dari snapshot
        second = await startServer(dataDir, pgUrl);
        const adminAgain = await adminRequest(second.url, admin.token, 'GET', '/api/admin/rewards/rules');
        assert.equal(adminAgain.status, 200, JSON.stringify(adminAgain.body));
        const chessRule = adminAgain.body.rules.find(r => r.game === 'chess');
        assert.equal(chessRule.source, 'database', 'override dimuat dari PostgreSQL');
        assert.equal(chessRule.rules.win, 40);

        // Pemain tamu tersambung ulang ke room yang dipulihkan, lalu menyerah: hadiah memakai snapshot (15)
        const guestBack = track(await connect(second.url));
        const rejoined = await emitAck(guestBack, 'chess:room:join', { code: running.code, token: running.guest.token });
        assert.equal(rejoined.ok, true, rejoined.error);
        const restoredReward = await resignAndGetReward(guestBack, running.guest, running.code);
        assert.equal(restoredReward, 15, 'room yang dipulihkan tetap memakai aturan saat mulai');

        // Pertandingan baru setelah restart memakai nilai dari database (40)
        const fresh = await startAndPlayFourMoves(second.url, track);
        const freshReward = await resignAndGetReward(fresh.guestC, fresh.guest, fresh.code);
        assert.equal(freshReward, 40, 'pertandingan baru setelah restart memakai nilai database');
      } finally {
        tracked.forEach(c => c.close());
        if (first) await first.stop();
        if (second) await second.stop();
      }
    })
  );
});
