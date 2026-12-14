// Sistem eksplorasi dengan timer dari server.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const crypto = require('crypto');
const leaderboard = require('../leaderboard');
const { HUNGER_THRESHOLD, THIRST_THRESHOLD } = require('./defaults');
const {
  computeCurrentHunger,
  computeCurrentThirst,
  formatCompanion,
  getPrimaryCompanionOrThrow,
  saveCompanionRow
} = require('./companion');
const { addInventoryQty } = require('./inventory');
const { unlockMemoryByTemplate } = require('./memory');
const { assertEchoEnabled, getWalletSummary, getOrCreatePlayerSync, savePlayerRow } = require('./player');
const { applyProgressAndMilestones } = require('./progress');
const { state, persistLocalFallback, execPg } = require('./state');
const { makeError, withUserLock } = require('./util');

// ==========================================
// 3. EXPLORATION SYSTEM (Server-Authoritative Timers)
// ==========================================

function listLocations(userId, nowMs = Date.now()) {
  assertEchoEnabled();
  const { comp } = getPrimaryCompanionOrThrow(userId);
  const formatted = formatCompanion(comp, nowMs);

  return Array.from(state.locations.values())
    .filter(l => l.isActive && !l.deletedAt)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(loc => {
      const levelOk = formatted.level >= Number(loc.minLevel || 1);
      const affectionOk = formatted.affection >= Number(loc.minAffection || 0);
      const sp = loc.discoverableSpeciesId ? state.species.get(loc.discoverableSpeciesId) : null;
      return {
        ...loc,
        unlocked: levelOk && affectionOk,
        missingLevel: levelOk ? 0 : Number(loc.minLevel) - formatted.level,
        missingAffection: affectionOk ? 0 : Number(loc.minAffection) - formatted.affection,
        discoverableSpecies: sp ? { id: sp.id, name: sp.name, rarity: sp.rarity } : null
      };
    });
}

function enrichExploration(ex, nowMs = Date.now()) {
  if (!ex) return null;
  const loc = state.locations.get(ex.locationId) || null;
  const endsMs = new Date(ex.endsAt).getTime();
  const startedMs = new Date(ex.startedAt).getTime();
  const remainingSeconds = ex.status === 'ACTIVE' ? Math.max(0, Math.ceil((endsMs - nowMs) / 1000)) : 0;
  const totalSeconds = Math.max(1, Math.round((endsMs - startedMs) / 1000));
  const elapsedSeconds = Math.max(0, Math.min(totalSeconds, Math.round((nowMs - startedMs) / 1000)));
  return {
    ...ex,
    location: loc,
    remainingSeconds,
    progressPct: ex.status === 'CLAIMED' ? 100 : Math.min(100, Math.round((elapsedSeconds / totalSeconds) * 100)),
    canClaim: ex.status === 'ACTIVE' && nowMs >= endsMs
  };
}

function getActiveExploration(userId, nowMs = Date.now()) {
  assertEchoEnabled();
  const active = Array.from(state.explorations.values())
    .filter(e => e.userId === userId && e.status === 'ACTIVE')
    .sort((a, b) => a.endsAt.localeCompare(b.endsAt))
    .map(e => enrichExploration(e, nowMs));
  const recent = Array.from(state.explorations.values())
    .filter(e => e.userId === userId && e.status === 'CLAIMED')
    .sort((a, b) => (b.claimedAt || b.createdAt).localeCompare(a.claimedAt || a.createdAt))
    .slice(0, 8)
    .map(e => enrichExploration(e, nowMs));

  return {
    active: active[0] || null,
    activeList: active,
    recent
  };
}

