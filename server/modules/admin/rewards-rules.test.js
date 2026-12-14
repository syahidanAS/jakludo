// Tes API admin aturan hadiah Coins (B9): autentikasi, izin keuangan, validasi, dan audit.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-rewards-admin-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const { server, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const usersApi = () => require('../users');
const authApi = () => require('../auth');
const rewards = require('../rewards');
const middleware = require('./middleware');
const quizEngine = require('../quiz/engine');
const chessEngine = require('../chess/engine');
const snakesEngine = require('../snakes/engine');

let url = '';

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  chessEngine.stopAllTimers();
  snakesEngine.stopAllTimers();
  quizEngine.stopAllTimers();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function apiJson(route, { method = 'GET', token = '', body = undefined } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${url}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

let counter = 0;
// Admin: role 'admin' di akun. permissions null = izin penuh (tanpa daftar izin), array = izin terbatas.
async function createUser(prefix, { admin = false, permissions = null } = {}) {
  counter += 1;
  const name = `${prefix}${counter}`;
  const res = await authApi().registerUser({
    username: name,
    email: `${name}@playgo.test`,
    password: 'Password#123',
    name,
    requireEmailVerification: false
  });
  assert.ok(res.user, 'registrasi test gagal');
  if (admin) await usersApi().setUserRole(res.user.id, 'admin');
  if (admin && permissions) usersApi().setAdminPermissionsInState(res.user.id, permissions);
  return { id: res.user.id, token: res.token };
}

const adminUser = () => createUser('rwadmin', { admin: true });
const playerUser = () => createUser('rwplayer');

function auditFor(action, targetId) {
  return middleware.getRecentAuditLogs(200).filter(entry => entry.action === action && entry.targetId === targetId);
}

test('tanpa token dan non-admin ditolak: 401 dan 403', async () => {
  const player = await playerUser();
  assert.equal((await apiJson('/api/admin/rewards/rules')).status, 401);
  assert.equal((await apiJson('/api/admin/rewards/rules/ludo', { method: 'PUT', body: { rules: {} } })).status, 401);
  assert.equal((await apiJson('/api/admin/rewards/rules', { token: player.token })).status, 403);
  assert.equal((await apiJson('/api/admin/rewards/rules/ludo/reset', { method: 'POST', token: player.token })).status, 403);
});

test('admin tanpa izin keuangan ditolak 403; izin finance.view hanya membaca', async () => {
  const noFinance = await createUser('rwnofin', { admin: true, permissions: ['weekly_rewards.view'] });
  assert.equal((await apiJson('/api/admin/rewards/rules', { token: noFinance.token })).status, 403);

  const viewer = await createUser('rwview', { admin: true, permissions: ['finance.view'] });
  const read = await apiJson('/api/admin/rewards/rules', { token: viewer.token });
  assert.equal(read.status, 200);
  const current = rewards.getRules('quiz');
  const denied = await apiJson('/api/admin/rewards/rules/quiz', {
    method: 'PUT',
    token: viewer.token,
    body: { rules: { ...current, win: 12 } }
  });
  assert.equal(denied.status, 403);
  assert.equal(rewards.getRules('quiz').win, 10);
  assert.equal((await apiJson('/api/admin/rewards/rules/quiz/reset', { method: 'POST', token: viewer.token })).status, 403);
});

test('GET menampilkan semua game dengan sumber config sebelum ada perubahan', async () => {
  const admin = await adminUser();
  const res = await apiJson('/api/admin/rewards/rules', { token: admin.token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.rules.map(r => r.game), ['ludo', 'quiz', 'chess', 'snakes']);
  for (const entry of res.data.rules) {
    assert.equal(entry.source, 'config');
    assert.deepEqual(entry.rules, entry.defaults);
  }
});

test('PUT mengubah aturan, GET membacanya lagi, dan perubahan masuk audit dengan nilai lama dan baru', async () => {
  const admin = await adminUser();
  const before = auditFor('REWARD_RULES_UPDATE', 'ludo').length;
  const next = JSON.parse(JSON.stringify(rewards.getRules('ludo')));
  next.placement[2] = [40, 5];
  next.dailyBonus = 7;

  const res = await apiJson('/api/admin/rewards/rules/ludo', { method: 'PUT', token: admin.token, body: { rules: next } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.rule.source, 'database');
  assert.equal(res.data.rule.rules.dailyBonus, 7);

  const read = await apiJson('/api/admin/rewards/rules', { token: admin.token });
  const ludo = read.data.rules.find(r => r.game === 'ludo');
  assert.deepEqual(ludo.rules.placement[2], [40, 5]);
  assert.equal(ludo.source, 'database');
  assert.equal(ludo.updatedBy, admin.id);

  const logs = auditFor('REWARD_RULES_UPDATE', 'ludo');
  assert.equal(logs.length, before + 1);
  assert.deepEqual(logs[0].meta.before.placement[2], [30, 5], 'nilai lama tercatat');
  assert.deepEqual(logs[0].meta.after.placement[2], [40, 5], 'nilai baru tercatat');
  assert.equal(logs[0].adminId, admin.id);
});

test('PUT countBotMatches: tersimpan dan terbaca lagi; payload format lama tetap diterima; soloBots tetap dikunci', async () => {
  const admin = await adminUser();
  const current = JSON.parse(JSON.stringify(rewards.getRules('chess')));

  const on = await apiJson('/api/admin/rewards/rules/chess', { method: 'PUT', token: admin.token, body: { rules: { ...current, countBotMatches: true } } });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  assert.equal(on.data.rule.rules.countBotMatches, true);
  const read = await apiJson('/api/admin/rewards/rules', { token: admin.token });
  assert.equal(read.data.rules.find(r => r.game === 'chess').rules.countBotMatches, true);

  // Payload dari panel lama (tanpa countBotMatches, masih memuat botOpponent / winnerMustBeHuman) tetap valid
  const { countBotMatches, ...withoutFlag } = current;
  const legacy = await apiJson('/api/admin/rewards/rules/chess', {
    method: 'PUT',
    token: admin.token,
    body: { rules: { ...withoutFlag, botOpponent: 'none', winnerMustBeHuman: true } }
  });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.data));
  assert.equal(legacy.data.rule.rules.countBotMatches, false, 'flag yang tidak dikirim memakai default');

  const locked = await apiJson('/api/admin/rewards/rules/chess', { method: 'PUT', token: admin.token, body: { rules: { ...current, soloBots: 'never' } } });
  assert.equal(locked.status, 400);
  assert.match(locked.data.error || locked.data.message || JSON.stringify(locked.data), /soloBots: tidak boleh diubah/);

  const reset = await apiJson('/api/admin/rewards/rules/chess/reset', { method: 'POST', token: admin.token });
  assert.equal(reset.status, 200);
});

test('PUT dengan input salah ditolak 400, aturan dan audit tidak berubah', async () => {
  const admin = await adminUser();
  const before = auditFor('REWARD_RULES_UPDATE', 'quiz').length;
  const bad = [
    { ...rewards.getRules('quiz'), win: -1 },
    { ...rewards.getRules('quiz'), win: '10' },
    { ...rewards.getRules('quiz'), win: 5000 },
    { ...rewards.getRules('quiz'), kind: 'placement' },
    { ...rewards.getRules('quiz'), extra: true }
  ];
  for (const rules of bad) {
    const res = await apiJson('/api/admin/rewards/rules/quiz', { method: 'PUT', token: admin.token, body: { rules } });
    assert.equal(res.status, 400, JSON.stringify(rules));
    assert.match(res.data.error, /Aturan tidak valid/);
  }
  const missing = await apiJson('/api/admin/rewards/rules/quiz', { method: 'PUT', token: admin.token, body: {} });
  assert.equal(missing.status, 400);

  assert.equal(rewards.getRules('quiz').win, 10);
  assert.equal(auditFor('REWARD_RULES_UPDATE', 'quiz').length, before);
});

test('game tidak dikenal memberi 404', async () => {
  const admin = await adminUser();
  const res = await apiJson('/api/admin/rewards/rules/tetris', { method: 'PUT', token: admin.token, body: { rules: {} } });
  assert.equal(res.status, 404);
  const reset = await apiJson('/api/admin/rewards/rules/tetris/reset', { method: 'POST', token: admin.token });
  assert.equal(reset.status, 404);
});

test('reset mengembalikan Ludo ke config dan dicatat di audit', async () => {
  const admin = await adminUser();
  const res = await apiJson('/api/admin/rewards/rules/ludo/reset', { method: 'POST', token: admin.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.rule.source, 'config');
  assert.deepEqual(res.data.rule.rules.placement[2], [30, 5]);
  assert.equal(rewards.getRules('ludo').dailyBonus, 5);

  const logs = auditFor('REWARD_RULES_RESET', 'ludo');
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0].meta.before.placement[2], [40, 5]);
  assert.deepEqual(logs[0].meta.after.placement[2], [30, 5]);
});

