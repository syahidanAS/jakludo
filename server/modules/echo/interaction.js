// Interaksi harian, hadiah, perawatan, dan evolusi companion.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const leaderboard = require('../leaderboard');
const {
  HUNGER_THRESHOLD,
  THIRST_THRESHOLD,
  CARE_ITEMS,
  DEFAULT_SPECIES,
  resolveEvolutionProgress,
  generateEchoDialogue,
  generateCareDialogue
} = require('./defaults');
const {
  computeRegeneratedEnergy,
  computeCurrentHunger,
  computeCurrentThirst,
  computeCurrentHappiness,
  formatCompanion,
  buildCooldownStatus,
  getPrimaryCompanionOrThrow
} = require('./companion');
const { addInventoryQty, getInventory } = require('./inventory');
const { unlockMemoryByTemplate } = require('./memory');
const { assertEchoEnabled, getWalletSummary } = require('./player');
const { applyProgressAndMilestones, recordInteractionLog } = require('./progress');
const { state, persistLocalFallback } = require('./state');
const { makeError, withUserLock } = require('./util');

async function interactWithCompanion({ userId, actionType, miniGameScore = 0, nowMs = Date.now() }) {
  assertEchoEnabled();
  const action = String(actionType || '').trim().toLowerCase();
  if (!['talk', 'play', 'walk', 'observe'].includes(action)) {
    throw makeError(400, 'Tipe interaksi tidak valid (gunakan talk, play, walk, atau observe).');
  }

  return withUserLock(userId, async () => {
    const { comp } = getPrimaryCompanionOrThrow(userId);
    const sp = state.species.get(comp.speciesId) || DEFAULT_SPECIES[0];
    const cooldowns = buildCooldownStatus(comp, nowMs);
    if (cooldowns[action] > 0) {
      throw makeError(429, `${comp.name} masih menikmati momen barusan. Coba lagi dalam ${cooldowns[action]} detik.`, {
        cooldownSeconds: cooldowns[action]
      });
    }

    const energy = computeRegeneratedEnergy(comp, nowMs);
    const curHunger = computeCurrentHunger(comp, nowMs);
    const curThirst = computeCurrentThirst(comp, nowMs);
    const curHappiness = computeCurrentHappiness(comp, nowMs);
    const nowIso = new Date(nowMs).toISOString();
    comp.energy = energy;
    comp.lastEnergyAt = nowIso;

    let rawXp = 0;
    let rawAff = 0;
    let nextMood = comp.mood;
    let hungerDrain = 0;
    let thirstDrain = 0;
    let happinessBoost = 4;

    if (action === 'talk') {
      rawXp = 8;
      rawAff = 5;
      hungerDrain = 3;
      thirstDrain = 2;
      happinessBoost = 6;
      nextMood = 'happy';
      comp.lastTalkAt = nowIso;
    } else if (action === 'play') {
      const scoreBonus = Math.min(8, Math.max(0, Math.floor(Number(miniGameScore || 0) / 3)));
      rawXp = 14 + scoreBonus;
      rawAff = 9 + Math.floor(scoreBonus / 2);
      comp.energy = Math.max(10, energy - 5);
      hungerDrain = 8;
      thirstDrain = 8;
      happinessBoost = Math.min(35, 14 + Math.min(21, Math.round(Math.max(0, Number(miniGameScore || 0)) * 1.5)));
      nextMood = 'excited';
      comp.lastPlayAt = nowIso;
    } else if (action === 'walk') {
      rawXp = 16;
      rawAff = 10;
      comp.energy = Math.max(10, energy - 6);
      hungerDrain = 10;
      thirstDrain = 10;
      happinessBoost = 8;
      nextMood = 'calm';
      comp.lastWalkAt = nowIso;
    } else if (action === 'observe') {
      rawXp = 6;
      rawAff = 4;
      hungerDrain = 2;
      thirstDrain = 2;
      happinessBoost = 4;
      nextMood = 'curious';
      comp.lastObserveAt = nowIso;
    }

    comp.hunger = Math.max(0, curHunger - hungerDrain);
    comp.thirst = Math.max(0, curThirst - thirstDrain);
    comp.happiness = Math.min(100, curHappiness + happinessBoost);
    comp.lastHungerAt = nowIso;
    comp.lastThirstAt = nowIso;
    comp.lastHappinessAt = nowIso;
    const happinessGained = comp.happiness - curHappiness;
    if (comp.hunger <= HUNGER_THRESHOLD || comp.thirst <= THIRST_THRESHOLD) {
      nextMood = 'sad';
    }

    const progress = await applyProgressAndMilestones({
      userId,
      comp,
      rawXp,
      rawAff,
      nextMood,
      nowMs
    });

    // Event-driven Friendship memory setelah interaksi
    const userInteractionCount = state.interactions.filter(i => i.userId === userId).length + 1;
    if ((action === 'talk' || action === 'play' || action === 'walk') && userInteractionCount >= 3) {
      const mem = await unlockMemoryByTemplate({
        userId,
        templateId: 'mem_quiet_afternoon',
        companionId: comp.id,
        speciesId: comp.speciesId,
        metadata: { viaAction: action },
        nowMs
      });
      if (mem) progress.unlockedMemories.push(mem);
    }

    await recordInteractionLog({
      userId,
      companionId: comp.id,
      actionType: action,
      xpGained: progress.xpGained,
      affectionGained: progress.affectionGained,
      metadata: {
        miniGameScore: action === 'play' ? Number(miniGameScore || 0) : 0,
        happinessGained
      },
      nowMs
    });

    persistLocalFallback();
    const dialogue = generateEchoDialogue(sp, comp.mood, action, comp.milestoneKey, comp.name);

    return {
      actionType: action,
      dialogue,
      happinessGained,
      companion: formatCompanion(comp, nowMs),
      progress,
      unlockedMemories: progress.unlockedMemories,
      wallet: getWalletSummary(userId)
    };
  });
}

