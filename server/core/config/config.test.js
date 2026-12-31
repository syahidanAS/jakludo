// Tes modul config: default, parsing utama, reload(), kesetaraan dengan default docker-compose lama,
// dan larangan membaca process.env di luar modul config.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const config = require('./index');
const { load } = config;

// Semua nama env yang dibaca load(), diambil dari sumbernya
const ENV_KEYS = [...new Set(fs.readFileSync(require.resolve('./index'), 'utf8').match(/\benv\.[A-Z][A-Z0-9_]+/g))].map(k => k.slice(4));

test('default dengan env kosong', () => {
  const cfg = load({});
  assert.equal(cfg.runtime.isTest, false);
  assert.equal(cfg.server.port, 5172);
  assert.equal(cfg.server.trustProxy, null);
  assert.equal(cfg.server.corsOrigin, null);
  assert.equal(cfg.app.baseUrl, '');
  assert.equal(cfg.paths.dataDir, path.join(__dirname, '..', '..', 'data'));
  assert.equal(cfg.db.poolConfig, null);
  assert.deepEqual(cfg.admin.usernames, ['admin']);
  assert.equal(cfg.auth.requireEmailVerification, true);
  assert.deepEqual({ ...cfg.auth.rateLimits }, { register: 30, googleAuth: 30, basicRegister: 60, availability: 120, verifyEmail: 30, resendVerify: 10 });
  assert.deepEqual({ ...cfg.rooms }, { restoreMaxAgeMs: 30 * 60 * 1000, failedSnapshotMaxAgeMs: 7 * 24 * 60 * 60 * 1000 });
  assert.equal(cfg.ludo.matchmakingTimeoutMs, 12000);
  assert.equal(cfg.snakes.botFallbackEnabled, true);
  assert.equal(cfg.snakes.maxPlayers, 4);
  assert.equal(cfg.chess.eloKFactor, 32);
  assert.equal(cfg.shop.monthlyItemPurchaseLimit, 10);
  assert.equal(cfg.shop.monthlyItemPurchaseLimitEnabled, true);
  assert.equal(cfg.s3.presignTtlSec, 600);
  assert.equal(cfg.s3.settings, null);
  assert.equal(cfg.recaptcha.minScore, 0.5);
  assert.equal(cfg.recaptcha.isConfigured, false);
  assert.equal(cfg.payments.gateway, 'midtrans');
  assert.equal(cfg.payments.midtrans.isProduction, false);
  assert.equal(cfg.email.fromName, 'PlayGo');
  assert.equal(cfg.email.smtp.port, 587);
  assert.equal(cfg.email.smtp.secure, null);
  assert.deepEqual({ ...cfg.email.queue }, { pollMs: 3000, concurrency: 2, maxAttempts: 5, baseBackoffMs: 15000 });
  assert.equal(cfg.testing.skipRateLimit, false);
});

test('string kosong di env diperlakukan seperti tidak diset', () => {
  assert.ok(ENV_KEYS.length > 80, `ENV_KEYS terlalu sedikit: ${ENV_KEYS.length}`);
  const blank = Object.fromEntries(ENV_KEYS.map(key => [key, '']));
  assert.deepEqual(load(blank), load({}));
});

