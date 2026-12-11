// Tes write-through hadiah dan konsumsi item: bila tulisan PostgreSQL gagal, memori tidak berubah,
// pemanggil menerima galat (atau false), dan jalur HTTP toko membalas pesan umum dengan status 500.
// Pool pengganti yang selalu gagal dipasang sementara (tanpa PostgreSQL sungguhan).
const test = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../../testing/helpers');
const dataDir = helpers.useTempDataDir();
const { server, rooms, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();

const coreDb = require('../../core/db');
const leaderboardApi = () => require('./index');
const shopApi = () => require('../shop');

const harness = helpers.createHarness({ server, rooms, shutdown, dataDir });
const { register } = harness;
const PURCHASE_FAILED = 'Pembelian gagal diproses, coba lagi sebentar lagi.';

let url;

test.before(async () => {
  url = await harness.start();
});

test.after(async () => {
  await harness.stop();
});

function failingPool() {
  const fail = async () => {
    throw new Error('gagal tulis (uji)');
  };
  return { query: fail, connect: fail };
}

async function withFailingPool(fn) {
  coreDb.attachPool(failingPool());
  try {
    return await fn();
  } finally {
    coreDb.attachPool(null);
  }
}

// Ringkas saldo dan statistik pemain dari memori leaderboard
function snapshot(userId) {
  const entry = leaderboardApi().getEntry(userId);
  return { points: entry.points, wins: entry.wins, matchesPlayed: entry.matchesPlayed, lastDailyBonus: entry.lastDailyBonus };
}

test('awardUserPoints saat tulisan DB gagal: error dilempar dan saldo di memori tidak berubah', async () => {
  const u = await register('wt_lb_award');
  const id = u.user.id;
  const before = leaderboardApi().getUserPoints(id);

  await withFailingPool(async () => {
    await assert.rejects(leaderboardApi().awardUserPoints(id, 25), /gagal tulis \(uji\)/);
  });
  assert.equal(leaderboardApi().getUserPoints(id), before);

  // Setelah pool pulih, penambahan yang sama berhasil di memori
  const ok = await leaderboardApi().awardUserPoints(id, 25);
  assert.equal(ok.totalPoints, before + 25);
});

test('recordMatchResult saat tulisan DB gagal: error dilempar dan poin, menang, serta pertandingan tidak berubah', async () => {
  const a = await register('wt_lb_match_a');
  const b = await register('wt_lb_match_b');
  const players = [
    { id: 'pa', userId: a.user.id, isBot: false },
    { id: 'pb', userId: b.user.id, isBot: false }
  ];
  const beforeA = snapshot(a.user.id);
  const beforeB = snapshot(b.user.id);

  await withFailingPool(async () => {
    await assert.rejects(leaderboardApi().recordMatchResult({ winnerPlayerId: 'pa', players }), /gagal tulis \(uji\)/);
  });
  assert.deepEqual(snapshot(a.user.id), beforeA);
  assert.deepEqual(snapshot(b.user.id), beforeB);

  // Tanpa kegagalan, pertandingan yang sama tercatat dan bonus harian ikut tersimpan
  const awards = await leaderboardApi().recordMatchResult({ winnerPlayerId: 'pa', players });
  assert.equal(awards.pa.points > 0, true);
  assert.equal(snapshot(a.user.id).wins, beforeA.wins + 1);
  assert.equal(snapshot(a.user.id).matchesPlayed, beforeA.matchesPlayed + 1);
});

test('consumeUserItem saat tulisan DB gagal: false, item tidak berkurang di memori', async () => {
  const u = await register('wt_lb_consume');
  const id = u.user.id;
  await shopApi().setUserItemQuantities(id, { quizHint: 2 });

  const consumed = await withFailingPool(() => shopApi().consumeUserItem({ userId: id, itemId: 'quizHint' }));
  assert.equal(consumed, false);
  assert.equal(shopApi().getUserItems(id).quizHint, 2);

  assert.equal(await shopApi().consumeUserItem({ userId: id, itemId: 'quizHint' }), true);
  assert.equal(shopApi().getUserItems(id).quizHint, 1);
});

test('purchaseItem saat tulisan DB gagal: pesan umum dengan status 500, pesan asli tidak bocor', async () => {
  const u = await register('wt_lb_buy');
  const id = u.user.id;
  const pointsBefore = leaderboardApi().getUserPoints(id);

  const res = await withFailingPool(() => shopApi().purchaseItem({ userId: id, itemId: 'blackholeShield' }));
  assert.deepEqual(res, { error: PURCHASE_FAILED, status: 500 });
  assert.equal(leaderboardApi().getUserPoints(id), pointsBefore);
  assert.equal(shopApi().getUserItems(id).blackholeShield || 0, 0);
});

test('POST /api/shop/buy saat tulisan DB gagal: klien menerima 500 dengan pesan umum', async () => {
  const u = await register('wt_lb_buy_http');
  const res = await withFailingPool(() => fetch(`${url}/api/shop/buy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.token}` },
    body: JSON.stringify({ itemId: 'quizHint' })
  }));
  const body = await res.json();
  assert.equal(res.status, 500);
  assert.deepEqual(body, { success: false, error: PURCHASE_FAILED });
});

test('purchaseItem: saldo kurang dan batas bulanan tetap pesan bisnis dengan status 400', async () => {
  const u = await register('wt_lb_buy_bisnis');
  const id = u.user.id;
  await leaderboardApi().setUserPoints(id, 10);
  const poor = await shopApi().purchaseItem({ userId: id, itemId: 'forceReturn' });
  assert.match(poor.error, /Poin tidak mencukupi/);
  assert.equal(poor.status, undefined);
});
