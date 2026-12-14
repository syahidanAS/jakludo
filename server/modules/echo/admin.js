// Overview admin dan CMS katalog echo.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const crypto = require('crypto');
const { state, persistLocalFallback, execPg } = require('./state');
const { makeError } = require('./util');

// ==========================================
// 7. ADMIN CMS MANAGEMENT & ANALYTICS
// ==========================================

function getAdminOverview(nowMs = Date.now()) {
  const dayMs = 24 * 3600 * 1000;
  const players = Array.from(state.players.values());
  const onboardedPlayers = players.filter(p => p.onboarded);
  const activeDay = onboardedPlayers.filter(p => nowMs - new Date(p.updatedAt).getTime() <= dayMs).length;
  const activeWeek = onboardedPlayers.filter(p => nowMs - new Date(p.updatedAt).getTime() <= 7 * dayMs).length;

  const speciesCounts = new Map();
  for (const c of state.companions.values()) {
    if (c.isPrimary) speciesCounts.set(c.speciesId, (speciesCounts.get(c.speciesId) || 0) + 1);
  }
  const popularSpecies = Array.from(speciesCounts.entries())
    .map(([speciesId, count]) => ({
      speciesId,
      name: state.species.get(speciesId)?.name || speciesId,
      count
    }))
    .sort((a, b) => b.count - a.count);

  const coinsSpentExplorations = Array.from(state.explorations.values()).reduce((s, e) => s + Number(e.costCoins || 0), 0);
  const coinsSpentShop = state.purchases.filter(p => p.currency === 'coins').reduce((s, p) => s + Number(p.amount || 0), 0);
  const diamondsSpentShop = state.purchases.filter(p => p.currency === 'diamonds').reduce((s, p) => s + Number(p.amount || 0), 0);

  const cosmeticCounts = new Map();
  for (const p of state.purchases) {
    cosmeticCounts.set(p.shopItemId, (cosmeticCounts.get(p.shopItemId) || 0) + 1);
  }
  const topCosmetics = Array.from(cosmeticCounts.entries())
    .map(([shopItemId, count]) => ({
      shopItemId,
      name: state.shopItems.get(shopItemId)?.name || shopItemId,
      count
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    analytics: {
      totalPlayers: onboardedPlayers.length,
      dailyActivePlayers: activeDay,
      weeklyActivePlayers: activeWeek,
      totalExplorations: state.explorations.size,
      totalMemoriesCollected: state.memories.size,
      coinsSpentTotal: coinsSpentExplorations + coinsSpentShop,
      diamondsSpentTotal: diamondsSpentShop,
      popularSpecies,
      topCosmetics
    },
    settings: state.settings,
    species: Array.from(state.species.values()).filter(s => !s.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder),
    locations: Array.from(state.locations.values()).filter(l => !l.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder),
    items: Array.from(state.items.values()).sort((a, b) => a.sortOrder - b.sortOrder),
    recipes: Array.from(state.recipes.values()).sort((a, b) => a.sortOrder - b.sortOrder),
    shopItems: Array.from(state.shopItems.values()).sort((a, b) => a.sortOrder - b.sortOrder),
    memoryTemplates: Array.from(state.memoryTemplates.values()).sort((a, b) => a.sortOrder - b.sortOrder),
    rewards: Array.from(state.rewards.values()).sort((a, b) => a.sortOrder - b.sortOrder)
  };
}

async function updateGameSettings(patch = {}, adminUser = null) {
  const s = state.settings;
  if (patch.enabled !== undefined) s.enabled = Boolean(patch.enabled);
  if (patch.xpMultiplier !== undefined) s.xpMultiplier = Math.max(0.1, Math.min(10, Number(patch.xpMultiplier) || 1));
  if (patch.affectionMultiplier !== undefined) s.affectionMultiplier = Math.max(0.1, Math.min(10, Number(patch.affectionMultiplier) || 1));
  if (patch.maxActiveExplorations !== undefined) s.maxActiveExplorations = Math.max(1, Math.min(5, Math.trunc(Number(patch.maxActiveExplorations) || 1)));
  if (patch.talkCooldownSeconds !== undefined) s.talkCooldownSeconds = Math.max(0, Math.trunc(Number(patch.talkCooldownSeconds) || 0));
  if (patch.playCooldownSeconds !== undefined) s.playCooldownSeconds = Math.max(0, Math.trunc(Number(patch.playCooldownSeconds) || 0));
  if (patch.walkCooldownSeconds !== undefined) s.walkCooldownSeconds = Math.max(0, Math.trunc(Number(patch.walkCooldownSeconds) || 0));
  if (patch.observeCooldownSeconds !== undefined) s.observeCooldownSeconds = Math.max(0, Math.trunc(Number(patch.observeCooldownSeconds) || 0));
  if (patch.giftCoinsCost !== undefined) s.giftCoinsCost = Math.max(10, Math.trunc(Number(patch.giftCoinsCost) || 100));
  if (patch.seasonalEventActive !== undefined) s.seasonalEventActive = Boolean(patch.seasonalEventActive);
  if (patch.seasonalEventName !== undefined) s.seasonalEventName = String(patch.seasonalEventName || '').trim().slice(0, 80) || s.seasonalEventName;
  s.updatedAt = new Date().toISOString();
  s.updatedBy = adminUser?.username || 'admin';

  await execPg(
    `UPDATE echo_game_settings SET
       enabled = $1, xp_multiplier = $2, affection_multiplier = $3, max_active_explorations = $4,
       talk_cooldown_seconds = $5, play_cooldown_seconds = $6, walk_cooldown_seconds = $7,
       observe_cooldown_seconds = $8, gift_coins_cost = $9, seasonal_event_active = $10,
       seasonal_event_name = $11, updated_at = $12, updated_by = $13
     WHERE id = 1`,
    [
      s.enabled,
      s.xpMultiplier,
      s.affectionMultiplier,
      s.maxActiveExplorations,
      s.talkCooldownSeconds,
      s.playCooldownSeconds,
      s.walkCooldownSeconds,
      s.observeCooldownSeconds,
      s.giftCoinsCost,
      s.seasonalEventActive,
      s.seasonalEventName,
      s.updatedAt,
      s.updatedBy
    ]
  );
  persistLocalFallback();
  return s;
}

async function upsertSpecies(payload = {}) {
  const id = String(payload.id || `sp_${crypto.randomUUID().slice(0, 8)}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const existing = state.species.get(id) || {};
  const record = {
    id,
    name: String(payload.name || existing.name || '').trim(),
    title: String(payload.title ?? existing.title ?? '').trim(),
    personality: String(payload.personality || existing.personality || 'Curious and Cheerful').trim(),
    element: String(payload.element || existing.element || 'Starlight').trim(),
    rarity: ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'].includes(payload.rarity) ? payload.rarity : (existing.rarity || 'Common'),
    description: String(payload.description ?? existing.description ?? '').trim(),
    lore: String(payload.lore ?? existing.lore ?? '').trim(),
    discoveryLocationId: payload.discoveryLocationId !== undefined ? (payload.discoveryLocationId || null) : (existing.discoveryLocationId || null),
    discoveryHint: String(payload.discoveryHint ?? existing.discoveryHint ?? '').trim(),
    discoveryCondition: payload.discoveryCondition || existing.discoveryCondition || {},
    isStarter: payload.isStarter !== undefined ? Boolean(payload.isStarter) : Boolean(existing.isStarter),
    accentColor: String(payload.accentColor || existing.accentColor || '#A78BFA').trim(),
    illustrationKey: String(payload.illustrationKey || existing.illustrationKey || 'lumi').trim(),
    customImageUrl: String(payload.customImageUrl ?? existing.customImageUrl ?? '').trim(),
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : (existing.isActive !== undefined ? existing.isActive : true),
    deletedAt: null,
    sortOrder: Number(payload.sortOrder ?? existing.sortOrder ?? state.species.size + 1)
  };
  if (!record.name) throw makeError(400, 'Nama spesies wajib diisi.');
  state.species.set(id, record);
  await execPg(
    `INSERT INTO echo_species (id, name, title, personality, element, rarity, description, lore, discovery_location_id, discovery_hint, discovery_condition, is_starter, accent_color, illustration_key, custom_image_url, is_active, deleted_at, sort_order, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NULL,$17,NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, title = EXCLUDED.title, personality = EXCLUDED.personality, element = EXCLUDED.element,
       rarity = EXCLUDED.rarity, description = EXCLUDED.description, lore = EXCLUDED.lore,
       discovery_location_id = EXCLUDED.discovery_location_id, discovery_hint = EXCLUDED.discovery_hint,
       discovery_condition = EXCLUDED.discovery_condition, is_starter = EXCLUDED.is_starter,
       accent_color = EXCLUDED.accent_color, illustration_key = EXCLUDED.illustration_key,
       custom_image_url = EXCLUDED.custom_image_url, is_active = EXCLUDED.is_active,
       deleted_at = NULL, sort_order = EXCLUDED.sort_order, updated_at = NOW()`,
    [
      record.id, record.name, record.title, record.personality, record.element, record.rarity,
      record.description, record.lore, record.discoveryLocationId, record.discoveryHint,
      JSON.stringify(record.discoveryCondition), record.isStarter, record.accentColor,
      record.illustrationKey, record.customImageUrl, record.isActive, record.sortOrder
    ]
  );
  persistLocalFallback();
  return record;
}

async function softDeleteSpecies(id) {
  const sp = state.species.get(id);
  if (!sp) throw makeError(404, 'Spesies tidak ditemukan.');
  if (sp.id === 'lumi') throw makeError(400, 'Spesies starter utama Lumi tidak dapat dihapus.');
  sp.deletedAt = new Date().toISOString();
  sp.isActive = false;
  await execPg('UPDATE echo_species SET deleted_at = $1, is_active = FALSE WHERE id = $2', [sp.deletedAt, id]);
  persistLocalFallback();
  return sp;
}

async function upsertLocation(payload = {}) {
  const id = String(payload.id || `loc_${crypto.randomUUID().slice(0, 8)}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const existing = state.locations.get(id) || {};
  const record = {
    id,
    name: String(payload.name || existing.name || '').trim(),
    description: String(payload.description ?? existing.description ?? '').trim(),
    themeKey: String(payload.themeKey || existing.themeKey || 'forest').trim(),
    costCoins: Math.max(0, Math.trunc(Number(payload.costCoins ?? existing.costCoins ?? 100))),
    durationSeconds: Math.max(5, Math.trunc(Number(payload.durationSeconds ?? existing.durationSeconds ?? 300))),
    minLevel: Math.max(1, Math.trunc(Number(payload.minLevel ?? existing.minLevel ?? 1))),
    minAffection: Math.max(0, Math.trunc(Number(payload.minAffection ?? existing.minAffection ?? 0))),
    rewardCoinsMin: Math.max(0, Math.trunc(Number(payload.rewardCoinsMin ?? existing.rewardCoinsMin ?? 50))),
    rewardCoinsMax: Math.max(0, Math.trunc(Number(payload.rewardCoinsMax ?? existing.rewardCoinsMax ?? 100))),
    rewardXp: Math.max(0, Math.trunc(Number(payload.rewardXp ?? existing.rewardXp ?? 30))),
    rewardAffection: Math.max(0, Math.trunc(Number(payload.rewardAffection ?? existing.rewardAffection ?? 10))),
    rewardPool: Array.isArray(payload.rewardPool) ? payload.rewardPool : (existing.rewardPool || []),
    memoryTemplateId: payload.memoryTemplateId !== undefined ? (payload.memoryTemplateId || null) : (existing.memoryTemplateId || null),
    discoverableSpeciesId: payload.discoverableSpeciesId !== undefined ? (payload.discoverableSpeciesId || null) : (existing.discoverableSpeciesId || null),
    discoveryChance: Math.max(0, Math.min(1, Number(payload.discoveryChance ?? existing.discoveryChance ?? 0.3))),
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : (existing.isActive !== undefined ? existing.isActive : true),
    deletedAt: null,
    sortOrder: Number(payload.sortOrder ?? existing.sortOrder ?? state.locations.size + 1)
  };
  if (record.rewardCoinsMax < record.rewardCoinsMin) record.rewardCoinsMax = record.rewardCoinsMin;
  if (!record.name) throw makeError(400, 'Nama lokasi wajib diisi.');
  state.locations.set(id, record);
  await execPg(
    `INSERT INTO echo_locations (id, name, description, theme_key, cost_coins, duration_seconds, min_level, min_affection, reward_coins_min, reward_coins_max, reward_xp, reward_affection, reward_pool, memory_template_id, discoverable_species_id, discovery_chance, is_active, deleted_at, sort_order, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NULL,$18,NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, description = EXCLUDED.description, theme_key = EXCLUDED.theme_key,
       cost_coins = EXCLUDED.cost_coins, duration_seconds = EXCLUDED.duration_seconds,
       min_level = EXCLUDED.min_level, min_affection = EXCLUDED.min_affection,
       reward_coins_min = EXCLUDED.reward_coins_min, reward_coins_max = EXCLUDED.reward_coins_max,
       reward_xp = EXCLUDED.reward_xp, reward_affection = EXCLUDED.reward_affection,
       reward_pool = EXCLUDED.reward_pool, memory_template_id = EXCLUDED.memory_template_id,
       discoverable_species_id = EXCLUDED.discoverable_species_id, discovery_chance = EXCLUDED.discovery_chance,
       is_active = EXCLUDED.is_active, deleted_at = NULL, sort_order = EXCLUDED.sort_order, updated_at = NOW()`,
    [
      record.id, record.name, record.description, record.themeKey, record.costCoins, record.durationSeconds,
      record.minLevel, record.minAffection, record.rewardCoinsMin, record.rewardCoinsMax, record.rewardXp,
      record.rewardAffection, JSON.stringify(record.rewardPool), record.memoryTemplateId,
      record.discoverableSpeciesId, record.discoveryChance, record.isActive, record.sortOrder
    ]
  );
  persistLocalFallback();
  return record;
}

async function softDeleteLocation(id) {
  const loc = state.locations.get(id);
  if (!loc) throw makeError(404, 'Lokasi tidak ditemukan.');
  loc.deletedAt = new Date().toISOString();
  loc.isActive = false;
  await execPg('UPDATE echo_locations SET deleted_at = $1, is_active = FALSE WHERE id = $2', [loc.deletedAt, id]);
  persistLocalFallback();
  return loc;
}

async function upsertShopItem(payload = {}) {
  const id = String(payload.id || `shop_${crypto.randomUUID().slice(0, 8)}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const existing = state.shopItems.get(id) || {};
  const validCategories = ['outfits', 'accessories', 'habitat_decorations', 'memory_themes', 'special_animations', 'premium_experiences'];
  const record = {
    id,
    name: String(payload.name || existing.name || '').trim(),
    description: String(payload.description ?? existing.description ?? '').trim(),
    category: validCategories.includes(payload.category) ? payload.category : (existing.category || 'habitat_decorations'),
    subSlot: String(payload.subSlot || existing.subSlot || 'decoration').trim(),
    currency: payload.currency === 'diamonds' ? 'diamonds' : (payload.currency === 'coins' ? 'coins' : (existing.currency || 'coins')),
    price: Math.max(1, Math.trunc(Number(payload.price ?? existing.price ?? 100))),
    rarity: ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'].includes(payload.rarity) ? payload.rarity : (existing.rarity || 'Common'),
    previewKey: String(payload.previewKey || existing.previewKey || 'sparkle').trim(),
    customImageUrl: String(payload.customImageUrl ?? existing.customImageUrl ?? '').trim(),
    metadata: payload.metadata || existing.metadata || {},
    isFeatured: payload.isFeatured !== undefined ? Boolean(payload.isFeatured) : Boolean(existing.isFeatured),
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : (existing.isActive !== undefined ? existing.isActive : true),
    sortOrder: Number(payload.sortOrder ?? existing.sortOrder ?? state.shopItems.size + 1)
  };
  if (!record.name) throw makeError(400, 'Nama item toko wajib diisi.');
  state.shopItems.set(id, record);
  await execPg(
    `INSERT INTO echo_shop_items (id, name, description, category, sub_slot, currency, price, rarity, preview_key, custom_image_url, metadata, is_featured, is_active, sort_order, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, description = EXCLUDED.description, category = EXCLUDED.category,
       sub_slot = EXCLUDED.sub_slot, currency = EXCLUDED.currency, price = EXCLUDED.price,
       rarity = EXCLUDED.rarity, preview_key = EXCLUDED.preview_key, custom_image_url = EXCLUDED.custom_image_url,
       metadata = EXCLUDED.metadata, is_featured = EXCLUDED.is_featured, is_active = EXCLUDED.is_active,
       sort_order = EXCLUDED.sort_order, updated_at = NOW()`,
    [
      record.id, record.name, record.description, record.category, record.subSlot, record.currency,
      record.price, record.rarity, record.previewKey, record.customImageUrl, JSON.stringify(record.metadata),
      record.isFeatured, record.isActive, record.sortOrder
    ]
  );
  persistLocalFallback();
  return record;
}

async function upsertItem(payload = {}) {
  const id = String(payload.id || `item_${crypto.randomUUID().slice(0, 8)}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const existing = state.items.get(id) || {};
  const record = {
    id,
    name: String(payload.name || existing.name || '').trim(),
    description: String(payload.description ?? existing.description ?? '').trim(),
    category: ['material', 'gift', 'consumable', 'crafted'].includes(payload.category) ? payload.category : (existing.category || 'material'),
    rarity: ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'].includes(payload.rarity) ? payload.rarity : (existing.rarity || 'Common'),
    iconKey: String(payload.iconKey || existing.iconKey || 'forest_leaf').trim(),
    affectionBonus: Math.max(0, Math.trunc(Number(payload.affectionBonus ?? existing.affectionBonus ?? 8))),
    xpBonus: Math.max(0, Math.trunc(Number(payload.xpBonus ?? existing.xpBonus ?? 10))),
    sellCoins: Math.max(0, Math.trunc(Number(payload.sellCoins ?? existing.sellCoins ?? 15))),
    isGiftable: payload.isGiftable !== undefined ? Boolean(payload.isGiftable) : Boolean(existing.isGiftable),
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : (existing.isActive !== undefined ? existing.isActive : true),
    sortOrder: Number(payload.sortOrder ?? existing.sortOrder ?? state.items.size + 1)
  };
  if (!record.name) throw makeError(400, 'Nama item wajib diisi.');
  state.items.set(id, record);
  await execPg(
    `INSERT INTO echo_items (id, name, description, category, rarity, icon_key, affection_bonus, xp_bonus, sell_coins, is_giftable, is_active, sort_order, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, description = EXCLUDED.description, category = EXCLUDED.category,
       rarity = EXCLUDED.rarity, icon_key = EXCLUDED.icon_key, affection_bonus = EXCLUDED.affection_bonus,
       xp_bonus = EXCLUDED.xp_bonus, sell_coins = EXCLUDED.sell_coins, is_giftable = EXCLUDED.is_giftable,
       is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW()`,
    [
      record.id, record.name, record.description, record.category, record.rarity, record.iconKey,
      record.affectionBonus, record.xpBonus, record.sellCoins, record.isGiftable, record.isActive, record.sortOrder
    ]
  );
  persistLocalFallback();
  return record;
}

async function upsertRecipe(payload = {}) {
  const id = String(payload.id || `craft_${crypto.randomUUID().slice(0, 8)}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const existing = state.recipes.get(id) || {};
  const record = {
    id,
    name: String(payload.name || existing.name || '').trim(),
    description: String(payload.description ?? existing.description ?? '').trim(),
    resultType: payload.resultType === 'cosmetic' ? 'cosmetic' : 'item',
    resultId: String(payload.resultId || existing.resultId || '').trim(),
    resultQuantity: Math.max(1, Math.trunc(Number(payload.resultQuantity ?? existing.resultQuantity ?? 1))),
    minLevel: Math.max(1, Math.trunc(Number(payload.minLevel ?? existing.minLevel ?? 1))),
    ingredients: Array.isArray(payload.ingredients) ? payload.ingredients : (existing.ingredients || []),
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : (existing.isActive !== undefined ? existing.isActive : true),
    sortOrder: Number(payload.sortOrder ?? existing.sortOrder ?? state.recipes.size + 1)
  };
  if (!record.name || !record.resultId) throw makeError(400, 'Nama resep dan target hasil wajib diisi.');
  state.recipes.set(id, record);
  await execPg(
    `INSERT INTO echo_crafting_recipes (id, name, description, result_type, result_id, result_quantity, min_level, ingredients, is_active, sort_order, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, description = EXCLUDED.description, result_type = EXCLUDED.result_type,
       result_id = EXCLUDED.result_id, result_quantity = EXCLUDED.result_quantity, min_level = EXCLUDED.min_level,
       ingredients = EXCLUDED.ingredients, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW()`,
    [
      record.id, record.name, record.description, record.resultType, record.resultId,
      record.resultQuantity, record.minLevel, JSON.stringify(record.ingredients), record.isActive, record.sortOrder
    ]
  );
  persistLocalFallback();
  return record;
}

async function upsertMemoryTemplate(payload = {}) {
  const id = String(payload.id || `mem_${crypto.randomUUID().slice(0, 8)}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const existing = state.memoryTemplates.get(id) || {};
  const validCategories = ['Adventure', 'Friendship', 'Discovery', 'Milestone', 'Seasonal'];
  const record = {
    id,
    title: String(payload.title || existing.title || '').trim(),
    description: String(payload.description ?? existing.description ?? '').trim(),
    category: validCategories.includes(payload.category) ? payload.category : (existing.category || 'Discovery'),
    rarity: ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'].includes(payload.rarity) ? payload.rarity : (existing.rarity || 'Common'),
    triggerType: String(payload.triggerType || existing.triggerType || 'manual').trim(),
    triggerRef: payload.triggerRef !== undefined ? (payload.triggerRef || null) : (existing.triggerRef || null),
    relatedLocationId: payload.relatedLocationId !== undefined ? (payload.relatedLocationId || null) : (existing.relatedLocationId || null),
    artKey: String(payload.artKey || existing.artKey || 'first_meeting').trim(),
    customImageUrl: String(payload.customImageUrl ?? existing.customImageUrl ?? '').trim(),
    isSeasonal: payload.isSeasonal !== undefined ? Boolean(payload.isSeasonal) : Boolean(existing.isSeasonal),
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : (existing.isActive !== undefined ? existing.isActive : true),
    sortOrder: Number(payload.sortOrder ?? existing.sortOrder ?? state.memoryTemplates.size + 1)
  };
  if (!record.title) throw makeError(400, 'Judul template memori wajib diisi.');
  state.memoryTemplates.set(id, record);
  await execPg(
    `INSERT INTO echo_memory_templates (id, title, description, category, rarity, trigger_type, trigger_ref, related_location_id, art_key, custom_image_url, is_seasonal, is_active, sort_order, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title, description = EXCLUDED.description, category = EXCLUDED.category,
       rarity = EXCLUDED.rarity, trigger_type = EXCLUDED.trigger_type, trigger_ref = EXCLUDED.trigger_ref,
       related_location_id = EXCLUDED.related_location_id, art_key = EXCLUDED.art_key,
       custom_image_url = EXCLUDED.custom_image_url, is_seasonal = EXCLUDED.is_seasonal,
       is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW()`,
    [
      record.id, record.title, record.description, record.category, record.rarity, record.triggerType,
      record.triggerRef, record.relatedLocationId, record.artKey, record.customImageUrl,
      record.isSeasonal, record.isActive, record.sortOrder
    ]
  );
  persistLocalFallback();
  return record;
}

async function upsertReward(payload = {}) {
  const id = String(payload.id || `rw_${crypto.randomUUID().slice(0, 8)}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const existing = state.rewards.get(id) || {};
  const record = {
    id,
    rewardScope: payload.rewardScope === 'weekly' ? 'weekly' : 'daily',
    dayIndex: Math.max(1, Math.trunc(Number(payload.dayIndex ?? existing.dayIndex ?? 1))),
    title: String(payload.title || existing.title || '').trim(),
    description: String(payload.description ?? existing.description ?? '').trim(),
    rewardType: ['coins', 'diamonds', 'item', 'cosmetic'].includes(payload.rewardType) ? payload.rewardType : (existing.rewardType || 'coins'),
    rewardRef: payload.rewardRef !== undefined ? (payload.rewardRef || null) : (existing.rewardRef || null),
    quantity: Math.max(1, Math.trunc(Number(payload.quantity ?? existing.quantity ?? 1))),
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : (existing.isActive !== undefined ? existing.isActive : true),
    sortOrder: Number(payload.sortOrder ?? existing.sortOrder ?? state.rewards.size + 1)
  };
  if (!record.title) throw makeError(400, 'Judul hadiah wajib diisi.');
  state.rewards.set(id, record);
  await execPg(
    `INSERT INTO echo_daily_rewards (id, reward_scope, day_index, title, description, reward_type, reward_ref, quantity, is_active, sort_order)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (id) DO UPDATE SET
       reward_scope = EXCLUDED.reward_scope, day_index = EXCLUDED.day_index, title = EXCLUDED.title,
       description = EXCLUDED.description, reward_type = EXCLUDED.reward_type, reward_ref = EXCLUDED.reward_ref,
       quantity = EXCLUDED.quantity, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order`,
    [
      record.id, record.rewardScope, record.dayIndex, record.title, record.description,
      record.rewardType, record.rewardRef, record.quantity, record.isActive, record.sortOrder
    ]
  );
  persistLocalFallback();
  return record;
}


module.exports = {
  getAdminOverview,
  updateGameSettings,
  upsertSpecies,
  softDeleteSpecies,
  upsertLocation,
  softDeleteLocation,
  upsertShopItem,
  upsertItem,
  upsertRecipe,
  upsertMemoryTemplate,
  upsertReward
};