test('parsing utama dari env', () => {
  const cfg = load({
    NODE_ENV: 'production',
    PORT: '8080',
    TRUST_PROXY: '2',
    CORS_ORIGIN: 'https://a.test, https://b.test',
    PUBLIC_URL: 'https://play.test///',
    ADMIN_USERNAMES: ' Alice, bob ,,',
    BASIC_AUTH_REGISTER_USER: '  root  ',
    REQUIRE_EMAIL_VERIFICATION: ' FALSE ',
    ROOM_RESTORE_MAX_AGE_MS: '1000',
    ROOM_FAILED_SNAPSHOT_MAX_AGE_MS: '-1',
    LUDO_MATCHMAKING_TIMEOUT_MS: '0',
    SNAKES_BOT_FALLBACK_ENABLED: 'false',
    SNAKES_MAX_PLAYERS: '2',
    MONTHLY_ITEM_PURCHASE_LIMIT: '0',
    RECAPTCHA_SECRET_KEY: ' secret ',
    RECAPTCHA_MIN_SCORE: 'abc',
    PAYMENT_GATEWAY: ' DuitKu ',
    MIDTRANS_SERVER_KEY: '"SB-Mid-server-x"',
    MIDTRANS_IS_PRODUCTION: '1',
    DOKU_MERCHANT_CODE: ' MC ',
    DOKU_API_KEY: ' legacy ',
    DOKU_IS_PRODUCTION: 'yes',
    EMAIL_DRIVER: ' SMTP ',
    SESSION_SECRET: ' sess ',
    SMTP_SECURE: 'no',
    EMAIL_QUEUE_POLL_MS: '19',
    EMAIL_QUEUE_CONCURRENCY: '50',
    EMAIL_QUEUE_MAX_ATTEMPTS: '2.7'
  });
  assert.equal(cfg.runtime.isProduction, true);
  assert.equal(cfg.server.port, '8080');
  assert.equal(cfg.server.trustProxy, 2);
  assert.equal(load({ TRUST_PROXY: 'loopback' }).server.trustProxy, 'loopback');
  assert.deepEqual(cfg.server.corsOrigin, ['https://a.test', 'https://b.test']);
  assert.equal(cfg.app.baseUrl, 'https://play.test');
  assert.equal(load({ APP_URL: ' https://app.test/ ' }).app.baseUrl, 'https://app.test');
  assert.deepEqual(cfg.admin.usernames, ['Alice', 'bob']);
  assert.equal(cfg.admin.basicRegisterUser, 'root');
  assert.equal(cfg.auth.requireEmailVerification, false);
  assert.equal(load({ REQUIRE_EMAIL_VERIFICATION: 'true', NODE_ENV: 'test' }).auth.requireEmailVerification, true);
  assert.equal(load({ REQUIRE_EMAIL_VERIFICATION: 'maybe' }).auth.requireEmailVerification, true);
  assert.equal(load({ NODE_ENV: 'test' }).auth.requireEmailVerification, false);
  assert.equal(cfg.rooms.restoreMaxAgeMs, 1000);
  assert.equal(cfg.rooms.failedSnapshotMaxAgeMs, 7 * 24 * 60 * 60 * 1000, 'negatif memakai default');
  assert.equal(load({ ROOM_RESTORE_MAX_AGE_MS: '0' }).rooms.restoreMaxAgeMs, 0);
  assert.equal(cfg.ludo.matchmakingTimeoutMs, 12000, '0 memakai default');
  assert.equal(cfg.snakes.botFallbackEnabled, false);
  assert.equal(load({ SNAKES_BOT_FALLBACK_ENABLED: 'FALSE' }).snakes.botFallbackEnabled, true, 'hanya "false" persis');
  assert.equal(cfg.snakes.maxPlayers, 2);
  assert.equal(cfg.shop.monthlyItemPurchaseLimit, 10, '0 memakai default');
  assert.equal(load({ MONTHLY_ITEM_PURCHASE_LIMIT: '-5' }).shop.monthlyItemPurchaseLimit, 1);
  assert.equal(load({ MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED: 'false' }).shop.monthlyItemPurchaseLimitEnabled, false);
  assert.equal(cfg.recaptcha.secretKey, 'secret');
  assert.equal(cfg.recaptcha.minScore, 0.5, 'NaN memakai default');
  assert.equal(cfg.recaptcha.isConfigured, true);
  assert.equal(cfg.payments.gateway, 'duitku');
  assert.equal(load({ PAYMENT_GATEWAY: 'stripe' }).payments.gateway, 'midtrans');
  assert.equal(cfg.payments.midtrans.serverKey, 'SB-Mid-server-x');
  assert.equal(cfg.payments.midtrans.isProduction, true);
  assert.equal(load({ MIDTRANS_IS_PRODUCTION: 'TRUE' }).payments.midtrans.isProduction, false);
  assert.equal(cfg.payments.doku.clientId, 'MC', 'DOKU_CLIENT_ID kosong memakai DOKU_MERCHANT_CODE');
  assert.equal(cfg.payments.doku.secretKey, 'legacy', 'DOKU_SECRET_KEY kosong memakai DOKU_API_KEY');
  assert.equal(cfg.payments.doku.isProduction, false, "hanya 'true'/'1'");
  assert.equal(cfg.email.driver, 'smtp');
  assert.equal(cfg.email.unsubscribeSecret, 'sess');
  assert.equal(cfg.email.smtp.secure, false);
  assert.equal(load({ SMTP_SECURE: 'YES' }).email.smtp.secure, true);
  assert.equal(cfg.email.queue.pollMs, 3000, 'di bawah 20 memakai default');
  assert.equal(load({ NODE_ENV: 'test' }).email.queue.pollMs, 150);
  assert.equal(cfg.email.queue.concurrency, 10, 'dibatasi 10');
  assert.equal(cfg.email.queue.maxAttempts, 2);
  assert.equal(load({ NODE_ENV: 'test' }).testing.skipRateLimit, true);
  assert.equal(load({ NODE_ENV: 'test', ENABLE_RATE_LIMIT_IN_TEST: '1' }).testing.skipRateLimit, false);
});

