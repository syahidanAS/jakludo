// Tes unit audit log admin (D.16): entri tetap di memori, penulisan ke database best-effort, dan hidrasi 200 entri
// terbaru. Tes PostgreSQL sungguhan ada di audit-log.pg.test.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-admin-audit-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const coreDb = require('../../core/db');
const middleware = require('./middleware');

const admin = { id: 'usr_uji_1', username: 'adminuji' };
const recent = () => middleware.getRecentAuditLogs(200);

// Senyapkan log konsol selama tes yang memang memicu log, lalu kembalikan.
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

// Pool pengganti yang mencatat query dan selalu gagal, untuk menguji jalur error tulisan.
function failingPool(calls = []) {
  return {
    query(text, params) {
      calls.push({ text, params });
      return Promise.reject(new Error('basis data tidak tersedia'));
    },
    on() {}
  };
}

test.beforeEach(() => {
  coreDb.attachPool(null);
  middleware.stateSlice.apply({ rows: [] });
});

test.after(() => {
  coreDb.attachPool(null);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('mode lokal: entri masuk memori dengan bentuk API yang sama dan tidak menulis ke database', () => {
  const { result: entry } = quietly(() => middleware.recordAdminAudit({
    adminUser: admin,
    action: 'TEST_ACTION',
    targetType: 'thing',
    targetId: 't1',
    summary: 'Uji lokal',
    meta: { before: 1, after: 2 }
  }));
  assert.match(entry.id, /^adm_/);
  assert.deepEqual(Object.keys(entry).sort(), [
    'action', 'adminId', 'adminUsername', 'id', 'meta', 'summary', 'targetId', 'targetType', 'timestamp'
  ]);
  assert.equal(entry.adminId, admin.id);
  assert.equal(entry.adminUsername, 'adminuji');
  assert.equal(recent()[0].id, entry.id);
});

test('penulisan database memakai kolom tabel, meta JSON, dan created_at epoch ms', async () => {
  const calls = [];
  coreDb.attachPool({
    query(text, params) {
      calls.push({ text, params });
      return Promise.resolve({ rows: [] });
    },
    on() {}
  });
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
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /^\s*INSERT INTO admin_audit_logs/);
  const [id, adminId, adminUsername, action, targetType, targetId, summary, meta, createdAt] = calls[0].params;
  assert.equal(id, entry.id);
  assert.equal(adminId, admin.id);
  assert.equal(adminUsername, 'adminuji');
  assert.equal(action, 'REWARD_RULES_UPDATE');
  assert.equal(targetType, 'reward_rules');
  assert.equal(targetId, 'ludo');
  assert.equal(summary, 'Aturan Coins ludo diubah');
  assert.deepEqual(JSON.parse(meta), { before: { dailyBonus: 5 }, after: { dailyBonus: 7 } });
  assert.equal(createdAt, Date.parse(entry.timestamp));
});

test('kegagalan tulisan database dicatat, tidak melempar, dan entri tetap ada di memori', async () => {
  const calls = [];
  coreDb.attachPool(failingPool(calls));
  const errors = [];
  const originalError = console.error;
  const originalLog = console.log;
  console.error = (...args) => errors.push(args.join(' '));
  console.log = () => {};
  let entry;
  try {
    entry = middleware.recordAdminAudit({
      adminUser: admin,
      action: 'X_ACTION',
      targetType: 'y',
      targetId: 'z',
      summary: 'gagal tulis'
    });
    await coreDb.flush();
  } finally {
    console.error = originalError;
    console.log = originalLog;
  }

  assert.equal(calls.length, 1);
  assert.equal(recent()[0].id, entry.id);
  assert.ok(errors.some(line => line.includes('gagal menyimpan audit ke database') && line.includes('basis data tidak tersedia')));
});

test('hidrasi: baris database dimuat dengan urutan dan bentuk yang sama seperti entri di memori', () => {
  middleware.stateSlice.apply({
    rows: [
      {
        id: 'adm_b',
        admin_user_id: 'usr_2',
        admin_username: 'bbb',
        action: 'A',
        target_type: 't',
        target_id: '2',
        summary: 'dua',
        meta: { x: 1 },
        created_at: '1767225600002'
      },
      {
        id: 'adm_a',
        admin_user_id: null,
        admin_username: 'system',
        action: 'B',
        target_type: '',
        target_id: '',
        summary: 'satu',
        meta: null,
        created_at: '1767225600001'
      }
    ]
  });
  assert.deepEqual(recent(), [
    {
      id: 'adm_b',
      timestamp: new Date(1767225600002).toISOString(),
      adminId: 'usr_2',
      adminUsername: 'bbb',
      action: 'A',
      targetType: 't',
      targetId: '2',
      summary: 'dua',
      meta: { x: 1 }
    },
    {
      id: 'adm_a',
      timestamp: new Date(1767225600001).toISOString(),
      adminId: null,
      adminUsername: 'system',
      action: 'B',
      targetType: '',
      targetId: '',
      summary: 'satu',
      meta: null
    }
  ]);
});

test('hidrasi tidak memuat lebih dari 200 entri', () => {
  const rows = Array.from({ length: 205 }, (_, i) => ({
    id: `adm_${i}`,
    admin_user_id: null,
    admin_username: 'system',
    action: 'BULK',
    target_type: '',
    target_id: '',
    summary: '',
    meta: null,
    created_at: String(1767225600000 + i)
  }));
  middleware.stateSlice.apply({ rows });
  assert.equal(recent().length, 200);
  assert.equal(recent()[0].id, 'adm_0');
});

test('fetch hidrasi yang gagal dicatat dan menghasilkan daftar kosong, tidak melempar', async () => {
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  let res;
  try {
    res = await middleware.stateSlice.fetch(failingPool());
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(res, { rows: [] });
  assert.ok(errors.some(line => line.includes('gagal memuat audit dari database')));
});

test('memori tetap maksimal 200 entri dengan entri terbaru di depan', () => {
  quietly(() => {
    for (let i = 0; i < 201; i += 1) {
      middleware.recordAdminAudit({ adminUser: admin, action: 'CAP', targetType: 'n', targetId: String(i), summary: '' });
    }
  });
  const logs = recent();
  assert.equal(logs.length, 200);
  assert.equal(logs[0].targetId, '200');
  assert.equal(logs[199].targetId, '1');
});
