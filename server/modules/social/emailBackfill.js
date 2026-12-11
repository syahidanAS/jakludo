// Backfill email untuk permintaan pertemanan yang masih pending (dipicu saat start dan oleh admin).
// Dipindah dari email/notifications.js supaya email tidak mengimpor social.
'use strict';

const emailQueue = require('../email/queue');
const { notifyFriendRequest } = require('../email/notifications');
const socialStore = require('./store');

// Antrekan notifikasi email untuk permintaan pertemanan berstatus 'pending' yang sudah ada (existing).
// Idempoten: memakai dedupe_key permanen (legacy & exact timestamp) agar tidak mengirim ulang dua kali
// saat server restart maupun ketika dipicu lagi oleh admin.
async function backfillPendingFriendRequests({ triggeredBy = 'startup' } = {}) {
  const pending = socialStore.listAllPendingFriendRequests();
  const existingKeys = await emailQueue.loadExistingDedupeKeys('friend_request');

  let enqueued = 0;
  let alreadyQueued = 0;
  let skippedNoEmail = 0;
  const ids = [];

  for (const item of pending) {
    const legacyKey = `friend_request:${item.requesterId}:${item.targetUserId}`;
    const exactKey = item.createdAt > 0
      ? `friend_request:${item.requesterId}:${item.targetUserId}:${item.createdAt}`
      : legacyKey;

    if (existingKeys.has(legacyKey) || existingKeys.has(exactKey)) {
      alreadyQueued++;
      continue;
    }

    const res = notifyFriendRequest({
      requesterId: item.requesterId,
      targetUserId: item.targetUserId,
      createdAt: item.createdAt,
      dedupePermanent: true,
      source: 'backfill'
    });

    if (res?.enqueued && res.job) {
      enqueued++;
      ids.push(res.job.id);
      existingKeys.add(exactKey);
    } else if (res?.deduped) {
      alreadyQueued++;
      existingKeys.add(exactKey);
    } else if (res?.skipped) {
      skippedNoEmail++;
    }
  }

  if (enqueued > 0) {
    console.log(`[EMAIL BACKFILL] ${enqueued} permintaan pertemanan lama masuk antrean email (pemicu: ${triggeredBy}).`);
  }

  return {
    totalPending: pending.length,
    enqueued,
    alreadyQueued,
    skippedNoEmail,
    ids
  };
}

module.exports = { backfillPendingFriendRequests };
