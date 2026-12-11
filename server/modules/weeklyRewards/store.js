'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { csvEscape } = require('../../core/lib/csv');
const {
  DEFAULT_GLOBAL_SETTINGS,
  createDefaultCampaignConfig,
  createInitialCampaignRecord
} = require('./defaults');
const {
  normalizeTimeZone,
  parseDailyResetTime,
  diffDaysDateKey,
  getEffectiveDateKey,
  getWeekCycleInfo,
  getNextDailyResetIso,
  resolveEffectiveCampaignStatus
} = require('./time');
const {
  validateCampaignMeta,
  validateCampaignConfig,
  resolveEligiblePool,
  selectWeightedEntry,
  resolveSkinTargetForReward,
  resolveCategoryEnabled,
  computeEconomySummary,
  simulateMysteryBoxDraws
} = require('./economy');
const { resolveSlotImageUrl } = require('./assets');

const DATA_DIR = process.env.JAKLUDO_DATA_DIR || path.join(__dirname, '..', '..', 'data');
const LOCAL_WR_FILE = path.join(DATA_DIR, 'weekly-rewards-state.json');

const coreDb = require('../../core/db');
const leaderboard = require('../leaderboard');
const shop = require('../shop');
const economyStore = require('../economy/store');
const ludo = require('../ludo');
const quizEngine = require('../quiz/engine');

const usersApi = () => require('../users');
function getPool() {
  return typeof coreDb.getPool === 'function' ? coreDb.getPool() : null;
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

// Antrean lock per user agar spin/klaim/box-open paralel aman dari race condition
const userLocks = new Map();
function withUserLock(userId, fn) {
  const key = `wr:${userId}`;
  const prev = userLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => fn());
  const marker = next.catch(() => {});
  userLocks.set(key, marker);
  marker.finally(() => {
    if (userLocks.get(key) === marker) {
      userLocks.delete(key);
    }
  });
  return next;
}

const state = {
  settings: cloneJson(DEFAULT_GLOBAL_SETTINGS),
  campaigns: new Map(),           // id -> campaign object
  versions: new Map(),            // campaignId -> Array of immutable version snapshots
  progress: new Map(),            // `${userId}|${campaignId}|${weekKey}` -> progress object
  claims: [],                     // Array of immutable claim records
  claimsByIdempotencyKey: new Map() // idempotencyKey -> claim summary payload / claim row
};

function persistLocalFallback() {
  if (getPool()) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const dump = {
      settings: state.settings,
      campaigns: Array.from(state.campaigns.values()),
      versions: Object.fromEntries(state.versions.entries()),
      progress: Array.from(state.progress.values()),
      claims: state.claims
    };
    fs.writeFileSync(LOCAL_WR_FILE, JSON.stringify(dump));
  } catch (err) {
    console.warn('[WEEKLY REWARDS LOCAL PERSIST]', err.message);
  }
}

function seedDefaults() {
  if (state.campaigns.size === 0) {
    const nowIso = new Date().toISOString();
    const initial = createInitialCampaignRecord(nowIso);
    state.campaigns.set(initial.id, initial);
    state.versions.set(initial.id, [
      Object.freeze({
        id: 'wver_' + crypto.randomUUID(),
        campaignId: initial.id,
        version: 1,
        configSnapshot: cloneJson(initial.publishedConfig),
        notes: 'Konfigurasi awal Weekly Rewards PlayGo',
        publishedBy: 'system',
        publishedAt: nowIso
      })
    ]);
  }
}

function bootstrapLocalState() {
  if (fs.existsSync(LOCAL_WR_FILE)) {
    try {
      const dump = JSON.parse(fs.readFileSync(LOCAL_WR_FILE, 'utf8'));
      if (dump.settings) {
        state.settings = { ...cloneJson(DEFAULT_GLOBAL_SETTINGS), ...dump.settings };
      }
      state.campaigns.clear();
      for (const c of dump.campaigns || []) {
        state.campaigns.set(c.id, c);
      }
      state.versions.clear();
      for (const [cid, list] of Object.entries(dump.versions || {})) {
        state.versions.set(cid, (list || []).map(v => Object.freeze({ ...v })));
      }
      state.progress.clear();
      for (const p of dump.progress || []) {
        state.progress.set(`${p.userId}|${p.campaignId}|${p.weekKey}`, p);
      }
      state.claims = [];
      state.claimsByIdempotencyKey.clear();
      for (const cl of dump.claims || []) {
        const frozen = Object.freeze({ ...cl });
        state.claims.push(frozen);
        if (frozen.idempotencyKey) {
          state.claimsByIdempotencyKey.set(frozen.idempotencyKey, frozen);
        }
      }
    } catch (err) {
      console.warn('[WEEKLY REWARDS BOOTSTRAP]', err.message);
    }
  }
  seedDefaults();
}

bootstrapLocalState();

function resetForTests() {
  state.settings = cloneJson(DEFAULT_GLOBAL_SETTINGS);
  state.campaigns.clear();
  state.versions.clear();
  state.progress.clear();
  state.claims = [];
  state.claimsByIdempotencyKey.clear();
  seedDefaults();
}

function mapSettingsRow(r) {
  return {
    enabled: Boolean(r.enabled),
    dailyRouletteEnabled: Boolean(r.daily_roulette_enabled),
    weeklyStreakEnabled: Boolean(r.weekly_streak_enabled),
    mysteryBoxEnabled: Boolean(r.mystery_box_enabled),
    enabledCategories: r.enabled_categories || cloneJson(DEFAULT_GLOBAL_SETTINGS.enabledCategories),
    defaultTimezone: normalizeTimeZone(r.default_timezone || 'Asia/Jakarta'),
    weeklyCoinsBudgetMinPct: Number(r.weekly_coins_budget_min_pct ?? 10),
    weeklyCoinsBudgetMaxPct: Number(r.weekly_coins_budget_max_pct ?? 15),
    preventOverlappingClaims: r.prevent_overlapping_claims !== false,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
    updatedBy: r.updated_by || null
  };
}

function mapCampaignRow(r) {
  return {
    id: r.id,
    slug: r.slug || r.id,
    name: r.name,
    description: r.description || '',
    bannerUrl: r.banner_url || '',
    timezone: normalizeTimeZone(r.timezone || 'Asia/Jakarta'),
    startAt: r.start_at ? new Date(r.start_at).toISOString() : null,
    endAt: r.end_at ? new Date(r.end_at).toISOString() : null,
    dailyResetTime: r.daily_reset_time || '00:00',
    weeklyStartDay: Number(r.weekly_start_day ?? 1),
    weeklyEndDay: Number(r.weekly_end_day ?? 0),
    recurringEnabled: r.recurring_enabled !== false,
    recurringConfig: r.recurring_config || { intervalWeeks: 1 },
    allowOverlapClaims: Boolean(r.allow_overlap_claims),
    manualStatus: r.manual_status || 'draft',
    publishedVersion: Number(r.published_version || 0),
    draftConfig: r.draft_config || createDefaultCampaignConfig(),
    publishedConfig: r.published_config || null,
    createdBy: r.created_by || null,
    updatedBy: r.updated_by || null,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString()
  };
}

async function persistCampaignPg(campaign) {
  const pool = getPool();
  if (!pool) return;
  await pool.query(
    `INSERT INTO weekly_reward_campaigns (
       id, slug, name, description, banner_url, timezone, start_at, end_at,
       daily_reset_time, weekly_start_day, weekly_end_day, recurring_enabled, recurring_config,
       allow_overlap_claims, manual_status, published_version, draft_config, published_config,
       created_by, updated_by, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8,
       $9, $10, $11, $12, $13,
       $14, $15, $16, $17, $18,
       $19, $20, $21, $22
     )
     ON CONFLICT (id) DO UPDATE SET
       slug = EXCLUDED.slug,
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       banner_url = EXCLUDED.banner_url,
       timezone = EXCLUDED.timezone,
       start_at = EXCLUDED.start_at,
       end_at = EXCLUDED.end_at,
       daily_reset_time = EXCLUDED.daily_reset_time,
       weekly_start_day = EXCLUDED.weekly_start_day,
       weekly_end_day = EXCLUDED.weekly_end_day,
       recurring_enabled = EXCLUDED.recurring_enabled,
       recurring_config = EXCLUDED.recurring_config,
       allow_overlap_claims = EXCLUDED.allow_overlap_claims,
       manual_status = EXCLUDED.manual_status,
       published_version = EXCLUDED.published_version,
       draft_config = EXCLUDED.draft_config,
       published_config = EXCLUDED.published_config,
       updated_by = EXCLUDED.updated_by,
       updated_at = EXCLUDED.updated_at`,
    [
      campaign.id,
      campaign.slug,
      campaign.name,
      campaign.description,
      campaign.bannerUrl,
      campaign.timezone,
      campaign.startAt,
      campaign.endAt,
      campaign.dailyResetTime,
      campaign.weeklyStartDay,
      campaign.weeklyEndDay,
      campaign.recurringEnabled,
      JSON.stringify(campaign.recurringConfig || {}),
      campaign.allowOverlapClaims,
      campaign.manualStatus,
      campaign.publishedVersion,
      JSON.stringify(campaign.draftConfig),
      campaign.publishedConfig ? JSON.stringify(campaign.publishedConfig) : null,
      campaign.createdBy,
      campaign.updatedBy,
      campaign.createdAt,
      campaign.updatedAt
    ]
  );
}

async function persistSettingsPg(settings) {
  const pool = getPool();
  if (!pool) return;
  await pool.query(
    `INSERT INTO weekly_reward_settings (
       id, enabled, daily_roulette_enabled, weekly_streak_enabled, mystery_box_enabled,
       enabled_categories, default_timezone, weekly_coins_budget_min_pct, weekly_coins_budget_max_pct,
       prevent_overlapping_claims, updated_at, updated_by
     ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       daily_roulette_enabled = EXCLUDED.daily_roulette_enabled,
       weekly_streak_enabled = EXCLUDED.weekly_streak_enabled,
       mystery_box_enabled = EXCLUDED.mystery_box_enabled,
       enabled_categories = EXCLUDED.enabled_categories,
       default_timezone = EXCLUDED.default_timezone,
       weekly_coins_budget_min_pct = EXCLUDED.weekly_coins_budget_min_pct,
       weekly_coins_budget_max_pct = EXCLUDED.weekly_coins_budget_max_pct,
       prevent_overlapping_claims = EXCLUDED.prevent_overlapping_claims,
       updated_at = EXCLUDED.updated_at,
       updated_by = EXCLUDED.updated_by`,
    [
      settings.enabled,
      settings.dailyRouletteEnabled,
      settings.weeklyStreakEnabled,
      settings.mysteryBoxEnabled,
      JSON.stringify(settings.enabledCategories),
      settings.defaultTimezone,
      settings.weeklyCoinsBudgetMinPct,
      settings.weeklyCoinsBudgetMaxPct,
      settings.preventOverlappingClaims,
      settings.updatedAt,
      settings.updatedBy
    ]
  );
}

async function persistVersionPg(versionRow) {
  const pool = getPool();
  if (!pool) return;
  await pool.query(
    `INSERT INTO weekly_reward_config_versions (id, campaign_id, version, config_snapshot, notes, published_by, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (campaign_id, version) DO NOTHING`,
    [
      versionRow.id,
      versionRow.campaignId,
      versionRow.version,
      JSON.stringify(versionRow.configSnapshot),
      versionRow.notes || '',
      versionRow.publishedBy || null,
      versionRow.publishedAt
    ]
  );
}