test('GET menampilkan override yang dibuang beserta alasannya; reset menghapus peringatan', async () => {
  const admin = await adminUser();
  const stored = JSON.parse(JSON.stringify(rewards.getDefaultRules('snakes')));
  stored.kunciLama = 3;
  const original = console.error;
  console.error = () => {};
  try {
    rewards.stateSlice.apply({
      rows: [{ game: 'snakes', rules: stored, updated_at: new Date('2031-01-02T00:00:00.000Z'), updated_by: 'adm_lama' }]
    });
  } finally {
    console.error = original;
  }

  const listed = await apiJson('/api/admin/rewards/rules', { token: admin.token });
  assert.equal(listed.status, 200);
  const snakes = listed.data.rules.find(entry => entry.game === 'snakes');
  assert.equal(snakes.source, 'config');
  assert.equal(snakes.droppedOverride.reason, 'kunciLama tidak dikenal');
  assert.equal(snakes.droppedOverride.savedAt, '2031-01-02T00:00:00.000Z');
  assert.match(snakes.droppedOverride.droppedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(listed.data.rules.find(entry => entry.game === 'ludo').droppedOverride, null);

  const reset = await apiJson('/api/admin/rewards/rules/snakes/reset', { method: 'POST', token: admin.token });
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  assert.equal(reset.data.rule.droppedOverride, null);
  assert.equal(reset.data.rule.source, 'config');
});
