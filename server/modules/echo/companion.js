// Kondisi companion (energi, lapar, haus, senang, cooldown) dan penyimpanan baris companion.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const {
  HUNGER_THRESHOLD,
  THIRST_THRESHOLD,
  HUNGER_DECAY_MINUTES,
  THIRST_DECAY_MINUTES,
  HAPPINESS_DECAY_MINUTES,
  CARE_COOLDOWN_SECONDS,
  DEFAULT_SPECIES,
  xpRequiredForLevel,
  resolveMilestoneForAffection,
  resolveEvolutionProgress
} = require('./defaults');
const { state, execPg } = require('./state');
const { makeError } = require('./util');

function computeRegeneratedEnergy(comp, nowMs = Date.now()) {
  const maxE = Number(comp.maxEnergy || 100);
  const curE = Number(comp.energy ?? 100);
  if (curE >= maxE) return maxE;
  const lastMs = comp.lastEnergyAt ? new Date(comp.lastEnergyAt).getTime() : nowMs;
  const elapsedMinutes = Math.max(0, Math.floor((nowMs - lastMs) / 60000));
  return Math.min(maxE, curE + elapsedMinutes * 2);
}

function computeCurrentHunger(comp, nowMs = Date.now()) {
  const cur = Number(comp.hunger ?? 70);
  const lastMs = comp.lastHungerAt ? new Date(comp.lastHungerAt).getTime() : nowMs;
  const elapsedMinutes = Math.max(0, (nowMs - lastMs) / 60000);
  return Math.max(0, Math.min(100, cur - Math.floor(elapsedMinutes / HUNGER_DECAY_MINUTES)));
}

function computeCurrentThirst(comp, nowMs = Date.now()) {
  const cur = Number(comp.thirst ?? 75);
  const lastMs = comp.lastThirstAt ? new Date(comp.lastThirstAt).getTime() : nowMs;
  const elapsedMinutes = Math.max(0, (nowMs - lastMs) / 60000);
  return Math.max(0, Math.min(100, cur - Math.floor(elapsedMinutes / THIRST_DECAY_MINUTES)));
}

function computeCurrentHappiness(comp, nowMs = Date.now()) {
  const cur = Number(comp.happiness ?? 75);
  const lastMs = comp.lastHappinessAt ? new Date(comp.lastHappinessAt).getTime() : nowMs;
  const elapsedMinutes = Math.max(0, (nowMs - lastMs) / 60000);
  return Math.max(20, Math.min(100, cur - Math.floor(elapsedMinutes / HAPPINESS_DECAY_MINUTES)));
}

function formatCompanion(comp, nowMs = Date.now()) {
  if (!comp) return null;
  const sp = state.species.get(comp.speciesId) || DEFAULT_SPECIES[0];
  const energy = computeRegeneratedEnergy(comp, nowMs);
  const hunger = computeCurrentHunger(comp, nowMs);
  const thirst = computeCurrentThirst(comp, nowMs);
  const happiness = computeCurrentHappiness(comp, nowMs);
  const isHungry = hunger <= HUNGER_THRESHOLD;
  const isThirsty = thirst <= THIRST_THRESHOLD;
  const effectiveMood = isHungry || isThirsty ? 'sad' : comp.mood === 'sad' ? 'calm' : comp.mood;
  const xpNeeded = xpRequiredForLevel(comp.level);
  const ms = resolveMilestoneForAffection(comp.affection);
  const evoInfo = resolveEvolutionProgress(comp, nowMs);
  const relList = Array.from(state.relationships.values())
    .filter(r => r.companionId === comp.id)
    .sort((a, b) => a.unlockedAt.localeCompare(b.unlockedAt));

  return {
    ...comp,
    energy,
    hunger,
    thirst,
    happiness,
    isHungry,
    isThirsty,
    mood: effectiveMood,
    ...evoInfo,
    xpToNextLevel: xpNeeded,
    xpProgressPct: Math.min(100, Math.round((Number(comp.xp || 0) / xpNeeded) * 100)),
    species: sp,
    milestone: ms.current,
    nextMilestone: ms.next,
    affectionProgressPct: ms.next
      ? Math.min(
          100,
          Math.round(
            ((Number(comp.affection || 0) - ms.current.minAffection) /
              Math.max(1, ms.next.minAffection - ms.current.minAffection)) *
              100
          )
        )
      : 100,
    relationships: relList,
    cooldowns: buildCooldownStatus(comp, nowMs)
  };
}

function buildCooldownStatus(comp, nowMs = Date.now()) {
  const cfg = state.settings;
  const check = (iso, cdSec) => {
    if (!iso || !cdSec) return 0;
    const rem = Math.ceil((new Date(iso).getTime() + cdSec * 1000 - nowMs) / 1000);
    return Math.max(0, rem);
  };
  return {
    talk: check(comp.lastTalkAt, cfg.talkCooldownSeconds),
    play: check(comp.lastPlayAt, cfg.playCooldownSeconds),
    walk: check(comp.lastWalkAt, cfg.walkCooldownSeconds),
    observe: check(comp.lastObserveAt, cfg.observeCooldownSeconds),
    feed: check(comp.lastFeedAt, CARE_COOLDOWN_SECONDS),
    drink: check(comp.lastDrinkAt, CARE_COOLDOWN_SECONDS)
  };
}