async function giveGift({ userId, itemId = null, useCoinsGift = false, idempotencyKey = null, nowMs = Date.now() }) {
  assertEchoEnabled();

  return withUserLock(userId, async () => {
    const { comp } = getPrimaryCompanionOrThrow(userId);
    const sp = state.species.get(comp.speciesId) || DEFAULT_SPECIES[0];

    let rawAff = 15;
    let rawXp = 15;
    let coinsSpent = 0;
    let giftName = 'Warm Ribbon Gift';

    if (useCoinsGift) {
      const cost = Number(state.settings.giftCoinsCost || 100);
      const debit = await leaderboard.adjustUserPoints(userId, -cost);
      if (debit?.error) {
        throw makeError(debit.status || 400, debit.error);
      }
      coinsSpent = cost;
      rawAff = 18;
      rawXp = 16;
    } else {
      const cleanItemId = String(itemId || '').trim();
      const itemMeta = state.items.get(cleanItemId);
      if (!itemMeta || !itemMeta.isActive || !itemMeta.isGiftable) {
        throw makeError(400, 'Item ini tidak dapat diberikan sebagai hadiah untuk Echo.');
      }
      await addInventoryQty(userId, cleanItemId, -1, nowMs);
      rawAff = Number(itemMeta.affectionBonus || 12);
      rawXp = Number(itemMeta.xpBonus || 12);
      giftName = itemMeta.name;
    }

    const curHappiness = computeCurrentHappiness(comp, nowMs);
    comp.happiness = Math.min(100, curHappiness + 12);
    comp.lastHappinessAt = new Date(nowMs).toISOString();
    comp.lastGiftAt = comp.lastHappinessAt;
    const progress = await applyProgressAndMilestones({
      userId,
      comp,
      rawXp,
      rawAff,
      nextMood: 'happy',
      nowMs
    });

    await recordInteractionLog({
      userId,
      companionId: comp.id,
      actionType: 'gift',
      xpGained: progress.xpGained,
      affectionGained: progress.affectionGained,
      coinsSpent,
      metadata: { itemId: useCoinsGift ? 'coins_gift' : itemId, giftName, idempotencyKey },
      nowMs
    });

    persistLocalFallback();
    const dialogue = generateEchoDialogue(sp, comp.mood, 'gift', comp.milestoneKey, comp.name);

    return {
      giftName,
      coinsSpent,
      dialogue,
      companion: formatCompanion(comp, nowMs),
      progress,
      unlockedMemories: progress.unlockedMemories,
      inventory: getInventory(userId).items,
      wallet: getWalletSummary(userId)
    };
  });
}