async function persistProgressPg(progressRow) {
  const pool = getPool();
  if (!pool) return;
  await pool.query(
    `INSERT INTO weekly_reward_player_progress (
       id, user_id, campaign_id, week_key, streak_days, claimed_dates,
       last_spin_date, last_streak_date, streak_completed, bonus_claimed,
       mystery_box_entitlements, mystery_box_opened_counts, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (user_id, campaign_id, week_key) DO UPDATE SET
       streak_days = EXCLUDED.streak_days,
       claimed_dates = EXCLUDED.claimed_dates,
       last_spin_date = EXCLUDED.last_spin_date,
       last_streak_date = EXCLUDED.last_streak_date,
       streak_completed = EXCLUDED.streak_completed,
       bonus_claimed = EXCLUDED.bonus_claimed,
       mystery_box_entitlements = EXCLUDED.mystery_box_entitlements,
       mystery_box_opened_counts = EXCLUDED.mystery_box_opened_counts,
       updated_at = EXCLUDED.updated_at`,
    [
      progressRow.id,
      progressRow.userId,
      progressRow.campaignId,
      progressRow.weekKey,
      JSON.stringify(progressRow.streakDays || []),
      JSON.stringify(progressRow.claimedDates || []),
      progressRow.lastSpinDate || null,
      progressRow.lastStreakDate || null,
      Boolean(progressRow.streakCompleted),
      Boolean(progressRow.bonusClaimed),
      JSON.stringify(progressRow.mysteryBoxEntitlements || {}),
      JSON.stringify(progressRow.mysteryBoxOpenedCounts || {}),
      progressRow.updatedAt
    ]
  );
}

async function persistClaimPg(claimRow) {
  const pool = getPool();
  if (!pool) return;
  await pool.query(
    `INSERT INTO weekly_reward_claims (
       id, user_id, username, campaign_id, campaign_name, config_version,
       week_key, date_key, source, slot_id, reward_name, reward_type,
       reward_quantity, reward_reference, probability_at_selection, transaction_ref,
       idempotency_key, is_duplicate_compensation, metadata, claimed_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11, $12,
       $13, $14, $15, $16,
       $17, $18, $19, $20
     )`,
    [
      claimRow.id,
      claimRow.userId,
      claimRow.username,
      claimRow.campaignId,
      claimRow.campaignName,
      claimRow.configVersion,
      claimRow.weekKey,
      claimRow.dateKey,
      claimRow.source,
      claimRow.slotId || null,
      claimRow.rewardName,
      claimRow.rewardType,
      claimRow.rewardQuantity,
      claimRow.rewardReference || null,
      claimRow.probabilityAtSelection,
      claimRow.transactionRef || null,
      claimRow.idempotencyKey || null,
      Boolean(claimRow.isDuplicateCompensation),
      JSON.stringify(claimRow.metadata || {}),
      claimRow.claimedAt
    ]
  );
}

async function hydrateFromPostgres() {
  const pool = getPool();
  if (!pool) return;

  try {
    const sRes = await pool.query('SELECT * FROM weekly_reward_settings WHERE id = 1');
    if (sRes.rows && sRes.rows[0]) {
      state.settings = mapSettingsRow(sRes.rows[0]);
    } else {
      await persistSettingsPg(state.settings);
    }

    const cRes = await pool.query('SELECT * FROM weekly_reward_campaigns ORDER BY created_at DESC');
    if (cRes.rows && cRes.rows.length > 0) {
      state.campaigns.clear();
      for (const r of cRes.rows) {
        const c = mapCampaignRow(r);
        state.campaigns.set(c.id, c);
      }
    } else {
      seedDefaults();
      for (const c of state.campaigns.values()) {
        await persistCampaignPg(c);
      }
    }

    const vRes = await pool.query('SELECT * FROM weekly_reward_config_versions ORDER BY version ASC');
    state.versions.clear();
    for (const r of vRes.rows || []) {
      if (!state.versions.has(r.campaign_id)) state.versions.set(r.campaign_id, []);
      state.versions.get(r.campaign_id).push(
        Object.freeze({
          id: r.id,
          campaignId: r.campaign_id,
          version: Number(r.version),
          configSnapshot: r.config_snapshot || {},
          notes: r.notes || '',
          publishedBy: r.published_by || null,
          publishedAt: r.published_at ? new Date(r.published_at).toISOString() : new Date().toISOString()
        })
      );
    }
    if (vRes.rows.length === 0) {
      seedDefaults();
      for (const list of state.versions.values()) {
        for (const v of list) await persistVersionPg(v);
      }
    }

    const pRes = await pool.query('SELECT * FROM weekly_reward_player_progress');
    state.progress.clear();
    for (const r of pRes.rows || []) {
      const row = {
        id: r.id,
        userId: r.user_id,
        campaignId: r.campaign_id,
        weekKey: r.week_key,
        streakDays: Array.isArray(r.streak_days) ? r.streak_days : [],
        claimedDates: Array.isArray(r.claimed_dates) ? r.claimed_dates : [],
        lastSpinDate: r.last_spin_date || null,
        lastStreakDate: r.last_streak_date || null,
        streakCompleted: Boolean(r.streak_completed),
        bonusClaimed: Boolean(r.bonus_claimed),
        mysteryBoxEntitlements: r.mystery_box_entitlements || {},
        mysteryBoxOpenedCounts: r.mystery_box_opened_counts || {},
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString()
      };
      state.progress.set(`${row.userId}|${row.campaignId}|${row.weekKey}`, row);
    }

    const clRes = await pool.query('SELECT * FROM weekly_reward_claims ORDER BY claimed_at ASC');
    state.claims = [];
    state.claimsByIdempotencyKey.clear();
    for (const r of clRes.rows || []) {
      const row = Object.freeze({
        id: r.id,
        userId: r.user_id,
        username: r.username || '',
        campaignId: r.campaign_id,
        campaignName: r.campaign_name || '',
        configVersion: Number(r.config_version),
        weekKey: r.week_key,
        dateKey: r.date_key,
        source: r.source,
        slotId: r.slot_id || null,
        rewardName: r.reward_name,
        rewardType: r.reward_type,
        rewardQuantity: Number(r.reward_quantity || 0),
        rewardReference: r.reward_reference || null,
        probabilityAtSelection:
          r.probability_at_selection !== null && r.probability_at_selection !== undefined
            ? Number(r.probability_at_selection)
            : null,
        transactionRef: r.transaction_ref || null,
        idempotencyKey: r.idempotency_key || null,
        isDuplicateCompensation: Boolean(r.is_duplicate_compensation),
        metadata: r.metadata || {},
        claimedAt: r.claimed_at ? new Date(r.claimed_at).toISOString() : new Date().toISOString()
      });
      state.claims.push(row);
      if (row.idempotencyKey) {
        state.claimsByIdempotencyKey.set(row.idempotencyKey, row);
      }
    }
  } catch (err) {
    console.warn('[WEEKLY REWARDS PG HYDRATE]', err.message);
  }
}

// ==========================================
// PENGATURAN GLOBAL & KAMPANYE (CMS ADMIN)
// ==========================================

function getGlobalSettings() {
  return cloneJson(state.settings);
}

async function updateGlobalSettings(patch = {}, adminUser = null) {
  const next = cloneJson(state.settings);
  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
  if (patch.dailyRouletteEnabled !== undefined) next.dailyRouletteEnabled = Boolean(patch.dailyRouletteEnabled);
  if (patch.weeklyStreakEnabled !== undefined) next.weeklyStreakEnabled = Boolean(patch.weeklyStreakEnabled);
  if (patch.mysteryBoxEnabled !== undefined) next.mysteryBoxEnabled = Boolean(patch.mysteryBoxEnabled);
  if (patch.preventOverlappingClaims !== undefined) next.preventOverlappingClaims = Boolean(patch.preventOverlappingClaims);

  if (patch.enabledCategories && typeof patch.enabledCategories === 'object') {
    next.enabledCategories = {
      ...next.enabledCategories,
      ...Object.fromEntries(
        Object.entries(patch.enabledCategories).map(([k, v]) => [k, Boolean(v)])
      )
    };
  }

  if (patch.defaultTimezone !== undefined) {
    const tz = String(patch.defaultTimezone || '').trim();
    const metaCheck = validateCampaignMeta({ timezone: tz });
    if (!metaCheck.valid) throw makeError(400, metaCheck.errors[0]);
    next.defaultTimezone = tz;
  }

  if (patch.weeklyCoinsBudgetMinPct !== undefined) {
    const minP = Number(patch.weeklyCoinsBudgetMinPct);
    if (!Number.isFinite(minP) || minP < 0 || minP > 500) {
      throw makeError(400, 'Target minimum anggaran mingguan harus antara 0% hingga 500%.');
    }
    next.weeklyCoinsBudgetMinPct = minP;
  }

  if (patch.weeklyCoinsBudgetMaxPct !== undefined) {
    const maxP = Number(patch.weeklyCoinsBudgetMaxPct);
    if (!Number.isFinite(maxP) || maxP < next.weeklyCoinsBudgetMinPct || maxP > 500) {
      throw makeError(400, 'Target maksimum anggaran mingguan harus >= minimum dan <= 500%.');
    }
    next.weeklyCoinsBudgetMaxPct = maxP;
  }

  next.updatedAt = new Date().toISOString();
  next.updatedBy = adminUser?.username || adminUser?.id || 'admin';

  await persistSettingsPg(next);
  state.settings = next;
  persistLocalFallback();
  return getGlobalSettings();
}

function enrichCampaignForAdmin(c, nowMs = Date.now()) {
  if (!c) return null;
  const effectiveStatus = resolveEffectiveCampaignStatus(c, nowMs);
  const validation = validateCampaignConfig(c.draftConfig);
  const hasUnpublishedChanges =
    c.publishedVersion === 0 ||
    JSON.stringify(c.draftConfig) !== JSON.stringify(c.publishedConfig || null);

  const cloned = cloneJson(c);
  if (Array.isArray(cloned.draftConfig?.rouletteSlots)) {
    cloned.draftConfig.rouletteSlots = cloned.draftConfig.rouletteSlots.map(s => {
      const img = resolveSlotImageUrl(s);
      return { ...s, icon: img, imageUrl: img };
    });
  }
  if (Array.isArray(cloned.draftConfig?.weeklyStreak?.days)) {
    cloned.draftConfig.weeklyStreak.days = cloned.draftConfig.weeklyStreak.days.map(d => {
      const img = resolveSlotImageUrl(d);
      return { ...d, icon: img };
    });
  }
  if (cloned.draftConfig?.weeklyStreak?.completionBonus) {
    const b = cloned.draftConfig.weeklyStreak.completionBonus;
    cloned.draftConfig.weeklyStreak.completionBonus = { ...b, icon: resolveSlotImageUrl(b) };
  }
  if (Array.isArray(cloned.draftConfig?.mysteryBoxes)) {
    cloned.draftConfig.mysteryBoxes = cloned.draftConfig.mysteryBoxes.map(box => ({
      ...box,
      imageUrl: box.imageUrl && box.imageUrl.startsWith('/') ? box.imageUrl : '/rewards/mystery-box.svg',
      rewards: (box.rewards || []).map(r => {
        const img = resolveSlotImageUrl(r);
        return { ...r, icon: img, imageUrl: img };
      })
    }));
  }

  return {
    ...cloned,
    effectiveStatus,
    hasUnpublishedChanges,
    draftValidation: validation
  };
}