function getPrimaryCompanionOrThrow(userId) {
  const player = state.players.get(userId);
  if (!player || !player.onboarded || !player.primaryCompanionId) {
    throw makeError(400, 'Selesaikan pengenalan ECHO terlebih dahulu sebelum beraktivitas.');
  }
  const comp = state.companions.get(player.primaryCompanionId);
  if (!comp || comp.userId !== userId) {
    throw makeError(404, 'Echo utama tidak ditemukan.');
  }
  return { player, comp };
}

async function saveCompanionRow(comp) {
  state.companions.set(comp.id, comp);
  const hunger = Number(comp.hunger ?? 70);
  const thirst = Number(comp.thirst ?? 75);
  const happiness = Number(comp.happiness ?? 75);
  const evolutionStage = Math.max(1, Math.min(5, Number(comp.evolutionStage || 1)));
  const lastHungerAt = comp.lastHungerAt || comp.updatedAt;
  const lastThirstAt = comp.lastThirstAt || comp.updatedAt;
  const lastHappinessAt = comp.lastHappinessAt || comp.updatedAt;
  const lastFeedAt = comp.lastFeedAt || null;
  const lastDrinkAt = comp.lastDrinkAt || null;
  const lastEvolvedAt = comp.lastEvolvedAt || null;
  await execPg(
    `INSERT INTO echo_player_companions
       (id, user_id, species_id, name, is_primary, level, xp, affection, milestone_key, energy, max_energy, hunger, thirst, happiness, evolution_stage, mood, equipped_outfit_id, equipped_accessory_id, equipped_animation_id, discovery_source, last_energy_at, last_hunger_at, last_thirst_at, last_happiness_at, last_feed_at, last_drink_at, last_evolved_at, last_talk_at, last_play_at, last_walk_at, last_observe_at, last_gift_at, discovered_at, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35)
     ON CONFLICT (user_id, species_id) DO UPDATE SET
       name = EXCLUDED.name,
       is_primary = EXCLUDED.is_primary,
       level = EXCLUDED.level,
       xp = EXCLUDED.xp,
       affection = EXCLUDED.affection,
       milestone_key = EXCLUDED.milestone_key,
       energy = EXCLUDED.energy,
       hunger = EXCLUDED.hunger,
       thirst = EXCLUDED.thirst,
       happiness = EXCLUDED.happiness,
       evolution_stage = EXCLUDED.evolution_stage,
       mood = EXCLUDED.mood,
       equipped_outfit_id = EXCLUDED.equipped_outfit_id,
       equipped_accessory_id = EXCLUDED.equipped_accessory_id,
       equipped_animation_id = EXCLUDED.equipped_animation_id,
       last_energy_at = EXCLUDED.last_energy_at,
       last_hunger_at = EXCLUDED.last_hunger_at,
       last_thirst_at = EXCLUDED.last_thirst_at,
       last_happiness_at = EXCLUDED.last_happiness_at,
       last_feed_at = EXCLUDED.last_feed_at,
       last_drink_at = EXCLUDED.last_drink_at,
       last_evolved_at = EXCLUDED.last_evolved_at,
       last_talk_at = EXCLUDED.last_talk_at,
       last_play_at = EXCLUDED.last_play_at,
       last_walk_at = EXCLUDED.last_walk_at,
       last_observe_at = EXCLUDED.last_observe_at,
       last_gift_at = EXCLUDED.last_gift_at,
       updated_at = EXCLUDED.updated_at`,
    [
      comp.id,
      comp.userId,
      comp.speciesId,
      comp.name,
      comp.isPrimary,
      comp.level,
      comp.xp,
      comp.affection,
      comp.milestoneKey,
      comp.energy,
      comp.maxEnergy,
      hunger,
      thirst,
      happiness,
      evolutionStage,
      comp.mood,
      comp.equippedOutfitId,
      comp.equippedAccessoryId,
      comp.equippedAnimationId,
      comp.discoverySource,
      comp.lastEnergyAt,
      lastHungerAt,
      lastThirstAt,
      lastHappinessAt,
      lastFeedAt,
      lastDrinkAt,
      lastEvolvedAt,
      comp.lastTalkAt,
      comp.lastPlayAt,
      comp.lastWalkAt,
      comp.lastObserveAt,
      comp.lastGiftAt,
      comp.discoveredAt,
      comp.createdAt,
      comp.updatedAt
    ]
  );
}


module.exports = {
  computeRegeneratedEnergy,
  computeCurrentHunger,
  computeCurrentThirst,
  computeCurrentHappiness,
  formatCompanion,
  buildCooldownStatus,
  getPrimaryCompanionOrThrow,
  saveCompanionRow
};
