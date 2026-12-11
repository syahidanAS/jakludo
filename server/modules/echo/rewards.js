// Hadiah harian dan mingguan (tanggal server WIB).
// Implementasi dipecah dari server/modules/echo/store.js; fasad ada di store.js.
'use strict';

const crypto = require('crypto');
const eco = require('../economy/store');
const leaderboard = require('../leaderboard');
const { getPrimaryCompanionOrThrow } = require('./companion');
const { addInventoryQty, grantShopUnlock } = require('./inventory');
const { assertEchoEnabled, getWalletSummary } = require('./player');
const { state, persistLocalFallback, execPg } = require('./state');
const { makeError, withUserLock, getWibDateKey, getWibWeekKey } = require('./util');

// ==========================================
// 6. DAILY & WEEKLY REWARDS (Server-Date Verified)
// ==========================================

function getRewards(userId, nowMs = Date.now()) {
  assertEchoEnabled();
  const dateKey = getWibDateKey(nowMs);
  const weekKey = getWibWeekKey(nowMs);
  const userClaims = state.rewardClaims.filter(c => c.userId === userId);
  const dailyClaimsCount = userClaims.filter(c => c.rewardScope === 'daily' && c.periodKey === weekKey).length;
  const claimedToday = userClaims.some(c => c.rewardScope === 'daily' && c.metadata?.dateKey === dateKey);

  const dailyList = Array.from(state.rewards.values())
    .filter(r => r.isActive && r.rewardScope === 'daily')
    .sort((a, b) => a.dayIndex - b.dayIndex);
  const weeklyList = Array.from(state.rewards.values())
    .filter(r => r.isActive && r.rewardScope === 'weekly')
    .sort((a, b) => a.dayIndex - b.dayIndex);

  const daily = dailyList.map((r, idx) => {
    const claimed = userClaims.some(c => c.rewardId === r.id && c.periodKey === weekKey);
    const eligible = !claimed && !claimedToday && idx === dailyClaimsCount;
    return { ...r, claimed, eligible, periodKey: weekKey };
  });

  const weekly = weeklyList.map(r => {
    const claimed = userClaims.some(c => c.rewardId === r.id && c.periodKey === weekKey);
    return { ...r, claimed, eligible: !claimed, periodKey: weekKey };
  });

  return {
    dateKey,
    weekKey,
    claimedToday,
    daily,
    weekly,
    history: userClaims.slice(-15).reverse()
  };
}

async function claimReward({ userId, rewardId, idempotencyKey = null, nowMs = Date.now() }) {
  assertEchoEnabled();

  return withUserLock(userId, async () => {
    getPrimaryCompanionOrThrow(userId);
    const cleanKey = idempotencyKey ? `erwc:${userId}:${String(idempotencyKey).slice(0, 90)}` : null;
    if (cleanKey && state.rewardClaimsByIdem.has(cleanKey)) {
      const prev = state.rewardClaimsByIdem.get(cleanKey);
      return {
        idempotentReplay: true,
        claim: prev,
        rewards: getRewards(userId, nowMs),
        wallet: getWalletSummary(userId)
      };
    }

    const reward = state.rewards.get(String(rewardId || '').trim());
    if (!reward || !reward.isActive) {
      throw makeError(404, 'Hadiah tidak ditemukan atau sudah dinonaktifkan.');
    }

    const status = getRewards(userId, nowMs);
    const list = reward.rewardScope === 'daily' ? status.daily : status.weekly;
    const entry = list.find(x => x.id === reward.id);
    if (!entry) throw makeError(404, 'Jadwal hadiah tidak ditemukan.');
    if (entry.claimed) throw makeError(409, 'Hadiah pada periode ini sudah diklaim.');
    if (!entry.eligible) {
      throw makeError(400, reward.rewardScope === 'daily' ? 'Hadiah harian untuk hari ini belum tersedia atau sudah diklaim.' : 'Hadiah belum memenuhi syarat klaim.');
    }

    const periodKey = status.weekKey;
    const qty = Math.max(1, Number(reward.quantity || 1));

    if (reward.rewardType === 'coins') {
      await leaderboard.adjustUserPoints(userId, qty);
    } else if (reward.rewardType === 'diamonds') {
      await eco.grantDiamondReward({
        userId,
        amount: qty,
        txType: 'ECHO_REWARD',
        referenceId: reward.id,
        idempotencyKey: cleanKey || `${reward.id}_${periodKey}`,
        description: `Hadiah ECHO: ${reward.title}`,
        metadata: { rewardId: reward.id, scope: reward.rewardScope, periodKey },
        nowMs
      });
    } else if (reward.rewardType === 'item' && reward.rewardRef) {
      await addInventoryQty(userId, reward.rewardRef, qty, nowMs);
    } else if (reward.rewardType === 'cosmetic' && reward.rewardRef) {
      await grantShopUnlock(userId, reward.rewardRef, 'echo_reward', nowMs);
    }

    const claim = {
      id: `erwc_${crypto.randomUUID()}`,
      userId,
      rewardId: reward.id,
      rewardScope: reward.rewardScope,
      periodKey,
      rewardsGranted: {
        rewardType: reward.rewardType,
        rewardRef: reward.rewardRef,
        quantity: qty,
        title: reward.title
      },
      metadata: { dateKey: status.dateKey },
      idempotencyKey: cleanKey,
      claimedAt: new Date(nowMs).toISOString()
    };

    state.rewardClaims.push(claim);
    if (cleanKey) state.rewardClaimsByIdem.set(cleanKey, claim);

    await execPg(
      `INSERT INTO echo_reward_claims (id, user_id, reward_id, reward_scope, period_key, rewards_granted, idempotency_key, claimed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [claim.id, userId, reward.id, reward.rewardScope, periodKey, JSON.stringify(claim.rewardsGranted), cleanKey, claim.claimedAt]
    );
    persistLocalFallback();

    return {
      idempotentReplay: false,
      claim,
      rewards: getRewards(userId, nowMs),
      wallet: getWalletSummary(userId)
    };
  });
}


module.exports = {
  getRewards,
  claimReward
};