async function startExploration({ userId, locationId, idempotencyKey = null, nowMs = Date.now() }) {
  assertEchoEnabled();

  return withUserLock(userId, async () => {
    const cleanKey = idempotencyKey ? `eexp_start:${userId}:${String(idempotencyKey).slice(0, 90)}` : null;
    if (cleanKey && state.explorationsByIdem.has(cleanKey)) {
      const existing = state.explorationsByIdem.get(cleanKey);
      return {
        idempotentReplay: true,
        exploration: enrichExploration(existing, nowMs),
        wallet: getWalletSummary(userId)
      };
    }

    const { comp } = getPrimaryCompanionOrThrow(userId);
    const loc = state.locations.get(String(locationId || '').trim());
    if (!loc || !loc.isActive || loc.deletedAt) {
      throw makeError(404, 'Lokasi eksplorasi tidak ditemukan atau sedang nonaktif.');
    }

    if (comp.level < Number(loc.minLevel || 1)) {
      throw makeError(400, `${loc.name} terbuka pada Level ${loc.minLevel} (Level Echo kamu: ${comp.level}).`);
    }
    if (comp.affection < Number(loc.minAffection || 0)) {
      throw makeError(400, `${loc.name} membutuhkan Affection ${loc.minAffection} (saat ini: ${comp.affection}).`);
    }

    const currentActive = Array.from(state.explorations.values()).filter(e => e.userId === userId && e.status === 'ACTIVE');
    const maxConcurrent = Number(state.settings.maxActiveExplorations || 1);
    if (currentActive.length >= maxConcurrent) {
      throw makeError(409, 'Masih ada eksplorasi yang sedang berlangsung. Selesaikan atau klaim terlebih dahulu.');
    }

    const cost = Math.max(0, Number(loc.costCoins || 0));
    if (cost > 0) {
      const debit = await leaderboard.adjustUserPoints(userId, -cost);
      if (debit?.error) {
        throw makeError(debit.status || 400, debit.error);
      }
    }

    const startIso = new Date(nowMs).toISOString();
    const endsIso = new Date(nowMs + Number(loc.durationSeconds || 300) * 1000).toISOString();
    const exploration = {
      id: `eexp_${crypto.randomUUID()}`,
      userId,
      companionId: comp.id,
      locationId: loc.id,
      costCoins: cost,
      status: 'ACTIVE',
      startedAt: startIso,
      endsAt: endsIso,
      claimedAt: null,
      rewardsGranted: {},
      memoryId: null,
      idempotencyKey: cleanKey,
      createdAt: startIso
    };

    state.explorations.set(exploration.id, exploration);
    if (cleanKey) state.explorationsByIdem.set(cleanKey, exploration);

    comp.hunger = Math.max(0, computeCurrentHunger(comp, nowMs) - 12);
    comp.thirst = Math.max(0, computeCurrentThirst(comp, nowMs) - 10);
    comp.lastHungerAt = startIso;
    comp.lastThirstAt = startIso;
    comp.mood = comp.hunger <= HUNGER_THRESHOLD || comp.thirst <= THIRST_THRESHOLD ? 'sad' : 'curious';
    comp.updatedAt = startIso;
    await saveCompanionRow(comp);

    await execPg(
      `INSERT INTO echo_explorations
         (id, user_id, companion_id, location_id, cost_coins, status, started_at, ends_at, rewards_granted, idempotency_key, created_at)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,$7,'{}'::jsonb,$8,$9)`,
      [exploration.id, userId, comp.id, loc.id, cost, startIso, endsIso, cleanKey, startIso]
    );

    persistLocalFallback();

    return {
      idempotentReplay: false,
      exploration: enrichExploration(exploration, nowMs),
      companion: formatCompanion(comp, nowMs),
      wallet: getWalletSummary(userId)
    };
  });
}

