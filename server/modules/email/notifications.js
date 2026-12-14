'use strict';

// Penghubung event sosial (permintaan pertemanan & penerimaan pertemanan) ke antrean email.
// Kegagalan di sini tidak boleh memblokir operasi utama pertemanan di aplikasi.

const appConfig = require('../../core/config');
const crypto = require('crypto');
const usersApi = () => require('../users');
const emailQueue = require('./queue');
const templates = require('./templates');
const unsubscribe = require('./unsubscribe');

const EMAIL_VALID_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function notifyFriendRequest({
  requesterId,
  targetUserId,
  createdAt = null,
  dedupePermanent = false,
  source = 'realtime'
}) {
  try {
    const requester = usersApi().findUserById(requesterId);
    const target = usersApi().findUserById(targetUserId);
    if (!requester || !target || !target.email) {
      return { skipped: true, reason: !target?.email ? 'target_no_email' : 'user_not_found' };
    }
    const platformUrl = templates.publicBaseUrl();
    const logoUrl = templates.resolveLogoUrl({}, platformUrl);
    const ts = Number(createdAt);
    const dedupeKey = Number.isFinite(ts) && ts > 0
      ? `friend_request:${requester.id}:${target.id}:${ts}`
      : `friend_request:${requester.id}:${target.id}`;
    return emailQueue.enqueue({
      type: 'friend_request',
      toEmail: target.email,
      toUserId: target.id,
      toName: target.name || target.username || '',
      dedupeKey,
      dedupePermanent,
      payload: {
        requesterId: requester.id,
        requesterName: requester.name || requester.username || 'Pemain',
        requesterUsername: requester.username || '',
        recipientName: target.name || target.username || 'Pemain',
        recipientUsername: target.username || '',
        platformUrl,
        logoUrl,
        source
      }
    });
  } catch (err) {
    console.error('[EMAIL NOTIFY friend_request]', err.message);
    return { error: err.message };
  }
}

function notifyFriendAccepted({ accepterId, requesterId }) {
  try {
    const accepter = usersApi().findUserById(accepterId);
    const requester = usersApi().findUserById(requesterId);
    if (!accepter || !requester || !requester.email) {
      return { skipped: true, reason: !requester?.email ? 'requester_no_email' : 'user_not_found' };
    }
    const platformUrl = templates.publicBaseUrl();
    const logoUrl = templates.resolveLogoUrl({}, platformUrl);
    return emailQueue.enqueue({
      type: 'friend_accepted',
      toEmail: requester.email,
      toUserId: requester.id,
      toName: requester.name || requester.username || '',
      dedupeKey: `friend_accepted:${requester.id}:${accepter.id}`,
      payload: {
        accepterId: accepter.id,
        accepterName: accepter.name || accepter.username || 'Temanmu',
        accepterUsername: accepter.username || '',
        recipientName: requester.name || requester.username || 'Pemain',
        recipientUsername: requester.username || '',
        platformUrl,
        logoUrl
      }
    });
  } catch (err) {
    console.error('[EMAIL NOTIFY friend_accepted]', err.message);
    return { error: err.message };
  }
}

function formatCampaignPeriodId(campaign) {
  if (campaign?.recurringConfig?.periodLabel) {
    return campaign.recurringConfig.periodLabel;
  }
  const tz = campaign?.timezone || 'Asia/Jakarta';
  const fmtDate = iso => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString('id-ID', {
        timeZone: tz,
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      });
    } catch {
      return iso;
    }
  };
  const s = fmtDate(campaign?.startAt);
  const e = fmtDate(campaign?.endAt);
  if (s && e) return `${s} – ${e}`;
  return '2 Desember 2026 – 9 Desember 2026';
}

/**
 * Mengirimkan email blast kampanye Weekly Rewards secara bertahap (staggered) ke seluruh
 * pemain terdaftar yang memiliki email valid dan belum opt-out.
 * Mendukung dryRun (pratinjau & hitung penerima) dan testEmail (kirim 1 email uji ke alamat tertentu).
 */
