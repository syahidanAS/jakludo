'use strict';

const crypto = require('crypto');
const { isValidTimeZone, parseDailyResetTime } = require('./time');
const {
  ROULETTE_REWARD_TYPES,
  STREAK_REWARD_TYPES,
  MYSTERY_BOX_REWARD_TYPES
} = require('./defaults');

const payments = require('../payments');
const shop = require('../shop');
const economyStore = require('../economy/store');
const ludo = require('../ludo');

function toBps(probability) {
  const num = Number(probability);
  if (!Number.isFinite(num) || num < 0) return -1;
  return Math.round(num * 100);
}

function validateCampaignMeta(meta = {}) {
  const errors = [];
  if (meta.name !== undefined && !String(meta.name || '').trim()) {
    errors.push('Nama kampanye wajib diisi.');
  }
  if (meta.timezone !== undefined && !isValidTimeZone(meta.timezone)) {
    errors.push(`Timezone tidak valid: ${meta.timezone}`);
  }
  if (meta.dailyResetTime !== undefined) {
    const parsed = parseDailyResetTime(meta.dailyResetTime);
    if (!parsed.valid) {
      errors.push('Format Daily Reset Time harus HH:MM (contoh: 00:00 atau 04:00).');
    }
  }
  if (meta.weeklyStartDay !== undefined) {
    const sd = Number(meta.weeklyStartDay);
    if (!Number.isInteger(sd) || sd < 0 || sd > 6) {
      errors.push('Weekly cycle start day harus antara 0 (Minggu) hingga 6 (Sabtu).');
    }
  }
  if (meta.weeklyEndDay !== undefined) {
    const ed = Number(meta.weeklyEndDay);
    if (!Number.isInteger(ed) || ed < 0 || ed > 6) {
      errors.push('Weekly cycle end day harus antara 0 (Minggu) hingga 6 (Sabtu).');
    }
  }
  if (meta.startAt && meta.endAt) {
    const s = Date.parse(meta.startAt);
    const e = Date.parse(meta.endAt);
    if (!Number.isFinite(s) || !Number.isFinite(e) || s >= e) {
      errors.push('Tanggal/waktu mulai kampanye harus lebih awal dari tanggal/waktu berakhir.');
    }
  }
  return { valid: errors.length === 0, errors };
}

