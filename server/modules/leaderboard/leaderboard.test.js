// Integration test poin leaderboard dari hasil pertandingan (dipecah dari server/test/server.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const leaderboardApi = () => require('./index');

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });
const { register } = harness;

let url;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

test('menang melawan bot tidak memberi poin; hanya akun terdaftar yang dicatat', async () => {
  const u1 = await register('pemain_satu');
  const u2 = await register('pemain_dua');
  assert.equal(u1.success, true);
  const before = leaderboardApi().getLeaderboard().find(e => e.userId === u1.user.id).points;

  await leaderboardApi().recordMatchResult({ winnerPlayerId: 'p1', players: [{ id: 'p1', userId: u1.user.id }, { id: 'bot', isBot: true }] });
  assert.equal(leaderboardApi().getLeaderboard().find(e => e.userId === u1.user.id).points, before);

  await leaderboardApi().recordMatchResult({ winnerPlayerId: 'p1', players: [{ id: 'p1', userId: u1.user.id }, { id: 'p2', userId: u2.user.id }, { id: 'g', name: 'tamu' }] });
  const board = leaderboardApi().getLeaderboard();
  assert.equal(board.find(e => e.userId === u1.user.id).points, before + 30 + 5, 'peringkat 1 + bonus harian pertama');
  assert.ok(!board.some(e => e.username === 'tamu'));
});

test('poin akhir mengikuti peringkat dan jumlah pemain', async () => {
  const users = [await register('rank_satu'), await register('rank_dua'), await register('rank_tiga'), await register('rank_empat')];
  const pts = u => leaderboardApi().getLeaderboard().find(e => e.userId === u.user.id).points;
  const before = users.map(pts);
  const players = users.map((u, i) => ({ id: 'r' + i, userId: u.user.id }));

  await leaderboardApi().recordMatchResult({ winnerPlayerId: 'r2', players, ranking: ['r2', 'r0', 'r3', 'r1'] });
  // Termasuk bonus harian +5 karena ini permainan pertama mereka hari ini
  assert.deepEqual(users.map((u, i) => pts(u) - before[i]), [25, 10, 35, 20]);

  // Dua pemain: yang kalah hanya dapat 5 (bonus harian sudah diambil)
  const mid = users.map(pts);
  await leaderboardApi().recordMatchResult({ winnerPlayerId: 'r0', players: players.slice(0, 2) });
  assert.deepEqual([pts(users[0]) - mid[0], pts(users[1]) - mid[1]], [30, 5]);
});

test('bonus harian 5 poin hanya sekali per hari (WIB) dan tidak untuk pemain OUT', async () => {
  const a = await register('harian_a');
  const b = await register('harian_b');
  const pts = u => leaderboardApi().getLeaderboard().find(e => e.userId === u.user.id).points;
  const day1 = Date.UTC(2030, 0, 1, 10, 0); // 1 Jan 17.00 WIB
  const players = [{ id: 'a', userId: a.user.id }, { id: 'b', userId: b.user.id, isOut: true }];

  const before = [pts(a), pts(b)];
  const awards = await leaderboardApi().recordMatchResult({ winnerPlayerId: 'a', players, now: day1 });
  assert.deepEqual(awards, { a: { points: 30, dailyBonus: 5 }, b: { points: 5, dailyBonus: 0 } });
  assert.deepEqual([pts(a) - before[0], pts(b) - before[1]], [35, 5]);

  // Masih hari yang sama (23.30 WIB): tidak dapat bonus lagi
  const again = await leaderboardApi().recordMatchResult({ winnerPlayerId: 'a', players, now: day1 + 6.5 * 3600 * 1000 });
  assert.equal(again.a.dailyBonus, 0);

  // Lewat tengah malam WIB (00.30 WIB = 17.30 UTC hari sebelumnya): dapat bonus lagi
  const nextDay = await leaderboardApi().recordMatchResult({ winnerPlayerId: 'a', players, now: day1 + 7.5 * 3600 * 1000 });
  assert.equal(nextDay.a.dailyBonus, 5);
});

test('deductUserPoints: saldo kurang ditolak; tulisan DB gagal melempar error dan saldo memori tetap', async () => {
  const lb = leaderboardApi();
  const u = await register('pemain_kurang');
  const before = lb.getUserPoints(u.user.id);
  assert.equal(await lb.deductUserPoints(u.user.id, before + 1), null);
  assert.equal(lb.getUserPoints(u.user.id), before);

  // Pool pengganti yang selalu gagal menulis: memori tidak boleh berkurang, error harus sampai ke pemanggil.
  const coreDb = require('../../core/db');
  coreDb.attachPool({ query: async () => { throw new Error('gagal tulis (uji)'); } });
  try {
    await assert.rejects(lb.deductUserPoints(u.user.id, 5), /gagal tulis \(uji\)/);
  } finally {
    coreDb.attachPool(null);
  }
  assert.equal(lb.getUserPoints(u.user.id), before);

  assert.deepEqual(await lb.deductUserPoints(u.user.id, 5), { previous: before, current: before - 5 });
  assert.equal(lb.getUserPoints(u.user.id), before - 5);
});