async function claimExploration({ userId, explorationId, idempotencyKey = null, nowMs = Date.now() }) {
  assertEchoEnabled();

  return withUserLock(userId, async () => {
    const exploration = state.explorations.get(String(explorationId || '').trim());
    if (!exploration) {
      throw makeError(404, 'Catatan eksplorasi tidak ditemukan.');
    }
    if (exploration.userId !== userId) {
      throw makeError(403, 'Akses ditolak: eksplorasi ini bukan milik akunmu.');
    }

    if (exploration.status === 'CLAIMED') {
      if (idempotencyKey && exploration.rewardsGranted?.claimKey === idempotencyKey) {
        return {
          idempotentReplay: true,
          exploration: enrichExploration(exploration, nowMs),
          rewards: exploration.rewardsGranted,
          wallet: getWalletSummary(userId)
        };
      }
      throw makeError(409, 'Hadiah eksplorasi ini sudah diklaim.');
    }

    if (exploration.status !== 'ACTIVE') {
      throw makeError(400, 'Eksplorasi ini sudah tidak aktif.');
    }

    const endsMs = new Date(exploration.endsAt).getTime();
    if (nowMs < endsMs) {
      const remainingSeconds = Math.ceil((endsMs - nowMs) / 1000);
      throw makeError(400, `Eksplorasi masih berlangsung (${remainingSeconds} detik tersisa).`, {
        remainingSeconds
      });
    }

    const loc = state.locations.get(exploration.locationId);
    if (!loc) throw makeError(404, 'Data lokasi eksplorasi tidak ditemukan.');
    const comp = state.companions.get(exploration.companionId) || getPrimaryCompanionOrThrow(userId).comp;

    // Roll hadiah di server
    const coinsMin = Number(loc.rewardCoinsMin || 50);
    const coinsMax = Math.max(coinsMin, Number(loc.rewardCoinsMax || 100));
    const coinsAwarded = coinsMin + Math.floor(Math.random() * (coinsMax - coinsMin + 1));

    const pool = Array.isArray(loc.rewardPool) ? loc.rewardPool : [];
    const itemsAwarded = [];
    const rolls = 2;
    for (let i = 0; i < rolls; i++) {
      if (pool.length === 0) break;
      const totalWeight = pool.reduce((sum, entry) => sum + Math.max(1, Number(entry.weight || 1)), 0);
      let cursor = Math.random() * totalWeight;
      let picked = pool[0];
      for (const entry of pool) {
        cursor -= Math.max(1, Number(entry.weight || 1));
        if (cursor <= 0) {
          picked = entry;
          break;
        }
      }
      const minQ = Math.max(1, Number(picked.minQty || 1));
      const maxQ = Math.max(minQ, Number(picked.maxQty || 1));
      const qty = minQ + Math.floor(Math.random() * (maxQ - minQ + 1));
      const existingDrop = itemsAwarded.find(x => x.itemId === picked.itemId);
      if (existingDrop) existingDrop.quantity += qty;
      else itemsAwarded.push({ itemId: picked.itemId, name: state.items.get(picked.itemId)?.name || picked.itemId, quantity: qty });
    }

    // Kredit Coins ke PlayGo wallet & material ke inventory
    if (coinsAwarded > 0) {
      await leaderboard.adjustUserPoints(userId, coinsAwarded);
    }
    for (const drop of itemsAwarded) {
      await addInventoryQty(userId, drop.itemId, drop.quantity, nowMs);
    }

    const player = getOrCreatePlayerSync(userId, nowMs);
    player.totalExplorations = Number(player.totalExplorations || 0) + 1;
    player.updatedAt = new Date(nowMs).toISOString();

    const progress = await applyProgressAndMilestones({
      userId,
      comp,
      rawXp: Number(loc.rewardXp || 30),
      rawAff: Number(loc.rewardAffection || 10),
      nextMood: 'excited',
      nowMs
    });

    // Event-driven Memory dari lokasi
    if (loc.memoryTemplateId) {
      const locMem = await unlockMemoryByTemplate({
        userId,
        templateId: loc.memoryTemplateId,
        companionId: comp.id,
        speciesId: comp.speciesId,
        locationId: loc.id,
        metadata: { explorationId: exploration.id, locationName: loc.name },
        nowMs
      });
      if (locMem) progress.unlockedMemories.push(locMem);
    }

    // Cek penemuan spesies baru berbasis lokasi / milestone
    let discoveredSpecies = null;
    const candidateSpeciesIds = [];
    if (loc.discoverableSpeciesId) candidateSpeciesIds.push(loc.discoverableSpeciesId);
    if (player.totalExplorations >= 3) candidateSpeciesIds.push('auri');

    for (const spId of candidateSpeciesIds) {
      const targetSp = state.species.get(spId);
      if (!targetSp || !targetSp.isActive || targetSp.deletedAt) continue;
      const alreadyOwned = Array.from(state.companions.values()).some(c => c.userId === userId && c.speciesId === spId);
      if (alreadyOwned) continue;

      const guaranteedByMilestone = spId === 'auri' && player.totalExplorations >= 3;
      const chance = Number(loc.discoveryChance || 0.35);
      if (guaranteedByMilestone || Math.random() < chance) {
        const nowIso = new Date(nowMs).toISOString();
        const newComp = {
          id: `ecmp_${crypto.randomUUID()}`,
          userId,
          speciesId: spId,
          name: targetSp.name,
          isPrimary: false,
          level: 1,
          xp: 0,
          affection: 15,
          milestoneKey: 'stranger',
          energy: 100,
          maxEnergy: 100,
          mood: 'curious',
          equippedOutfitId: null,
          equippedAccessoryId: null,
          equippedAnimationId: null,
          discoverySource: loc.id,
          lastEnergyAt: nowIso,
          lastTalkAt: null,
          lastPlayAt: null,
          lastWalkAt: null,
          lastObserveAt: null,
          lastGiftAt: null,
          discoveredAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        await saveCompanionRow(newComp);
        discoveredSpecies = targetSp;

        const friendMem = await unlockMemoryByTemplate({
          userId,
          templateId: 'mem_new_friend',
          companionId: comp.id,
          speciesId: spId,
          locationId: loc.id,
          metadata: { discoveredSpeciesId: spId, discoveredSpeciesName: targetSp.name },
          nowMs
        });
        if (friendMem) progress.unlockedMemories.push(friendMem);
        break;
      }
    }

    const claimIso = new Date(nowMs).toISOString();
    const rewardsGranted = {
      claimKey: idempotencyKey || null,
      coinsAwarded,
      xpGained: progress.xpGained,
      affectionGained: progress.affectionGained,
      itemsAwarded,
      discoveredSpecies: discoveredSpecies ? { id: discoveredSpecies.id, name: discoveredSpecies.name, rarity: discoveredSpecies.rarity } : null,
      unlockedMemories: progress.unlockedMemories
    };

    exploration.status = 'CLAIMED';
    exploration.claimedAt = claimIso;
    exploration.rewardsGranted = rewardsGranted;
    exploration.memoryId = progress.unlockedMemories[0]?.id || null;

    await savePlayerRow(player);
    await execPg(
      `UPDATE echo_explorations SET status = 'CLAIMED', claimed_at = $1, rewards_granted = $2, memory_id = $3 WHERE id = $4`,
      [claimIso, JSON.stringify(rewardsGranted), exploration.memoryId, exploration.id]
    );
    persistLocalFallback();

    return {
      idempotentReplay: false,
      exploration: enrichExploration(exploration, nowMs),
      rewards: rewardsGranted,
      companion: formatCompanion(comp, nowMs),
      progress,
      wallet: getWalletSummary(userId)
    };
  });
}


module.exports = {
  listLocations,
  getActiveExploration,
  startExploration,
  claimExploration
};
