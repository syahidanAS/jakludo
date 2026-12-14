// Player, customization, dan saldo dompet echo.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const eco = require('../economy/store');
const leaderboard = require('../leaderboard');
const { state, execPg } = require('./state');
const { usersApi, makeError, getWibDateKey } = require('./util');

function assertEchoEnabled() {
  if (!state.settings.enabled) {
    throw makeError(503, 'Game ECHO sedang dalam pemeliharaan sementara oleh admin.');
  }
}

function getWalletSummary(userId) {
  const user = usersApi().findUserById(userId);
  return {
    coins: leaderboard.getUserPoints(userId),
    diamonds: eco.getDiamondBalanceSync(userId),
    user: user ? usersApi().sanitizeUser(user) : null
  };
}

function getOrCreatePlayerSync(userId, nowMs = Date.now()) {
  let player = state.players.get(userId);
  if (!player) {
    const nowIso = new Date(nowMs).toISOString();
    player = {
      userId,
      onboarded: false,
      primaryCompanionId: null,
      soundEnabled: true,
      animationsEnabled: true,
      lastActiveDate: getWibDateKey(nowMs),
      dailyStreak: 0,
      totalExplorations: 0,
      totalMemories: 0,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    state.players.set(userId, player);
  }
  return player;
}

function getOrCreateCustomizationSync(userId, nowMs = Date.now()) {
  let cu = state.customizations.get(userId);
  if (!cu) {
    cu = {
      userId,
      habitatId: 'cozy_garden',
      backgroundItemId: null,
      furnitureItemId: null,
      plantItemId: null,
      decorationItemId: null,
      lightingItemId: null,
      weatherItemId: null,
      memoryThemeId: null,
      memoryFrameId: null,
      updatedAt: new Date(nowMs).toISOString()
    };
    state.customizations.set(userId, cu);
  }
  return cu;
}

function getUserCompanions(userId) {
  return Array.from(state.companions.values())
    .filter(c => c.userId === userId)
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.discoveredAt.localeCompare(b.discoveredAt));
}

async function savePlayerRow(player) {
  state.players.set(player.userId, player);
  await execPg(
    `INSERT INTO echo_players
       (user_id, onboarded, primary_companion_id, sound_enabled, animations_enabled, last_active_date, daily_streak, total_explorations, total_memories, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (user_id) DO UPDATE SET
       onboarded = EXCLUDED.onboarded,
       primary_companion_id = EXCLUDED.primary_companion_id,
       sound_enabled = EXCLUDED.sound_enabled,
       animations_enabled = EXCLUDED.animations_enabled,
       last_active_date = EXCLUDED.last_active_date,
       daily_streak = EXCLUDED.daily_streak,
       total_explorations = EXCLUDED.total_explorations,
       total_memories = EXCLUDED.total_memories,
       updated_at = EXCLUDED.updated_at`,
    [
      player.userId,
      player.onboarded,
      player.primaryCompanionId,
      player.soundEnabled,
      player.animationsEnabled,
      player.lastActiveDate,
      player.dailyStreak,
      player.totalExplorations,
      player.totalMemories,
      player.createdAt,
      player.updatedAt
    ]
  );
}


module.exports = {
  assertEchoEnabled,
  getWalletSummary,
  getOrCreatePlayerSync,
  getOrCreateCustomizationSync,
  getUserCompanions,
  savePlayerRow
};