function listCampaigns(nowMs = Date.now()) {
  return Array.from(state.campaigns.values())
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .map(c => enrichCampaignForAdmin(c, nowMs));
}

function getCampaignById(campaignId, nowMs = Date.now()) {
  const c = state.campaigns.get(campaignId);
  if (!c) return null;
  return enrichCampaignForAdmin(c, nowMs);
}

function sanitizeDraftConfig(rawConfig, fallbackConfig) {
  const base = cloneJson(fallbackConfig || createDefaultCampaignConfig());
  if (!rawConfig || typeof rawConfig !== 'object') return base;

  const next = {
    eventName:
      rawConfig.eventName !== undefined ? String(rawConfig.eventName || '').trim().slice(0, 100) : base.eventName,
    eventDescription:
      rawConfig.eventDescription !== undefined
        ? String(rawConfig.eventDescription || '').trim().slice(0, 600)
        : base.eventDescription,
    bannerUrl:
      rawConfig.bannerUrl !== undefined ? String(rawConfig.bannerUrl || '').trim().slice(0, 500) : base.bannerUrl,
    rouletteSlots: Array.isArray(rawConfig.rouletteSlots)
      ? rawConfig.rouletteSlots.map((s, idx) => {
          const resolvedImage = resolveSlotImageUrl(s);
          return {
            id: String(s.id || `slot_${crypto.randomBytes(4).toString('hex')}`).trim(),
            name: String(s.name || '').trim().slice(0, 80),
            rewardType: String(s.rewardType || 'coins'),
            icon: resolvedImage,
            imageUrl: resolvedImage,
            quantity: Math.trunc(Number(s.quantity ?? 0)),
            probability: Number(s.probability ?? 0),
            displayColor: String(s.displayColor || '#f59e0b').trim().slice(0, 24),
            displayOrder: Number.isFinite(Number(s.displayOrder)) ? Math.trunc(Number(s.displayOrder)) : idx + 1,
            isActive: s.isActive !== false,
            description: String(s.description || '').trim().slice(0, 240),
            inventoryRef: String(s.inventoryRef || '').trim(),
            skinSelectionMode: String(s.skinSelectionMode || 'individual'),
            skinRarity: String(s.skinRarity || 'Common'),
            trialDays: Math.max(0, Math.trunc(Number(s.trialDays ?? 7))),
            metadata: s.metadata && typeof s.metadata === 'object' ? s.metadata : {}
          };
        })
      : base.rouletteSlots,
    weeklyStreak: rawConfig.weeklyStreak && typeof rawConfig.weeklyStreak === 'object'
      ? {
          days: Array.isArray(rawConfig.weeklyStreak.days)
            ? rawConfig.weeklyStreak.days.map((d, idx) => {
                const img = resolveSlotImageUrl(d);
                return {
                  dayNumber: Math.trunc(Number(d.dayNumber ?? idx + 1)),
                  rewardType: String(d.rewardType || 'daily_spin'),
                  quantity: Math.trunc(Number(d.quantity ?? 1)),
                  icon: img,
                  description: String(d.description || '').trim().slice(0, 200),
                  rewardReference: String(d.rewardReference || '').trim(),
                  enabled: d.enabled !== false,
                  displayOrder: Number.isFinite(Number(d.displayOrder)) ? Math.trunc(Number(d.displayOrder)) : idx + 1,
                  includesDailySpin: d.includesDailySpin !== undefined ? Boolean(d.includesDailySpin) : d.rewardType === 'daily_spin',
                  trialDays: Math.max(0, Math.trunc(Number(d.trialDays ?? 7)))
                };
              })
            : base.weeklyStreak.days,
          completionBonus: rawConfig.weeklyStreak.completionBonus
            ? {
                enabled: Boolean(rawConfig.weeklyStreak.completionBonus.enabled),
                rewardName: String(rawConfig.weeklyStreak.completionBonus.rewardName || 'Bonus Streak 7 Hari').trim().slice(0, 80),
                rewardType: String(rawConfig.weeklyStreak.completionBonus.rewardType || 'coins'),
                quantity: Math.trunc(Number(rawConfig.weeklyStreak.completionBonus.quantity ?? 0)),
                icon: resolveSlotImageUrl(rawConfig.weeklyStreak.completionBonus),
                description: String(rawConfig.weeklyStreak.completionBonus.description || '').trim().slice(0, 200),
                rewardReference: String(rawConfig.weeklyStreak.completionBonus.rewardReference || '').trim()
              }
            : base.weeklyStreak.completionBonus
        }
      : base.weeklyStreak,
    mysteryBoxes: Array.isArray(rawConfig.mysteryBoxes)
      ? rawConfig.mysteryBoxes.map(b => ({
          id: String(b.id || `box_${crypto.randomBytes(4).toString('hex')}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
          name: String(b.name || '').trim().slice(0, 80),
          description: String(b.description || '').trim().slice(0, 300),
          imageUrl: String(b.imageUrl || '/rewards/mystery-box.svg').trim().slice(0, 500) || '/rewards/mystery-box.svg',
          rarityTheme: String(b.rarityTheme || 'Epic').trim().slice(0, 32),
          isActive: b.isActive !== false,
          maxClaimsPerPlayer: Math.trunc(Number(b.maxClaimsPerPlayer ?? 1)),
          eligibilityType: ['streak_day_7', 'roulette_drop', 'open'].includes(b.eligibilityType)
            ? b.eligibilityType
            : 'streak_day_7',
          requiredStreakDays: Math.min(7, Math.max(1, Math.trunc(Number(b.requiredStreakDays ?? 7)))),
          startAt: b.startAt ? new Date(b.startAt).toISOString() : null,
          endAt: b.endAt ? new Date(b.endAt).toISOString() : null,
          rewards: Array.isArray(b.rewards)
            ? b.rewards.map(r => {
                const img = resolveSlotImageUrl(r);
                return {
                  id: String(r.id || `mbr_${crypto.randomBytes(4).toString('hex')}`).trim(),
                  name: String(r.name || '').trim().slice(0, 80),
                  rewardType: String(r.rewardType || 'coins'),
                  quantity: Math.trunc(Number(r.quantity ?? 0)),
                  probability: Number(r.probability ?? 0),
                  icon: img,
                  imageUrl: img,
                  rarity: String(r.rarity || 'Common').trim().slice(0, 32),
                  inventoryRef: String(r.inventoryRef || '').trim(),
                  skinSelectionMode: String(r.skinSelectionMode || 'individual'),
                  skinRarity: String(r.skinRarity || 'Common'),
                  trialDays: Math.max(0, Math.trunc(Number(r.trialDays ?? 7))),
                  duplicateCompensation: {
                    enabled: Boolean(r.duplicateCompensation?.enabled),
                    rewardType: r.duplicateCompensation?.rewardType === 'diamonds' ? 'diamonds' : 'coins',
                    quantity: Math.trunc(Number(r.duplicateCompensation?.quantity ?? 0))
                  },
                  isActive: r.isActive !== false
                };
              })
            : []
        }))
      : base.mysteryBoxes
  };

  return next;
}

async function createCampaign(payload = {}, adminUser = null) {
  const id = String(payload.id || `camp_${crypto.randomBytes(5).toString('hex')}`)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  if (state.campaigns.has(id)) {
    throw makeError(409, `Kampanye dengan ID "${id}" sudah ada.`);
  }

  const name = String(payload.name || payload.draftConfig?.eventName || 'Kampanye Weekly Rewards').trim().slice(0, 100);
  const timezone = payload.timezone || state.settings.defaultTimezone || 'Asia/Jakarta';
  const dailyResetTime = payload.dailyResetTime || '00:00';
  const weeklyStartDay = payload.weeklyStartDay !== undefined ? Number(payload.weeklyStartDay) : 1;
  const weeklyEndDay = payload.weeklyEndDay !== undefined ? Number(payload.weeklyEndDay) : 0;
  const startAt = payload.startAt ? new Date(payload.startAt).toISOString() : null;
  const endAt = payload.endAt ? new Date(payload.endAt).toISOString() : null;

  const metaCheck = validateCampaignMeta({
    name,
    timezone,
    dailyResetTime,
    weeklyStartDay,
    weeklyEndDay,
    startAt,
    endAt
  });
  if (!metaCheck.valid) {
    throw makeError(400, metaCheck.errors.join(' '));
  }

  const draftConfig = sanitizeDraftConfig(payload.draftConfig, createDefaultCampaignConfig());
  draftConfig.eventName = name;
  if (payload.description !== undefined) draftConfig.eventDescription = String(payload.description || '').trim();
  if (payload.bannerUrl !== undefined) draftConfig.bannerUrl = String(payload.bannerUrl || '').trim();

  const nowIso = new Date().toISOString();
  const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'campaign';
  const slug = `${slugBase}-${id.slice(-5)}`;

  const campaign = {
    id,
    slug,
    name,
    description: String(payload.description ?? draftConfig.eventDescription ?? '').trim().slice(0, 600),
    bannerUrl: String(payload.bannerUrl ?? draftConfig.bannerUrl ?? '').trim().slice(0, 500),
    timezone: normalizeTimeZone(timezone),
    startAt,
    endAt,
    dailyResetTime: parseDailyResetTime(dailyResetTime).normalized,
    weeklyStartDay,
    weeklyEndDay,
    recurringEnabled: payload.recurringEnabled !== false,
    recurringConfig: payload.recurringConfig || { intervalWeeks: 1 },
    allowOverlapClaims: Boolean(payload.allowOverlapClaims),
    manualStatus: 'draft',
    publishedVersion: 0,
    draftConfig,
    publishedConfig: null,
    createdBy: adminUser?.username || adminUser?.id || 'admin',
    updatedBy: adminUser?.username || adminUser?.id || 'admin',
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await persistCampaignPg(campaign);
  state.campaigns.set(campaign.id, campaign);
  state.versions.set(campaign.id, []);
  persistLocalFallback();
  return enrichCampaignForAdmin(campaign);
}

/**
 * Edit draft kampanye TANPA mengubah publishedConfig yang sedang berjalan untuk pemain.
 */
async function updateCampaignDraft(campaignId, patch = {}, adminUser = null) {
  const existing = state.campaigns.get(campaignId);
  if (!existing) throw makeError(404, 'Kampanye Weekly Rewards tidak ditemukan.');

  const nextName = patch.name !== undefined ? String(patch.name || '').trim().slice(0, 100) : existing.name;
  const nextTimezone = patch.timezone !== undefined ? patch.timezone : existing.timezone;
  const nextReset = patch.dailyResetTime !== undefined ? patch.dailyResetTime : existing.dailyResetTime;
  const nextStartDay = patch.weeklyStartDay !== undefined ? Number(patch.weeklyStartDay) : existing.weeklyStartDay;
  const nextEndDay = patch.weeklyEndDay !== undefined ? Number(patch.weeklyEndDay) : existing.weeklyEndDay;
  const nextStartAt = patch.startAt !== undefined ? (patch.startAt ? new Date(patch.startAt).toISOString() : null) : existing.startAt;
  const nextEndAt = patch.endAt !== undefined ? (patch.endAt ? new Date(patch.endAt).toISOString() : null) : existing.endAt;

  const metaCheck = validateCampaignMeta({
    name: nextName,
    timezone: nextTimezone,
    dailyResetTime: nextReset,
    weeklyStartDay: nextStartDay,
    weeklyEndDay: nextEndDay,
    startAt: nextStartAt,
    endAt: nextEndAt
  });
  if (!metaCheck.valid) {
    throw makeError(400, metaCheck.errors.join(' '));
  }

  const nextDraft = sanitizeDraftConfig(patch.draftConfig || patch, existing.draftConfig);
  if (patch.name !== undefined) nextDraft.eventName = nextName;
  if (patch.description !== undefined) nextDraft.eventDescription = String(patch.description || '').trim().slice(0, 600);
  if (patch.bannerUrl !== undefined) nextDraft.bannerUrl = String(patch.bannerUrl || '').trim().slice(0, 500);

  // Validasi aturan keras seperti jumlah negatif, meski masih draft;
  // namun toleransi hanya saat save? Wait: prompt Section 3 melarang jumlah negatif & publish tidak valid.
  // Cek apakah ada kuantitas negatif:
  for (const s of nextDraft.rouletteSlots) {
    if (!Number.isInteger(Number(s.quantity)) || Number(s.quantity) < 0) {
      throw makeError(400, `Slot "${s.name}" tidak boleh memiliki jumlah hadiah negatif.`);
    }
  }
  for (const d of nextDraft.weeklyStreak?.days || []) {
    if (!Number.isInteger(Number(d.quantity)) || Number(d.quantity) < 0) {
      throw makeError(400, `Weekly Streak Hari ${d.dayNumber} tidak boleh memiliki jumlah negatif.`);
    }
  }
  for (const box of nextDraft.mysteryBoxes || []) {
    for (const r of box.rewards || []) {
      if (!Number.isInteger(Number(r.quantity)) || Number(r.quantity) < 0) {
        throw makeError(400, `Hadiah "${r.name}" di Mystery Box "${box.name}" tidak boleh negatif.`);
      }
    }
  }

  const updated = {
    ...existing,
    name: nextDraft.eventName || nextName,
    description: nextDraft.eventDescription,
    bannerUrl: nextDraft.bannerUrl,
    timezone: normalizeTimeZone(nextTimezone),
    startAt: nextStartAt,
    endAt: nextEndAt,
    dailyResetTime: parseDailyResetTime(nextReset).normalized,
    weeklyStartDay: nextStartDay,
    weeklyEndDay: nextEndDay,
    recurringEnabled: patch.recurringEnabled !== undefined ? Boolean(patch.recurringEnabled) : existing.recurringEnabled,
    recurringConfig: patch.recurringConfig !== undefined ? patch.recurringConfig : existing.recurringConfig,
    allowOverlapClaims: patch.allowOverlapClaims !== undefined ? Boolean(patch.allowOverlapClaims) : existing.allowOverlapClaims,
    draftConfig: nextDraft,
    updatedBy: adminUser?.username || adminUser?.id || 'admin',
    updatedAt: new Date().toISOString()
  };

  await persistCampaignPg(updated);
  state.campaigns.set(campaignId, updated);
  persistLocalFallback();
  return enrichCampaignForAdmin(updated);
}

/**
 * Mempublikasikan draftConfig ke versi baru yang immutable.
 * Menolak publikasi jika probabilitas slot aktif != 100% atau terdapat error validasi.
 */
async function publishCampaign(campaignId, { notes = '', activateStatus = null, nowMs = Date.now() } = {}, adminUser = null) {
  const existing = state.campaigns.get(campaignId);
  if (!existing) throw makeError(404, 'Kampanye Weekly Rewards tidak ditemukan.');

  const validation = validateCampaignConfig(existing.draftConfig);
  if (!validation.valid) {
    throw makeError(400, validation.errors.join(' '));
  }

  const metaCheck = validateCampaignMeta({
    name: existing.name,
    timezone: existing.timezone,
    dailyResetTime: existing.dailyResetTime,
    weeklyStartDay: existing.weeklyStartDay,
    weeklyEndDay: existing.weeklyEndDay,
    startAt: existing.startAt,
    endAt: existing.endAt
  });
  if (!metaCheck.valid) {
    throw makeError(400, metaCheck.errors.join(' '));
  }

  const nextVersion = Number(existing.publishedVersion || 0) + 1;
  const nowIso = new Date(nowMs).toISOString();
  const snapshot = cloneJson(existing.draftConfig);
  const publisher = adminUser?.username || adminUser?.id || 'admin';

  let nextStatus = existing.manualStatus;
  if (activateStatus && ['scheduled', 'active', 'paused'].includes(activateStatus)) {
    nextStatus = activateStatus;
  } else if (nextStatus === 'draft') {
    nextStatus = existing.startAt && Date.parse(existing.startAt) > nowMs ? 'scheduled' : 'active';
  }

  const versionRow = Object.freeze({
    id: 'wver_' + crypto.randomUUID(),
    campaignId,
    version: nextVersion,
    configSnapshot: cloneJson(snapshot),
    notes: String(notes || '').trim().slice(0, 300),
    publishedBy: publisher,
    publishedAt: nowIso
  });

  const updated = {
    ...existing,
    manualStatus: nextStatus,
    publishedVersion: nextVersion,
    publishedConfig: cloneJson(snapshot),
    updatedBy: publisher,
    updatedAt: nowIso
  };

  await persistVersionPg(versionRow);
  await persistCampaignPg(updated);

  if (!state.versions.has(campaignId)) state.versions.set(campaignId, []);
  state.versions.get(campaignId).push(versionRow);
  state.campaigns.set(campaignId, updated);
  persistLocalFallback();

  return {
    campaign: enrichCampaignForAdmin(updated, nowMs),
    version: versionRow
  };
}

async function setCampaignManualStatus(campaignId, status, adminUser = null, nowMs = Date.now()) {
  const clean = String(status || '').toLowerCase();
  if (!['draft', 'scheduled', 'active', 'paused', 'ended'].includes(clean)) {
    throw makeError(400, `Status kampanye tidak valid: ${status}`);
  }
  const existing = state.campaigns.get(campaignId);
  if (!existing) throw makeError(404, 'Kampanye Weekly Rewards tidak ditemukan.');

  if ((clean === 'active' || clean === 'scheduled') && existing.publishedVersion < 1) {
    // Otomatis publish draft saat mengaktifkan kampanye draft jika validasi lolos
    const res = await publishCampaign(
      campaignId,
      { notes: `Auto-publish saat mengubah status ke ${clean}`, activateStatus: clean, nowMs },
      adminUser
    );
    return res.campaign;
  }

  const updated = {
    ...existing,
    manualStatus: clean,
    updatedBy: adminUser?.username || adminUser?.id || 'admin',
    updatedAt: new Date(nowMs).toISOString()
  };

  await persistCampaignPg(updated);
  state.campaigns.set(campaignId, updated);
  persistLocalFallback();
  return enrichCampaignForAdmin(updated, nowMs);
}

async function duplicateCampaign(campaignId, payload = {}, adminUser = null) {
  const source = state.campaigns.get(campaignId);
  if (!source) throw makeError(404, 'Kampanye sumber tidak ditemukan.');

  const newName = String(payload.name || `${source.name} (Salinan)`).trim().slice(0, 100);
  return createCampaign(
    {
      name: newName,
      description: source.description,
      bannerUrl: source.bannerUrl,
      timezone: source.timezone,
      dailyResetTime: source.dailyResetTime,
      weeklyStartDay: source.weeklyStartDay,
      weeklyEndDay: source.weeklyEndDay,
      recurringEnabled: source.recurringEnabled,
      recurringConfig: cloneJson(source.recurringConfig),
      allowOverlapClaims: source.allowOverlapClaims,
      startAt: payload.startAt || null,
      endAt: payload.endAt || null,
      draftConfig: cloneJson(source.draftConfig)
    },
    adminUser
  );
}

function listCampaignVersions(campaignId) {
  const list = state.versions.get(campaignId) || [];
  return list.slice().sort((a, b) => b.version - a.version);
}

// ==========================================
// RESOLUSI KAMPANYE LIVE & PROGRES PEMAIN
// ==========================================

function resolveLiveCampaignState(nowMs = Date.now()) {
  if (!state.settings.enabled) {
    return {
      eventState: 'unavailable',
      reason: 'global_disabled',
      campaign: null,
      effectiveConfig: null
    };
  }

  const publishedCampaigns = Array.from(state.campaigns.values())
    .filter(c => c.publishedVersion >= 1 && c.publishedConfig)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  if (publishedCampaigns.length === 0) {
    return {
      eventState: 'unavailable',
      reason: 'no_published_campaign',
      campaign: null,
      effectiveConfig: null
    };
  }

  // Prioritaskan kampanye aktif terbaru (kecuali default seed jika ada kampanye custom aktif)
  const activeList = publishedCampaigns.filter(c => resolveEffectiveCampaignStatus(c, nowMs) === 'active');
  if (activeList.length > 0) {
    const chosen = activeList.find(c => c.id !== 'camp_weekly_default') || activeList[0];
    return {
      eventState: 'active',
      reason: null,
      campaign: chosen,
      effectiveConfig: cloneJson(chosen.publishedConfig)
    };
  }

  const pausedList = publishedCampaigns.filter(c => resolveEffectiveCampaignStatus(c, nowMs) === 'paused');
  if (pausedList.length > 0) {
    const chosen = pausedList[0];
    return {
      eventState: 'paused',
      reason: 'campaign_paused',
      campaign: chosen,
      effectiveConfig: cloneJson(chosen.publishedConfig)
    };
  }

  const scheduledList = publishedCampaigns
    .filter(c => resolveEffectiveCampaignStatus(c, nowMs) === 'scheduled')
    .sort((a, b) => Date.parse(a.startAt || 0) - Date.parse(b.startAt || 0));
  if (scheduledList.length > 0) {
    const chosen = scheduledList[0];
    return {
      eventState: 'upcoming',
      reason: 'campaign_scheduled',
      campaign: chosen,
      effectiveConfig: cloneJson(chosen.publishedConfig)
    };
  }

  const endedList = publishedCampaigns.filter(c => resolveEffectiveCampaignStatus(c, nowMs) === 'ended');
  if (endedList.length > 0) {
    const chosen = endedList[0];
    return {
      eventState: 'ended',
      reason: 'campaign_ended',
      campaign: chosen,
      effectiveConfig: cloneJson(chosen.publishedConfig)
    };
  }

  return {
    eventState: 'unavailable',
    reason: 'unavailable',
    campaign: null,
    effectiveConfig: null
  };
}

function getCycleKeysForCampaign(campaign, nowMs = Date.now()) {
  const tz = normalizeTimeZone(campaign?.timezone || state.settings.defaultTimezone || 'Asia/Jakarta');
  const resetTime = campaign?.dailyResetTime || '00:00';
  const startDay = campaign?.weeklyStartDay ?? 1;
  const dateKey = getEffectiveDateKey(nowMs, tz, resetTime);
  const weekInfo = getWeekCycleInfo(dateKey, startDay);
  const weekKey = campaign?.recurringEnabled === false ? 'fixed' : weekInfo.weekKey;
  const nextResetAt = getNextDailyResetIso(nowMs, tz, resetTime);
  return {
    timeZone: tz,
    dailyResetTime: resetTime,
    dateKey,
    weekKey,
    weekStartDate: weekInfo.weekStartDate,
    weekEndDate: weekInfo.weekEndDate,
    dayIndexInCycle: weekInfo.dayIndexInCycle,
    nextResetAt
  };
}

function ensurePlayerProgress(userId, campaignId, weekKey) {
  const key = `${userId}|${campaignId}|${weekKey}`;
  if (!state.progress.has(key)) {
    state.progress.set(key, {
      id: 'wprg_' + crypto.randomUUID(),
      userId,
      campaignId,
      weekKey,
      streakDays: [],
      claimedDates: [],
      lastSpinDate: null,
      lastStreakDate: null,
      streakCompleted: false,
      bonusClaimed: false,
      mysteryBoxEntitlements: {},
      mysteryBoxOpenedCounts: {},
      updatedAt: new Date().toISOString()
    });
  }
  return state.progress.get(key);
}

function isBoxWithinSchedule(box, nowMs = Date.now()) {
  if (!box || box.isActive === false) return false;
  if (box.startAt && nowMs < Date.parse(box.startAt)) return false;
  if (box.endAt && nowMs >= Date.parse(box.endAt)) return false;
  return true;
}

function getBoxAvailabilityForPlayer(box, progress, nowMs = Date.now()) {
  const entitlements = Number(progress?.mysteryBoxEntitlements?.[box.id] || 0);
  const openedCount = Number(progress?.mysteryBoxOpenedCounts?.[box.id] || 0);
  const maxClaims = Number(box.maxClaimsPerPlayer || 1);
  const inSchedule = isBoxWithinSchedule(box, nowMs);

  let stateLabel = 'locked';
  let canOpen = false;
  let lockReason = '';

  if (!state.settings.enabled || !state.settings.mysteryBoxEnabled || !inSchedule) {
    stateLabel = 'disabled';
    lockReason = 'Mystery Box sedang tidak tersedia saat ini.';
  } else if (openedCount >= maxClaims) {
    stateLabel = 'completed';
    lockReason = `Batas klaim (${maxClaims}x) pada siklus ini telah tercapai.`;
  } else if (box.eligibilityType === 'open') {
    stateLabel = 'available';
    canOpen = true;
  } else if (entitlements > 0) {
    stateLabel = 'available';
    canOpen = true;
  } else if (box.eligibilityType === 'streak_day_7') {
    const reqDays = Number(box.requiredStreakDays || 7);
    const done = (progress?.streakDays || []).length;
    stateLabel = 'locked';
    lockReason = `Selesaikan ${reqDays} hari login streak (${done}/${reqDays}) untuk membuka kotak ini.`;
  } else {
    stateLabel = 'locked';
    lockReason = 'Menunggu hadiah kotak dari Daily Roulette atau misi event.';
  }

  return {
    id: box.id,
    name: box.name,
    description: box.description,
    imageUrl: box.imageUrl && box.imageUrl.startsWith('/') ? box.imageUrl : '/rewards/mystery-box.svg',
    rarityTheme: box.rarityTheme,
    isActive: box.isActive !== false,
    eligibilityType: box.eligibilityType,
    requiredStreakDays: Number(box.requiredStreakDays || 7),
    maxClaimsPerPlayer: maxClaims,
    entitlements,
    openedCount,
    canOpen,
    state: stateLabel,
    lockReason,
    rewardsPreview: (box.rewards || [])
      .filter(r => r.isActive !== false)
      .map(r => {
        const img = resolveSlotImageUrl(r);
        return {
          id: r.id,
          name: r.name,
          rewardType: r.rewardType,
          quantity: r.quantity,
          probability: r.probability,
          icon: img,
          imageUrl: img,
          rarity: r.rarity
        };
      })
  };
}

function hasOverlappingClaimToday(userId, dateKey, source, currentCampaign) {
  if (!state.settings.preventOverlappingClaims) return false;
  if (currentCampaign?.allowOverlapClaims) return false;
  return state.claims.some(
    cl => cl.userId === userId && cl.dateKey === dateKey && cl.source === source
  );
}

function getPlayerStatus(userId = null, { nowMs = Date.now() } = {}) {
  const live = resolveLiveCampaignState(nowMs);
  const { eventState, campaign, effectiveConfig } = live;

  if (!campaign || !effectiveConfig) {
    return {
      enabled: state.settings.enabled,
      visible: false,
      eventState: 'unavailable',
      dailySpinState: 'disabled',
      mysteryBoxState: 'disabled',
      weeklyStreakState: 'disabled',
      campaign: null,
      features: {
        dailyRouletteEnabled: state.settings.dailyRouletteEnabled,
        weeklyStreakEnabled: state.settings.weeklyStreakEnabled,
        mysteryBoxEnabled: state.settings.mysteryBoxEnabled
      }
    };
  }

  const cycle = getCycleKeysForCampaign(campaign, nowMs);
  const progress = userId ? ensurePlayerProgress(userId, campaign.id, cycle.weekKey) : null;

  const spunToday = Boolean(progress && progress.lastSpinDate === cycle.dateKey);
  const streakClaimedToday = Boolean(progress && progress.lastStreakDate === cycle.dateKey);
  const overlapSpinBlocked = Boolean(userId && hasOverlappingClaimToday(userId, cycle.dateKey, 'daily_roulette', campaign));
  const overlapStreakBlocked = Boolean(userId && hasOverlappingClaimToday(userId, cycle.dateKey, 'weekly_streak', campaign));

  let dailySpinState = 'disabled';
  if (state.settings.dailyRouletteEnabled) {
    if (eventState !== 'active') {
      dailySpinState = 'locked';
    } else if (!userId) {
      dailySpinState = 'available';
    } else if (spunToday || overlapSpinBlocked) {
      dailySpinState = 'completed';
    } else {
      dailySpinState = 'available';
    }
  }

  const streakDaysDone = progress ? progress.streakDays.length : 0;
  let weeklyStreakState = 'disabled';
  if (state.settings.weeklyStreakEnabled) {
    weeklyStreakState = progress?.streakCompleted ? 'completed' : 'in_progress';
  }

  const mysteryBoxes = (effectiveConfig.mysteryBoxes || [])
    .filter(b => b.isActive !== false)
    .map(b => {
      const boxStatus = getBoxAvailabilityForPlayer(b, progress, nowMs);
      if (eventState !== 'active' && boxStatus.canOpen) {
        return { ...boxStatus, canOpen: false, state: 'locked', lockReason: 'Event sedang tidak aktif.' };
      }
      return boxStatus;
    });

  let mysteryBoxState = 'disabled';
  if (state.settings.mysteryBoxEnabled && mysteryBoxes.length > 0) {
    if (mysteryBoxes.some(b => b.state === 'available')) mysteryBoxState = 'available';
    else if (mysteryBoxes.every(b => b.state === 'completed')) mysteryBoxState = 'completed';
    else mysteryBoxState = 'locked';
  }

  // Susun tampilan 7 hari streak sesuai urutan tampilan CMS
  const streakDaysConfig = (effectiveConfig.weeklyStreak?.days || [])
    .slice()
    .sort((a, b) => Number(a.displayOrder) - Number(b.displayOrder) || Number(a.dayNumber) - Number(b.dayNumber))
    .map(d => {
      const claimed = Boolean(progress && progress.streakDays.includes(d.dayNumber));
      const isCurrentNext = !claimed && d.dayNumber === streakDaysDone + 1;
      const img = resolveSlotImageUrl(d);
      return {
        dayNumber: d.dayNumber,
        rewardType: d.rewardType,
        quantity: d.quantity,
        icon: img,
        imageUrl: img,
        description: d.description,
        rewardReference: d.rewardReference,
        enabled: d.enabled !== false,
        includesDailySpin: Boolean(d.includesDailySpin),
        claimed,
        isCurrent: isCurrentNext && eventState === 'active'
      };
    });

  const activeRouletteSlots = (effectiveConfig.rouletteSlots || [])
    .filter(s => s.isActive !== false)
    .sort((a, b) => Number(a.displayOrder) - Number(b.displayOrder))
    .map(s => {
      const img = resolveSlotImageUrl(s);
      return {
        id: s.id,
        name: s.name,
        rewardType: s.rewardType,
        icon: img,
        imageUrl: img,
        quantity: s.quantity,
        probability: s.probability,
        displayColor: s.displayColor,
        displayOrder: s.displayOrder,
        description: s.description
      };
    });

  return {
    enabled: state.settings.enabled,
    visible: true,
    eventState,
    dailySpinState,
    mysteryBoxState,
    weeklyStreakState,
    canClaimSpin: eventState === 'active' && dailySpinState === 'available' && Boolean(userId),
    canClaimStreakDirect:
      eventState === 'active' &&
      state.settings.weeklyStreakEnabled &&
      Boolean(userId) &&
      !streakClaimedToday &&
      !overlapStreakBlocked &&
      streakDaysDone < 7,
    features: {
      dailyRouletteEnabled: state.settings.dailyRouletteEnabled,
      weeklyStreakEnabled: state.settings.weeklyStreakEnabled,
      mysteryBoxEnabled: state.settings.mysteryBoxEnabled
    },
    campaign: {
      id: campaign.id,
      name: effectiveConfig.eventName || campaign.name,
      description: effectiveConfig.eventDescription || campaign.description,
      bannerUrl: effectiveConfig.bannerUrl || campaign.bannerUrl,
      timezone: cycle.timeZone,
      dailyResetTime: cycle.dailyResetTime,
      startAt: campaign.startAt,
      endAt: campaign.endAt,
      publishedVersion: campaign.publishedVersion,
      weekStartDate: cycle.weekStartDate,
      weekEndDate: cycle.weekEndDate,
      dateKey: cycle.dateKey,
      nextResetAt: cycle.nextResetAt
    },
    rouletteSlots: activeRouletteSlots,
    weeklyStreak: {
      days: streakDaysConfig,
      completedCount: streakDaysDone,
      streakCompleted: Boolean(progress?.streakCompleted),
      bonusClaimed: Boolean(progress?.bonusClaimed),
      claimedToday: streakClaimedToday,
      completionBonus: effectiveConfig.weeklyStreak?.completionBonus?.enabled
        ? effectiveConfig.weeklyStreak.completionBonus
        : null
    },
    mysteryBoxes,
    recentClaims: userId
      ? state.claims
          .filter(c => c.userId === userId)
          .slice(-10)
          .reverse()
      : []
  };
}

// ==========================================
// EKSEKUSI KLAIM SERVER-SIDE & AKUNTANSI
// ==========================================

async function grantResolvedReward({
  user,
  reward,
  skinResolution = null,
  campaign,
  cycle,
  source,
  slotId = null,
  probabilityAtSelection = null,
  idempotencyKey = null,
  progress = null,
  nowMs = Date.now(),
  extraMetadata = {}
}) {
  const claimId = 'wcl_' + crypto.randomUUID();
  const nowIso = new Date(nowMs).toISOString();

  let grantedType = reward.rewardType;
  let grantedName = reward.name || reward.description || reward.rewardType;
  let grantedQuantity = Math.max(0, Math.trunc(Number(reward.quantity || 0)));
  let grantedReference = reward.inventoryRef || reward.rewardReference || null;
  let transactionRef = null;
  let isDuplicateComp = false;
  let expiresAt = null;

  // Resolusi Skin (permanent / trial) beserta cek kepemilikan & duplicate compensation
  if (grantedType === 'ludo_skin' || grantedType === 'temp_ludo_skin') {
    const res = skinResolution || resolveSkinTargetForReward(reward, { userId: user.id, nowMs });
    if (res.mode === 'grant' && Array.isArray(res.candidateSkins) && res.candidateSkins.length > 0) {
      const pickedIdx = res.candidateSkins.length === 1 ? 0 : crypto.randomInt(0, res.candidateSkins.length);
      const chosenSkin = res.candidateSkins[pickedIdx];
      const permanent = grantedType === 'ludo_skin';
      const durationDays = Math.max(1, Math.trunc(Number(reward.trialDays || 7)));

      const skinResult = await ludo.skins.grantLudoSkinEntitlement({
        userId: user.id,
        skinId: chosenSkin.id,
        permanent,
        durationDays,
        source: `weekly_rewards:${source}`,
        referenceId: claimId,
        nowMs
      });

      if (skinResult.granted) {
        grantedQuantity = 1;
        grantedReference = chosenSkin.id;
        grantedName = permanent
          ? `${chosenSkin.name} (Permanen)`
          : `${chosenSkin.name} (Trial ${durationDays} Hari)`;
        transactionRef = `skin:${chosenSkin.id}`;
        expiresAt = skinResult.expiresAt || null;
      } else if (reward.duplicateCompensation?.enabled && Number(reward.duplicateCompensation.quantity) > 0) {
        isDuplicateComp = true;
        grantedType = reward.duplicateCompensation.rewardType === 'diamonds' ? 'diamonds' : 'coins';
        grantedQuantity = Math.trunc(Number(reward.duplicateCompensation.quantity));
        grantedReference = chosenSkin.id;
        grantedName = `Kompensasi Duplikat ${chosenSkin.name}`;
      }
    } else if (res.mode === 'duplicate_compensation' && res.compensation) {
      isDuplicateComp = true;
      grantedType = res.compensation.rewardType;
      grantedQuantity = res.compensation.quantity;
      grantedReference = res.candidateSkins?.[0]?.id || null;
      grantedName = `Kompensasi Skin Duplikat (+${grantedQuantity} ${grantedType === 'diamonds' ? 'Diamonds' : 'Coins'})`;
    }
  }

  if (grantedType === 'coins' && grantedQuantity > 0) {
    // Gagal menulis Coins = error dilempar: klaim tidak dicatat dan pemain menerima galat (lihat routes)
    await leaderboard.awardUserPoints(user.id, grantedQuantity);
    transactionRef = `coins_${claimId}`;
  } else if (grantedType === 'diamonds' && grantedQuantity > 0) {
    const dRes = await economyStore.grantDiamondReward({
      userId: user.id,
      amount: grantedQuantity,
      idempotencyKey: idempotencyKey || claimId,
      referenceId: claimId,
      description: `${campaign.name} (${source}): ${grantedName}`,
      metadata: { campaignId: campaign.id, configVersion: campaign.publishedVersion, source },
      nowMs
    });
    transactionRef = dRes.transaction?.id || `diamond_${claimId}`;
  } else if (grantedType === 'shop_item' && grantedQuantity > 0 && grantedReference) {
    const curItems = shop.getUserItems(user.id);
    const nextQty = Number(curItems[grantedReference] || 0) + grantedQuantity;
    await shop.setUserItemQuantities(user.id, { [grantedReference]: nextQty });
    try {
      const owned = shop.getUserItems(user.id);
      for (const r of ludo.rooms.values()) {
        const playerInRoom = r.players.find(p => p.userId === user.id);
        if (playerInRoom) {
          ludo.loadOwned(playerInRoom, owned);
          ludo.emitRoom(r);
        }
      }
      quizEngine.syncUserInventory(user.id);
    } catch {
      // Abaikan bila room store belum aktif pada unit test terisolasi
    }
    transactionRef = `item:${grantedReference}:${nextQty}`;
  } else if (grantedType === 'mystery_box' && grantedQuantity > 0 && progress) {
    const boxId = grantedReference || 'weekly_mystery_box';
    progress.mysteryBoxEntitlements[boxId] = Number(progress.mysteryBoxEntitlements[boxId] || 0) + grantedQuantity;
    transactionRef = `mbox_unlock:${boxId}`;
  }

  const claimRow = Object.freeze({
    id: claimId,
    userId: user.id,
    username: user.username,
    campaignId: campaign.id,
    campaignName: campaign.name,
    configVersion: Number(campaign.publishedVersion),
    weekKey: cycle.weekKey,
    dateKey: cycle.dateKey,
    source: isDuplicateComp ? 'duplicate_compensation' : source,
    slotId,
    rewardName: grantedName,
    rewardType: grantedType,
    rewardQuantity: grantedQuantity,
    rewardReference: grantedReference,
    probabilityAtSelection:
      probabilityAtSelection !== null && probabilityAtSelection !== undefined
        ? Number(probabilityAtSelection)
        : null,
    transactionRef,
    idempotencyKey: idempotencyKey || null,
    isDuplicateCompensation: isDuplicateComp,
    metadata: {
      originalRewardName: reward.name || grantedName,
      originalRewardType: reward.rewardType,
      expiresAt,
      ...extraMetadata
    },
    claimedAt: nowIso
  });

  await persistClaimPg(claimRow);
  state.claims.push(claimRow);
  if (claimRow.idempotencyKey) {
    state.claimsByIdempotencyKey.set(claimRow.idempotencyKey, claimRow);
  }
  return claimRow;
}

// Progres streak diubah sebelum hadiah ditulis. Bila penulisan hadiah gagal, progres dikembalikan ke kondisi semula
// supaya hari streak tidak tercatat tanpa hadiah dan pemain bisa klaim ulang.
async function advanceWeeklyStreak(args) {
  const { progress } = args;
  const before = structuredClone(progress);
  try {
    return await advanceWeeklyStreakUnsafe(args);
  } catch (err) {
    for (const key of Object.keys(progress)) if (!(key in before)) delete progress[key];
    Object.assign(progress, before);
    throw err;
  }
}

async function advanceWeeklyStreakUnsafe({ user, campaign, config, cycle, progress, nowMs }) {
  const claimedClaims = [];
  if (!state.settings.weeklyStreakEnabled) return claimedClaims;
  if (progress.lastStreakDate === cycle.dateKey) return claimedClaims;
  if (progress.streakDays.length >= 7) return claimedClaims;
  if (hasOverlappingClaimToday(user.id, cycle.dateKey, 'weekly_streak', campaign)) return claimedClaims;

  const nextDayNumber = progress.streakDays.length + 1;
  const dayConfig = (config.weeklyStreak?.days || []).find(d => Number(d.dayNumber) === nextDayNumber);

  progress.streakDays.push(nextDayNumber);
  progress.lastStreakDate = cycle.dateKey;
  if (!progress.claimedDates.includes(cycle.dateKey)) {
    progress.claimedDates.push(cycle.dateKey);
  }
  progress.updatedAt = new Date(nowMs).toISOString();

  if (dayConfig && dayConfig.enabled !== false) {
    if (dayConfig.rewardType === 'mystery_box') {
      const boxId = dayConfig.rewardReference || 'weekly_mystery_box';
      const qty = Math.max(1, Number(dayConfig.quantity || 1));
      progress.mysteryBoxEntitlements[boxId] = Number(progress.mysteryBoxEntitlements[boxId] || 0) + qty;
      const cl = Object.freeze({
        id: 'wcl_' + crypto.randomUUID(),
        userId: user.id,
        username: user.username,
        campaignId: campaign.id,
        campaignName: campaign.name,
        configVersion: Number(campaign.publishedVersion),
        weekKey: cycle.weekKey,
        dateKey: cycle.dateKey,
        source: 'weekly_streak',
        slotId: `day_${nextDayNumber}`,
        rewardName: dayConfig.description || `Hari ${nextDayNumber}: Unlock ${boxId}`,
        rewardType: 'mystery_box',
        rewardQuantity: qty,
        rewardReference: boxId,
        probabilityAtSelection: 100,
        transactionRef: `mbox_unlock:${boxId}`,
        idempotencyKey: null,
        isDuplicateCompensation: false,
        metadata: { dayNumber: nextDayNumber },
        claimedAt: new Date(nowMs).toISOString()
      });
      await persistClaimPg(cl);
      state.claims.push(cl);
      claimedClaims.push(cl);
    } else if (dayConfig.rewardType !== 'daily_spin') {
      const cl = await grantResolvedReward({
        user,
        reward: {
          name: dayConfig.description || `Streak Hari ${nextDayNumber}`,
          rewardType: dayConfig.rewardType,
          quantity: dayConfig.quantity,
          inventoryRef: dayConfig.rewardReference,
          trialDays: dayConfig.trialDays || 7
        },
        campaign,
        cycle,
        source: 'weekly_streak',
        slotId: `day_${nextDayNumber}`,
        probabilityAtSelection: 100,
        progress,
        nowMs,
        extraMetadata: { dayNumber: nextDayNumber }
      });
      claimedClaims.push(cl);
    } else {
      // Catat progres hari streak ke-N (Daily Spin sudah dijalankan pada putaran atau penandaan hari ini)
      const cl = Object.freeze({
        id: 'wcl_' + crypto.randomUUID(),
        userId: user.id,
        username: user.username,
        campaignId: campaign.id,
        campaignName: campaign.name,
        configVersion: Number(campaign.publishedVersion),
        weekKey: cycle.weekKey,
        dateKey: cycle.dateKey,
        source: 'weekly_streak',
        slotId: `day_${nextDayNumber}`,
        rewardName: dayConfig.description || `Login Streak Hari ${nextDayNumber}`,
        rewardType: 'daily_spin',
        rewardQuantity: Number(dayConfig.quantity || 1),
        rewardReference: dayConfig.rewardReference || null,
        probabilityAtSelection: 100,
        transactionRef: `streak_day_${nextDayNumber}`,
        idempotencyKey: null,
        isDuplicateCompensation: false,
        metadata: { dayNumber: nextDayNumber },
        claimedAt: new Date(nowMs).toISOString()
      });
      await persistClaimPg(cl);
      state.claims.push(cl);
      claimedClaims.push(cl);
    }
  }

  if (progress.streakDays.length >= 7 && !progress.streakCompleted) {
    progress.streakCompleted = true;
    const bonus = config.weeklyStreak?.completionBonus;
    if (bonus && bonus.enabled && Number(bonus.quantity) > 0 && !progress.bonusClaimed) {
      progress.bonusClaimed = true;
      const bonusClaim = await grantResolvedReward({
        user,
        reward: {
          name: bonus.rewardName || 'Bonus Streak 7 Hari',
          rewardType: bonus.rewardType,
          quantity: bonus.quantity,
          inventoryRef: bonus.rewardReference
        },
        campaign,
        cycle,
        source: 'streak_bonus',
        slotId: 'streak_bonus_7',
        probabilityAtSelection: 100,
        progress,
        nowMs
      });
      claimedClaims.push(bonusClaim);
    }
  }

  return claimedClaims;
}

async function claimDailyRoulette({ userId, idempotencyKey = null, nowMs = Date.now(), rngIntFn = null }) {
  const user = usersApi().findUserById(userId);
  if (!user) throw makeError(404, 'Pengguna tidak ditemukan.');

  const cleanKey = idempotencyKey ? `wr_spin:${userId}:${String(idempotencyKey).slice(0, 100)}` : null;

  return withUserLock(userId, async () => {
    if (cleanKey && state.claimsByIdempotencyKey.has(cleanKey)) {
      const existingClaim = state.claimsByIdempotencyKey.get(cleanKey);
      return {
        success: true,
        idempotentReplay: true,
        claim: existingClaim,
        streakClaims: [],
        status: getPlayerStatus(userId, { nowMs }),
        user: usersApi().sanitizeUser(usersApi().findUserById(userId))
      };
    }

    if (!state.settings.enabled || !state.settings.dailyRouletteEnabled) {
      throw makeError(403, 'Daily Roulette sedang dinonaktifkan oleh admin.');
    }

    const live = resolveLiveCampaignState(nowMs);
    if (live.eventState !== 'active' || !live.campaign || !live.effectiveConfig) {
      const reasonMsg =
        live.eventState === 'paused'
          ? 'Event Weekly Rewards sedang dijeda sementara oleh admin.'
          : live.eventState === 'upcoming'
          ? 'Event Weekly Rewards belum dimulai.'
          : live.eventState === 'ended'
          ? 'Event Weekly Rewards telah berakhir.'
          : 'Event Weekly Rewards sedang tidak tersedia.';
      throw makeError(409, reasonMsg);
    }

    const { campaign, effectiveConfig } = live;
    const cycle = getCycleKeysForCampaign(campaign, nowMs);
    const progress = ensurePlayerProgress(userId, campaign.id, cycle.weekKey);

    if (progress.lastSpinDate === cycle.dateKey) {
      throw makeError(409, 'Kamu sudah memutar Daily Roulette hari ini. Kembali lagi setelah reset harian!');
    }
    if (hasOverlappingClaimToday(userId, cycle.dateKey, 'daily_roulette', campaign)) {
      throw makeError(409, 'Hadiah harian tanggal ini sudah diklaim pada kampanye lain yang berjalan.');
    }

    // Filter hanya slot aktif yang kategorinya aktif & memenuhi syarat
    const pool = resolveEligiblePool(effectiveConfig.rouletteSlots || [], slot => {
      if (!resolveCategoryEnabled(slot.rewardType, state.settings)) {
        return { eligible: false, reason: 'category_disabled' };
      }
      if (slot.rewardType === 'ludo_skin' || slot.rewardType === 'temp_ludo_skin') {
        return resolveSkinTargetForReward(slot, { userId, nowMs });
      }
      return { eligible: true };
    });

    if (pool.length === 0) {
      throw makeError(409, 'Tidak ada slot Daily Roulette yang memenuhi syarat untuk diklaim saat ini.');
    }

    const picked = selectWeightedEntry(pool, rngIntFn);
    const claim = await grantResolvedReward({
      user,
      reward: picked.entry,
      skinResolution: picked.resolution,
      campaign,
      cycle,
      source: 'daily_roulette',
      slotId: picked.entry.id,
      probabilityAtSelection: picked.effectiveProbability,
      idempotencyKey: cleanKey,
      progress,
      nowMs,
      extraMetadata: {
        imageUrl: resolveSlotImageUrl(picked.entry)
      }
    });

    progress.lastSpinDate = cycle.dateKey;
    if (!progress.claimedDates.includes(cycle.dateKey)) {
      progress.claimedDates.push(cycle.dateKey);
    }
    progress.updatedAt = new Date(nowMs).toISOString();

    const streakClaims = await advanceWeeklyStreak({
      user,
      campaign,
      config: effectiveConfig,
      cycle,
      progress,
      nowMs
    });

    await persistProgressPg(progress);
    persistLocalFallback();

    return {
      success: true,
      idempotentReplay: false,
      winningSlotId: picked.entry.id,
      claim,
      streakClaims,
      status: getPlayerStatus(userId, { nowMs }),
      user: usersApi().sanitizeUser(usersApi().findUserById(userId))
    };
  });
}

async function claimWeeklyStreakDay({ userId, idempotencyKey = null, nowMs = Date.now() }) {
  const user = usersApi().findUserById(userId);
  if (!user) throw makeError(404, 'Pengguna tidak ditemukan.');

  const cleanKey = idempotencyKey ? `wr_streak:${userId}:${String(idempotencyKey).slice(0, 100)}` : null;

  return withUserLock(userId, async () => {
    if (cleanKey && state.claimsByIdempotencyKey.has(cleanKey)) {
      return {
        success: true,
        idempotentReplay: true,
        claim: state.claimsByIdempotencyKey.get(cleanKey),
        status: getPlayerStatus(userId, { nowMs }),
        user: usersApi().sanitizeUser(usersApi().findUserById(userId))
      };
    }

    if (!state.settings.enabled || !state.settings.weeklyStreakEnabled) {
      throw makeError(403, 'Weekly Login Streak sedang dinonaktifkan oleh admin.');
    }

    const live = resolveLiveCampaignState(nowMs);
    if (live.eventState !== 'active' || !live.campaign || !live.effectiveConfig) {
      throw makeError(409, 'Event Weekly Rewards sedang tidak aktif untuk klaim streak.');
    }

    const { campaign, effectiveConfig } = live;
    const cycle = getCycleKeysForCampaign(campaign, nowMs);
    const progress = ensurePlayerProgress(userId, campaign.id, cycle.weekKey);

    if (progress.lastStreakDate === cycle.dateKey) {
      throw makeError(409, 'Login streak hari ini sudah tercatat.');
    }
    if (progress.streakDays.length >= 7) {
      throw makeError(409, 'Streak 7 hari pada siklus minggu ini sudah selesai.');
    }
    if (hasOverlappingClaimToday(userId, cycle.dateKey, 'weekly_streak', campaign)) {
      throw makeError(409, 'Login streak tanggal ini sudah diklaim pada kampanye lain.');
    }

    const claims = await advanceWeeklyStreak({
      user,
      campaign,
      config: effectiveConfig,
      cycle,
      progress,
      nowMs
    });

    if (cleanKey && claims[0]) {
      state.claimsByIdempotencyKey.set(cleanKey, claims[0]);
    }
    await persistProgressPg(progress);
    persistLocalFallback();

    return {
      success: true,
      idempotentReplay: false,
      claims,
      status: getPlayerStatus(userId, { nowMs }),
      user: usersApi().sanitizeUser(usersApi().findUserById(userId))
    };
  });
}

async function openMysteryBox({ userId, boxId = 'weekly_mystery_box', idempotencyKey = null, nowMs = Date.now(), rngIntFn = null }) {
  const user = usersApi().findUserById(userId);
  if (!user) throw makeError(404, 'Pengguna tidak ditemukan.');

  const cleanBoxId = String(boxId || 'weekly_mystery_box').trim();
  const cleanKey = idempotencyKey ? `wr_box:${userId}:${cleanBoxId}:${String(idempotencyKey).slice(0, 80)}` : null;

  return withUserLock(userId, async () => {
    if (cleanKey && state.claimsByIdempotencyKey.has(cleanKey)) {
      return {
        success: true,
        idempotentReplay: true,
        claim: state.claimsByIdempotencyKey.get(cleanKey),
        status: getPlayerStatus(userId, { nowMs }),
        user: usersApi().sanitizeUser(usersApi().findUserById(userId))
      };
    }

    if (!state.settings.enabled || !state.settings.mysteryBoxEnabled) {
      throw makeError(403, 'Fitur Mystery Box sedang dinonaktifkan oleh admin.');
    }

    const live = resolveLiveCampaignState(nowMs);
    if (live.eventState !== 'active' || !live.campaign || !live.effectiveConfig) {
      const msg =
        live.eventState === 'paused'
          ? 'Event sedang dijeda. Pembukaan Mystery Box baru dihentikan sementara.'
          : 'Event Weekly Rewards sedang tidak aktif.';
      throw makeError(409, msg);
    }

    const { campaign, effectiveConfig } = live;
    const box = (effectiveConfig.mysteryBoxes || []).find(b => b.id === cleanBoxId);
    if (!box) throw makeError(404, 'Mystery Box tidak ditemukan pada konfigurasi kampanye aktif.');
    if (!isBoxWithinSchedule(box, nowMs)) {
      throw makeError(409, 'Mystery Box ini sedang tidak aktif atau di luar jadwal ketersediaan.');
    }

    const cycle = getCycleKeysForCampaign(campaign, nowMs);
    const progress = ensurePlayerProgress(userId, campaign.id, cycle.weekKey);
    const openedCount = Number(progress.mysteryBoxOpenedCounts?.[box.id] || 0);
    const maxClaims = Number(box.maxClaimsPerPlayer || 1);

    if (openedCount >= maxClaims) {
      throw makeError(409, `Batas klaim Mystery Box "${box.name}" (${maxClaims}x per siklus) sudah tercapai.`);
    }

    const entitlements = Number(progress.mysteryBoxEntitlements?.[box.id] || 0);
    if (box.eligibilityType !== 'open' && entitlements <= 0) {
      throw makeError(
        403,
        box.eligibilityType === 'streak_day_7'
          ? `Kamu belum memenuhi syarat untuk membuka "${box.name}" (butuh ${box.requiredStreakDays || 7} hari streak).`
          : `Kamu belum memiliki tiket untuk membuka "${box.name}".`
      );
    }

    const pool = resolveEligiblePool(box.rewards || [], rw => {
      if (!resolveCategoryEnabled(rw.rewardType, state.settings)) {
        return { eligible: false, reason: 'category_disabled' };
      }
      if (rw.rewardType === 'ludo_skin' || rw.rewardType === 'temp_ludo_skin') {
        return resolveSkinTargetForReward(rw, { userId, nowMs });
      }
      return { eligible: true };
    });

    if (pool.length === 0) {
      throw makeError(409, 'Tidak ada hadiah yang memenuhi syarat di Mystery Box ini.');
    }

    const picked = selectWeightedEntry(pool, rngIntFn);
    if (box.eligibilityType !== 'open') {
      progress.mysteryBoxEntitlements[box.id] = Math.max(0, entitlements - 1);
    }
    progress.mysteryBoxOpenedCounts[box.id] = openedCount + 1;
    progress.updatedAt = new Date(nowMs).toISOString();

    const claim = await grantResolvedReward({
      user,
      reward: picked.entry,
      skinResolution: picked.resolution,
      campaign,
      cycle,
      source: 'mystery_box',
      slotId: `${box.id}:${picked.entry.id}`,
      probabilityAtSelection: picked.effectiveProbability,
      idempotencyKey: cleanKey,
      progress,
      nowMs,
      extraMetadata: {
        boxId: box.id,
        boxName: box.name,
        rarity: picked.entry.rarity
      }
    });

    await persistProgressPg(progress);
    persistLocalFallback();

    return {
      success: true,
      idempotentReplay: false,
      boxId: box.id,
      claim,
      status: getPlayerStatus(userId, { nowMs }),
      user: usersApi().sanitizeUser(usersApi().findUserById(userId))
    };
  });
}

// ==========================================
// ANALITIK EKONOMI & RIWAYAT KLAIM IMMUTABLE
// ==========================================

async function getEconomyOverview(campaignId = null) {
  const target =
    (campaignId && state.campaigns.get(campaignId)) ||
    resolveLiveCampaignState().campaign ||
    Array.from(state.campaigns.values())[0] ||
    null;

  if (!target) {
    return {
      campaignId: null,
      draftEconomy: await computeEconomySummary(createDefaultCampaignConfig(), state.settings),
      publishedEconomy: null
    };
  }

  return {
    campaignId: target.id,
    campaignName: target.name,
    publishedVersion: target.publishedVersion,
    draftEconomy: await computeEconomySummary(target.draftConfig, state.settings),
    publishedEconomy: target.publishedConfig
      ? await computeEconomySummary(target.publishedConfig, state.settings)
      : null
  };
}

function simulateCampaignMysteryBox({ campaignId, boxId = 'weekly_mystery_box', iterations = 1000, useDraft = true }) {
  const campaign = state.campaigns.get(campaignId);
  if (!campaign) throw makeError(404, 'Kampanye tidak ditemukan.');
  const cfg = useDraft || !campaign.publishedConfig ? campaign.draftConfig : campaign.publishedConfig;
  const box = (cfg.mysteryBoxes || []).find(b => b.id === boxId) || (cfg.mysteryBoxes || [])[0];
  if (!box) throw makeError(404, 'Mystery Box tidak ditemukan.');
  return simulateMysteryBoxDraws({ box, iterations });
}

function getAnalytics({ campaignId = '', from = '', to = '', nowMs = Date.now() } = {}) {
  const fromMs = from ? Date.parse(from) : null;
  const toMs = to ? Date.parse(to) : null;

  const filtered = state.claims.filter(cl => {
    if (campaignId && cl.campaignId !== campaignId) return false;
    const ms = Date.parse(cl.claimedAt);
    if (Number.isFinite(fromMs) && ms < fromMs) return false;
    if (Number.isFinite(toMs) && ms > toMs) return false;
    return true;
  });

  const tz = state.settings.defaultTimezone || 'Asia/Jakarta';
  const todayKey = getEffectiveDateKey(nowMs, tz, '00:00');
  const totalUsersCount = typeof usersApi().listAllUsers === 'function' ? usersApi().listAllUsers().length : 0;

  const participantIds = new Set();
  const dauIds = new Set();
  const wauIds = new Set();

  let dailySpinCount = 0;
  let mysteryBoxOpenCount = 0;
  let totalCoinsDistributed = 0;
  let totalDiamondsDistributed = 0;
  let totalPermanentSkinsDistributed = 0;
  let totalTempSkinsIssued = 0;
  let duplicateSkinCompensations = 0;

  const dailyBuckets = new Map();
  const weeklyBuckets = new Map();
  const firstClaimByUser = new Map();
  const activeDatesByUser = new Map();

  for (const cl of filtered) {
    participantIds.add(cl.userId);
    const diff = diffDaysDateKey(cl.dateKey, todayKey);
    if (diff === 0) dauIds.add(cl.userId);
    if (diff >= 0 && diff < 7) wauIds.add(cl.userId);

    if (cl.source === 'daily_roulette') dailySpinCount++;
    if (cl.source === 'mystery_box') mysteryBoxOpenCount++;
    if (cl.isDuplicateCompensation) duplicateSkinCompensations++;

    if (cl.rewardType === 'coins') totalCoinsDistributed += Number(cl.rewardQuantity || 0);
    if (cl.rewardType === 'diamonds') totalDiamondsDistributed += Number(cl.rewardQuantity || 0);
    if (cl.rewardType === 'ludo_skin') totalPermanentSkinsDistributed += Number(cl.rewardQuantity || 1);
    if (cl.rewardType === 'temp_ludo_skin') totalTempSkinsIssued += Number(cl.rewardQuantity || 1);

    // Trend Harian
    if (!dailyBuckets.has(cl.dateKey)) {
      dailyBuckets.set(cl.dateKey, {
        dateKey: cl.dateKey,
        claims: 0,
        spins: 0,
        mysteryBoxes: 0,
        coins: 0,
        diamonds: 0,
        participants: new Set()
      });
    }
    const dbkt = dailyBuckets.get(cl.dateKey);
    dbkt.claims++;
    dbkt.participants.add(cl.userId);
    if (cl.source === 'daily_roulette') dbkt.spins++;
    if (cl.source === 'mystery_box') dbkt.mysteryBoxes++;
    if (cl.rewardType === 'coins') dbkt.coins += Number(cl.rewardQuantity || 0);
    if (cl.rewardType === 'diamonds') dbkt.diamonds += Number(cl.rewardQuantity || 0);

    // Trend Mingguan
    if (!weeklyBuckets.has(cl.weekKey)) {
      weeklyBuckets.set(cl.weekKey, {
        weekKey: cl.weekKey,
        claims: 0,
        spins: 0,
        mysteryBoxes: 0,
        coins: 0,
        diamonds: 0,
        participants: new Set()
      });
    }
    const wbkt = weeklyBuckets.get(cl.weekKey);
    wbkt.claims++;
    wbkt.participants.add(cl.userId);
    if (cl.source === 'daily_roulette') wbkt.spins++;
    if (cl.source === 'mystery_box') wbkt.mysteryBoxes++;
    if (cl.rewardType === 'coins') wbkt.coins += Number(cl.rewardQuantity || 0);
    if (cl.rewardType === 'diamonds') wbkt.diamonds += Number(cl.rewardQuantity || 0);

    // Data retensi nyata per pemain
    const prevFirst = firstClaimByUser.get(cl.userId);
    if (!prevFirst || cl.dateKey < prevFirst) {
      firstClaimByUser.set(cl.userId, cl.dateKey);
    }
    if (!activeDatesByUser.has(cl.userId)) activeDatesByUser.set(cl.userId, new Set());
    activeDatesByUser.get(cl.userId).add(cl.dateKey);
  }

  let sevenDayStreakCompletions = 0;
  for (const pr of state.progress.values()) {
    if (campaignId && pr.campaignId !== campaignId) continue;
    if (pr.streakCompleted) sevenDayStreakCompletions++;
  }

  const economySettings = economyStore.getEconomySettings();
  const coinsPerDiamond = Number(economySettings.coinsPerDiamond || 100);
  const totalEstimatedValueInCoins = totalCoinsDistributed + totalDiamondsDistributed * coinsPerDiamond;
  const totalParticipants = participantIds.size;

  // Hitung Retensi Day 1, Day 7, Day 30 berbasis kohort nyata (tanpa angka fiktif)
  const computeRetention = horizonDays => {
    let eligibleCohort = 0;
    let retainedCount = 0;
    for (const [uid, firstDate] of firstClaimByUser.entries()) {
      const cohortAge = diffDaysDateKey(firstDate, todayKey);
      if (cohortAge < horizonDays) continue;
      eligibleCohort++;
      const dates = activeDatesByUser.get(uid) || new Set();
      let retained = false;
      for (const dt of dates) {
        if (diffDaysDateKey(firstDate, dt) >= horizonDays) {
          retained = true;
          break;
        }
      }
      if (retained) retainedCount++;
    }
    return {
      eligibleCohort,
      retainedCount,
      ratePct: eligibleCohort > 0 ? Number(((retainedCount / eligibleCohort) * 100).toFixed(2)) : null
    };
  };

  const day1 = computeRetention(1);
  const day7 = computeRetention(7);
  const day30 = computeRetention(30);

  return {
    participation: {
      totalParticipants,
      totalRegisteredUsers: totalUsersCount,
      dauRewardParticipants: dauIds.size,
      wauRewardParticipants: wauIds.size,
      dailySpinCount,
      mysteryBoxOpenCount,
      sevenDayStreakCompletions
    },
    economy: {
      totalCoinsDistributed,
      totalDiamondsDistributed,
      totalPermanentSkinsDistributed,
      totalTempSkinsIssued,
      duplicateSkinCompensations,
      averageCoinsPerPlayer:
        totalParticipants > 0 ? Number((totalCoinsDistributed / totalParticipants).toFixed(2)) : 0,
      averageEstimatedValueCoinsPerPlayer:
        totalParticipants > 0 ? Number((totalEstimatedValueInCoins / totalParticipants).toFixed(2)) : 0,
      totalEstimatedValueInCoins,
      coinsPerDiamondReference: coinsPerDiamond
    },
    performance: {
      conversionRatePct:
        totalUsersCount > 0 ? Number(((totalParticipants / totalUsersCount) * 100).toFixed(2)) : 0,
      retention: {
        day1,
        day7,
        day30
      },
      dailyTrends: Array.from(dailyBuckets.values())
        .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
        .map(b => ({ ...b, uniqueParticipants: b.participants.size, participants: undefined })),
      weeklyTrends: Array.from(weeklyBuckets.values())
        .sort((a, b) => a.weekKey.localeCompare(b.weekKey))
        .map(b => ({ ...b, uniqueParticipants: b.participants.size, participants: undefined }))
    }
  };
}

function listClaims({
  player = '',
  rewardType = '',
  campaignId = '',
  source = '',
  from = '',
  to = '',
  page = 1,
  limit = 50
} = {}) {
  const q = String(player || '').trim().toLowerCase();
  const fromMs = from ? Date.parse(from) : null;
  const toMs = to ? Date.parse(to) : null;

  const filtered = state.claims
    .filter(cl => {
      if (q) {
        const uidMatch = String(cl.userId || '').toLowerCase().includes(q);
        const unameMatch = String(cl.username || '').toLowerCase().includes(q);
        if (!uidMatch && !unameMatch) return false;
      }
      if (rewardType && cl.rewardType !== rewardType) return false;
      if (campaignId && cl.campaignId !== campaignId) return false;
      if (source && cl.source !== source) return false;
      const ms = Date.parse(cl.claimedAt);
      if (Number.isFinite(fromMs) && ms < fromMs) return false;
      if (Number.isFinite(toMs) && ms > toMs) return false;
      return true;
    })
    .slice()
    .reverse();

  const total = filtered.length;
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const safePage = Math.max(1, Number(page) || 1);
  const offset = (safePage - 1) * safeLimit;
  const items = filtered.slice(offset, offset + safeLimit);

  return {
    items,
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(total / safeLimit))
  };
}

function exportClaimsCsv(filters = {}) {
  const { items } = listClaims({ ...filters, page: 1, limit: 5000 });
  const header = [
    'Claim ID',
    'Player ID',
    'Username',
    'Campaign ID',
    'Campaign Name',
    'Config Version',
    'Source',
    'Reward Name',
    'Reward Type',
    'Quantity',
    'Reward Reference',
    'Probability (%)',
    'Transaction Reference',
    'Duplicate Compensation',
    'Date Key',
    'Claimed At'
  ]
    .map(csvEscape)
    .join(',');

  const lines = items.map(cl =>
    [
      cl.id,
      cl.userId,
      cl.username,
      cl.campaignId,
      cl.campaignName,
      cl.configVersion,
      cl.source,
      cl.rewardName,
      cl.rewardType,
      cl.rewardQuantity,
      cl.rewardReference || '',
      cl.probabilityAtSelection ?? '',
      cl.transactionRef || '',
      cl.isDuplicateCompensation ? 'YES' : 'NO',
      cl.dateKey,
      cl.claimedAt
    ]
      .map(csvEscape)
      .join(',')
  );

  return [header, ...lines].join('\r\n');
}

module.exports = {
  hydrateFromPostgres,
  resetForTests,
  getGlobalSettings,
  updateGlobalSettings,
  listCampaigns,
  getCampaignById,
  createCampaign,
  updateCampaignDraft,
  publishCampaign,
  setCampaignManualStatus,
  duplicateCampaign,
  listCampaignVersions,
  resolveLiveCampaignState,
  getPlayerStatus,
  claimDailyRoulette,
  claimWeeklyStreakDay,
  openMysteryBox,
  getEconomyOverview,
  simulateCampaignMysteryBox,
  getAnalytics,
  listClaims,
  exportClaimsCsv
};