test('reload() memuat ulang process.env ke objek config yang sama', () => {
  const payments = config.payments;
  const prev = process.env.PAYMENT_GATEWAY;
  try {
    process.env.PAYMENT_GATEWAY = 'doku';
    assert.equal(config.payments.gateway, 'midtrans', 'tanpa reload nilai lama tetap dipakai');
    assert.equal(config.reload(), config);
    assert.equal(config.payments.gateway, 'doku');
    assert.equal(config.payments, payments, 'objek grup tetap sama');
  } finally {
    if (prev === undefined) delete process.env.PAYMENT_GATEWAY;
    else process.env.PAYMENT_GATEWAY = prev;
    config.reload();
  }
  assert.equal(config.payments.gateway, 'midtrans');
});

test('S3: default bucket jakludo, region us-east-1, path style, dan alias MINIO_*', () => {
  assert.deepEqual(load({ S3_ENDPOINT: 'minio:9000/', S3_ACCESS_KEY: 'ak', S3_SECRET_KEY: 'sk' }).s3.settings, {
    endpoint: 'http://minio:9000',
    publicEndpoint: 'http://minio:9000',
    accessKeyId: 'ak',
    secretAccessKey: 'sk',
    bucket: 'jakludo',
    region: 'us-east-1',
    forcePathStyle: true
  });
  const legacy = load({
    MINIO_ENDPOINT: 'https://s3.test',
    MINIO_PUBLIC_ENDPOINT: 'https://cdn.test/',
    MINIO_ROOT_USER: 'root',
    MINIO_ROOT_PASSWORD: 'rootpw',
    MINIO_BUCKET: 'media',
    S3_FORCE_PATH_STYLE: 'FALSE'
  }).s3.settings;
  assert.deepEqual(
    [legacy.endpoint, legacy.publicEndpoint, legacy.accessKeyId, legacy.secretAccessKey, legacy.bucket, legacy.forcePathStyle],
    ['https://s3.test', 'https://cdn.test', 'root', 'rootpw', 'media', false]
  );
});

// Implementasi getPoolConfig sebelum config terpusat, dipakai sebagai pembanding.
function legacyPoolConfig(env) {
  const connectionString = String(env.DATABASE_URL || '').trim();
  const host = env.PGHOST || '';
  const database = env.PGDATABASE || env.POSTGRES_DB || '';
  const hasPgVars = Boolean(connectionString || host || env.PGUSER || env.POSTGRES_USER);
  if (!hasPgVars) return null;
  const sslMode = String(env.PGSSLMODE || '').toLowerCase();
  const ssl = sslMode === 'require' || sslMode === 'verify-full' ? { rejectUnauthorized: sslMode === 'verify-full' } : undefined;
  let connParams;
  if (host) {
    connParams = {
      host,
      port: Number(env.PGPORT || 5432),
      user: env.PGUSER || env.POSTGRES_USER || 'jakludo',
      password: env.PGPASSWORD ?? env.POSTGRES_PASSWORD ?? '',
      database: database || 'jakludo'
    };
  } else if (connectionString) {
    connParams = config.parseDatabaseUrl(connectionString) || { connectionString };
  } else {
    connParams = {
      host: '127.0.0.1',
      port: Number(env.PGPORT || env.POSTGRES_PORT || 5432),
      user: env.PGUSER || env.POSTGRES_USER || 'jakludo',
      password: env.PGPASSWORD ?? env.POSTGRES_PASSWORD ?? '',
      database: database || 'jakludo'
    };
  }
  return { ...connParams, max: Number(env.PGPOOL_MAX || 10), idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, ...(ssl ? { ssl } : {}) };
}

