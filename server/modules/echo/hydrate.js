// Hidrasi state echo dari PostgreSQL saat start.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const { getPool, state, seedCatalogs, clearRuntimeMaps } = require('./state');

async function hydrateFromPostgres() {
  const pool = getPool();
  if (!pool) return;
  try {
    clearRuntimeMaps();
    const setRes = await pool.query('SELECT * FROM echo_game_settings WHERE id = 1');
    if (setRes.rows[0]) {
      const r = setRes.rows[0];
      state.settings = {
        enabled: Boolean(r.enabled),
        xpMultiplier: Number(r.xp_multiplier || 1),
        affectionMultiplier: Number(r.affection_multiplier || 1),
        maxActiveExplorations: Number(r.max_active_explorations || 1),
        talkCooldownSeconds: Number(r.talk_cooldown_seconds ?? 20),
        playCooldownSeconds: Number(r.play_cooldown_seconds ?? 60),
        walkCooldownSeconds: Number(r.walk_cooldown_seconds ?? 120),
        observeCooldownSeconds: Number(r.observe_cooldown_seconds ?? 15),
        giftCoinsCost: Number(r.gift_coins_cost ?? 100),
        seasonalEventActive: Boolean(r.seasonal_event_active),
        seasonalEventName: r.seasonal_event_name || 'Winter Lantern Memories',
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
        updatedBy: r.updated_by || null
      };
    }

    const spRes = await pool.query('SELECT * FROM echo_species ORDER BY sort_order ASC, id ASC');
    for (const r of spRes.rows) {
      state.species.set(r.id, {
        id: r.id,
        name: r.name,
        title: r.title,
        personality: r.personality,
        element: r.element,
        rarity: r.rarity,
        description: r.description,
        lore: r.lore,
        discoveryLocationId: r.discovery_location_id || null,
        discoveryHint: r.discovery_hint || '',
        discoveryCondition: r.discovery_condition || {},
        isStarter: Boolean(r.is_starter),
        accentColor: r.accent_color || '#A78BFA',
        illustrationKey: r.illustration_key || r.id,
        customImageUrl: r.custom_image_url || '',
        isActive: Boolean(r.is_active),
        deletedAt: r.deleted_at ? new Date(r.deleted_at).toISOString() : null,
        sortOrder: Number(r.sort_order || 0)
      });
    }

    const locRes = await pool.query('SELECT * FROM echo_locations ORDER BY sort_order ASC, id ASC');
    for (const r of locRes.rows) {
      state.locations.set(r.id, {
        id: r.id,
        name: r.name,
        description: r.description,
        themeKey: r.theme_key,
        costCoins: Number(r.cost_coins),
        durationSeconds: Number(r.duration_seconds),
        minLevel: Number(r.min_level),
        minAffection: Number(r.min_affection),
        rewardCoinsMin: Number(r.reward_coins_min),
        rewardCoinsMax: Number(r.reward_coins_max),
        rewardXp: Number(r.reward_xp),
        rewardAffection: Number(r.reward_affection),
        rewardPool: Array.isArray(r.reward_pool) ? r.reward_pool : [],
        memoryTemplateId: r.memory_template_id || null,
        discoverableSpeciesId: r.discoverable_species_id || null,
        discoveryChance: Number(r.discovery_chance || 0),
        isActive: Boolean(r.is_active),
        deletedAt: r.deleted_at ? new Date(r.deleted_at).toISOString() : null,
        sortOrder: Number(r.sort_order || 0)
      });
    }

    const itemRes = await pool.query('SELECT * FROM echo_items ORDER BY sort_order ASC, id ASC');
    for (const r of itemRes.rows) {
      state.items.set(r.id, {
        id: r.id,
        name: r.name,
        description: r.description,
        category: r.category,
        rarity: r.rarity,
        iconKey: r.icon_key,
        affectionBonus: Number(r.affection_bonus),
        xpBonus: Number(r.xp_bonus),
        sellCoins: Number(r.sell_coins),
        isGiftable: Boolean(r.is_giftable),
        isActive: Boolean(r.is_active),
        sortOrder: Number(r.sort_order || 0)
      });
    }

    const recRes = await pool.query('SELECT * FROM echo_crafting_recipes ORDER BY sort_order ASC, id ASC');
    for (const r of recRes.rows) {
      state.recipes.set(r.id, {
        id: r.id,
        name: r.name,
        description: r.description,
        resultType: r.result_type,
        resultId: r.result_id,
        resultQuantity: Number(r.result_quantity),
        minLevel: Number(r.min_level),
        ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
        isActive: Boolean(r.is_active),
        sortOrder: Number(r.sort_order || 0)
      });
    }

    const tplRes = await pool.query('SELECT * FROM echo_memory_templates ORDER BY sort_order ASC, id ASC');
    for (const r of tplRes.rows) {
      state.memoryTemplates.set(r.id, {
        id: r.id,
        title: r.title,
        description: r.description,
        category: r.category,
        rarity: r.rarity,
        triggerType: r.trigger_type,
        triggerRef: r.trigger_ref || null,
        relatedLocationId: r.related_location_id || null,
        artKey: r.art_key,
        customImageUrl: r.custom_image_url || '',
        isSeasonal: Boolean(r.is_seasonal),
        isActive: Boolean(r.is_active),
        sortOrder: Number(r.sort_order || 0)
      });
    }

    const habRes = await pool.query('SELECT * FROM echo_habitats ORDER BY sort_order ASC, id ASC');
    for (const r of habRes.rows) {
      state.habitats.set(r.id, {
        id: r.id,
        name: r.name,
        description: r.description,
        themeKey: r.theme_key,
        isDefault: Boolean(r.is_default),
        isActive: Boolean(r.is_active),
        sortOrder: Number(r.sort_order || 0)
      });
    }

    const shopRes = await pool.query('SELECT * FROM echo_shop_items ORDER BY sort_order ASC, id ASC');
    for (const r of shopRes.rows) {
      state.shopItems.set(r.id, {
        id: r.id,
        name: r.name,
        description: r.description,
        category: r.category,
        subSlot: r.sub_slot,
        currency: r.currency,
        price: Number(r.price),
        rarity: r.rarity,
        previewKey: r.preview_key,
        customImageUrl: r.custom_image_url || '',
        metadata: r.metadata || {},
        isFeatured: Boolean(r.is_featured),
        isActive: Boolean(r.is_active),
        sortOrder: Number(r.sort_order || 0)
      });
    }

    const rwRes = await pool.query('SELECT * FROM echo_daily_rewards ORDER BY sort_order ASC, id ASC');
    for (const r of rwRes.rows) {
      state.rewards.set(r.id, {
        id: r.id,
        rewardScope: r.reward_scope,
        dayIndex: Number(r.day_index),
        title: r.title,
        description: r.description,
        rewardType: r.reward_type,
        rewardRef: r.reward_ref || null,
        quantity: Number(r.quantity),
        isActive: Boolean(r.is_active),
        sortOrder: Number(r.sort_order || 0)
      });
    }

    const plRes = await pool.query('SELECT * FROM echo_players');
    for (const r of plRes.rows) {
      state.players.set(r.user_id, {
        userId: r.user_id,
        onboarded: Boolean(r.onboarded),
        primaryCompanionId: r.primary_companion_id || null,
        soundEnabled: Boolean(r.sound_enabled),
        animationsEnabled: Boolean(r.animations_enabled),
        lastActiveDate: r.last_active_date || null,
        dailyStreak: Number(r.daily_streak || 0),
        totalExplorations: Number(r.total_explorations || 0),
        totalMemories: Number(r.total_memories || 0),
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString()
      });
    }

    const cmpRes = await pool.query('SELECT * FROM echo_player_companions');
    for (const r of cmpRes.rows) {
      state.companions.set(r.id, {
        id: r.id,
        userId: r.user_id,
        speciesId: r.species_id,
        name: r.name,
        isPrimary: Boolean(r.is_primary),
        level: Number(r.level),
        xp: Number(r.xp),
        affection: Number(r.affection),
        milestoneKey: r.milestone_key,
        energy: Number(r.energy),
        maxEnergy: Number(r.max_energy),
        hunger: Number(r.hunger ?? 70),
        thirst: Number(r.thirst ?? 75),
        happiness: Number(r.happiness ?? 75),
        evolutionStage: Number(r.evolution_stage || 1),
        mood: r.mood,
        equippedOutfitId: r.equipped_outfit_id || null,
        equippedAccessoryId: r.equipped_accessory_id || null,
        equippedAnimationId: r.equipped_animation_id || null,
        discoverySource: r.discovery_source || 'onboarding',
        lastEnergyAt: r.last_energy_at ? new Date(r.last_energy_at).toISOString() : new Date().toISOString(),
        lastHungerAt: r.last_hunger_at ? new Date(r.last_hunger_at).toISOString() : new Date().toISOString(),
        lastThirstAt: r.last_thirst_at ? new Date(r.last_thirst_at).toISOString() : new Date().toISOString(),
        lastHappinessAt: r.last_happiness_at ? new Date(r.last_happiness_at).toISOString() : new Date().toISOString(),
        lastFeedAt: r.last_feed_at ? new Date(r.last_feed_at).toISOString() : null,
        lastDrinkAt: r.last_drink_at ? new Date(r.last_drink_at).toISOString() : null,
        lastEvolvedAt: r.last_evolved_at ? new Date(r.last_evolved_at).toISOString() : null,
        lastTalkAt: r.last_talk_at ? new Date(r.last_talk_at).toISOString() : null,
        lastPlayAt: r.last_play_at ? new Date(r.last_play_at).toISOString() : null,
        lastWalkAt: r.last_walk_at ? new Date(r.last_walk_at).toISOString() : null,
        lastObserveAt: r.last_observe_at ? new Date(r.last_observe_at).toISOString() : null,
        lastGiftAt: r.last_gift_at ? new Date(r.last_gift_at).toISOString() : null,
        discoveredAt: new Date(r.discovered_at).toISOString(),
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString()
      });
    }

    const relRes = await pool.query('SELECT * FROM echo_companion_relationships');
    for (const r of relRes.rows) {
      state.relationships.set(`${r.companion_id}|${r.milestone_key}`, {
        id: r.id,
        userId: r.user_id,
        companionId: r.companion_id,
        milestoneKey: r.milestone_key,
        milestoneLabel: r.milestone_label,
        affectionAtUnlock: Number(r.affection_at_unlock || 0),
        unlockedAt: new Date(r.unlocked_at).toISOString()
      });
    }

    const expRes = await pool.query('SELECT * FROM echo_explorations ORDER BY created_at DESC LIMIT 2000');
    for (const r of expRes.rows) {
      const ex = {
        id: r.id,
        userId: r.user_id,
        companionId: r.companion_id,
        locationId: r.location_id,
        costCoins: Number(r.cost_coins),
        status: r.status,
        startedAt: new Date(r.started_at).toISOString(),
        endsAt: new Date(r.ends_at).toISOString(),
        claimedAt: r.claimed_at ? new Date(r.claimed_at).toISOString() : null,
        rewardsGranted: r.rewards_granted || {},
        memoryId: r.memory_id || null,
        idempotencyKey: r.idempotency_key || null,
        createdAt: new Date(r.created_at).toISOString()
      };
      state.explorations.set(ex.id, ex);
      if (ex.idempotencyKey) state.explorationsByIdem.set(ex.idempotencyKey, ex);
    }

    const memRes = await pool.query('SELECT * FROM echo_memories ORDER BY created_at DESC');
    for (const r of memRes.rows) {
      state.memories.set(r.id, {
        id: r.id,
        userId: r.user_id,
        companionId: r.companion_id || null,
        speciesId: r.species_id || null,
        templateId: r.template_id || null,
        locationId: r.location_id || null,
        title: r.title,
        description: r.description,
        category: r.category,
        rarity: r.rarity,
        artKey: r.art_key,
        isFavorite: Boolean(r.is_favorite),
        metadata: r.metadata || {},
        createdAt: new Date(r.created_at).toISOString()
      });
    }

    const invRes = await pool.query('SELECT * FROM echo_player_inventory');
    for (const r of invRes.rows) {
      if (!state.inventory.has(r.user_id)) state.inventory.set(r.user_id, new Map());
      state.inventory.get(r.user_id).set(r.item_id, Number(r.quantity || 0));
    }

    const unlRes = await pool.query('SELECT * FROM echo_player_unlocks');
    for (const r of unlRes.rows) {
      if (!state.unlocks.has(r.user_id)) state.unlocks.set(r.user_id, new Map());
      state.unlocks.get(r.user_id).set(r.shop_item_id, {
        userId: r.user_id,
        shopItemId: r.shop_item_id,
        source: r.source,
        unlockedAt: new Date(r.unlocked_at).toISOString()
      });
    }

    const cuRes = await pool.query('SELECT * FROM echo_player_customizations');
    for (const r of cuRes.rows) {
      state.customizations.set(r.user_id, {
        userId: r.user_id,
        habitatId: r.habitat_id || 'cozy_garden',
        backgroundItemId: r.background_item_id || null,
        furnitureItemId: r.furniture_item_id || null,
        plantItemId: r.plant_item_id || null,
        decorationItemId: r.decoration_item_id || null,
        lightingItemId: r.lighting_item_id || null,
        weatherItemId: r.weather_item_id || null,
        memoryThemeId: r.memory_theme_id || null,
        memoryFrameId: r.memory_frame_id || null,
        updatedAt: new Date(r.updated_at).toISOString()
      });
    }

    const purRes = await pool.query('SELECT * FROM echo_purchases ORDER BY created_at DESC LIMIT 2000');
    for (const r of purRes.rows) {
      const p = {
        id: r.id,
        userId: r.user_id,
        shopItemId: r.shop_item_id,
        currency: r.currency,
        amount: Number(r.amount),
        walletTxId: r.wallet_tx_id || null,
        idempotencyKey: r.idempotency_key || null,
        createdAt: new Date(r.created_at).toISOString()
      };
      state.purchases.push(p);
      if (p.idempotencyKey) state.purchasesByIdem.set(p.idempotencyKey, p);
    }

    const intRes = await pool.query('SELECT * FROM echo_interactions ORDER BY created_at DESC LIMIT 500');
    state.interactions = intRes.rows
      .map(r => ({
        id: r.id,
        userId: r.user_id,
        companionId: r.companion_id,
        actionType: r.action_type,
        xpGained: Number(r.xp_gained || 0),
        affectionGained: Number(r.affection_gained || 0),
        coinsSpent: Number(r.coins_spent || 0),
        metadata: r.metadata || {},
        createdAt: new Date(r.created_at).toISOString()
      }))
      .reverse();

    const rcRes = await pool.query('SELECT * FROM echo_reward_claims ORDER BY claimed_at DESC LIMIT 2000');
    for (const r of rcRes.rows) {
      const rc = {
        id: r.id,
        userId: r.user_id,
        rewardId: r.reward_id,
        rewardScope: r.reward_scope,
        periodKey: r.period_key,
        rewardsGranted: r.rewards_granted || {},
        idempotencyKey: r.idempotency_key || null,
        claimedAt: new Date(r.claimed_at).toISOString()
      };
      state.rewardClaims.push(rc);
      if (rc.idempotencyKey) state.rewardClaimsByIdem.set(rc.idempotencyKey, rc);
    }

    seedCatalogs();
  } catch (err) {
    console.error('[ECHO HYDRATE ERROR]', err);
    seedCatalogs();
  }
}


module.exports = {
  hydrateFromPostgres
};
