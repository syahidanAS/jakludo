'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playgo-weekly-rewards-test-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const { server, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const usersApi = () => require('../users');
const authApi = () => require('../auth');
const leaderboardApi = () => require('../leaderboard');
const economyStore = require('../economy/store');
const ludoSkins = require('../ludo/skins');
const adminMiddleware = require('../admin/middleware');
const quizEngine = require('../quiz/engine');
const chessEngine = require('../chess/engine');
const snakesEngine = require('../snakes/engine');

const wrStore = require('./store');
const wrTime = require('./time');
const wrEconomy = require('./economy');
const wrDefaults = require('./defaults');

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

async function apiJson(route, { method = 'GET', token = '', body = undefined, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';
  const res = await fetch(`${url}${route}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, headers: res.headers, data, rawText: text };
}

let userCounter = 0;
async function createTestUser(prefix = 'wr_user', { admin = false, permissions = null } = {}) {
  userCounter++;
  const username = `${prefix}_${userCounter}`;
  const res = await authApi().registerUser({
    username,
    email: `${username}@playgo.test`,
    password: 'Password#123',
    name: `Tester ${userCounter}`
  });
  assert.ok(res.user, 'Registrasi user test gagal');
  if (admin) {
    await usersApi().setUserRole(res.user.id, 'admin');
    if (permissions) {
      usersApi().setAdminPermissionsInState(res.user.id, permissions);
    }
  }
  return {
    user: usersApi().findUserById(res.user.id),
    token: res.token
  };
}

function resetStores() {
  economyStore.resetForTests();
  wrStore.resetForTests();
}

test('1 & 2. Global ON/OFF dan kontrol independen Daily Roulette, Weekly Streak, dan Mystery Box', async () => {
  resetStores();
  const { user } = await createTestUser('global_ctrl');
  const mondayNoon = Date.parse('2026-11-30T12:00:00+07:00');

  // Matikan global -> UI state unavailable, spin ditolak
  await wrStore.updateGlobalSettings({ enabled: false }, user);
  const stOff = wrStore.getPlayerStatus(user.id, { nowMs: mondayNoon });
  assert.equal(stOff.eventState, 'unavailable');
  assert.equal(stOff.visible, false);
  await assert.rejects(
    () => wrStore.claimDailyRoulette({ userId: user.id, nowMs: mondayNoon }),
    err => err.status === 403
  );

  // Aktifkan global, namun matikan Daily Roulette saja -> Streak direct claim tetap bisa
  await wrStore.updateGlobalSettings({
    enabled: true,
    dailyRouletteEnabled: false,
    weeklyStreakEnabled: true,
    mysteryBoxEnabled: true
  }, user);
  const stNoSpin = wrStore.getPlayerStatus(user.id, { nowMs: mondayNoon });
  assert.equal(stNoSpin.eventState, 'active');
  assert.equal(stNoSpin.dailySpinState, 'disabled');
  assert.equal(stNoSpin.canClaimStreakDirect, true);
  await assert.rejects(
    () => wrStore.claimDailyRoulette({ userId: user.id, nowMs: mondayNoon }),
    err => err.status === 403
  );

  const streakRes = await wrStore.claimWeeklyStreakDay({ userId: user.id, nowMs: mondayNoon });
  assert.equal(streakRes.success, true);
  assert.equal(streakRes.status.weeklyStreak.completedCount, 1);

  // Aktifkan Roulette, matikan Mystery Box -> Mystery Box tidak bisa dibuka
  await wrStore.updateGlobalSettings({ dailyRouletteEnabled: true, mysteryBoxEnabled: false }, user);
  await assert.rejects(
    () => wrStore.openMysteryBox({ userId: user.id, boxId: 'weekly_mystery_box', nowMs: mondayNoon }),
    err => err.status === 403
  );
});

test('3, 4 & 5. Campaign scheduled activation, automatic expiration, dan pause/resume menjaga hadiah lama', async () => {
  resetStores();
  const { user: admin } = await createTestUser('sched_admin', { admin: true });
  const { user: player } = await createTestUser('sched_player');

  // Nonaktifkan default sementara untuk menguji kampanye terjadwal khusus
  await wrStore.setCampaignManualStatus('camp_weekly_default', 'ended', admin);

  const startAt = '2026-12-05T10:00:00+07:00';
  const endAt = '2026-12-12T10:00:00+07:00';
  const camp = await wrStore.createCampaign({
    name: 'Holiday Special Rewards',
    timezone: 'Asia/Jakarta',
    startAt,
    endAt
  }, admin);
  await wrStore.publishCampaign(camp.id, { notes: 'Release v1', activateStatus: 'scheduled' }, admin);

  // Sebelum startAt -> upcoming / scheduled
  const beforeStart = Date.parse('2026-12-05T09:59:00+07:00');
  assert.equal(wrStore.getPlayerStatus(player.id, { nowMs: beforeStart }).eventState, 'upcoming');
  await assert.rejects(
    () => wrStore.claimDailyRoulette({ userId: player.id, nowMs: beforeStart }),
    err => err.status === 409
  );

  // Sesudah startAt -> active otomatis & pemain dapat klaim
  const afterStart = Date.parse('2026-12-05T10:05:00+07:00');
  assert.equal(wrStore.getPlayerStatus(player.id, { nowMs: afterStart }).eventState, 'active');
  const beforeCoins = leaderboardApi().getUserPoints(player.id);
  const spinRes = await wrStore.claimDailyRoulette({
    userId: player.id,
    nowMs: afterStart,
    rngIntFn: () => 0
  });
  assert.equal(spinRes.success, true);
  const coinsAfterFirstClaim = leaderboardApi().getUserPoints(player.id);
  assert.ok(coinsAfterFirstClaim >= beforeCoins);

  // Pause event -> blokir spin baru pada hari berikutnya, tapi hadiah lama utuh
  const day2 = Date.parse('2026-12-06T10:05:00+07:00');
  await wrStore.setCampaignManualStatus(camp.id, 'paused', admin, day2);
  assert.equal(wrStore.getPlayerStatus(player.id, { nowMs: day2 }).eventState, 'paused');
  await assert.rejects(
    () => wrStore.claimDailyRoulette({ userId: player.id, nowMs: day2 }),
    err => err.status === 409
  );
  assert.equal(leaderboardApi().getUserPoints(player.id), coinsAfterFirstClaim, 'Saldo lama tidak boleh ditarik saat pause');

  // Resume event -> dapat spin lagi pada hari ke-2
  await wrStore.setCampaignManualStatus(camp.id, 'active', admin, day2);
  const spin2 = await wrStore.claimDailyRoulette({ userId: player.id, nowMs: day2, rngIntFn: () => 0 });
  assert.equal(spin2.success, true);

  // Setelah endAt -> otomatis berakhir (ended) dan menolak klaim
  const afterEnd = Date.parse('2026-12-12T10:00:01+07:00');
  assert.equal(wrStore.getPlayerStatus(player.id, { nowMs: afterEnd }).eventState, 'ended');
  await assert.rejects(
    () => wrStore.claimDailyRoulette({ userId: player.id, nowMs: afterEnd }),
    err => err.status === 409
  );
});

test('6 & 7. Draft edits terisolasi dari live player dan Publish menghasilkan versi immutable baru', async () => {
  resetStores();
  const { user: admin } = await createTestUser('ver_admin', { admin: true });
  const { user: player } = await createTestUser('ver_player');
  const day1 = Date.parse('2026-11-30T11:00:00+07:00');

  const liveCamp = wrStore.getCampaignById('camp_weekly_default');
  assert.equal(liveCamp.publishedVersion, 1);

  // Edit draft menjadi nama baru + hadiah Coins 99 pada slot pertama, TANPA publish
  const editedSlots = JSON.parse(JSON.stringify(liveCamp.draftConfig.rouletteSlots));
  editedSlots[0].quantity = 99;
  await wrStore.updateCampaignDraft(liveCamp.id, {
    name: 'DRAFT BELUM PUBLISH',
    draftConfig: { ...liveCamp.draftConfig, eventName: 'DRAFT BELUM PUBLISH', rouletteSlots: editedSlots }
  }, admin);

  // Status pemain HARUS tetap memakai v1 yang terbit, BUKAN draft
  const pStatusBefore = wrStore.getPlayerStatus(player.id, { nowMs: day1 });
  assert.equal(pStatusBefore.campaign.name, 'PlayGo Weekly Rewards');
  assert.equal(pStatusBefore.campaign.publishedVersion, 1);

  const claimV1 = await wrStore.claimDailyRoulette({ userId: player.id, nowMs: day1 });
  assert.equal(claimV1.claim.configVersion, 1);
  assert.notEqual(claimV1.claim.rewardQuantity, 99);

  // Sekarang Publish -> menjadi v2, dan klaim lama di ledger tetap v1
  const pubRes = await wrStore.publishCampaign(liveCamp.id, { notes: 'Promosi v2' }, admin);
  assert.equal(pubRes.version.version, 2);

  const pStatusAfter = wrStore.getPlayerStatus(player.id, { nowMs: day1 });
  assert.equal(pStatusAfter.campaign.name, 'DRAFT BELUM PUBLISH');
  assert.equal(pStatusAfter.campaign.publishedVersion, 2);

  const claimsHistory = wrStore.listClaims({ player: player.id });
  const v1Row = claimsHistory.items.find(c => c.id === claimV1.claim.id);
  assert.equal(v1Row.configVersion, 1);

  const versions = wrStore.listCampaignVersions(liveCamp.id);
  assert.equal(versions.length, 2);
  assert.equal(versions[0].version, 2);
  assert.equal(versions[1].version, 1);
  assert.equal(versions[1].configSnapshot.eventName, 'PlayGo Weekly Rewards');
});

test('8 & 9. Validasi probabilitas 100%, penolakan qty negatif, tambah/hapus slot, inactive skip & displayOrder neutrality', async () => {
  resetStores();
  const { user: admin } = await createTestUser('prob_admin', { admin: true });
  const cfg = wrDefaults.createDefaultCampaignConfig();

  // Probabilitas != 100% ditolak saat validasi/publish
  const badProbCfg = JSON.parse(JSON.stringify(cfg));
  badProbCfg.rouletteSlots[0].probability = 10; // Total jadi 65%
  const camp = await wrStore.createCampaign({ name: 'Test Prob', draftConfig: badProbCfg }, admin);
  await assert.rejects(
    () => wrStore.publishCampaign(camp.id, {}, admin),
    err => err.status === 400
  );

  // Qty negatif ditolak
  const negCfg = JSON.parse(JSON.stringify(cfg));
  negCfg.rouletteSlots[0].quantity = -5;
  await assert.rejects(
    () => wrStore.updateCampaignDraft(camp.id, { draftConfig: negCfg }, admin),
    err => err.status === 400
  );

  // Tambah slot baru + nonaktifkan slot lama + acak displayOrder:
  // Slot nonaktif 50% tidak ikut undian; 2 slot aktif masing-masing 50% tetap dipilih merata terlepas dari displayOrder
  const customCfg = JSON.parse(JSON.stringify(cfg));
  customCfg.rouletteSlots = [
    { id: 'slot_b', name: 'Slot B', rewardType: 'coins', icon: '🪙', quantity: 2, probability: 50, displayColor: '#111', displayOrder: 99, isActive: true },
    { id: 'slot_inactive', name: 'Slot Nonaktif', rewardType: 'coins', icon: '❌', quantity: 50, probability: 75, displayColor: '#222', displayOrder: 1, isActive: false },
    { id: 'slot_a', name: 'Slot A', rewardType: 'diamonds', icon: '💎', quantity: 1, probability: 50, displayColor: '#333', displayOrder: 2, isActive: true }
  ];
  const val = wrEconomy.validateCampaignConfig(customCfg);
  assert.equal(val.valid, true);
  assert.equal(val.rouletteActiveSum, 100);

  const pool1 = wrEconomy.resolveEligiblePool(customCfg.rouletteSlots);
  assert.equal(pool1.length, 2, 'Slot nonaktif tidak boleh ikut seleksi');

  // Balikkan displayOrder secara ekstrem -> bucket bobot & hasil pilihan untuk roll tetap identik!
  customCfg.rouletteSlots[0].displayOrder = 1;
  customCfg.rouletteSlots[2].displayOrder = 500;
  const pool2 = wrEconomy.resolveEligiblePool(customCfg.rouletteSlots);
  for (let roll = 0; roll < 10000; roll += 500) {
    const p1 = wrEconomy.selectWeightedEntry(pool1, () => roll);
    const p2 = wrEconomy.selectWeightedEntry(pool2, () => roll);
    assert.equal(p1.entry.id, p2.entry.id, 'displayOrder tidak boleh memengaruhi seleksi RNG');
  }
});

test('10, 14, 17. Progres streak 7 hari penuh membuka Weekly Mystery Box, bonus 7 hari, dan batas maxClaimsPerPlayer', async () => {
  resetStores();
  const { user: admin } = await createTestUser('streak_admin', { admin: true });
  const { user: player } = await createTestUser('streak_player');

  // Aktifkan bonus 7 hari (+5 Coins) di kampanye utama
  const c = wrStore.getCampaignById('camp_weekly_default');
  const nextCfg = JSON.parse(JSON.stringify(c.draftConfig));
  nextCfg.weeklyStreak.completionBonus = {
    enabled: true,
    rewardName: 'Bonus Sempurna 7 Hari',
    rewardType: 'coins',
    quantity: 5,
    icon: '✨',
    description: 'Bonus completion'
  };
  await wrStore.updateCampaignDraft(c.id, { draftConfig: nextCfg }, admin);
  await wrStore.publishCampaign(c.id, { notes: 'Enable 7-day completion bonus' }, admin);

  // Senin 2026-11-30 s/d Minggu 2026-12-06 (7 hari dalam 1 siklus mingguan)
  const startMs = Date.parse('2026-11-30T10:00:00+07:00');
  for (let day = 0; day < 7; day++) {
    const nowMs = startMs + day * 86400000;
    const stBefore = wrStore.getPlayerStatus(player.id, { nowMs });
    if (day < 6) {
      assert.equal(stBefore.mysteryBoxState, 'locked');
    }
    const res = await wrStore.claimDailyRoulette({ userId: player.id, nowMs });
    assert.equal(res.status.weeklyStreak.completedCount, day + 1);
    if (day < 6) {
      assert.equal(res.status.mysteryBoxState, 'locked');
    } else {
      assert.equal(res.status.weeklyStreakState, 'completed');
      assert.equal(res.status.weeklyStreak.bonusClaimed, true);
      assert.equal(res.status.mysteryBoxState, 'available');
      assert.ok(res.streakClaims.some(x => x.source === 'streak_bonus' && x.rewardQuantity === 5));
    }
  }

  // Sebelum dibuka, cek eligible membuka Mystery Box pada Minggu ke-7
  const sundayMs = startMs + 6 * 86400000 + 3600000;
  const openRes = await wrStore.openMysteryBox({
    userId: player.id,
    boxId: 'weekly_mystery_box',
    nowMs: sundayMs
  });
  assert.equal(openRes.success, true);
  assert.equal(openRes.status.mysteryBoxState, 'completed');

  // Klaim ke-2 Weekly Mystery Box pada minggu yang sama HARUS ditolak (Scenario 17)
  await assert.rejects(
    () => wrStore.openMysteryBox({ userId: player.id, boxId: 'weekly_mystery_box', nowMs: sundayMs }),
    err => err.status === 409
  );
});

test('11, 12, 13. Katalog skin dinamis, kompensasi duplikat, redistribusi probabilitas, & kadaluarsa trial skin', async () => {
  resetStores();
  const { user: admin } = await createTestUser('skin_admin', { admin: true });
  const { user: player } = await createTestUser('skin_player');

  // Pastikan katalog skin dibaca live dari ludo_skins (mis. classic_gold & ruby_crystal adalah Common)
  const commonSkins = ludoSkins.listLudoSkins().filter(s => s.rarity === 'Common');
  assert.ok(commonSkins.length >= 2);

  // Berikan semua skin Common ke player secara permanen agar menguji kompensasi duplikat!
  const t0 = Date.parse('2026-12-01T12:00:00+07:00');
  for (const sk of commonSkins) {
    await ludoSkins.grantLudoSkinEntitlement({
      userId: player.id,
      skinId: sk.id,
      permanent: true,
      nowMs: t0
    });
  }

  // Setup box khusus dengan 50% Permanent Common Skin (duplikat -> +4 Diamonds) dan 50% 10 Coins
  const camp = await wrStore.createCampaign({
    name: 'Skin Edge Case Campaign',
    draftConfig: {
      ...wrDefaults.createDefaultCampaignConfig(),
      mysteryBoxes: [
        {
          id: 'test_skin_box',
          name: 'Skin Test Box',
          description: 'Box uji duplikat',
          rarityTheme: 'Epic',
          isActive: true,
          maxClaimsPerPlayer: 5,
          eligibilityType: 'open',
          rewards: [
            {
              id: 'r_common_skin',
              name: 'Common Skin',
              rewardType: 'ludo_skin',
              quantity: 1,
              probability: 50,
              icon: '👑',
              rarity: 'Common',
              skinSelectionMode: 'by_rarity',
              skinRarity: 'Common',
              duplicateCompensation: { enabled: true, rewardType: 'diamonds', quantity: 4 },
              isActive: true
            },
            {
              id: 'r_coins',
              name: 'Coins',
              rewardType: 'coins',
              quantity: 10,
              probability: 50,
              icon: '🪙',
              rarity: 'Common',
              isActive: true
            }
          ]
        }
      ]
    }
  }, admin);
  await wrStore.setCampaignManualStatus('camp_weekly_default', 'ended', admin);
  await wrStore.publishCampaign(camp.id, { activateStatus: 'active' }, admin);

  // Roll=0 mengenai r_common_skin (karena ID 'r_coins' < 'r_common_skin' secara leksikografis? 'r_c'<'r_co'? 'r_coi'<'r_com'! maka roll=6000 kena r_common_skin)
  const boxOpen = await wrStore.openMysteryBox({
    userId: player.id,
    boxId: 'test_skin_box',
    nowMs: t0,
    rngIntFn: total => total - 1
  });
  assert.equal(boxOpen.claim.isDuplicateCompensation, true);
  assert.equal(boxOpen.claim.source, 'duplicate_compensation');
  assert.equal(boxOpen.claim.rewardType, 'diamonds');
  assert.equal(boxOpen.claim.rewardQuantity, 4);
  assert.equal(economyStore.getDiamondBalanceSync(player.id), 4);

  // Uji redistribusi deterministik: jika duplicateCompensation OFF & semua skin Common sudah dimiliki
  const c2 = wrStore.getCampaignById(camp.id);
  c2.draftConfig.mysteryBoxes[0].rewards[0].duplicateCompensation.enabled = false;
  await wrStore.updateCampaignDraft(camp.id, { draftConfig: c2.draftConfig }, admin);
  await wrStore.publishCampaign(camp.id, {}, admin);

  const redistributedPool = wrEconomy.resolveEligiblePool(
    c2.draftConfig.mysteryBoxes[0].rewards,
    rw =>
      rw.rewardType === 'ludo_skin'
        ? wrEconomy.resolveSkinTargetForReward(rw, { userId: player.id, nowMs: t0 })
        : { eligible: true }
  );
  assert.equal(redistributedPool.length, 1);
  assert.equal(redistributedPool[0].entry.id, 'r_coins');
  assert.equal(redistributedPool[0].effectiveProbability, 100);

  // Uji Trial Skin sementara (7 hari) + kadaluarsa + non-downgrade skin permanen
  const trialTarget = ludoSkins.listLudoSkins().find(s => s.id === 'ocean_blue');
  assert.ok(trialTarget);
  const trialStart = Date.now();
  const trialRes = await ludoSkins.grantLudoSkinEntitlement({
    userId: player.id,
    skinId: 'ocean_blue',
    permanent: false,
    durationDays: 7,
    nowMs: trialStart
  });
  assert.equal(trialRes.granted, true);
  assert.ok(trialRes.expiresAt);
  assert.ok(ludoSkins.getOwnedSkinIdsSync(player.id, trialStart).includes('ocean_blue'));

  await ludoSkins.equipLudoSkin({ userId: player.id, skinId: 'ocean_blue' });
  assert.equal(ludoSkins.getEquippedSkinSync(player.id, trialStart)?.id, 'ocean_blue');

  // 8 hari kemudian -> skin trial kadaluarsa otomatis!
  const afterExpiry = trialStart + 8 * 86400000;
  assert.equal(ludoSkins.getOwnedSkinIdsSync(player.id, afterExpiry).includes('ocean_blue'), false);
  assert.equal(ludoSkins.getEquippedSkinSync(player.id, afterExpiry), null);

  // Skin permanen yang sudah dimiliki sebelumnya tetap ada
  assert.ok(ludoSkins.getOwnedSkinIdsSync(player.id, afterExpiry).includes('classic_gold'));
});

test('15 & 16. Proteksi race condition (concurrent spin & box open) dan pencegahan klaim ganda lintas kampanye', async () => {
  resetStores();
  const { user: admin } = await createTestUser('race_admin', { admin: true });
  const { user: player } = await createTestUser('race_player');
  const nowMs = Date.parse('2026-11-30T14:00:00+07:00');
  const beforeCoins = leaderboardApi().getUserPoints(player.id);

  // Kirim 6 request spin paralel secara bersamaan untuk user yang sama
  const parallelSpins = await Promise.allSettled(
    Array.from({ length: 6 }, (_, idx) =>
      wrStore.claimDailyRoulette({
        userId: player.id,
        idempotencyKey: `race_spin_${idx}`,
        nowMs,
        rngIntFn: () => 0
      })
    )
  );
  const succeeded = parallelSpins.filter(r => r.status === 'fulfilled');
  const rejected = parallelSpins.filter(r => r.status === 'rejected');
  assert.equal(succeeded.length, 1, 'Hanya tepat 1 spin paralel yang boleh sukses');
  assert.equal(rejected.length, 5, '5 spin paralel lainnya wajib ditolak 409');

  // Idempotency key yang sama memutar ulang hasil tanpa mengkredit ulang
  const replay = await wrStore.claimDailyRoulette({
    userId: player.id,
    idempotencyKey: 'race_spin_0',
    nowMs
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.claim.id, succeeded[0].value.claim.id);
  const claimsCountForUser = wrStore.listClaims({ player: player.id, source: 'daily_roulette' }).total;
  assert.equal(claimsCountForUser, 1);
  assert.ok(leaderboardApi().getUserPoints(player.id) >= beforeCoins);

  // Kampanye baru diaktifkan pada tanggal yang sama -> cross-campaign overlap protection menolak klaim ganda
  const camp2 = await wrStore.createCampaign({ name: 'Kampanye Overlap' }, admin);
  await wrStore.publishCampaign(camp2.id, { activateStatus: 'active' }, admin);
  await assert.rejects(
    () => wrStore.claimDailyRoulette({ userId: player.id, nowMs }),
    err => err.status === 409
  );
});

test('18 & 20. Batas waktu Asia/Jakarta (dailyResetTime & pergantian minggu) dan akurasi ledger Coins & Diamonds', async () => {
  resetStores();
  const { user: admin } = await createTestUser('tz_admin', { admin: true });
  const { user: player } = await createTestUser('tz_player');

  // Atur jam reset harian ke 04:00 WIB & paksa slot roulette ke 100% 2 Diamonds untuk verifikasi ledger Diamonds
  const c = wrStore.getCampaignById('camp_weekly_default');
  const diamondCfg = JSON.parse(JSON.stringify(c.draftConfig));
  diamondCfg.rouletteSlots = [
    { id: 'slot_2_diamond', name: '2 Diamonds', rewardType: 'diamonds', icon: '💎', quantity: 2, probability: 100, displayColor: '#06b6d4', displayOrder: 1, isActive: true }
  ];
  await wrStore.updateCampaignDraft(c.id, {
    dailyResetTime: '04:00',
    timezone: 'Asia/Jakarta',
    draftConfig: diamondCfg
  }, admin);
  await wrStore.publishCampaign(c.id, {}, admin);

  // 03:59 WIB tanggal 2026-12-02 -> masih masuk hari efektif 2026-12-01!
  const beforeReset = Date.parse('2026-12-02T03:59:00+07:00');
  assert.equal(wrTime.getEffectiveDateKey(beforeReset, 'Asia/Jakarta', '04:00'), '2026-12-01');
  const r1 = await wrStore.claimDailyRoulette({ userId: player.id, nowMs: beforeReset });
  assert.equal(r1.claim.dateKey, '2026-12-01');
  assert.equal(economyStore.getDiamondBalanceSync(player.id), 2);

  // 04:01 WIB tanggal 2026-12-02 -> sudah melewati batas reset, jadi bisa spin lagi!
  const afterReset = Date.parse('2026-12-02T04:01:00+07:00');
  assert.equal(wrTime.getEffectiveDateKey(afterReset, 'Asia/Jakarta', '04:00'), '2026-12-02');
  const r2 = await wrStore.claimDailyRoulette({ userId: player.id, nowMs: afterReset });
  assert.equal(r2.claim.dateKey, '2026-12-02');
  assert.equal(economyStore.getDiamondBalanceSync(player.id), 4);

  // Cek ledger diamond_transactions mencatat txType = WEEKLY_REWARD
  const txHist = economyStore.listUserTransactions(player.id, { txType: 'WEEKLY_REWARD' });
  assert.equal(txHist.transactions.length, 2);
  assert.equal(txHist.transactions[0].amount, 2);
});

test('19 & 21. HTTP API Player & Admin CMS (/admin/weekly-rewards), Permissions, Simulasi Read-Only, Analitik, Audit & CSV Export', async () => {
  resetStores();
  const { user: superAdmin, token: superToken } = await createTestUser('wr_super', { admin: true });
  const { user: readOnlyAdmin, token: readOnlyToken } = await createTestUser('wr_readonly', {
    admin: true,
    permissions: ['weekly_rewards.view']
  });
  const { user: player, token: playerToken } = await createTestUser('wr_http_player');

  // 1. Halaman SPA /admin/weekly-rewards tersaji dengan noindex
  const adminPage = await fetch(`${url}/admin/weekly-rewards`);
  assert.equal(adminPage.status, 200);
  assert.equal(adminPage.headers.get('x-robots-tag'), 'noindex, nofollow');

  // 2. Permission check: admin hanya punya weekly_rewards.view -> ditolak 403 saat edit global settings
  const bootRO = await apiJson('/api/admin/weekly-rewards/bootstrap', { token: readOnlyToken });
  assert.equal(bootRO.status, 200);
  const denyUpdate = await apiJson('/api/admin/weekly-rewards/settings', {
    method: 'PUT',
    token: readOnlyToken,
    body: { enabled: false }
  });
  assert.equal(denyUpdate.status, 403);
  assert.ok(readOnlyAdmin.id !== superAdmin.id);

  // 3. Player endpoint tidak dapat diakses klaim tanpa login, status publik tetap jalan
  const guestStatus = await apiJson('/api/weekly-rewards/status');
  assert.equal(guestStatus.status, 200);
  assert.equal(guestStatus.data.eventState, 'active');
  assert.ok(Array.isArray(guestStatus.data.rouletteSlots) && guestStatus.data.rouletteSlots.length === 6);

  const guestSpin = await apiJson('/api/weekly-rewards/spin', { method: 'POST' });
  assert.equal(guestSpin.status, 401);

  // 4. Player spin lewat HTTP
  const spinHttp = await apiJson('/api/weekly-rewards/spin', {
    method: 'POST',
    token: playerToken,
    headers: { 'X-Idempotency-Key': 'http_spin_1' }
  });
  assert.equal(spinHttp.status, 200);
  assert.equal(spinHttp.data.success, true);
  assert.equal(spinHttp.data.status.dailySpinState, 'completed');

  // 5. Simulasi Mystery Box read-only lewat Admin CMS -> tidak menambah claims ataupun saldo
  const claimsBeforeSim = wrStore.listClaims({}).total;
  const simRes = await apiJson('/api/admin/weekly-rewards/campaigns/camp_weekly_default/mystery-boxes/weekly_mystery_box/simulate', {
    method: 'POST',
    token: superToken,
    body: { iterations: 500, useDraft: true }
  });
  assert.equal(simRes.status, 200);
  assert.equal(simRes.data.simulation.iterations, 500);
  assert.equal(simRes.data.simulation.readOnly, true);
  assert.equal(wrStore.listClaims({}).total, claimsBeforeSim, 'Simulasi tidak boleh menulis transaksi');

  // 6. Ekonomi & Analitik endpoints
  const ecoRes = await apiJson('/api/admin/weekly-rewards/economy', { token: superToken });
  assert.equal(ecoRes.status, 200);
  assert.equal(ecoRes.data.draftEconomy.referencePackageC.coins, 50);

  const anaRes = await apiJson('/api/admin/weekly-rewards/analytics', { token: superToken });
  assert.equal(anaRes.status, 200);
  assert.ok(anaRes.data.analytics.participation.dailySpinCount >= 1);

  // 7. Riwayat klaim & Ekspor CSV
  const claimsRes = await apiJson('/api/admin/weekly-rewards/claims', { token: superToken });
  assert.equal(claimsRes.status, 200);
  assert.ok(claimsRes.data.items.some(i => i.userId === player.id));

  const csvRes = await apiJson('/api/admin/weekly-rewards/claims/export.csv', { token: superToken });
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.headers.get('content-type').includes('text/csv'));
  assert.ok(csvRes.rawText.includes(player.username));

  // 8. Admin Audit Log mencatat mutasi Weekly Rewards
  await apiJson('/api/admin/weekly-rewards/settings', {
    method: 'PUT',
    token: superToken,
    body: { weeklyCoinsBudgetMaxPct: 20 }
  });
  const audits = adminMiddleware.getRecentAuditLogs(20);
  assert.ok(audits.some(a => a.action === 'weekly_rewards.settings.update'));
});

test('22. Aset Gambar Roulette SVG/PNG: preset bawaan, upload SVG/PNG di Admin CMS, proteksi XSS SVG, & sinkronisasi ke UI', async () => {
  resetStores();
  const { token: superToken } = await createTestUser('wr_asset_admin', { admin: true });

  // 1. Default slot harus memakai imageUrl SVG bawaan (bukan emoji)
  const boot = await apiJson('/api/admin/weekly-rewards/bootstrap', { token: superToken });
  assert.equal(boot.status, 200);
  assert.ok(Array.isArray(boot.data.rouletteAssets) && boot.data.rouletteAssets.length >= 6);
  const firstSlot = boot.data.campaigns[0].draftConfig.rouletteSlots[0];
  assert.ok(firstSlot.imageUrl.startsWith('/rewards/') && firstSlot.imageUrl.endsWith('.svg'));

  // 2. Upload SVG valid
  const svgForm = new FormData();
  svgForm.append(
    'file',
    new Blob(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#f59e0b"/></svg>'], {
      type: 'image/svg+xml'
    }),
    'custom-coin.svg'
  );
  const upSvgRes = await fetch(`${url}/api/admin/weekly-rewards/assets/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superToken}` },
    body: svgForm
  });
  assert.equal(upSvgRes.status, 201);
  const upSvgData = await upSvgRes.json();
  assert.equal(upSvgData.asset.format, 'svg');
  assert.ok(upSvgData.asset.url.startsWith('/api/weekly-rewards/assets/'));

  // File SVG tersaji publik dengan CSP sandbox
  const serveSvg = await fetch(`${url}${upSvgData.asset.url}`);
  assert.equal(serveSvg.status, 200);
  assert.equal(serveSvg.headers.get('content-security-policy'), 'sandbox');
  assert.ok(serveSvg.headers.get('content-type').includes('image/svg+xml'));

  // 3. Upload PNG valid (magic bytes PNG minimal)
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const pngForm = new FormData();
  pngForm.append('file', new Blob([pngHeader], { type: 'image/png' }), 'badge.png');
  const upPngRes = await fetch(`${url}/api/admin/weekly-rewards/assets/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superToken}` },
    body: pngForm
  });
  assert.equal(upPngRes.status, 201);
  const upPngData = await upPngRes.json();
  assert.equal(upPngData.asset.format, 'png');

  // 4. Tolak SVG berbahaya (<script>) & file non-SVG/PNG (.txt)
  const evilSvgForm = new FormData();
  evilSvgForm.append(
    'file',
    new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: 'image/svg+xml' }),
    'evil.svg'
  );
  const evilRes = await fetch(`${url}/api/admin/weekly-rewards/assets/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superToken}` },
    body: evilSvgForm
  });
  assert.equal(evilRes.status, 400);

  const txtForm = new FormData();
  txtForm.append('file', new Blob(['plain text'], { type: 'text/plain' }), 'notes.txt');
  const txtRes = await fetch(`${url}/api/admin/weekly-rewards/assets/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superToken}` },
    body: txtForm
  });
  assert.equal(txtRes.status, 400);

  // 5. Simpan slot dengan aset PNG upload & publish -> status pemain memakai URL aset tersebut
  const camp = boot.data.campaigns[0];
  camp.draftConfig.rouletteSlots[0].imageUrl = upPngData.asset.url;
  camp.draftConfig.rouletteSlots[0].icon = upPngData.asset.url;
  const saveDraft = await apiJson(`/api/admin/weekly-rewards/campaigns/${camp.id}/draft`, {
    method: 'PUT',
    token: superToken,
    body: { draftConfig: camp.draftConfig }
  });
  assert.equal(saveDraft.status, 200);
  const pub = await apiJson(`/api/admin/weekly-rewards/campaigns/${camp.id}/publish`, {
    method: 'POST',
    token: superToken,
    body: { notes: 'Pakai aset PNG roulette' }
  });
  assert.equal(pub.status, 200);

  const playerStatus = await apiJson('/api/weekly-rewards/status');
  assert.equal(playerStatus.status, 200);
  assert.equal(playerStatus.data.rouletteSlots[0].imageUrl, upPngData.asset.url);
});

test('23. Seeder kampanye 2–9 Desember 2026, endpoint Email Blast Admin CMS, dan One-Click Unsubscribe RFC 8058', async () => {
  resetStores();
  const { token: superToken } = await createTestUser('wr_blast_admin', { admin: true });
  const { user: player1 } = await createTestUser('wr_blast_p1');
  await createTestUser('wr_blast_p2');

  // 1. Jalankan seeder kampanye 2–9 Des 2026 lewat Admin API
  const seedRes = await apiJson('/api/admin/weekly-rewards/seed-dec-2026', {
    method: 'POST',
    token: superToken,
    body: { deactivateDefault: true }
  });
  assert.equal(seedRes.status, 201);
  assert.equal(seedRes.data.created, true);
  const camp = seedRes.data.campaign;
  assert.equal(camp.id, 'camp_weekly_dec_2026');
  assert.equal(camp.timezone, 'Asia/Jakarta');
  assert.equal(camp.recurringEnabled, false);

  // Validasi batas jadwal WIB melalui status pemain aktual (sebelum 2 Des -> upcoming, 2–9 Des -> active, 10 Des -> ended)
  assert.equal(wrStore.getPlayerStatus(player1.id, { nowMs: Date.parse('2026-12-01T23:59:00+07:00') }).eventState, 'upcoming');
  assert.equal(wrStore.getPlayerStatus(player1.id, { nowMs: Date.parse('2026-12-02T00:00:00+07:00') }).eventState, 'active');
  assert.equal(wrStore.getPlayerStatus(player1.id, { nowMs: Date.parse('2026-12-09T23:59:00+07:00') }).eventState, 'active');
  assert.equal(wrStore.getPlayerStatus(player1.id, { nowMs: Date.parse('2026-12-10T00:00:00+07:00') }).eventState, 'ended');

  // Kampanye default sebelumnya otomatis dinonaktifkan agar tidak bentrok
  const boot = await apiJson('/api/admin/weekly-rewards/bootstrap', { token: superToken });
  const defaultCamp = boot.data.campaigns.find(c => c.id === 'camp_weekly_default');
  assert.equal(defaultCamp.manualStatus, 'ended');

  // 2. Dry-run Email Blast via Admin API
  const dryRes = await apiJson(`/api/admin/weekly-rewards/campaigns/${camp.id}/email-blast`, {
    method: 'POST',
    token: superToken,
    body: { dryRun: true }
  });
  assert.equal(dryRes.status, 200);
  assert.equal(dryRes.data.dryRun, true);
  assert.ok(dryRes.data.eligibleCount >= 2);
  assert.ok(dryRes.data.preview.html.includes('9 Desember 2026'));

  // 3. Test kirim 1 email uji via Admin API
  const testRes = await apiJson(`/api/admin/weekly-rewards/campaigns/${camp.id}/email-blast`, {
    method: 'POST',
    token: superToken,
    body: { dryRun: false, testEmail: 'qa_cms@playgo.test', paceMs: 10 }
  });
  assert.equal(testRes.status, 200);
  assert.equal(testRes.data.mode, 'test');
  assert.equal(testRes.data.enqueued, 1);

  // 4. Uji endpoint /api/email/unsubscribe: signature invalid ditolak 400, signature valid GET & POST diterima
  const badUnsub = await apiJson('/api/email/unsubscribe?email=test@playgo.test&sig=invalid');
  assert.equal(badUnsub.status, 400);

  const emailUnsub = require('../email/unsubscribe');
  const unsubUrl = emailUnsub.buildUnsubscribeUrl(player1.email, url);
  const parsedUnsub = new URL(unsubUrl);

  const getUnsub = await fetch(unsubUrl, { method: 'GET' });
  assert.equal(getUnsub.status, 200);
  const htmlBody = await getUnsub.text();
  assert.ok(htmlBody.includes('Berhenti Berlangganan'));

  const postUnsub = await apiJson(`${parsedUnsub.pathname}${parsedUnsub.search}`, {
    method: 'POST',
    headers: { Accept: 'application/json' }
  });
  assert.equal(postUnsub.status, 200);
  assert.equal(postUnsub.data.optedOut, true);

  // Dry-run ulang harus mencatat peningkatan skippedOptOut
  const dryAfterUnsub = await apiJson(`/api/admin/weekly-rewards/campaigns/${camp.id}/email-blast`, {
    method: 'POST',
    token: superToken,
    body: { dryRun: true }
  });
  assert.equal(dryAfterUnsub.status, 200);
  assert.ok(dryAfterUnsub.data.skippedOptOut >= 1);
  assert.equal(dryAfterUnsub.data.eligibleCount, dryRes.data.eligibleCount - 1);
});

test('klaim streak yang hadiah Coins-nya gagal ditulis tidak mencatat hari streak, jadi bisa diklaim ulang', async t => {
  resetStores();
  const { user: admin } = await createTestUser('sf_admin', { admin: true });
  const { user: player } = await createTestUser('sf_player');
  const c = wrStore.getCampaignById('camp_weekly_default');
  const nextCfg = JSON.parse(JSON.stringify(c.draftConfig));
  nextCfg.weeklyStreak.days[0] = { ...nextCfg.weeklyStreak.days[0], rewardType: 'coins', quantity: 7, includesDailySpin: false };
  await wrStore.updateCampaignDraft(c.id, { draftConfig: nextCfg }, admin);
  await wrStore.publishCampaign(c.id, { notes: 'Hari 1 jadi Coins' }, admin);
  await wrStore.updateGlobalSettings({ enabled: true, weeklyStreakEnabled: true }, admin);

  const nowMs = Date.parse('2026-11-30T12:00:00+07:00');
  const award = t.mock.method(leaderboardApi(), 'awardUserPoints', async () => {
    throw new Error('DB mati');
  });
  await assert.rejects(() => wrStore.claimWeeklyStreakDay({ userId: player.id, nowMs }), /DB mati/);
  assert.equal(wrStore.getPlayerStatus(player.id, { nowMs }).weeklyStreak.completedCount, 0, 'hari streak tidak tercatat');

  award.mock.restore();
  const pointsBefore = leaderboardApi().getUserPoints(player.id);
  const res = await wrStore.claimWeeklyStreakDay({ userId: player.id, nowMs });
  assert.equal(res.status.weeklyStreak.completedCount, 1);
  assert.equal(leaderboardApi().getUserPoints(player.id), pointsBefore + 7);
});
