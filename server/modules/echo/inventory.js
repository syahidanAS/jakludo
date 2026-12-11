// Inventaris, unlock toko, dan crafting.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const { formatCompanion, getPrimaryCompanionOrThrow } = require('./companion');
const { unlockMemoryByTemplate } = require('./memory');
const { assertEchoEnabled } = require('./player');
const { applyProgressAndMilestones } = require('./progress');
const { state, persistLocalFallback, execPg } = require('./state');
const { makeError, withUserLock } = require('./util');

async function addInventoryQty(userId, itemId, delta, nowMs = Date.now()) {
  const qty = Math.trunc(Number(delta));
  if (!qty) return 0;
  if (!state.inventory.has(userId)) state.inventory.set(userId, new Map());
  const userInv = state.inventory.get(userId);
  const current = Number(userInv.get(itemId) || 0);
  const next = current + qty;
  if (next < 0) {
    throw makeError(400, `Jumlah item ${itemId} tidak mencukupi (dimiliki: ${current}).`);
  }
  userInv.set(itemId, next);
  const nowIso = new Date(nowMs).toISOString();
  await execPg(
    `INSERT INTO echo_player_inventory (user_id, item_id, quantity, updated_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, item_id) DO UPDATE SET
       quantity = echo_player_inventory.quantity + $5,
       updated_at = $4`,
    [userId, itemId, next, nowIso, qty]
  );
  return next;
}

async function grantShopUnlock(userId, shopItemId, source = 'shop', nowMs = Date.now()) {
  if (!state.unlocks.has(userId)) state.unlocks.set(userId, new Map());
  const userUnlocks = state.unlocks.get(userId);
  if (userUnlocks.has(shopItemId)) return false;
  const nowIso = new Date(nowMs).toISOString();
  const row = { userId, shopItemId, source, unlockedAt: nowIso };
  userUnlocks.set(shopItemId, row);
  await execPg(
    `INSERT INTO echo_player_unlocks (user_id, shop_item_id, source, unlocked_at)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [userId, shopItemId, source, nowIso]
  );
  return true;
}

function getInventory(userId) {
  assertEchoEnabled();
  const userInv = state.inventory.get(userId) || new Map();
  const items = Array.from(state.items.values())
    .filter(i => i.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(it => ({
      ...it,
      quantity: Number(userInv.get(it.id) || 0)
    }));

  const recipes = Array.from(state.recipes.values())
    .filter(r => r.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(r => {
      const ingredients = (r.ingredients || []).map(ing => {
        const meta = state.items.get(ing.itemId);
        const ownedQty = Number(userInv.get(ing.itemId) || 0);
        return {
          itemId: ing.itemId,
          name: meta?.name || ing.itemId,
          iconKey: meta?.iconKey || 'forest_leaf',
          required: Number(ing.quantity),
          owned: ownedQty,
          satisfied: ownedQty >= Number(ing.quantity)
        };
      });
      return {
        ...r,
        ingredients,
        canCraft: ingredients.every(i => i.satisfied)
      };
    });

  return { items, recipes };
}

async function craftRecipe({ userId, recipeId, idempotencyKey = null, nowMs = Date.now() }) {
  assertEchoEnabled();

  return withUserLock(userId, async () => {
    const { comp } = getPrimaryCompanionOrThrow(userId);
    const recipe = state.recipes.get(String(recipeId || '').trim());
    if (!recipe || !recipe.isActive) {
      throw makeError(404, 'Resep crafting tidak ditemukan.');
    }
    if (comp.level < Number(recipe.minLevel || 1)) {
      throw makeError(400, `Resep ${recipe.name} terbuka pada Level ${recipe.minLevel}.`);
    }

    const userInv = state.inventory.get(userId) || new Map();
    for (const ing of recipe.ingredients || []) {
      const ownedQty = Number(userInv.get(ing.itemId) || 0);
      if (ownedQty < Number(ing.quantity)) {
        const meta = state.items.get(ing.itemId);
        throw makeError(
          400,
          `Material ${meta?.name || ing.itemId} tidak cukup (butuh ${ing.quantity}, dimiliki ${ownedQty}).`
        );
      }
    }

    if (recipe.resultType === 'cosmetic' && state.unlocks.get(userId)?.has(recipe.resultId)) {
      throw makeError(409, `Dekorasi ${recipe.name} sudah kamu miliki di habitat.`);
    }

    // Kurangi bahan secara aman
    for (const ing of recipe.ingredients || []) {
      await addInventoryQty(userId, ing.itemId, -Number(ing.quantity), nowMs);
    }

    let resultLabel = recipe.name;
    if (recipe.resultType === 'cosmetic') {
      await grantShopUnlock(userId, recipe.resultId, 'crafting', nowMs);
    } else {
      await addInventoryQty(userId, recipe.resultId, Number(recipe.resultQuantity || 1), nowMs);
      resultLabel = state.items.get(recipe.resultId)?.name || recipe.name;
    }

    const progress = await applyProgressAndMilestones({
      userId,
      comp,
      rawXp: 15,
      rawAff: 8,
      nextMood: 'happy',
      nowMs
    });

    const craftMem = await unlockMemoryByTemplate({
      userId,
      templateId: 'mem_mysterious_discovery',
      companionId: comp.id,
      speciesId: comp.speciesId,
      metadata: { recipeId: recipe.id, recipeName: recipe.name, idempotencyKey },
      nowMs
    });
    if (craftMem) progress.unlockedMemories.push(craftMem);

    persistLocalFallback();

    return {
      recipe,
      craftedName: resultLabel,
      inventory: getInventory(userId),
      companion: formatCompanion(comp, nowMs),
      unlockedMemories: progress.unlockedMemories,
      unlocks: Array.from((state.unlocks.get(userId) || new Map()).keys())
    };
  });
}


module.exports = {
  addInventoryQty,
  grantShopUnlock,
  getInventory,
  craftRecipe
};