// Env container jakludo menurut docker-compose.yml lama: env_file .env lalu blok environment dengan ${VAR:-default}.
function legacyComposeEnv(dotenv) {
  const pick = (key, def) => (dotenv[key] ? dotenv[key] : def);
  const user = pick('POSTGRES_USER', 'jakludo');
  const password = pick('POSTGRES_PASSWORD', 'jakludo_secret');
  const db = pick('POSTGRES_DB', 'jakludo');
  return {
    ...dotenv,
    NODE_ENV: 'production',
    PORT: '5172',
    TRUST_PROXY: pick('TRUST_PROXY', '0'),
    PGHOST: pick('PGHOST', 'postgres'),
    PGPORT: pick('PGPORT', '5432'),
    PGUSER: user,
    PGPASSWORD: password,
    PGDATABASE: db,
    PGSSLMODE: pick('PGSSLMODE', ''),
    S3_ENDPOINT: pick('S3_ENDPOINT', ''),
    S3_PUBLIC_ENDPOINT: pick('S3_PUBLIC_ENDPOINT', ''),
    S3_ACCESS_KEY: pick('S3_ACCESS_KEY', ''),
    S3_SECRET_KEY: pick('S3_SECRET_KEY', ''),
    S3_BUCKET: pick('S3_BUCKET', 'jakludo'),
    S3_REGION: pick('S3_REGION', 'us-east-1'),
    S3_FORCE_PATH_STYLE: pick('S3_FORCE_PATH_STYLE', 'true'),
    S3_PRESIGN_TTL_SEC: pick('S3_PRESIGN_TTL_SEC', '600'),
    DATABASE_URL: pick('DATABASE_URL', `postgresql://${user}:${password}@postgres:5432/${db}`),
    GOOGLE_CLIENT_ID: pick('GOOGLE_CLIENT_ID', ''),
    GOOGLE_CLIENT_SECRET: pick('GOOGLE_CLIENT_SECRET', ''),
    PAYMENT_GATEWAY: pick('PAYMENT_GATEWAY', 'midtrans'),
    MIDTRANS_SERVER_KEY: pick('MIDTRANS_SERVER_KEY', ''),
    MIDTRANS_CLIENT_KEY: pick('MIDTRANS_CLIENT_KEY', ''),
    MIDTRANS_MERCHANT_ID: pick('MIDTRANS_MERCHANT_ID', ''),
    MIDTRANS_IS_PRODUCTION: pick('MIDTRANS_IS_PRODUCTION', 'false'),
    DUITKU_MERCHANT_CODE: pick('DUITKU_MERCHANT_CODE', ''),
    DUITKU_API_KEY: pick('DUITKU_API_KEY', ''),
    DUITKU_IS_PRODUCTION: pick('DUITKU_IS_PRODUCTION', '0'),
    DUITKU_CALLBACK_URL: pick('DUITKU_CALLBACK_URL', ''),
    RECAPTCHA_SITE_KEY: pick('RECAPTCHA_SITE_KEY', ''),
    RECAPTCHA_SECRET_KEY: pick('RECAPTCHA_SECRET_KEY', ''),
    RECAPTCHA_MIN_SCORE: pick('RECAPTCHA_MIN_SCORE', '0.5')
  };
}

// Env container jakludo menurut docker-compose.yml baru: tanpa blok environment. NODE_ENV dan PORT berasal dari
// ENV di Dockerfile dan bisa ditimpa .env (env_file). PGHOST=postgres ditulis di .env prod.
function newComposeEnv(dotenv) {
  return { NODE_ENV: 'production', PORT: '5172', ...dotenv, PGHOST: dotenv.PGHOST || 'postgres' };
}

