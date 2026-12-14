// Menjalankan tes PostgreSQL sungguhan (server/core/db/db.pg.test.js) di container SEMENTARA.
//
// Aturan keamanan:
// - Image harus sudah ada di mesin (postgres:16-alpine). Skrip ini tidak melakukan docker pull.
// - Nama container unik berawalan jakludo-test-. Hanya container itu yang dihentikan skrip ini.
// - --rm, port acak yang hanya bind ke 127.0.0.1, data di tmpfs, password acak lewat env file.
// - Container dihentikan di semua jalur: selesai, gagal, SIGINT, SIGTERM, dan exit.
// - Test menolak host selain 127.0.0.1/localhost dan database selain jakludo_test*.
'use strict';

const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const IMAGE = 'postgres:16-alpine';
const NAME_PREFIX = 'jakludo-test-';
const READY_TIMEOUT_MS = 60_000;
// Dijalankan berurutan (bukan paralel) karena semuanya memakai satu database sementara.
const TEST_FILES = [
  path.join(__dirname, 'core', 'db', 'db.pg.test.js'),
  path.join(__dirname, 'modules', 'social', 'chat.test.js'),
  path.join(__dirname, 'modules', 'social', 'groupChatKeys.test.js'),
  path.join(__dirname, 'modules', 'snakes', 'snakes.restart.test.js'),
  path.join(__dirname, 'modules', 'chess', 'chess.restart.test.js'),
  path.join(__dirname, 'modules', 'rewards', 'rewards.restart.test.js'),
  path.join(__dirname, 'modules', 'admin', 'audit-log.pg.test.js')
];

const containerName = NAME_PREFIX + crypto.randomBytes(6).toString('hex');
const dbUser = 'jakludo_test';
const dbName = `jakludo_test_${crypto.randomBytes(4).toString('hex')}`;
const password = crypto.randomBytes(24).toString('hex');

let rootDir = null;
let containerRequested = false;
let cleanedUp = false;
let childProcess = null;

function docker(args) {
  return spawnSync('docker', args, { encoding: 'utf8' });
}

// Hanya menghentikan container dengan nama yang dibuat skrip ini. Aman dipanggil berkali-kali.
function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  if (containerRequested) {
    docker(['rm', '-f', containerName]);
  }
  if (rootDir) {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}

function stopOnSignal(signal) {
  if (childProcess && !childProcess.killed) childProcess.kill(signal);
  cleanup();
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

process.on('exit', cleanup);
process.on('SIGINT', () => stopOnSignal('SIGINT'));
process.on('SIGTERM', () => stopOnSignal('SIGTERM'));

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function startContainer() {
  // Env file sementara (mode 0600) supaya password tidak terlihat di daftar proses atau docker inspect.
  const envFile = path.join(rootDir, 'container.env');
  fs.writeFileSync(
    envFile,
    `POSTGRES_USER=${dbUser}\nPOSTGRES_PASSWORD=${password}\nPOSTGRES_DB=${dbName}\n`,
    { mode: 0o600 }
  );

  containerRequested = true;
  const run = docker([
    'run', '-d', '--rm',
    '--name', containerName,
    '--label', 'jakludo-test=1',
    '--env-file', envFile,
    '--tmpfs', '/var/lib/postgresql/data',
    '-p', '127.0.0.1::5432',
    IMAGE
  ]);
  if (run.status !== 0) {
    throw new Error(`docker run gagal: ${(run.stderr || '').trim()}`);
  }

  const mapping = docker(['port', containerName, '5432/tcp']);
  const match = String(mapping.stdout || '').match(/127\.0\.0\.1:(\d+)/);
  if (!match) {
    throw new Error(`Port container tidak bisa dibaca: ${(mapping.stdout || mapping.stderr || '').trim()}`);
  }
  return `postgres://${dbUser}:${password}@127.0.0.1:${match[1]}/${dbName}`;
}

// Tunggu sampai PostgreSQL menerima koneksi TCP dari host. pg_isready di dalam container tidak cukup,
// karena server sementara saat initdb hanya listen di unix socket.
async function waitForPostgres(url) {
  const { Client } = require('pg');
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let lastError = null;
  while (Date.now() < deadline) {
    const state = docker(['inspect', '-f', '{{.State.Running}}', containerName]);
    if (state.status !== 0 || state.stdout.trim() !== 'true') {
      const logs = docker(['logs', containerName]);
      throw new Error(`Container berhenti sebelum siap.\n${(logs.stdout || '') + (logs.stderr || '')}`);
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 });
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return;
    } catch (err) {
      lastError = err;
      await client.end().catch(() => {});
      await sleep(500);
    }
  }
  throw new Error(`PostgreSQL belum siap dalam ${READY_TIMEOUT_MS / 1000} detik: ${lastError?.message || 'timeout'}`);
}

function runTestFile(url, file) {
  const env = Object.fromEntries(
    ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'WINDIR', 'TMPDIR', 'TMP', 'TEMP']
      .filter(key => process.env[key] !== undefined)
      .map(key => [key, process.env[key]])
  );
  env.NODE_ENV = 'test';
  env.JAKLUDO_DATA_DIR = path.join(rootDir, 'data');
  env.JAKLUDO_TEST_DATABASE_URL = url;

  return new Promise((resolve, reject) => {
    childProcess = spawn(process.execPath, ['--test', '--test-concurrency=1', file], {
      env,
      stdio: 'inherit'
    });
    childProcess.on('error', reject);
    childProcess.on('exit', (code, signal) => resolve(signal ? 1 : code ?? 1));
  });
}

async function runTests(url) {
  let worst = 0;
  for (const file of TEST_FILES) {
    console.log(`[test:pg] ${path.relative(__dirname, file)}`);
    const code = await runTestFile(url, file);
    if (code !== 0) worst = code;
  }
  return worst;
}

async function main() {
  const probe = docker(['image', 'inspect', IMAGE]);
  if (probe.status !== 0) {
    throw new Error(
      `Image ${IMAGE} belum ada di mesin ini. Skrip tidak melakukan docker pull; ` +
        'tarik image secara manual bila memang perlu.'
    );
  }

  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-pg-test-'));
  fs.mkdirSync(path.join(rootDir, 'data'));

  const url = startContainer();
  console.log(`[test:pg] container ${containerName} (${IMAGE}) di 127.0.0.1, menunggu siap...`);
  await waitForPostgres(url);
  console.log('[test:pg] PostgreSQL siap, menjalankan tes.');

  const code = await runTests(url);
  process.exitCode = code;
}

main()
  .catch(err => {
    console.error(`[test:pg] ${err.message}`);
    process.exitCode = 1;
  })
  .finally(cleanup);