async function careForCompanion({ userId, itemId, nowMs = Date.now() }) {
  assertEchoEnabled();
  const cleanId = String(itemId || '').trim().toLowerCase();
  const item = CARE_ITEMS.find(c => c.id === cleanId);
  if (!item) {
    throw makeError(400, 'Pilih makanan atau minuman yang tersedia (daging, nasi, sayur, atau minum).');
  }

  return withUserLock(userId, async () => {
    const { comp } = getPrimaryCompanionOrThrow(userId);
    const sp = state.species.get(comp.speciesId) || DEFAULT_SPECIES[0];
    const cooldowns = buildCooldownStatus(comp, nowMs);
    const cdKey = item.type === 'drink' ? 'drink' : 'feed';
    if (cooldowns[cdKey] > 0) {
      throw makeError(429, `${comp.name} masih menikmati sajian tadi. Tunggu ${cooldowns[cdKey]} detik ya.`, {
        cooldownSeconds: cooldowns[cdKey]
      });
    }

    const nowIso = new Date(nowMs).toISOString();
    const curHunger = computeCurrentHunger(comp, nowMs);
    const curThirst = computeCurrentThirst(comp, nowMs);
    const curEnergy = computeRegeneratedEnergy(comp, nowMs);
    const curHappiness = computeCurrentHappiness(comp, nowMs);

    const nextHunger = Math.min(100, curHunger + Number(item.hungerRestore || 0));
    const nextThirst = Math.min(100, curThirst + Number(item.thirstRestore || 0));
    const nextEnergy = Math.min(Number(comp.maxEnergy || 100), curEnergy + Number(item.energyRestore || 0));

    const hungerDelta = nextHunger - curHunger;
    const thirstDelta = nextThirst - curThirst;
    const alreadyFull = (item.type === 'food' && curHunger >= 100) || (item.type === 'drink' && curThirst >= 100);

    comp.hunger = nextHunger;
    comp.thirst = nextThirst;
    comp.energy = nextEnergy;
    comp.happiness = alreadyFull ? curHappiness : Math.min(100, curHappiness + 6);
    comp.lastHungerAt = nowIso;
    comp.lastThirstAt = nowIso;
    comp.lastEnergyAt = nowIso;
    comp.lastHappinessAt = nowIso;
    if (item.type === 'drink') {
      comp.lastDrinkAt = nowIso;
    } else {
      comp.lastFeedAt = nowIso;
    }

    let nextMood = 'happy';
    if (nextHunger <= HUNGER_THRESHOLD || nextThirst <= THIRST_THRESHOLD) {
      nextMood = 'sad';
    } else if (nextHunger >= 85 && nextThirst >= 80) {
      nextMood = 'excited';
    }

    const rawXp = alreadyFull ? 0 : Number(item.xp || 0);
    const rawAff = alreadyFull ? 0 : Number(item.affection || 0);
    const progress = await applyProgressAndMilestones({
      userId,
      comp,
      rawXp,
      rawAff,
      nextMood,
      nowMs
    });

    await recordInteractionLog({
      userId,
      companionId: comp.id,
      actionType: item.type === 'drink' ? 'drink' : 'feed',
      xpGained: progress.xpGained,
      affectionGained: progress.affectionGained,
      metadata: {
        careItemId: item.id,
        careItemName: item.name,
        hungerDelta,
        thirstDelta,
        alreadyFull
      },
      nowMs
    });

    persistLocalFallback();
    const dialogue = generateCareDialogue(sp, item, comp.name, alreadyFull);

    return {
      careItem: item,
      alreadyFull,
      hungerDelta,
      thirstDelta,
      dialogue,
      companion: formatCompanion(comp, nowMs),
      progress,
      unlockedMemories: progress.unlockedMemories,
      wallet: getWalletSummary(userId)
    };
  });
}

async function evolveCompanion({ userId, nowMs = Date.now() }) {
  assertEchoEnabled();

  return withUserLock(userId, async () => {
    const { comp } = getPrimaryCompanionOrThrow(userId);
    const evo = resolveEvolutionProgress(comp, nowMs);

    if (!evo.nextEvolution) {
      throw makeError(400, `${comp.name} sudah mencapai tahap evolusi puncak (${evo.evolution.name})!`);
    }
    if (evo.ageDays < evo.nextEvolution.minDays) {
      throw makeError(
        400,
        `${comp.name} butuh ${evo.daysUntilNextEvolution} hari lagi (Bulan ke-${evo.nextEvolution.minMonths}) untuk berevolusi menjadi ${evo.nextEvolution.name}.`,
        { remainingDays: evo.daysUntilNextEvolution }
      );
    }

    const fromStage = evo.evolutionStage;
    const nextStage = evo.nextEvolution;
    const nowIso = new Date(nowMs).toISOString();

    comp.evolutionStage = nextStage.stage;
    comp.lastEvolvedAt = nowIso;
    comp.energy = Number(comp.maxEnergy || 100);
    comp.lastEnergyAt = nowIso;
    comp.mood = 'excited';

    const rewardCoins = Number(nextStage.rewardCoins || 0);
    if (rewardCoins > 0) {
      await leaderboard.adjustUserPoints(userId, rewardCoins);
    }

    const progress = await applyProgressAndMilestones({
      userId,
      comp,
      rawXp: Number(nextStage.rewardXp || 0),
      rawAff: 20,
      nextMood: 'excited',
      nowMs
    });

    const mem = await unlockMemoryByTemplate({
      userId,
      templateId: 'mem_first_evolution',
      companionId: comp.id,
      speciesId: comp.speciesId,
      metadata: { stage: nextStage.stage, stageName: nextStage.name },
      nowMs
    });
    if (mem) progress.unlockedMemories.push(mem);

    await recordInteractionLog({
      userId,
      companionId: comp.id,
      actionType: 'evolve',
      xpGained: progress.xpGained,
      affectionGained: progress.affectionGained,
      metadata: {
        fromStage,
        toStage: nextStage.stage,
        stageName: nextStage.name,
        rewardCoins
      },
      nowMs
    });

    persistLocalFallback();

    return {
      evolvedTo: nextStage,
      rewardCoins,
      dialogue: `Cahaya hangat menyelimuti ${comp.name}! Kini ${comp.name} telah berevolusi menjadi ${nextStage.name}!`,
      companion: formatCompanion(comp, nowMs),
      progress,
      unlockedMemories: progress.unlockedMemories,
      wallet: getWalletSummary(userId)
    };
  });
}


module.exports = {
  interactWithCompanion,
  giveGift,
  careForCompanion,
  evolveCompanion
};