const DOTENV_CASES = [
  {},
  { POSTGRES_USER: 'jakludo', POSTGRES_PASSWORD: 'ganti_password_kuat_ini', POSTGRES_DB: 'jakludo', POSTGRES_PORT: '5433' },
  { POSTGRES_PASSWORD: '', POSTGRES_USER: '' },
  { POSTGRES_PASSWORD: 'P@ss#w0rd!', DATABASE_URL: 'postgresql://x:y@db.example:5432/other', PGSSLMODE: 'require' },
  { PGPORT: '6543', POSTGRES_DB: 'custom' },
  {
    S3_ENDPOINT: 'http://minio:9000',
    S3_ACCESS_KEY: 'ak',
    S3_SECRET_KEY: 'sk',
    S3_BUCKET: '',
    S3_FORCE_PATH_STYLE: '',
    RECAPTCHA_SECRET_KEY: 'rs',
    RECAPTCHA_SITE_KEY: 'rk',
    RECAPTCHA_MIN_SCORE: '',
    PAYMENT_GATEWAY: '',
    TRUST_PROXY: '',
    MIDTRANS_IS_PRODUCTION: '',
    DUITKU_IS_PRODUCTION: ''
  }
];

test('container Docker: nilai efektif config dengan compose baru sama dengan compose lama', () => {
  for (const dotenv of DOTENV_CASES) {
    const before = legacyComposeEnv(dotenv);
    const after = load(newComposeEnv(dotenv));
    const label = JSON.stringify(dotenv);
    // Koneksi DB tetap ke service postgres di jaringan internal, dengan kredensial default compose lama
    assert.deepEqual(after.db.poolConfig, legacyPoolConfig(before), `poolConfig berbeda untuk ${label}`);
    assert.equal(after.db.poolConfig.host, 'postgres');
    // Nilai lain sama dengan config di atas env compose lama
    assert.deepEqual({ ...after, db: null }, { ...load(before), db: null }, label);
  }
});

test('di luar Docker: poolConfig sama dengan implementasi lama', () => {
  const cases = [
    {},
    { DATABASE_URL: 'postgresql://jakludo:P@ss#w0rd!123:456@postgres:5432/jakludo' },
    { DATABASE_URL: 'not-a-url' },
    { PGHOST: 'localhost', PGUSER: 'me', PGPASSWORD: 'pw', PGDATABASE: 'db', PGPOOL_MAX: '3' },
    { POSTGRES_USER: 'jakludo', POSTGRES_PASSWORD: 'x', POSTGRES_PORT: '5433' },
    { POSTGRES_USER: 'jakludo' },
    { PGUSER: 'me', PGSSLMODE: 'verify-full' }
  ];
  for (const env of cases) {
    assert.deepEqual(load(env).db.poolConfig, legacyPoolConfig(env), JSON.stringify(env));
  }
  // PGHOST diisi tanpa password memakai default container postgres (PGPASSWORD=${POSTGRES_PASSWORD:-jakludo_secret} lama)
  assert.equal(load({ PGHOST: 'postgres' }).db.poolConfig.password, 'jakludo_secret');
});

// Daftar file non-tes yang masih boleh menyentuh process.env, beserta alasannya.
const PROCESS_ENV_ALLOWLIST = new Map([
  ['core/config/index.js', 'modul config itu sendiri'],
  ['core/config/env.js', 'pemuat .env menulis ke process.env'],
  ['core/db/backup.js', 'meneruskan env proses ke pg_dump (child process)'],
  ['run-tests.cjs', 'runner tes menyusun env proses anak'],
  ['run-pg-tests.cjs', 'runner tes Postgres menyusun env proses anak'],
  ['testing/helpers.js', 'helper tes']
]);

test('hanya modul config yang membaca process.env di kode server non-tes', () => {
  const serverDir = path.join(__dirname, '..', '..');
  const offenders = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'data') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(c?js)$/.test(entry.name) || entry.name.endsWith('.test.js')) continue;
      const rel = path.relative(serverDir, full).split(path.sep).join('/');
      if (PROCESS_ENV_ALLOWLIST.has(rel)) continue;
      const lines = fs.readFileSync(full, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (/^\s*\/\//.test(line)) return;
        if (/process\.env\b/.test(line)) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
  };
  walk(serverDir);
  assert.deepEqual(offenders, [], 'baca env lewat server/core/config, bukan process.env');
});
