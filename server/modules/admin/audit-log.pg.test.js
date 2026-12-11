// Tes PostgreSQL audit admin (D.16): tabel admin_audit_logs (migrasi 041) menerima tulisan, kegagalan tulisan
// tidak menggagalkan aksi admin, dan hidrasi memuat ulang 200 entri terbaru.
// Hanya jalan bila JAKLUDO_TEST_DATABASE_URL ada. Jalankan lewat: npm run test:pg (server/run-pg-tests.cjs).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PG_URL = process.env.JAKLUDO_TEST_DATABASE_URL || '';
const SKIP = PG_URL ? false : 'JAKLUDO_TEST_DATABASE_URL belum diset (jalankan: npm run test:pg)';

let pool = null;
let coreDb = null;
let middleware = null;
let dataDir = '';
let ownsDataDir = false;

if (PG_URL) {
  const url = new URL(PG_URL);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error(`Tes menolak host "${url.hostname}": hanya 127.0.0.1 atau localhost.`);
  }
  if (!decodeURIComponent(url.pathname.replace(/^\//, '')).startsWith('jakludo_test')) {
    throw new Error('Tes menolak database selain jakludo_test*.');
  }
  process.env.NODE_ENV = 'test';
  ownsDataDir = !process.env.JAKLUDO_DATA_DIR;
  dataDir = process.env.JAKLUDO_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-audit-pg-'));
  process.env.JAKLUDO_DATA_DIR = dataDir;
  const { Pool } = require('pg');
  const { runSchemaMigrations } = require('../../core/db/migrate');
  coreDb = require('../../core/db');
  middleware = require('./middleware');
  pool = new Pool({ connectionString: PG_URL });
  test.before(async () => {
    await runSchemaMigrations(pool);
    await pool.query('DELETE FROM admin_audit_logs');
    coreDb.attachPool(pool);
  });
  test.after(async () => {
    coreDb.attachPool(null);
    await pool.end();
    if (ownsDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  });
}

const admin = { id: 'usr_pg_1', username: 'adminpg' };

function quietly(fn) {
  const originalLog = console.log;
  const originalError = console.error;
  const errors = [];
  console.log = () => {};
  console.error = (...args) => errors.push(args.join(' '));
  try {
    return { result: fn(), errors };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

test('tulisan audit masuk tabel dengan semua kolom, meta JSONB, dan created_at epoch ms', { skip: SKIP }, async () => {
  const { result: entry, errors } = quietly(() => middleware.recordAdminAudit({
    adminUser: admin,
    action: 'REWARD_RULES_UPDATE',
    targetType: 'reward_rules',
    targetId: 'ludo',
    summary: 'Aturan Coins ludo diubah',
    meta: { before: { dailyBonus: 5 }, after: { dailyBonus: 7 } }
  }));
  await coreDb.flush();

  assert.equal(errors.length, 0);
  const { rows } = await pool.query('SELECT * FROM admin_audit_logs WHERE id = $1', [entry.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].admin_user_id, 'usr_pg_1');
  assert.equal(rows[0].admin_username, 'adminpg');
  assert.equal(rows[0].action, 'REWARD_RULES_UPDATE');
  assert.equal(rows[0].target_type, 'reward_rules');
  assert.equal(rows[0].target_id, 'ludo');
  assert.equal(rows[0].summary, 'Aturan Coins ludo diubah');
  assert.deepEqual(rows[0].meta, { before: { dailyBonus: 5 }, after: { dailyBonus: 7 } });
  assert.equal(Number(rows[0].created_at), Date.parse(entry.timestamp));
});

test('kegagalan tulisan ke tabel tidak menggagalkan aksi admin dan entri tetap di memori', { skip: SKIP }, async () => {
  const realPool = pool;
  coreDb.attachPool({ query: () => Promise.reject(new Error('uji gagal tulis')), on() {} });
  const errors = [];
  const originalError = console.error;
  const originalLog = console.log;
  console.error = (...args) => errors.push(args.join(' '));
  console.log = () => {};
  let entry;
  try {
    entry = middleware.recordAdminAudit({
      adminUser: admin,
      action: 'GAGAL_TULIS',
      targetType: 'uji',
      targetId: 'x',
      summary: 'tulisan gagal'
    });
    await coreDb.flush();
  } finally {
    console.error = originalError;
    console.log = originalLog;
    coreDb.attachPool(realPool);
  }
  assert.ok(errors.some(line => line.includes('gagal menyimpan audit ke database') && line.includes('uji gagal tulis')));
  assert.equal(middleware.getRecentAuditLogs(1)[0].id, entry.id);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM admin_audit_logs WHERE id = $1', [entry.id]);
  assert.equal(rows[0].n, 0);
});

test('hidrasi memuat 200 entri terbaru dari tabel dengan bentuk yang sama', { skip: SKIP }, async () => {
  const { result: entry } = quietly(() => middleware.recordAdminAudit({
    adminUser: admin,
    action: 'HIDRASI_UJI',
    targetType: 'uji',
    targetId: 'h1',
    summary: 'untuk hidrasi',
    meta: { nilai: 1 }
  }));
  await coreDb.flush();
  await pool.query(
    `INSERT INTO admin_audit_logs (id, admin_username, action, created_at)
     SELECT 'adm_pg_bulk_' || g, 'system', 'BULK', 1700000000000 + g FROM generate_series(1, 205) AS g`
  );

  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    middleware.stateSlice.apply(await middleware.stateSlice.fetch(pool));
  } finally {
    console.error = originalError;
  }

  const logs = middleware.getRecentAuditLogs(200);
  assert.equal(logs.length, 200);
  assert.deepEqual(logs[0], {
    id: entry.id,
    timestamp: entry.timestamp,
    adminId: 'usr_pg_1',
    adminUsername: 'adminpg',
    action: 'HIDRASI_UJI',
    targetType: 'uji',
    targetId: 'h1',
    summary: 'untuk hidrasi',
    meta: { nilai: 1 }
  });
  assert.equal(errors.length, 0);
});