function validateCampaignConfig(config = {}) {
  const errors = [];
  const slots = Array.isArray(config.rouletteSlots) ? config.rouletteSlots : [];
  let rouletteActiveBps = 0;
  let rouletteActiveCount = 0;

  if (slots.length === 0) {
    errors.push('Daily Roulette harus memiliki minimal 1 slot hadiah aktif.');
  }

  for (let i = 0; i < slots.length; i++) {
    const s = slots[i] || {};
    const label = s.name ? `"${s.name}"` : `Slot #${i + 1}`;
    if (!String(s.name || '').trim()) {
      errors.push(`Roulette Slot #${i + 1}: nama hadiah wajib diisi.`);
    }
    if (!ROULETTE_REWARD_TYPES.includes(s.rewardType)) {
      errors.push(`Roulette ${label}: tipe hadiah "${s.rewardType}" tidak didukung.`);
    }
    const qty = Number(s.quantity);
    if (!Number.isInteger(qty) || qty < 0) {
      errors.push(`Roulette ${label}: jumlah hadiah tidak boleh negatif dan harus bilangan bulat.`);
    }
    const bps = toBps(s.probability);
    if (bps < 0 || bps > 10000) {
      errors.push(`Roulette ${label}: probabilitas harus antara 0% hingga 100%.`);
    }
    if (s.isActive !== false) {
      rouletteActiveCount++;
      if (bps >= 0) rouletteActiveBps += bps;
      if (qty < 1) {
        errors.push(`Roulette ${label}: jumlah hadiah pada slot aktif minimal 1.`);
      }
    }
  }

  if (rouletteActiveCount === 0) {
    errors.push('Daily Roulette harus memiliki minimal 1 slot aktif.');
  } else if (rouletteActiveBps !== 10000) {
    errors.push(
      `Total probabilitas slot aktif Daily Roulette harus tepat 100% (saat ini: ${(rouletteActiveBps / 100).toFixed(2)}%).`
    );
  }

  // Validasi Weekly Streak (7 hari)
  const streak = config.weeklyStreak || {};
  const days = Array.isArray(streak.days) ? streak.days : [];
  if (days.length !== 7) {
    errors.push('Konfigurasi Weekly Login Streak harus memiliki tepat 7 hari (Hari 1 hingga Hari 7).');
  }
  const seenDays = new Set();
  for (const d of days) {
    const dn = Number(d?.dayNumber);
    if (!Number.isInteger(dn) || dn < 1 || dn > 7 || seenDays.has(dn)) {
      errors.push('Weekly Streak memiliki nomor hari yang tidak valid atau duplikat (harus 1..7).');
      continue;
    }
    seenDays.add(dn);
    if (!STREAK_REWARD_TYPES.includes(d.rewardType)) {
      errors.push(`Weekly Streak Hari ${dn}: tipe hadiah "${d.rewardType}" tidak valid.`);
    }
    const qty = Number(d.quantity);
    if (!Number.isInteger(qty) || qty < 0) {
      errors.push(`Weekly Streak Hari ${dn}: jumlah hadiah tidak boleh negatif.`);
    }
  }

  if (streak.completionBonus) {
    const bonusQty = Number(streak.completionBonus.quantity ?? 0);
    if (!Number.isInteger(bonusQty) || bonusQty < 0) {
      errors.push('Bonus penyelesaian streak 7 hari tidak boleh memiliki jumlah negatif.');
    }
    if (
      streak.completionBonus.enabled &&
      !ROULETTE_REWARD_TYPES.includes(streak.completionBonus.rewardType)
    ) {
      errors.push(`Bonus streak: tipe hadiah "${streak.completionBonus.rewardType}" tidak didukung.`);
    }
  }

  // Validasi Mystery Boxes
  const boxes = Array.isArray(config.mysteryBoxes) ? config.mysteryBoxes : [];
  const boxActiveSums = {};
  for (let bIdx = 0; bIdx < boxes.length; bIdx++) {
    const box = boxes[bIdx] || {};
    const boxLabel = box.name ? `"${box.name}"` : `Mystery Box #${bIdx + 1}`;
    if (!String(box.name || '').trim()) {
      errors.push(`Mystery Box #${bIdx + 1}: nama kotak wajib diisi.`);
    }
    const maxClaims = Number(box.maxClaimsPerPlayer ?? 1);
    if (!Number.isInteger(maxClaims) || maxClaims < 1) {
      errors.push(`Mystery Box ${boxLabel}: batas klaim per pemain minimal 1.`);
    }
    if (box.startAt && box.endAt && Date.parse(box.startAt) >= Date.parse(box.endAt)) {
      errors.push(`Mystery Box ${boxLabel}: tanggal mulai harus lebih awal dari tanggal selesai.`);
    }

    const pool = Array.isArray(box.rewards) ? box.rewards : [];
    let boxActiveBps = 0;
    let boxActiveCount = 0;
    for (let rIdx = 0; rIdx < pool.length; rIdx++) {
      const rw = pool[rIdx] || {};
      const rLabel = rw.name ? `"${rw.name}"` : `Reward #${rIdx + 1}`;
      if (!String(rw.name || '').trim()) {
        errors.push(`Mystery Box ${boxLabel} (${rLabel}): nama hadiah wajib diisi.`);
      }
      if (!MYSTERY_BOX_REWARD_TYPES.includes(rw.rewardType)) {
        errors.push(`Mystery Box ${boxLabel} (${rLabel}): tipe hadiah "${rw.rewardType}" tidak didukung.`);
      }
      const rQty = Number(rw.quantity);
      if (!Number.isInteger(rQty) || rQty < 0) {
        errors.push(`Mystery Box ${boxLabel} (${rLabel}): jumlah hadiah tidak boleh negatif.`);
      }
      const rBps = toBps(rw.probability);
      if (rBps < 0 || rBps > 10000) {
        errors.push(`Mystery Box ${boxLabel} (${rLabel}): probabilitas harus antara 0% hingga 100%.`);
      }
      if (rw.duplicateCompensation) {
        const compQty = Number(rw.duplicateCompensation.quantity ?? 0);
        if (!Number.isInteger(compQty) || compQty < 0) {
          errors.push(`Mystery Box ${boxLabel} (${rLabel}): jumlah kompensasi duplikat tidak boleh negatif.`);
        }
      }
      if (rw.isActive !== false) {
        boxActiveCount++;
        if (rBps >= 0) boxActiveBps += rBps;
        if (rQty < 1) {
          errors.push(`Mystery Box ${boxLabel} (${rLabel}): jumlah hadiah aktif minimal 1.`);
        }
      }
    }

    boxActiveSums[box.id || `box_${bIdx}`] = Number((boxActiveBps / 100).toFixed(2));
    if (box.isActive !== false) {
      if (boxActiveCount === 0) {
        errors.push(`Mystery Box ${boxLabel}: minimal 1 hadiah aktif diperlukan.`);
      } else if (boxActiveBps !== 10000) {
        errors.push(
          `Mystery Box ${boxLabel}: total probabilitas hadiah aktif harus tepat 100% (saat ini: ${(boxActiveBps / 100).toFixed(2)}%).`
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    rouletteActiveSum: Number((rouletteActiveBps / 100).toFixed(2)),
    boxActiveSums
  };
}

/**
 * Mengembalikan entri yang memenuhi syarat beserta bobot yang dinormalisasi secara deterministik.
 * Urutan displayOrder tidak pernah memengaruhi probabilitas maupun urutan bucket internal.
 */
function resolveEligiblePool(entries, checkEligibilityFn = null) {
  const eligible = [];
  for (const raw of entries || []) {
    if (!raw || raw.isActive === false) continue;
    const bps = toBps(raw.probability);
    if (bps <= 0) continue;
    const resolution = checkEligibilityFn ? checkEligibilityFn(raw) : { eligible: true };
    if (!resolution || !resolution.eligible) continue;
    eligible.push({
      entry: raw,
      resolution,
      rawBps: bps
    });
  }

  if (eligible.length === 0) return [];

  // Urutkan berdasarkan ID stabil agar displayOrder di UI sama sekali tidak memengaruhi bucket RNG
  eligible.sort((a, b) => String(a.entry.id || '').localeCompare(String(b.entry.id || '')));

  const totalRawBps = eligible.reduce((acc, item) => acc + item.rawBps, 0);
  return eligible.map(item => ({
    ...item,
    weightBps: item.rawBps,
    effectiveProbability: Number(((item.rawBps / totalRawBps) * 100).toFixed(4))
  }));
}

function selectWeightedEntry(normalizedPool, rngIntFn = null) {
  if (!Array.isArray(normalizedPool) || normalizedPool.length === 0) {
    return null;
  }
  const totalWeight = normalizedPool.reduce((acc, item) => acc + item.weightBps, 0);
  if (totalWeight <= 0) return null;

  const roll = typeof rngIntFn === 'function' ? rngIntFn(totalWeight) : crypto.randomInt(0, totalWeight);
  let cursor = 0;
  for (const item of normalizedPool) {
    cursor += item.weightBps;
    if (roll < cursor) {
      return item;
    }
  }
  return normalizedPool[normalizedPool.length - 1];
}

/**
 * Resolusi skin dari katalog ludo_skins langsung di server (tidak pernah hardcode ID skin).
 */
function resolveSkinTargetForReward(reward, { userId = null, nowMs = Date.now(), excludeSkinIds = null } = {}) {
  const catalogSkins = ludo.skins.listLudoSkins({ userId: null, includeInactive: false, nowMs });
  const mode = String(reward.skinSelectionMode || 'individual');

  let matchingSkins = catalogSkins;
  if (mode === 'individual' && reward.inventoryRef) {
    matchingSkins = catalogSkins.filter(s => s.id === reward.inventoryRef);
  } else if (mode === 'by_rarity' && reward.skinRarity) {
    matchingSkins = catalogSkins.filter(
      s => String(s.rarity || '').toLowerCase() === String(reward.skinRarity || '').toLowerCase()
    );
  }

  if (excludeSkinIds && excludeSkinIds.size > 0) {
    matchingSkins = matchingSkins.filter(s => !excludeSkinIds.has(s.id));
  }

  if (matchingSkins.length === 0) {
    return { eligible: false, reason: 'no_matching_skins_in_catalog' };
  }

  if (!userId) {
    return {
      eligible: true,
      mode: 'grant',
      candidateSkins: matchingSkins,
      isDuplicate: false
    };
  }

  const isPermanent = reward.rewardType !== 'temp_ludo_skin';
  const unownedEligible = [];
  const alreadyOwned = [];

  for (const skin of matchingSkins) {
    const ownedRecord = ludo.skins.getUserSkinRecordSync(userId, skin.id, nowMs);
    if (isPermanent) {
      // Skin permanen sudah dimiliki -> duplicate; jika hanya trial atau belum punya -> eligible upgrade/grant
      if (ownedRecord && !ownedRecord.expiresAt) {
        alreadyOwned.push(skin);
      } else {
        unownedEligible.push(skin);
      }
    } else {
      // Skin temporary -> jika punya aktif (trial maupun permanen) -> duplicate
      if (ownedRecord && ludo.skins.isOwnedSkinActive(ownedRecord, nowMs)) {
        alreadyOwned.push(skin);
      } else {
        unownedEligible.push(skin);
      }
    }
  }

  if (unownedEligible.length > 0) {
    return {
      eligible: true,
      mode: 'grant',
      candidateSkins: unownedEligible,
      isDuplicate: false
    };
  }

  const comp = reward.duplicateCompensation;
  if (alreadyOwned.length > 0 && comp && comp.enabled && Number(comp.quantity) > 0) {
    return {
      eligible: true,
      mode: 'duplicate_compensation',
      candidateSkins: alreadyOwned,
      compensation: {
        rewardType: comp.rewardType === 'diamonds' ? 'diamonds' : 'coins',
        quantity: Math.trunc(Number(comp.quantity))
      },
      isDuplicate: true
    };
  }

  return { eligible: false, reason: 'all_matching_skins_owned_no_compensation' };
}

function resolveCategoryEnabled(rewardType, globalSettings = {}) {
  const cats = globalSettings.enabledCategories || {};
  if (rewardType === 'daily_spin') return globalSettings.dailyRouletteEnabled !== false;
  if (cats[rewardType] === false) return false;
  return true;
}

/**
 * Mengambil snapshot ekonomi live dari database & toko yang ada saat ini.
 */
async function getLiveEconomyReference() {

  const coinPackages = await payments.queryDiamondPackages();
  const activeCoinPackages = (coinPackages || [])
    .filter(p => p.isActive !== false && Number(p.diamonds || p.coins) > 0)
    .sort((a, b) => Number(a.price) - Number(b.price) || Number(a.diamonds) - Number(b.diamonds));

  const cheapestCoinsPackage = activeCoinPackages[0] || null;
  const cheapestCoinsQty = cheapestCoinsPackage ? Number(cheapestCoinsPackage.diamonds || cheapestCoinsPackage.coins || 0) : 50;

  const diamondPackages = economyStore.listDiamondPackages({ includeInactive: false });
  const economySettings = economyStore.getEconomySettings();
  const ludoSkins = ludo.skins.listLudoSkins({ includeInactive: false });
  const shopItems = await shop.queryShopItems();

  return {
    cheapestCoinsPackage: cheapestCoinsPackage
      ? {
          id: cheapestCoinsPackage.id,
          name: cheapestCoinsPackage.name,
          coins: cheapestCoinsQty,
          priceIdr: Number(cheapestCoinsPackage.price || 0),
          idrPerCoin: cheapestCoinsQty > 0 ? Math.round(Number(cheapestCoinsPackage.price || 0) / cheapestCoinsQty) : 0
        }
      : { id: 'fallback', name: 'Fallback', coins: 50, priceIdr: 5000, idrPerCoin: 100 },
    coinPackages: activeCoinPackages,
    diamondPackages,
    economySettings,
    ludoSkins,
    shopItems
  };
}

/**
 * Menghitung proyeksi ekonomi mingguan dibandingkan dengan paket Coins termurah (C).
 */
async function computeEconomySummary(config = {}, globalSettings = {}) {
  const ref = await getLiveEconomyReference();
  const C = Number(ref.cheapestCoinsPackage.coins || 50);

  const slots = (config.rouletteSlots || []).filter(s => s.isActive !== false);
  let expectedCoinsPerSpin = 0;
  let expectedDiamondsPerSpin = 0;

  for (const s of slots) {
    const p = Number(s.probability || 0) / 100;
    const q = Number(s.quantity || 0);
    if (s.rewardType === 'coins') expectedCoinsPerSpin += p * q;
    if (s.rewardType === 'diamonds') expectedDiamondsPerSpin += p * q;
  }

  const expectedCoins7Spins = expectedCoinsPerSpin * 7;
  const expectedDiamonds7Spins = expectedDiamondsPerSpin * 7;

  // Tambahan dari Weekly Streak (di luar Daily Spin agar tidak dihitung ganda)
  const streak = config.weeklyStreak || {};
  let streakDirectCoins = 0;
  let streakDirectDiamonds = 0;
  let streakBoxCount = 0;
  for (const d of streak.days || []) {
    if (d.enabled === false) continue;
    if (d.rewardType === 'coins') streakDirectCoins += Number(d.quantity || 0);
    if (d.rewardType === 'diamonds') streakDirectDiamonds += Number(d.quantity || 0);
    if (d.rewardType === 'mystery_box') streakBoxCount += Math.max(1, Number(d.quantity || 1));
  }
  if (streak.completionBonus?.enabled) {
    const b = streak.completionBonus;
    if (b.rewardType === 'coins') streakDirectCoins += Number(b.quantity || 0);
    if (b.rewardType === 'diamonds') streakDirectDiamonds += Number(b.quantity || 0);
  }

  // Proyeksi Mystery Box utama (kotak pertama yang aktif / Weekly Mystery Box)
  const primaryBox =
    (config.mysteryBoxes || []).find(b => b.id === 'weekly_mystery_box' && b.isActive !== false) ||
    (config.mysteryBoxes || []).find(b => b.isActive !== false) ||
    null;

  let expectedBoxCoins = 0;
  let expectedBoxDiamonds = 0;
  let expectedBoxTempSkinChancePct = 0;
  let expectedBoxPermSkinChancePct = 0;

  if (primaryBox) {
    for (const r of primaryBox.rewards || []) {
      if (r.isActive === false) continue;
      const p = Number(r.probability || 0) / 100;
      const q = Number(r.quantity || 0);
      if (r.rewardType === 'coins') expectedBoxCoins += p * q;
      if (r.rewardType === 'diamonds') expectedBoxDiamonds += p * q;
      if (r.rewardType === 'temp_ludo_skin') expectedBoxTempSkinChancePct += Number(r.probability || 0);
      if (r.rewardType === 'ludo_skin') expectedBoxPermSkinChancePct += Number(r.probability || 0);
    }
  }

  const boxMultiplier = Math.max(1, streakBoxCount || 1);
  const expectedWeeklyTotalCoins = expectedCoins7Spins + streakDirectCoins + expectedBoxCoins * boxMultiplier;
  const expectedWeeklyTotalDiamonds = expectedDiamonds7Spins + streakDirectDiamonds + expectedBoxDiamonds * boxMultiplier;

  const minPct = Number(globalSettings.weeklyCoinsBudgetMinPct ?? 10);
  const maxPct = Number(globalSettings.weeklyCoinsBudgetMaxPct ?? 15);
  const pctOfC = C > 0 ? (expectedWeeklyTotalCoins / C) * 100 : 0;

  let budgetStatus = 'within_target';
  let warningMessage = null;
  if (pctOfC > maxPct) {
    budgetStatus = 'exceeds_budget';
    warningMessage = `Peringatan Ekonomi: Estimasi emisi mingguan (${expectedWeeklyTotalCoins.toFixed(2)} Coins = ${pctOfC.toFixed(2)}% dari paket termurah C=${C}) melebihi batas anggaran ${maxPct}% (${((C * maxPct) / 100).toFixed(2)} Coins).`;
  } else if (pctOfC < minPct) {
    budgetStatus = 'below_target';
    warningMessage = `Info Ekonomi: Estimasi emisi mingguan (${expectedWeeklyTotalCoins.toFixed(2)} Coins = ${pctOfC.toFixed(2)}% dari C=${C}) berada di bawah target minimum ${minPct}% (${((C * minPct) / 100).toFixed(2)} Coins).`;
  }

  return {
    referencePackageC: ref.cheapestCoinsPackage,
    coinsPerDiamondRate: Number(ref.economySettings?.coinsPerDiamond || 100),
    diamondPackagesCount: ref.diamondPackages.length,
    activeSkinsCount: ref.ludoSkins.length,
    dailyRoulette: {
      expectedCoinsPerSpin: Number(expectedCoinsPerSpin.toFixed(4)),
      expectedCoinsPerSpinPctOfC: Number(((expectedCoinsPerSpin / C) * 100).toFixed(3)),
      expectedCoins7Spins: Number(expectedCoins7Spins.toFixed(4)),
      expectedCoins7SpinsPctOfC: Number(((expectedCoins7Spins / C) * 100).toFixed(3)),
      expectedDiamondsPerSpin: Number(expectedDiamondsPerSpin.toFixed(4)),
      expectedDiamonds7Spins: Number(expectedDiamonds7Spins.toFixed(4))
    },
    mysteryBox: {
      boxId: primaryBox?.id || null,
      boxName: primaryBox?.name || null,
      expectedCoins: Number(expectedBoxCoins.toFixed(4)),
      expectedCoinsPctOfC: Number(((expectedBoxCoins / C) * 100).toFixed(3)),
      expectedDiamonds: Number(expectedBoxDiamonds.toFixed(4)),
      expectedTempSkinChancePct: Number(expectedBoxTempSkinChancePct.toFixed(2)),
      expectedPermSkinChancePct: Number(expectedBoxPermSkinChancePct.toFixed(2))
    },
    weeklyTotals: {
      expectedCoins: Number(expectedWeeklyTotalCoins.toFixed(4)),
      expectedCoinsPctOfC: Number(pctOfC.toFixed(2)),
      expectedDiamonds: Number(expectedWeeklyTotalDiamonds.toFixed(4)),
      streakDirectCoins,
      streakDirectDiamonds,
      targetMinPct: minPct,
      targetMaxPct: maxPct,
      targetMinCoins: Number(((C * minPct) / 100).toFixed(2)),
      targetMaxCoins: Number(((C * maxPct) / 100).toFixed(2)),
      budgetStatus,
      exceedsBudget: pctOfC > maxPct,
      warningMessage
    }
  };
}

/**
 * Simulasi virtual draw read-only untuk Mystery Box (tidak mencatat transaksi atau mengubah saldo pemain).
 */
function simulateMysteryBoxDraws({ box, iterations = 1000, userId = null, nowMs = Date.now() }) {
  const safeIterations = Math.min(50000, Math.max(10, Math.trunc(Number(iterations) || 1000)));
  const pool = resolveEligiblePool(box?.rewards || [], rw => {
    if (rw.rewardType === 'ludo_skin' || rw.rewardType === 'temp_ludo_skin') {
      return resolveSkinTargetForReward(rw, { userId, nowMs });
    }
    return { eligible: true };
  });

  if (pool.length === 0) {
    return {
      iterations: 0,
      readOnly: true,
      eligibleRewardsCount: 0,
      breakdown: [],
      totals: { coins: 0, diamonds: 0, permSkins: 0, tempSkins: 0, shopItems: 0, duplicateCompensations: 0 }
    };
  }

  const counts = new Map();
  for (const item of pool) {
    counts.set(item.entry.id, {
      id: item.entry.id,
      name: item.entry.name,
      rewardType: item.entry.rewardType,
      rarity: item.entry.rarity || 'Common',
      quantity: Number(item.entry.quantity || 0),
      configuredProbability: Number(item.entry.probability || 0),
      effectiveProbability: item.effectiveProbability,
      hits: 0
    });
  }

  const totals = {
    coins: 0,
    diamonds: 0,
    permSkins: 0,
    tempSkins: 0,
    shopItems: 0,
    duplicateCompensations: 0
  };

  for (let i = 0; i < safeIterations; i++) {
    const picked = selectWeightedEntry(pool);
    const stat = counts.get(picked.entry.id);
    if (stat) stat.hits++;

    if (picked.resolution?.mode === 'duplicate_compensation') {
      totals.duplicateCompensations++;
      const comp = picked.resolution.compensation;
      if (comp.rewardType === 'diamonds') totals.diamonds += comp.quantity;
      else totals.coins += comp.quantity;
    } else if (picked.entry.rewardType === 'coins') {
      totals.coins += Number(picked.entry.quantity || 0);
    } else if (picked.entry.rewardType === 'diamonds') {
      totals.diamonds += Number(picked.entry.quantity || 0);
    } else if (picked.entry.rewardType === 'temp_ludo_skin') {
      totals.tempSkins += 1;
    } else if (picked.entry.rewardType === 'ludo_skin') {
      totals.permSkins += 1;
    } else if (picked.entry.rewardType === 'shop_item') {
      totals.shopItems += Number(picked.entry.quantity || 0);
    }
  }

  const breakdown = Array.from(counts.values()).map(row => ({
    ...row,
    simulatedProbability: Number(((row.hits / safeIterations) * 100).toFixed(2))
  }));

  return {
    boxId: box.id,
    boxName: box.name,
    iterations: safeIterations,
    readOnly: true,
    eligibleRewardsCount: pool.length,
    breakdown,
    totals
  };
}

module.exports = {
  toBps,
  validateCampaignMeta,
  validateCampaignConfig,
  resolveEligiblePool,
  selectWeightedEntry,
  resolveSkinTargetForReward,
  resolveCategoryEnabled,
  getLiveEconomyReference,
  computeEconomySummary,
  simulateMysteryBoxDraws
};
