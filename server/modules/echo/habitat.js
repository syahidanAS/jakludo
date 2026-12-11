// Habitat dan kustomisasi.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const { formatCompanion, getPrimaryCompanionOrThrow, saveCompanionRow } = require('./companion');
const { assertEchoEnabled, getOrCreateCustomizationSync } = require('./player');
const { state, persistLocalFallback, execPg } = require('./state');
const { makeError, withUserLock } = require('./util');

// ==========================================
// 5. HABITAT, CUSTOMIZATION & SHOP
// ==========================================

function getHabitat(userId, nowMs = Date.now()) {
  assertEchoEnabled();
  const { comp } = getPrimaryCompanionOrThrow(userId);
  const cu = getOrCreateCustomizationSync(userId, nowMs);
  const unlockedIds = new Set((state.unlocks.get(userId) || new Map()).keys());

  const habitats = Array.from(state.habitats.values())
    .filter(h => h.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(h => ({
      ...h,
      unlocked: h.isDefault || unlockedIds.has('dec_moonlight_habitat') && h.id === 'moonlight_sanctuary'
    }));

  const ownedCosmetics = Array.from(state.shopItems.values())
    .filter(si => unlockedIds.has(si.id))
    .map(si => ({ ...si }));

  return {
    customization: cu,
    habitats,
    ownedCosmetics,
    companion: formatCompanion(comp, nowMs)
  };
}

async function customizeHabitat({ userId, updates = {}, nowMs = Date.now() }) {
  assertEchoEnabled();

  return withUserLock(userId, async () => {
    const { comp } = getPrimaryCompanionOrThrow(userId);
    const cu = getOrCreateCustomizationSync(userId, nowMs);
    const unlockedIds = new Set((state.unlocks.get(userId) || new Map()).keys());

    const assertOwned = (itemId, expectedSubSlot = null) => {
      if (!itemId) return null;
      const si = state.shopItems.get(itemId);
      if (!si || !unlockedIds.has(itemId)) {
        throw makeError(403, `Item kosmetik "${itemId}" belum dimiliki.`);
      }
      if (expectedSubSlot && si.subSlot !== expectedSubSlot) {
        throw makeError(400, `Item "${si.name}" bukan untuk slot ${expectedSubSlot}.`);
      }
      return si.id;
    };

    if (updates.habitatId !== undefined) {
      const hId = String(updates.habitatId || 'cozy_garden');
      const h = state.habitats.get(hId);
      if (!h || !h.isActive) throw makeError(404, 'Habitat tidak ditemukan.');
      if (!h.isDefault && hId === 'moonlight_sanctuary' && !unlockedIds.has('dec_moonlight_habitat')) {
        throw makeError(403, 'Buka Moonlight Habitat di Toko ECHO terlebih dahulu.');
      }
      cu.habitatId = hId;
    }

    const slotMap = [
      ['backgroundItemId', 'background'],
      ['furnitureItemId', 'furniture'],
      ['plantItemId', 'plant'],
      ['decorationItemId', 'decoration'],
      ['lightingItemId', 'lighting'],
      ['weatherItemId', 'weather'],
      ['memoryThemeId', 'memory_theme'],
      ['memoryFrameId', 'memory_frame']
    ];
    for (const [field, slot] of slotMap) {
      if (updates[field] !== undefined) {
        cu[field] = updates[field] ? assertOwned(updates[field], slot) : null;
      }
    }

    if (updates.outfitId !== undefined) {
      comp.equippedOutfitId = updates.outfitId ? assertOwned(updates.outfitId, 'outfit') : null;
    }
    if (updates.accessoryId !== undefined) {
      comp.equippedAccessoryId = updates.accessoryId ? assertOwned(updates.accessoryId, 'accessory') : null;
    }
    if (updates.animationId !== undefined) {
      comp.equippedAnimationId = updates.animationId ? assertOwned(updates.animationId, 'animation') : null;
    }

    const nowIso = new Date(nowMs).toISOString();
    cu.updatedAt = nowIso;
    comp.updatedAt = nowIso;
    state.customizations.set(userId, cu);
    await saveCompanionRow(comp);

    await execPg(
      `INSERT INTO echo_player_customizations
         (user_id, habitat_id, background_item_id, furniture_item_id, plant_item_id, decoration_item_id, lighting_item_id, weather_item_id, memory_theme_id, memory_frame_id, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (user_id) DO UPDATE SET
         habitat_id = EXCLUDED.habitat_id,
         background_item_id = EXCLUDED.background_item_id,
         furniture_item_id = EXCLUDED.furniture_item_id,
         plant_item_id = EXCLUDED.plant_item_id,
         decoration_item_id = EXCLUDED.decoration_item_id,
         lighting_item_id = EXCLUDED.lighting_item_id,
         weather_item_id = EXCLUDED.weather_item_id,
         memory_theme_id = EXCLUDED.memory_theme_id,
         memory_frame_id = EXCLUDED.memory_frame_id,
         updated_at = EXCLUDED.updated_at`,
      [
        userId,
        cu.habitatId,
        cu.backgroundItemId,
        cu.furnitureItemId,
        cu.plantItemId,
        cu.decorationItemId,
        cu.lightingItemId,
        cu.weatherItemId,
        cu.memoryThemeId,
        cu.memoryFrameId,
        nowIso
      ]
    );
    persistLocalFallback();

    return {
      customization: cu,
      companion: formatCompanion(comp, nowMs)
    };
  });
}


module.exports = {
  getHabitat,
  customizeHabitat
};