async function enqueueWeeklyRewardsBlast({
  campaign = null,
  campaignId = 'camp_weekly_dec_2026',
  triggeredBy = 'admin',
  dryRun = false,
  testEmail = '',
  paceMs = null
} = {}) {
  const platformUrl = templates.publicBaseUrl();
  const logoUrl = templates.resolveLogoUrl({}, platformUrl);
  const resolvedCampaign = campaign || {
    id: campaignId,
    name: 'PlayGo Weekly Rewards · Edisi 2–9 Desember 2026',
    startAt: '2026-12-02T00:00:00+07:00',
    endAt: '2026-12-09T23:59:59+07:00',
    dailyResetTime: '00:00',
    timezone: 'Asia/Jakarta'
  };

  const cid = resolvedCampaign.id || campaignId;
  const periodText = formatCampaignPeriodId(resolvedCampaign);
  const dailyResetTime = `${resolvedCampaign.dailyResetTime || '00:00'} WIB`;
  const effectivePaceMs =
    paceMs !== null && paceMs !== undefined
      ? Math.max(0, Number(paceMs) || 0)
      : appConfig.runtime.isTest
      ? 0
      : 1500;

  const basePayload = {
    campaignId: cid,
    eventName: resolvedCampaign.name || 'PlayGo Weekly Rewards',
    periodText,
    dailyResetTime,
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
      const preview = templates.renderEmail('weekly_rewards_campaign', testPayload);
      return { dryRun: true, mode: 'test', recipientCount: 1, preview };
    }
    const res = emailQueue.enqueue({
      type: 'weekly_rewards_campaign',
      toEmail: cleanTestEmail,
      toName: 'Test Recipient',
      payload: testPayload,
      dedupeKey: `weekly_rewards_test:${cid}:${cleanTestEmail}:${Date.now()}`,
      delayMs: 0
    });
    return {
      dryRun: false,
      mode: 'test',
      totalUsers: 1,
      eligibleCount: 1,
      enqueued: res.enqueued ? 1 : 0,
      alreadyQueued: res.deduped ? 1 : 0,
      skippedInvalid: 0,
      skippedOptOut: 0,
      skippedDuplicateEmail: 0,
      ids: res.job ? [res.job.id] : [],
      triggeredBy
    };
  }

  const allUsers = typeof usersApi().listAllUsers === 'function' ? usersApi().listAllUsers() : [];
  const existingKeys = await emailQueue.loadExistingDedupeKeys('weekly_rewards_campaign');

  const seenEmails = new Set();
  const recipients = [];
  let skippedInvalid = 0;
  let skippedOptOut = 0;
  let skippedDuplicateEmail = 0;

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
    recipients.push({
      userId: u.id,
      email: rawEmail,
      name: u.name || u.username || 'Pemain PlayGo'
    });
  }

  if (dryRun) {
    const sample = recipients[0] || { email: 'pemain@playgo.devgate.my.id', name: 'Pemain PlayGo' };
    const preview = templates.renderEmail('weekly_rewards_campaign', {
      ...basePayload,
      recipientName: sample.name,
      unsubscribeUrl: unsubscribe.buildUnsubscribeUrl(sample.email, platformUrl)
    });
    return {
      dryRun: true,
      mode: 'blast',
      campaignId: cid,
      eventName: basePayload.eventName,
      periodText,
      totalUsers: allUsers.length,
      eligibleCount: recipients.length,
      skippedInvalid,
      skippedOptOut,
      skippedDuplicateEmail,
      preview
    };
  }

  let enqueued = 0;
  let alreadyQueued = 0;
  const ids = [];

  for (let i = 0; i < recipients.length; i++) {
    const rec = recipients[i];
    const dedupeKey = `weekly_rewards_blast:${cid}:${rec.email}`;
    if (existingKeys.has(dedupeKey)) {
      alreadyQueued++;
      continue;
    }

    const res = emailQueue.enqueue({
      type: 'weekly_rewards_campaign',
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
    campaignId: cid,
    eventName: basePayload.eventName,
    periodText,
    totalUsers: allUsers.length,
    eligibleCount: recipients.length,
    enqueued,
    alreadyQueued,
    skippedInvalid,
    skippedOptOut,
    skippedDuplicateEmail,
    ids,
    triggeredBy
  };
}

/**
 * Mengirim email transaksional verifikasi akun untuk pendaftar manual (password).
 */
function sendAccountVerificationEmail({ user, verificationToken, platformUrl = null, expiresHours = 24 } = {}) {
  try {
    if (!user || !user.email || !EMAIL_VALID_RE.test(String(user.email).trim())) {
      return { skipped: true, reason: 'invalid_email' };
    }
    if (!verificationToken) {
      return { skipped: true, reason: 'missing_token' };
    }
    const baseUrl = templates.publicBaseUrl(platformUrl);
    const logoUrl = templates.resolveLogoUrl({}, baseUrl);
    const verifyUrl = `${baseUrl}/?verify_email=${encodeURIComponent(verificationToken)}`;
    const tokenDigest = crypto.createHash('sha256').update(String(verificationToken)).digest('hex').slice(0, 12);

    return emailQueue.enqueue({
      type: 'email_verification',
      toEmail: String(user.email).trim().toLowerCase(),
      toUserId: user.id || null,
      toName: user.name || user.username || '',
      dedupeKey: `email_verification:${user.id || user.email}:${tokenDigest}`,
      dedupePermanent: false,
      delayMs: 0,
      payload: {
        recipientName: user.name || user.username || 'Pemain PlayGo',
        username: user.username || '',
        verifyUrl,
        expiresHours,
        platformUrl: baseUrl,
        logoUrl
      }
    });
  } catch (err) {
    console.error('[EMAIL NOTIFY email_verification]', err.message);
    return { error: err.message };
  }
}

/**
 * Mengantrekan email campaign pengenalan game baru ECHO: Your Little Friend ke seluruh user PlayGo.
 * Mendukung dryRun preview, pengiriman 1 email uji coba (testEmail), opt-out filtering, & deduplikasi permanen per campaignKey.
 */
async function enqueueEchoLaunchBlast({
  campaignKey = 'echo_launch_v1',
  customSubject = '',
  customIntro = '',
  triggeredBy = 'admin',
  dryRun = false,
  testEmail = '',
  paceMs = null
} = {}) {
  const platformUrl = templates.publicBaseUrl();
  const logoUrl = templates.resolveLogoUrl({}, platformUrl);
  const cleanKey =
    String(campaignKey || 'echo_launch_v1')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 60) || 'echo_launch_v1';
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
      const preview = templates.renderEmail('echo_launch_campaign', testPayload);
      return { dryRun: true, mode: 'test', campaignKey: cleanKey, recipientCount: 1, preview };
    }
    const res = emailQueue.enqueue({
      type: 'echo_launch_campaign',
      toEmail: cleanTestEmail,
      toName: 'Test Recipient',
      payload: testPayload,
      dedupeKey: `echo_launch_test:${cleanKey}:${cleanTestEmail}:${Date.now()}`,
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
      ids: res.job ? [res.job.id] : [],
      triggeredBy
    };
  }

  const allUsers = typeof usersApi().listAllUsers === 'function' ? usersApi().listAllUsers() : [];
  const existingKeys = await emailQueue.loadExistingDedupeKeys('echo_launch_campaign');

  const seenEmails = new Set();
  const recipients = [];
  let skippedInvalid = 0;
  let skippedOptOut = 0;
  let skippedDuplicateEmail = 0;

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
    recipients.push({
      userId: u.id,
      email: rawEmail,
      name: u.name || u.username || 'Pemain PlayGo'
    });
  }

  let alreadyQueued = 0;
  for (const rec of recipients) {
    if (existingKeys.has(`echo_launch_blast:${cleanKey}:${rec.email}`)) {
      alreadyQueued++;
    }
  }

  if (dryRun) {
    const sample = recipients[0] || { email: 'pemain@playgo.devgate.my.id', name: 'Pemain PlayGo' };
    const preview = templates.renderEmail('echo_launch_campaign', {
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
      preview
    };
  }

  let enqueued = 0;
  alreadyQueued = 0;
  const ids = [];

  for (const rec of recipients) {
    const dedupeKey = `echo_launch_blast:${cleanKey}:${rec.email}`;
    if (existingKeys.has(dedupeKey)) {
      alreadyQueued++;
      continue;
    }

    const res = emailQueue.enqueue({
      type: 'echo_launch_campaign',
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
    ids,
    triggeredBy
  };
}

module.exports = {
  notifyFriendRequest,
  notifyFriendAccepted,
  enqueueWeeklyRewardsBlast,
  enqueueEchoLaunchBlast,
  sendAccountVerificationEmail
};
