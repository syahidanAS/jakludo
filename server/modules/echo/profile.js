// Profil, onboarding, companion aktif, dan preferensi pemain.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const crypto = require('crypto');
const { CARE_ITEMS, EVOLUTION_STAGES } = require('./defaults');
const { formatCompanion, getPrimaryCompanionOrThrow, saveCompanionRow } = require('./companion');
const { getActiveExploration } = require('./exploration');
const { addInventoryQty } = require('./inventory');
const { unlockMemoryByTemplate } = require('./memory');
const {
  assertEchoEnabled,
  getWalletSummary,
  getOrCreatePlayerSync,
  getOrCreateCustomizationSync,
  getUserCompanions,
  savePlayerRow
} = require('./player');
const { state, persistLocalFallback, execPg } = require('./state');
const { usersApi, makeError, withUserLock, getWibDateKey } = require('./util');

// ==========================================
// 1. PROFILE & ONBOARDING
// ==========================================

function getProfile(userId, nowMs = Date.now()) {
  assertEchoEnabled();
  const user = usersApi().findUserById(userId);
  if (!user) throw makeError(404, 'Pengguna tidak ditemukan.');

  const player = getOrCreatePlayerSync(userId, nowMs);
  const companions = getUserCompanions(userId).map(c => formatCompanion(c, nowMs));
  const primaryCompanion = companions.find(c => c.id === player.primaryCompanionId) || companions[0] || null;
  const starterSpecies = Array.from(state.species.values())
    .filter(s => s.isActive && !s.deletedAt && s.isStarter)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  return {
    player,
    companion: primaryCompanion,
    companionsCount: companions.length,
    starterSpecies,
    settings: state.settings,
    careItems: CARE_ITEMS,
    evolutionStages: EVOLUTION_STAGES,
    customization: getOrCreateCustomizationSync(userId, nowMs),
    activeExploration: getActiveExploration(userId, nowMs).active,
    wallet: getWalletSummary(userId)
  };
}

async function completeOnboarding({ userId, speciesId = 'lumi', companionName = '', nowMs = Date.now() }) {
  assertEchoEnabled();
  const user = usersApi().findUserById(userId);
  if (!user) throw makeError(404, 'Pengguna tidak ditemukan.');

  return withUserLock(userId, async () => {
    const player = getOrCreatePlayerSync(userId, nowMs);
    if (player.onboarded && player.primaryCompanionId) {
      return {
        alreadyOnboarded: true,
        ...getProfile(userId, nowMs)
      };
    }

    const sp = state.species.get(String(speciesId || 'lumi').trim());
    if (!sp || !sp.isActive || sp.deletedAt || !sp.isStarter) {
      throw makeError(400, 'Pilih spesies Echo awal yang tersedia (Lumi atau Momo).');
    }

    const cleanName = String(companionName || '').trim().replace(/\s+/g, ' ');
    if (cleanName.length < 2 || cleanName.length > 24) {
      throw makeError(400, 'Nama Echo harus terdiri dari 2 sampai 24 karakter.');
    }

    const nowIso = new Date(nowMs).toISOString();
    const compId = `ecmp_${crypto.randomUUID()}`;
    const companion = {
      id: compId,
      userId,
      speciesId: sp.id,
      name: cleanName,
      isPrimary: true,
      level: 1,
      xp: 0,
      affection: 10,
      milestoneKey: 'stranger',
      energy: 100,
      maxEnergy: 100,
      hunger: 65,
      thirst: 70,
      happiness: 80,
      evolutionStage: 1,
      mood: 'excited',
      equippedOutfitId: null,
      equippedAccessoryId: null,
      equippedAnimationId: null,
      discoverySource: 'onboarding',
      lastEnergyAt: nowIso,
      lastHungerAt: nowIso,
      lastThirstAt: nowIso,
      lastHappinessAt: nowIso,
      lastFeedAt: null,
      lastDrinkAt: null,
      lastEvolvedAt: null,
      lastTalkAt: null,
      lastPlayAt: null,
      lastWalkAt: null,
      lastObserveAt: null,
      lastGiftAt: null,
      discoveredAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    player.onboarded = true;
    player.primaryCompanionId = compId;
    player.lastActiveDate = getWibDateKey(nowMs);
    player.dailyStreak = 1;
    player.updatedAt = nowIso;

    await saveCompanionRow(companion);
    await savePlayerRow(player);

    const relId = `erel_${crypto.randomUUID()}`;
    const rel = {
      id: relId,
      userId,
      companionId: compId,
      milestoneKey: 'stranger',
      milestoneLabel: 'Stranger',
      affectionAtUnlock: 10,
      unlockedAt: nowIso
    };
    state.relationships.set(`${compId}|stranger`, rel);
    await execPg(
      `INSERT INTO echo_companion_relationships (id, user_id, companion_id, milestone_key, milestone_label, affection_at_unlock, unlocked_at)
       VALUES ($1,$2,$3,'stranger','Stranger',10,$4) ON CONFLICT DO NOTHING`,
      [relId, userId, compId, nowIso]
    );

    const cu = getOrCreateCustomizationSync(userId, nowMs);
    await execPg(
      `INSERT INTO echo_player_customizations (user_id, habitat_id, updated_at)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [userId, cu.habitatId, nowIso]
    );

    // Hadiah awal ramah pemula (tidak berlebihan)
    await addInventoryQty(userId, 'forest_leaf', 2, nowMs);
    await addInventoryQty(userId, 'basic_gift_box', 1, nowMs);

    const firstMemory = await unlockMemoryByTemplate({
      userId,
      templateId: 'mem_first_meeting',
      companionId: compId,
      speciesId: sp.id,
      metadata: { companionName: cleanName },
      nowMs
    });

    persistLocalFallback();

    return {
      alreadyOnboarded: false,
      firstMemory,
      dialogue: `Halo! Aku ${cleanName}. Terima kasih sudah menemuiku di dunia ECHO.`,
      ...getProfile(userId, nowMs)
    };
  });
}

function getCompanion(userId, nowMs = Date.now()) {
  assertEchoEnabled();
  const { comp } = getPrimaryCompanionOrThrow(userId);
  return formatCompanion(comp, nowMs);
}

async function updatePreferences({ userId, soundEnabled, animationsEnabled, nowMs = Date.now() }) {
  return withUserLock(userId, async () => {
    const player = getOrCreatePlayerSync(userId, nowMs);
    if (typeof soundEnabled === 'boolean') player.soundEnabled = soundEnabled;
    if (typeof animationsEnabled === 'boolean') player.animationsEnabled = animationsEnabled;
    player.updatedAt = new Date(nowMs).toISOString();
    await savePlayerRow(player);
    persistLocalFallback();
    return player;
  });
}


module.exports = {
  getProfile,
  completeOnboarding,
  getCompanion,
  updatePreferences
};
