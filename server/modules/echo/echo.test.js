// Automated tests untuk ECHO: Your Little Memory (Onboarding, Interactions, Exploration Server Timer,
// PlayGo Coins & Diamonds Integration, Idempotency, Memories, Crafting, Rewards & Admin CMS).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playgo-echo-test-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

const { server, shutdown } = require('../../index');
const bootstrap = require('../../bootstrap/state');
bootstrap.initLocal();
const usersApi = () => require('../users');
const leaderboardApi = () => require('../leaderboard');
const economyStore = require('../economy/store');
const echoStore = require('./store');

let url;

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function registerUser(username, isAdmin = false) {
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Rahasia#123',
      name: username
    })
  });
  const data = await res.json();
  assert.equal(res.status, 200, `Registrasi ${username} gagal: ${JSON.stringify(data)}`);
  if (isAdmin && data.user?.id) {
    await usersApi().setUserRole(data.user.id, 'admin');
  }
  return data;
}

async function apiJson(route, { method = 'GET', token = '', body = undefined, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${url}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('ECHO Core: Autentikasi, Onboarding, Interaksi, Gift Coins, Progres & Memories', async () => {
  // 1. Endpoint ECHO mewajibkan login PlayGo
  const unauthRes = await apiJson('/api/echo/profile');
  assert.equal(unauthRes.status, 401);

  const p1 = await registerUser('echo_alice');
  const token = p1.token;
  const userId = p1.user.id;

  // Pastikan punya saldo Coins awal PlayGo
  await leaderboardApi().adjustUserPoints(userId, 500);
  const initialCoins = leaderboardApi().getUserPoints(userId);

  // 2. Profil awal sebelum onboarding
  const profBefore = await apiJson('/api/echo/profile', { token });
  assert.equal(profBefore.status, 200);
  assert.equal(profBefore.data.player.onboarded, false);
  assert.ok(profBefore.data.starterSpecies.length >= 2);

  // 3. Onboarding: pilih Lumi & beri nama "Piko"
  const obRes = await apiJson('/api/echo/onboarding', {
    method: 'POST',
    token,
    body: { speciesId: 'lumi', companionName: 'Piko' }
  });
  assert.equal(obRes.status, 200);
  assert.equal(obRes.data.player.onboarded, true);
  assert.equal(obRes.data.companion.name, 'Piko');
  assert.equal(typeof obRes.data.companion.happiness, 'number');
  assert.equal(obRes.data.firstMemory.templateId, 'mem_first_meeting');

  // 4. Interaksi Talk, Play Together (dengan skor mini-game), Walk, & Observe
  for (const [actionType, extra] of [
    ['talk', {}],
    ['play', { miniGameScore: 9 }],
    ['walk', {}],
    ['observe', {}]
  ]) {
    const intRes = await apiJson('/api/echo/companion/interact', {
      method: 'POST',
      token,
      body: { actionType, ...extra }
    });
    assert.equal(intRes.status, 200, `Interaksi ${actionType} gagal`);
    assert.ok(intRes.data.dialogue);
    assert.ok(intRes.data.progress.xpGained > 0);
    assert.equal(typeof intRes.data.happinessGained, 'number');
    assert.ok(intRes.data.companion.happiness >= 80);
  }

  // Simulasikan kebahagiaan menurun seiring waktu lalu naik drastis saat main mini-game (play + miniGameScore)
  const laterMs = Date.now() + 240 * 60 * 1000;
  const decayed = echoStore.getCompanion(userId, laterMs);
  assert.ok(decayed.happiness < 100);
  const boosted = await echoStore.interactWithCompanion({
    userId,
    actionType: 'play',
    miniGameScore: 10,
    nowMs: laterMs
  });
  assert.ok(boosted.happinessGained > 0);
  assert.ok(boosted.companion.happiness > decayed.happiness);

  // Cooldown talk kedua langsung ditolak 429
  const talkSpam = await apiJson('/api/echo/companion/interact', {
    method: 'POST',
    token,
    body: { actionType: 'talk' }
  });
  assert.equal(talkSpam.status, 429);

  // 5. Kirim hadiah dengan Coins (100 Coins) memotong saldo PlayGo sebenarnya (dikurangi biaya gift, ditambah bonus level/milestone jika naik)
  const coinsBeforeGift = leaderboardApi().getUserPoints(userId);
  const giftRes = await apiJson('/api/echo/companion/gift', {
    method: 'POST',
    token,
    body: { useCoinsGift: true, idempotencyKey: 'gift_coins_1' }
  });
  assert.equal(giftRes.status, 200);
  assert.equal(giftRes.data.coinsSpent, 100);
  const bonusCoins =
    Number(giftRes.data.progress.levelRewardsCoins || 0) +
    (giftRes.data.progress.unlockedMilestones || []).reduce((s, m) => s + Number(m.rewardCoins || 0), 0);
  assert.equal(leaderboardApi().getUserPoints(userId), coinsBeforeGift - 100 + bonusCoins);

  // 6. Cek Memory Album berisi "The First Meeting" & "A Quiet Afternoon Together"
  const memRes = await apiJson('/api/echo/memories', { token });
  assert.equal(memRes.status, 200);
  assert.ok(memRes.data.unlockedCount >= 2);
});

test('ECHO Exploration & Ownership: Potong Coins asli, Validasi Timer Server, Single Claim & Isolasi User', async () => {
  const alice = await registerUser('echo_exp_alice');
  const bob = await registerUser('echo_exp_bob');

  await apiJson('/api/echo/onboarding', {
    method: 'POST',
    token: alice.token,
    body: { speciesId: 'momo', companionName: 'Kumo' }
  });
  await apiJson('/api/echo/onboarding', {
    method: 'POST',
    token: bob.token,
    body: { speciesId: 'lumi', companionName: 'Sora' }
  });

  // Topup saldo Coins Alice ke tepat 100 Coins untuk uji insufisien & sukses
  const curAliceCoins = leaderboardApi().getUserPoints(alice.user.id);
  if (curAliceCoins > 100) await leaderboardApi().adjustUserPoints(alice.user.id, -(curAliceCoins - 100));
  if (curAliceCoins < 100) await leaderboardApi().adjustUserPoints(alice.user.id, 100 - curAliceCoins);

  // Mulai eksplorasi Whispering Forest (100 Coins)
  const startRes = await apiJson('/api/echo/exploration/start', {
    method: 'POST',
    token: alice.token,
    body: { locationId: 'whispering_forest', idempotencyKey: 'exp_start_1' }
  });
  assert.equal(startRes.status, 200);
  const expId = startRes.data.exploration.id;
  assert.equal(leaderboardApi().getUserPoints(alice.user.id), 0);

  // Klaim sebelum durasi selesai -> ditolak 400 (validasi server timestamp)
  const earlyClaim = await apiJson('/api/echo/exploration/claim', {
    method: 'POST',
    token: alice.token,
    body: { explorationId: expId, idempotencyKey: 'exp_claim_early' }
  });
  assert.equal(earlyClaim.status, 400);

  // Bob mencoba klaim eksplorasi milik Alice -> ditolak 403
  const bobHijack = await apiJson('/api/echo/exploration/claim', {
    method: 'POST',
    token: bob.token,
    body: { explorationId: expId, idempotencyKey: 'bob_hijack' }
  });
  assert.equal(bobHijack.status, 403);

  // Klaim sah pada waktu masa depan (simulasi server time setelah endsAt)
  const futureMs = new Date(startRes.data.exploration.endsAt).getTime() + 5000;
  const claimRes = await echoStore.claimExploration({
    userId: alice.user.id,
    explorationId: expId,
    idempotencyKey: 'exp_claim_valid',
    nowMs: futureMs
  });
  assert.equal(claimRes.idempotentReplay, false);
  assert.ok(claimRes.rewards.coinsAwarded >= 70);
  assert.equal(leaderboardApi().getUserPoints(alice.user.id), claimRes.rewards.coinsAwarded);

  // Klaim ulang eksplorasi yang sama -> idempotent replay jika key sama, 409 jika key baru (anti-duplicate reward)
  const replaySameKey = await apiJson('/api/echo/exploration/claim', {
    method: 'POST',
    token: alice.token,
    body: { explorationId: expId, idempotencyKey: 'exp_claim_valid' }
  });
  assert.equal(replaySameKey.status, 200);
  assert.equal(replaySameKey.data.idempotentReplay, true);
  assert.equal(leaderboardApi().getUserPoints(alice.user.id), claimRes.rewards.coinsAwarded);

  const duplicateNewKey = await apiJson('/api/echo/exploration/claim', {
    method: 'POST',
    token: alice.token,
    body: { explorationId: expId, idempotencyKey: 'exp_claim_second_attempt' }
  });
  assert.equal(duplicateNewKey.status, 409);

  // Bob tidak bisa melihat Memory milik Alice via ID
  const aliceMem = await apiJson('/api/echo/memories', { token: alice.token });
  const unlockedId = aliceMem.data.memories.find(m => m.unlocked)?.id;
  assert.ok(unlockedId);
  const bobReadAliceMem = await apiJson(`/api/echo/memories/${unlockedId}`, { token: bob.token });
  assert.equal(bobReadAliceMem.status, 403);
});

test('ECHO Crafting, Shop (Coins & Diamonds), Habitat Customization & Rewards', async () => {
  const player = await registerUser('echo_crafter');
  const token = player.token;
  const userId = player.user.id;

  await apiJson('/api/echo/onboarding', {
    method: 'POST',
    token,
    body: { speciesId: 'lumi', companionName: 'Milo' }
  });

  // Beri modal Coins & Diamonds asli di dompet PlayGo
  await leaderboardApi().adjustUserPoints(userId, 600);
  await economyStore.grantDiamondReward({
    userId,
    amount: 40,
    txType: 'ECHO_REWARD',
    idempotencyKey: 'test_seed_d_1',
    description: 'Modal uji ECHO Diamonds'
  });
  const coinsStart = leaderboardApi().getUserPoints(userId);
  const diamondsStart = economyStore.getDiamondBalanceSync(userId);
  assert.equal(diamondsStart, 40);

  // 1. Crafting gagal bila material kurang (mencegah negative inventory)
  const failCraft = await apiJson('/api/echo/crafting', {
    method: 'POST',
    token,
    body: { recipeId: 'craft_moon_lamp' }
  });
  assert.equal(failCraft.status, 400);

  // Uji crafting sukses setelah punya material cukup: klaim daily_d1 hari ini lalu daily_d2 di hari berikutnya (WIB)
  await echoStore.claimReward({ userId, rewardId: 'daily_d1', idempotencyKey: 'seed_day1_claim', nowMs: Date.now() });
  const tomorrowMs = Date.now() + 24 * 3600 * 1000;
  await echoStore.claimReward({ userId, rewardId: 'daily_d2', idempotencyKey: 'seed_leaf_claim', nowMs: tomorrowMs }); // +3 Forest Leaf (total 5)
  // Tambah 2 Ancient Seed untuk craft_forest_decor (butuh 5 Forest Leaf + 2 Ancient Seed)
  const admin = await registerUser('echo_admin_u', true);
  // Beri material lewat hadiah kustom admin atau eksplorasi: pakai hadiah admin sementara
  const customRewardRes = await apiJson('/api/admin/echo/rewards', {
    method: 'POST',
    token: admin.token,
    body: {
      id: 'weekly_seed_test',
      rewardScope: 'weekly',
      dayIndex: 9,
      title: 'Test Seeds',
      rewardType: 'item',
      rewardRef: 'ancient_seed',
      quantity: 2,
      isActive: true
    }
  });
  assert.equal(customRewardRes.status, 200);
  const claimSeedRes = await apiJson('/api/echo/rewards/claim', {
    method: 'POST',
    token,
    body: { rewardId: 'weekly_seed_test', idempotencyKey: 'claim_seeds_1' }
  });
  assert.equal(claimSeedRes.status, 200);

  const okCraft = await apiJson('/api/echo/crafting', {
    method: 'POST',
    token,
    body: { recipeId: 'craft_forest_decor', idempotencyKey: 'craft_arch_1' }
  });
  assert.equal(okCraft.status, 200);
  assert.ok(okCraft.data.unlocks.includes('crafted_forest_arch'));

  // 2. Belanja Coins (Meadow Ribbon Scarf = 180 Coins) + Idempotency + Duplicate guard
  const coinsBeforeShop = leaderboardApi().getUserPoints(userId);
  const buyCoinItem = await apiJson('/api/echo/shop/purchase', {
    method: 'POST',
    token,
    body: { shopItemId: 'outfit_meadow_scarf', idempotencyKey: 'buy_scarf_1' }
  });
  assert.equal(buyCoinItem.status, 200);
  assert.equal(leaderboardApi().getUserPoints(userId), coinsBeforeShop - 180);

  // Replay dengan idempotencyKey yang sama mengembalikan sukses tanpa potong saldo dua kali
  const buyScarfReplay = await apiJson('/api/echo/shop/purchase', {
    method: 'POST',
    token,
    body: { shopItemId: 'outfit_meadow_scarf', idempotencyKey: 'buy_scarf_1' }
  });
  assert.equal(buyScarfReplay.status, 200);
  assert.equal(buyScarfReplay.data.idempotentReplay, true);
  assert.equal(leaderboardApi().getUserPoints(userId), coinsBeforeShop - 180);

  // 3. Belanja Diamonds (Starry Outfit = 25 Diamonds) memotong PlayGo diamond_wallets & mencatat diamond_transactions
  const buyDiamondItem = await apiJson('/api/echo/shop/purchase', {
    method: 'POST',
    token,
    body: { shopItemId: 'outfit_starry_cape', idempotencyKey: 'buy_cape_1' }
  });
  assert.equal(buyDiamondItem.status, 200);
  assert.equal(economyStore.getDiamondBalanceSync(userId), 15);

  const txHistory = economyStore.listUserTransactions(userId);
  assert.ok(txHistory.transactions.some(t => t.txType === 'ECHO_PURCHASE' && t.amount === -25));

  // Beli lagi yang lebih mahal dari sisa 15 Diamonds (Moonlight Habitat = 50 Diamonds) -> ditolak 400
  const insufficientDiamond = await apiJson('/api/echo/shop/purchase', {
    method: 'POST',
    token,
    body: { shopItemId: 'dec_moonlight_habitat', idempotencyKey: 'buy_hab_fail' }
  });
  assert.equal(insufficientDiamond.status, 400);

  // 4. Kustomisasi outfit & dekorasi yang dimiliki berhasil, yang belum dimiliki ditolak 403
  const custOk = await apiJson('/api/echo/habitat/customize', {
    method: 'POST',
    token,
    body: { outfitId: 'outfit_starry_cape', decorationItemId: 'crafted_forest_arch' }
  });
  assert.equal(custOk.status, 200);
  assert.equal(custOk.data.companion.equippedOutfitId, 'outfit_starry_cape');

  const custLocked = await apiJson('/api/echo/habitat/customize', {
    method: 'POST',
    token,
    body: { habitatId: 'moonlight_sanctuary' }
  });
  assert.equal(custLocked.status, 403);

  // 5. Klaim hadiah harian dua kali pada hari yang sama ditolak 409
  const dupDaily = await apiJson('/api/echo/rewards/claim', {
    method: 'POST',
    token,
    body: { rewardId: 'daily_d1', idempotencyKey: 'dup_daily_attempt' }
  });
  assert.equal(dupDaily.status, 409);

  // 6. RBAC Admin CMS: pemain biasa ditolak 403, admin mendapat analytics & bisa mengubah settings
  const playerAdminHit = await apiJson('/api/admin/echo/overview', { token });
  assert.equal(playerAdminHit.status, 403);

  const adminOverview = await apiJson('/api/admin/echo/overview', { token: admin.token });
  assert.equal(adminOverview.status, 200);
  assert.ok(adminOverview.data.analytics.totalPlayers >= 1);
  assert.ok(adminOverview.data.analytics.diamondsSpentTotal >= 25);
});

test('ECHO Hunger & Hydration: Lapar/Haus memicu mood sedih & beri makan daging, nasi, sayur, minum memulihkannya', async () => {
  const user = await registerUser('echo_care_user');
  const token = user.token;
  const userId = user.user.id;

  const obRes = await apiJson('/api/echo/onboarding', {
    method: 'POST',
    token,
    body: { speciesId: 'lumi', companionName: 'Bubu' }
  });
  assert.equal(obRes.status, 200);
  assert.equal(typeof obRes.data.companion.hunger, 'number');
  assert.equal(typeof obRes.data.companion.thirst, 'number');
  assert.ok(Array.isArray(obRes.data.careItems));

  // 1. Simulasikan waktu berlalu (+150 menit -> hunger 65 -> 15 <= 40 & thirst 70 -> 28 <= 35, memicu mood sad)
  const futureMs = Date.now() + 150 * 60 * 1000;
  const hungryState = echoStore.getCompanion(userId, futureMs);
  assert.ok(hungryState.hunger <= 40);
  assert.ok(hungryState.thirst <= 35);
  assert.equal(hungryState.isHungry, true);
  assert.equal(hungryState.isThirsty, true);
  assert.equal(hungryState.mood, 'sad');

  // 2. Beri Daging -> memulihkan kenyang & menaikkan XP/Affection
  const meatRes = await echoStore.careForCompanion({ userId, itemId: 'meat', nowMs: futureMs });
  assert.equal(meatRes.careItem.id, 'meat');
  assert.ok(meatRes.hungerDelta > 0);
  assert.ok(meatRes.progress.xpGained > 0);
  assert.equal(meatRes.companion.isHungry, false);

  // 3. Beri Nasi setelah cooldown 4 detik
  const riceRes = await echoStore.careForCompanion({ userId, itemId: 'rice', nowMs: futureMs + 4000 });
  assert.equal(riceRes.careItem.id, 'rice');
  assert.ok(riceRes.companion.hunger > meatRes.companion.hunger || riceRes.companion.hunger === 100);

  // 4. Beri Sayur setelah cooldown 4 detik lagi -> kenyang penuh 100%
  const veggieRes = await echoStore.careForCompanion({ userId, itemId: 'veggie', nowMs: futureMs + 8000 });
  assert.equal(veggieRes.careItem.id, 'veggie');
  assert.equal(veggieRes.companion.hunger, 100);

  // 5. Suapi lagi saat kenyang 100% -> alreadyFull = true & xpGained = 0 (anti XP farming)
  const fullRes = await echoStore.careForCompanion({ userId, itemId: 'meat', nowMs: futureMs + 12000 });
  assert.equal(fullRes.alreadyFull, true);
  assert.equal(fullRes.progress.xpGained, 0);

  // 6. Beri Minum -> memulihkan thirst & menghilangkan mood sad setelah kenyang + tidak haus
  const drinkAtFuture = await echoStore.careForCompanion({ userId, itemId: 'water', nowMs: futureMs + 16000 });
  assert.equal(drinkAtFuture.careItem.id, 'water');
  assert.ok(drinkAtFuture.thirstDelta > 0);
  assert.equal(drinkAtFuture.companion.isThirsty, false);
  assert.notEqual(drinkAtFuture.companion.mood, 'sad');

  // 7. Uji endpoint HTTP /api/echo/companion/care pada user lain pada waktu server aktual
  const userHttp = await registerUser('echo_care_http');
  await apiJson('/api/echo/onboarding', {
    method: 'POST',
    token: userHttp.token,
    body: { speciesId: 'momo', companionName: 'Cimi' }
  });
  const drinkRes = await apiJson('/api/echo/companion/care', {
    method: 'POST',
    token: userHttp.token,
    body: { itemId: 'water' }
  });
  assert.equal(drinkRes.status, 200);
  assert.equal(drinkRes.data.careItem.id, 'water');
  assert.equal(drinkRes.data.companion.thirst, 100);

  // 8. Item tidak valid ditolak 400
  const invalidRes = await apiJson('/api/echo/companion/care', {
    method: 'POST',
    token: userHttp.token,
    body: { itemId: 'chocolate_poison' }
  });
  assert.equal(invalidRes.status, 400);
});

test('ECHO Growth & Evolution: Tubuh membesar dan berevolusi bulan demi bulan hingga Tahap 5', async () => {
  const user = await registerUser('echo_evolve_user');
  const token = user.token;
  const userId = user.user.id;

  const obRes = await apiJson('/api/echo/onboarding', {
    method: 'POST',
    token,
    body: { speciesId: 'lumi', companionName: 'Kora' }
  });
  assert.equal(obRes.status, 200);
  assert.equal(obRes.data.companion.evolutionStage, 1);
  assert.equal(obRes.data.companion.ageDays, 0);
  assert.equal(obRes.data.companion.ageMonths, 0);
  assert.equal(obRes.data.companion.canEvolve, false);
  const scaleStage1 = obRes.data.companion.growthScale;

  // Sebelum 30 hari, evolusi via HTTP ditolak 400
  const earlyEvolve = await apiJson('/api/echo/companion/evolve', {
    method: 'POST',
    token,
    body: {}
  });
  assert.equal(earlyEvolve.status, 400);

  const dayMs = 86400 * 1000;
  const baseMs = new Date(obRes.data.companion.discoveredAt).getTime();

  // Bulan ke-1 (+31 hari) -> siap evolusi ke Tahap 2 (Tunas Kecil), reward 100 Coins & unlock mem_first_evolution
  const m1Ms = baseMs + 31 * dayMs;
  const previewM1 = echoStore.getCompanion(userId, m1Ms);
  assert.equal(previewM1.ageMonths, 1);
  assert.equal(previewM1.canEvolve, true);
  assert.equal(previewM1.eligibleEvolutionStage, 2);

  const coinsBeforeM1 = leaderboardApi().getUserPoints(userId);
  const evo2 = await echoStore.evolveCompanion({ userId, nowMs: m1Ms });
  assert.equal(evo2.evolvedTo.stage, 2);
  assert.equal(evo2.evolvedTo.name, 'Tunas Kecil');
  assert.equal(evo2.rewardCoins, 100);
  assert.ok(evo2.progress.xpGained > 0);
  assert.ok(evo2.companion.growthScale > scaleStage1);
  assert.ok(leaderboardApi().getUserPoints(userId) >= coinsBeforeM1 + 100);
  assert.ok(evo2.unlockedMemories.some(m => m.templateId === 'mem_first_evolution'));

  // Bulan ke-2 (+62 hari) -> Tahap 3 (Remaja Cahaya)
  const evo3 = await echoStore.evolveCompanion({ userId, nowMs: baseMs + 62 * dayMs });
  assert.equal(evo3.evolvedTo.stage, 3);
  assert.ok(evo3.companion.growthScale > evo2.companion.growthScale);

  // Bulan ke-3 (+95 hari) -> Tahap 4 (Penjaga Dewasa)
  const evo4 = await echoStore.evolveCompanion({ userId, nowMs: baseMs + 95 * dayMs });
  assert.equal(evo4.evolvedTo.stage, 4);
  assert.ok(evo4.companion.growthScale > evo3.companion.growthScale);

  // Bulan ke-6 (+185 hari) -> Tahap 5 (Echo Legendaris)
  const evo5 = await echoStore.evolveCompanion({ userId, nowMs: baseMs + 185 * dayMs });
  assert.equal(evo5.evolvedTo.stage, 5);
  assert.equal(evo5.evolvedTo.name, 'Echo Legendaris');
  assert.ok(evo5.companion.growthScale > evo4.companion.growthScale);
  assert.equal(evo5.companion.nextEvolution, null);

  // Sudah Tahap 5 puncak -> evolusi lagi ditolak 400
  await assert.rejects(
    () => echoStore.evolveCompanion({ userId, nowMs: baseMs + 220 * dayMs }),
    err => err.status === 400
  );
});

test('ECHO Broadcast Email Campaign: Non-admin 403, Dry Run Preview, Test Email, Broadcast & Deduplikasi', async () => {
  const player = await registerUser('echo_blast_player', false);
  const admin = await registerUser('echo_blast_admin', true);

  // Non-admin ditolak 403
  const forbiddenRes = await apiJson('/api/admin/echo/email-blast', {
    method: 'POST',
    token: player.token,
    body: { dryRun: true }
  });
  assert.equal(forbiddenRes.status, 403);

  // Admin Dry Run mengembalikan jumlah eligible & HTML preview ECHO
  const dryRes = await apiJson('/api/admin/echo/email-blast', {
    method: 'POST',
    token: admin.token,
    body: { dryRun: true, campaignKey: 'echo_launch_qa_v1' }
  });
  assert.equal(dryRes.status, 200);
  assert.equal(dryRes.data.dryRun, true);
  assert.equal(dryRes.data.mode, 'blast');
  assert.ok(dryRes.data.eligibleCount >= 2);
  assert.ok(dryRes.data.preview.html.includes('ECHO: Your Little Friend'));
  assert.ok(dryRes.data.preview.html.includes('?game=echo'));

  // Test email ke 1 alamat uji
  const testRes = await apiJson('/api/admin/echo/email-blast', {
    method: 'POST',
    token: admin.token,
    body: {
      dryRun: false,
      testEmail: 'qa_echo_blast@playgo.test',
      campaignKey: 'echo_launch_qa_v1',
      paceMs: 0
    }
  });
  assert.equal(testRes.status, 200);
  assert.equal(testRes.data.mode, 'test');
  assert.equal(testRes.data.enqueued, 1);

  // Live broadcast pertama mengantrekan seluruh penerima eligible
  const live1 = await apiJson('/api/admin/echo/email-blast', {
    method: 'POST',
    token: admin.token,
    body: {
      dryRun: false,
      campaignKey: 'echo_launch_qa_v1',
      paceMs: 0
    }
  });
  assert.equal(live1.status, 200);
  assert.equal(live1.data.mode, 'blast');
  assert.ok(live1.data.enqueued >= 2);

  // Live broadcast kedua dengan campaignKey sama ter-deduplikasi penuh
  const live2 = await apiJson('/api/admin/echo/email-blast', {
    method: 'POST',
    token: admin.token,
    body: {
      dryRun: false,
      campaignKey: 'echo_launch_qa_v1',
      paceMs: 0
    }
  });
  assert.equal(live2.status, 200);
  assert.equal(live2.data.enqueued, 0);
  assert.ok(live2.data.alreadyQueued >= 2);
});
