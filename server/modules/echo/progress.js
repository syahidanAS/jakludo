// Progres companion (XP, afeksi, milestone) dan log interaksi.
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const crypto = require('crypto');
const leaderboard = require('../leaderboard');
const { MOODS, AFFECTION_MILESTONES, xpRequiredForLevel, resolveMilestoneForAffection } = require('./defaults');
const { saveCompanionRow } = require('./companion');
const { unlockMemoryByTemplate } = require('./memory');
const { state, execPg } = require('./state');

async function applyProgressAndMilestones({ userId, comp, rawXp = 0, rawAffection = 0, nextMood = null, nowMs = Date.now() }) {
  const xpGain = Math.max(0, Math.round(rawXp * Number(state.settings.xpMultiplier || 1)));
  const affGain = Math.max(0, Math.round(rawAffection * Number(state.settings.affectionMultiplier || 1)));

  const prevLevel = Number(comp.level || 1);
  let level = prevLevel;
  let xp = Number(comp.xp || 0) + xpGain;
  let levelRewardsCoins = 0;

  while (xp >= xpRequiredForLevel(level)) {
    xp -= xpRequiredForLevel(level);
    level += 1;
    levelRewardsCoins += 25 + level * 10;
  }

  const affection = Number(comp.affection || 0) + affGain;
  const msInfo = resolveMilestoneForAffection(affection);

  comp.level = level;
  comp.xp = xp;
  comp.affection = affection;
  comp.milestoneKey = msInfo.current.key;
  if (nextMood && MOODS.includes(nextMood)) comp.mood = nextMood;
  comp.updatedAt = new Date(nowMs).toISOString();

  if (levelRewardsCoins > 0) {
    await leaderboard.adjustUserPoints(userId, levelRewardsCoins);
  }

  const unlockedMilestones = [];
  const unlockedMemories = [];

  for (const m of AFFECTION_MILESTONES) {
    if (affection >= m.minAffection && !state.relationships.has(`${comp.id}|${m.key}`)) {
      const rel = {
        id: `erel_${crypto.randomUUID()}`,
        userId,
        companionId: comp.id,
        milestoneKey: m.key,
        milestoneLabel: m.label,
        affectionAtUnlock: affection,
        unlockedAt: new Date(nowMs).toISOString()
      };
      state.relationships.set(`${comp.id}|${m.key}`, rel);
      await execPg(
        `INSERT INTO echo_companion_relationships
           (id, user_id, companion_id, milestone_key, milestone_label, affection_at_unlock, unlocked_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (companion_id, milestone_key) DO NOTHING`,
        [rel.id, userId, comp.id, m.key, m.label, affection, rel.unlockedAt]
      );
      if (m.rewardCoins > 0) {
        await leaderboard.adjustUserPoints(userId, m.rewardCoins);
      }
      if (m.memoryTemplateId) {
        const mem = await unlockMemoryByTemplate({
          userId,
          templateId: m.memoryTemplateId,
          companionId: comp.id,
          speciesId: comp.speciesId,
          metadata: { milestoneKey: m.key, milestoneLabel: m.label },
          nowMs
        });
        if (mem) unlockedMemories.push(mem);
      }
      unlockedMilestones.push(m);
    }
  }

  await saveCompanionRow(comp);
  return {
    xpGained: xpGain,
    affectionGained: affGain,
    leveledUp: level > prevLevel,
    newLevel: level,
    levelRewardsCoins,
    unlockedMilestones,
    unlockedMemories
  };
}

// ==========================================
// 2. DAILY INTERACTIONS & GIFTS
// ==========================================

async function recordInteractionLog({ userId, companionId, actionType, xpGained, affectionGained, coinsSpent = 0, metadata = {}, nowMs = Date.now() }) {
  const row = {
    id: `eint_${crypto.randomUUID()}`,
    userId,
    companionId,
    actionType,
    xpGained,
    affectionGained,
    coinsSpent,
    metadata,
    createdAt: new Date(nowMs).toISOString()
  };
  state.interactions.push(row);
  if (state.interactions.length > 1000) state.interactions.shift();
  await execPg(
    `INSERT INTO echo_interactions (id, user_id, companion_id, action_type, xp_gained, affection_gained, coins_spent, metadata, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [row.id, userId, companionId, actionType, xpGained, affectionGained, coinsSpent, JSON.stringify(metadata), row.createdAt]
  );
  return row;
}


module.exports = {
  applyProgressAndMilestones,
  recordInteractionLog
};
