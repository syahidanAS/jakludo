// Antrean email broadcast permintaan rating, kritik & saran PlayGo.
// Dipindah dari email/notifications.js supaya email tidak mengimpor feedback.
'use strict';

const appConfig = require('../../core/config');
const usersApi = () => require('../users');
const emailQueue = require('../email/queue');
const templates = require('../email/templates');
const unsubscribe = require('../email/unsubscribe');
const feedbackStore = require('./store');

const EMAIL_VALID_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Mengantrekan email broadcast permintaan rating, kritik & saran PlayGo ke seluruh user PlayGo.
 * Mendukung dryRun preview, testEmail, excludeSubmitted, opt-out filtering, dan deduplikasi per campaignKey.
 */
async function enqueueFeedbackRequestBlast({
  campaignKey = 'feedback_request_v1',
  customSubject = '',
  customIntro = '',
  triggeredBy = 'admin',
  dryRun = false,
  testEmail = '',
  excludeSubmitted = false,
  paceMs = null
} = {}) {
  const platformUrl = templates.publicBaseUrl();
  const logoUrl = templates.resolveLogoUrl({}, platformUrl);
  const cleanKey =
    String(campaignKey || 'feedback_request_v1')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 60) || 'feedback_request_v1';
  const effectivePaceMs =
    paceMs !== null && paceMs !== undefined
      ? Math.max(0, Number(paceMs) || 0)
      : appConfig.runtime.isTest
      ? 0
      : 1500;

  const basePayload = {
    campaignKey: cleanKey,
    ...(customSubject ? { subject: String(customSubject).trim().slice(0, 140) } : {}),
    ...(customIntro ? { introText: String(customIntro).trim().slice(0, 600) } : {}),
    platformUrl,
    logoUrl
  };

  const cleanTestEmail = String(testEmail || '').trim().toLowerCase();
  if (cleanTestEmail) {
    if (!EMAIL_VALID_RE.test(cleanTestEmail)) {
      const err = new Error('Alamat email uji tidak valid.');
      err.status = 400;
      throw err;
    }
    const unsubUrl = unsubscribe.buildUnsubscribeUrl(cleanTestEmail, platformUrl);
    const testPayload = { ...basePayload, recipientName: 'Admin PlayGo (Uji Coba)', unsubscribeUrl: unsubUrl };
    if (dryRun) {
      const preview = templates.renderEmail('feedback_request_campaign', testPayload);
      return { dryRun: true, mode: 'test', campaignKey: cleanKey, recipientCount: 1, preview };
    }
    const res = emailQueue.enqueue({
      type: 'feedback_request_campaign',
      toEmail: cleanTestEmail,
      toName: 'Test Recipient',
      payload: testPayload,
      dedupeKey: `feedback_request_test:${cleanKey}:${cleanTestEmail}:${Date.now()}`,
      delayMs: 0
    });
    return {
      dryRun: false,
      mode: 'test',
      campaignKey: cleanKey,
      totalUsers: 1,
      eligibleCount: 1,
      enqueued: res.enqueued ? 1 : 0,
      alreadyQueued: res.deduped ? 1 : 0,
      skippedInvalid: 0,
      skippedOptOut: 0,
      skippedDuplicateEmail: 0,
      skippedAlreadySubmitted: 0,
      ids: res.job ? [res.job.id] : [],
      triggeredBy
    };
  }

  const allUsers = typeof usersApi().listAllUsers === 'function' ? usersApi().listAllUsers() : [];
  const existingKeys = await emailQueue.loadExistingDedupeKeys('feedback_request_campaign');

  const seenEmails = new Set();
  const recipients = [];
  let skippedInvalid = 0;
  let skippedOptOut = 0;
  let skippedDuplicateEmail = 0;
  let skippedAlreadySubmitted = 0;

  for (const u of allUsers) {
    if (!u || u.authType === 'bot' || String(u.id || '').startsWith('bot_')) continue;
    const rawEmail = String(u.email || '').trim().toLowerCase();
    if (!EMAIL_VALID_RE.test(rawEmail)) {
      skippedInvalid++;
      continue;
    }
    if (seenEmails.has(rawEmail)) {
      skippedDuplicateEmail++;
      continue;
    }
    seenEmails.add(rawEmail);
    if (unsubscribe.isOptedOut(rawEmail)) {
      skippedOptOut++;
      continue;
    }
    if (excludeSubmitted) {
      const submitted = await feedbackStore.hasUserSubmitted(u.id);
      if (submitted) {
        skippedAlreadySubmitted++;
        continue;
      }
    }
    recipients.push({
      userId: u.id,
      email: rawEmail,
      name: u.name || u.username || 'Pemain PlayGo'
    });
  }

  let alreadyQueued = 0;
  for (const rec of recipients) {
    if (existingKeys.has(`feedback_request_blast:${cleanKey}:${rec.email}`)) {
      alreadyQueued++;
    }
  }

  if (dryRun) {
    const sample = recipients[0] || { email: 'pemain@playgo.devgate.my.id', name: 'Pemain PlayGo' };
    const preview = templates.renderEmail('feedback_request_campaign', {
      ...basePayload,
      recipientName: sample.name,
      unsubscribeUrl: unsubscribe.buildUnsubscribeUrl(sample.email, platformUrl)
    });
    return {
      dryRun: true,
      mode: 'blast',
      campaignKey: cleanKey,
      totalUsers: allUsers.length,
      eligibleCount: recipients.length,
      pendingToSend: Math.max(0, recipients.length - alreadyQueued),
      alreadyQueued,
      skippedInvalid,
      skippedOptOut,
      skippedDuplicateEmail,
      skippedAlreadySubmitted,
      preview
    };
  }

  let enqueued = 0;
  alreadyQueued = 0;
  const ids = [];

  for (const rec of recipients) {
    const dedupeKey = `feedback_request_blast:${cleanKey}:${rec.email}`;
    if (existingKeys.has(dedupeKey)) {
      alreadyQueued++;
      continue;
    }

    const res = emailQueue.enqueue({
      type: 'feedback_request_campaign',
      toEmail: rec.email,
      toUserId: rec.userId,
      toName: rec.name,
      dedupeKey,
      dedupePermanent: true,
      delayMs: enqueued * effectivePaceMs,
      payload: {
        ...basePayload,
        recipientName: rec.name,
        unsubscribeUrl: unsubscribe.buildUnsubscribeUrl(rec.email, platformUrl)
      }
    });

    if (res?.enqueued && res.job) {
      enqueued++;
      ids.push(res.job.id);
      existingKeys.add(dedupeKey);
    } else if (res?.deduped) {
      alreadyQueued++;
      existingKeys.add(dedupeKey);
    }
  }

  return {
    dryRun: false,
    mode: 'blast',
    campaignKey: cleanKey,
    totalUsers: allUsers.length,
    eligibleCount: recipients.length,
    enqueued,
    alreadyQueued,
    skippedInvalid,
    skippedOptOut,
    skippedDuplicateEmail,
    skippedAlreadySubmitted,
    ids,
    triggeredBy
  };
}

module.exports = { enqueueFeedbackRequestBlast };
