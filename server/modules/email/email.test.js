'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playgo-email-test-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.EMAIL_DRIVER = 'memory';
process.env.EMAIL_QUEUE_POLL_MS = '40';
process.env.EMAIL_QUEUE_BASE_BACKOFF_MS = '25';

const bootstrap = require('../../bootstrap/state');
const appConfig = require('../../core/config');
bootstrap.initLocal();
const authApi = () => require('../auth');
const templates = require('./templates');
const transport = require('./transport');
const emailQueue = require('./queue');
const emailNotifications = require('./notifications');
const { backfillPendingFriendRequests } = require('../social/emailBackfill');
const { enqueueFeedbackRequestBlast } = require('../feedback/blast');
const emailUnsubscribe = require('./unsubscribe');
const wrSeeder = require('../weeklyRewards/seeder');
const feedbackStore = require('../feedback/store');

test.after(() => {
  emailQueue.resetForTests();
  emailUnsubscribe.resetForTests();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('template friend_request dan friend_accepted merender logo PlayGo, tombol redirect platform, dan escaping XSS aman', () => {
  const reqTpl = templates.renderEmail('friend_request', {
    requesterName: '<script>alert(1)</script>',
    requesterUsername: 'hacker"x',
    recipientName: 'Budi & Ani'
  });
  assert.ok(reqTpl.subject.includes('ingin berteman'));
  assert.ok(!reqTpl.html.includes('<script>'));
  assert.ok(reqTpl.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(reqTpl.html.includes('Budi &amp; Ani'));
  assert.ok(reqTpl.html.includes('https://playgo.devgate.my.id/playgo-logo.jpg'));
  assert.ok(reqTpl.html.includes('href="https://playgo.devgate.my.id"'));
  assert.ok(reqTpl.html.includes('Buka PlayGo &amp; Lihat Permintaan'));
  assert.ok(reqTpl.text.includes('<script>alert(1)</script>'));
  assert.ok(reqTpl.text.includes('https://playgo.devgate.my.id'));

  const accTpl = templates.renderEmail('friend_accepted', {
    accepterName: 'Sari',
    accepterUsername: 'sari_ok',
    recipientName: 'Andi'
  });
  assert.ok(accTpl.subject.includes('menerima permintaan pertemananmu'));
  assert.ok(accTpl.html.includes('sari_ok'));
  assert.ok(accTpl.html.includes('https://playgo.devgate.my.id/playgo-logo.jpg'));
  assert.ok(accTpl.html.includes('href="https://playgo.devgate.my.id"'));
  assert.ok(accTpl.html.includes('Main Bareng di PlayGo'));
  assert.ok(accTpl.text.includes('Andi'));
  assert.ok(accTpl.text.includes('https://playgo.devgate.my.id'));
});

test('enqueue, dedupe, pengiriman memory driver, dan retry exponential backoff saat gagal sementara', async () => {
  emailQueue.resetForTests();

  // Skipped jika email invalid / kosong
  const skipped = emailQueue.enqueue({
    type: 'friend_request',
    toEmail: 'bukan-email',
    payload: { requesterName: 'A', requesterUsername: 'a', recipientName: 'B' }
  });
  assert.equal(skipped.skipped, true);

  let failCount = 0;
  transport.setMemoryBehavior(() => {
    failCount++;
    if (failCount <= 2) {
      throw new Error('Koneksi SMTP putus sementara');
    }
  });

  const first = emailQueue.enqueue({
    type: 'friend_request',
    toEmail: 'budi@playgo.test',
    toUserId: 'u_budi',
    toName: 'Budi',
    dedupeKey: 'fr:u_ali:u_budi',
    maxAttempts: 4,
    payload: {
      requesterName: 'Ali',
      requesterUsername: 'ali',
      recipientName: 'Budi'
    }
  });
  assert.equal(first.enqueued, true);

  // Dedupe ketika status masih pending
  const dup = emailQueue.enqueue({
    type: 'friend_request',
    toEmail: 'budi@playgo.test',
    dedupeKey: 'fr:u_ali:u_budi',
    payload: { requesterName: 'Ali', requesterUsername: 'ali', recipientName: 'Budi' }
  });
  assert.equal(dup.deduped, true);
  assert.equal(dup.job.id, first.job.id);

  emailQueue.startWorker();
  const idle = await emailQueue.waitUntilIdle(2500);
  assert.equal(idle, true);

  const detail = emailQueue.getJob(first.job.id);
  assert.equal(detail.status, 'sent');
  assert.equal(detail.attempts, 3);
  assert.equal(detail.lastError, null);
  assert.equal(transport.memoryOutbox.length, 1);
  assert.equal(transport.memoryOutbox[0].to, 'budi@playgo.test');
});

test('error permanen masuk failed, lalu admin resendJob manual mengirim ulang setelah transport pulih', async () => {
  emailQueue.resetForTests();

  transport.setMemoryBehavior(() => {
    const err = new Error('550 Mailbox unavailable');
    err.permanent = true;
    throw err;
  });

  const enq = emailQueue.enqueue({
    type: 'friend_accepted',
    toEmail: 'ali@playgo.test',
    toUserId: 'u_ali',
    toName: 'Ali',
    maxAttempts: 5,
    payload: {
      accepterName: 'Budi',
      accepterUsername: 'budi',
      recipientName: 'Ali'
    }
  });
  assert.equal(enq.enqueued, true);

  emailQueue.startWorker();
  await emailQueue.waitUntilIdle(1500);

  const failedJob = emailQueue.getJob(enq.job.id);
  assert.equal(failedJob.status, 'failed');
  assert.equal(failedJob.attempts, 1, 'error permanen langsung berhenti tanpa retry');
  assert.ok(failedJob.lastError.includes('550 Mailbox unavailable'));

  // Pulihkan transport, lalu admin kirim ulang manual
  transport.setMemoryBehavior(null);
  const resendRes = await emailQueue.resendJob(enq.job.id, { adminUsername: 'superadmin', immediate: true });
  assert.equal(resendRes.ok, true);
  assert.equal(resendRes.sent, true);
  assert.equal(resendRes.job.status, 'sent');
  assert.equal(resendRes.job.attempts, 1);
  assert.ok(resendRes.job.history.some(h => h.event === 'manual_resend' && h.by === 'superadmin'));
  assert.equal(transport.memoryOutbox.length, 1);
  assert.equal(transport.memoryOutbox[0].to, 'ali@playgo.test');
});

test('resendAllFailed, cancelJob, deleteJob, dan kontrol pause/resume worker', async () => {
  emailQueue.resetForTests();
  emailQueue.pauseWorker();
  emailQueue.startWorker();

  transport.setMemoryBehavior(() => {
    const err = new Error('554 Rejected');
    err.permanent = true;
    throw err;
  });

  const a = emailQueue.enqueue({
    type: 'friend_request',
    toEmail: 'satu@playgo.test',
    payload: { requesterName: 'X', requesterUsername: 'x', recipientName: 'Satu' }
  });
  const b = emailQueue.enqueue({
    type: 'friend_request',
    toEmail: 'dua@playgo.test',
    payload: { requesterName: 'Y', requesterUsername: 'y', recipientName: 'Dua' }
  });

  // Karena worker paused, antrean masih pending
  await new Promise(r => setTimeout(r, 80));
  assert.equal(emailQueue.getJob(a.job.id).status, 'pending');

  // Cancel salah satu job pending
  const cancelled = emailQueue.cancelJob(b.job.id, { adminUsername: 'admin1', reason: 'Salah tujuan' });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.job.status, 'cancelled');

  // Proses manual job A -> gagal permanen
  await emailQueue.processDue();
  assert.equal(emailQueue.getJob(a.job.id).status, 'failed');

  // Pulihkan transport dan resendAllFailed + resume worker
  transport.setMemoryBehavior(null);
  const bulk = emailQueue.resendAllFailed({ adminUsername: 'admin1' });
  assert.equal(bulk.count, 1);
  assert.deepEqual(bulk.ids, [a.job.id]);

  emailQueue.resumeWorker();
  await emailQueue.waitUntilIdle(1500);
  assert.equal(emailQueue.getJob(a.job.id).status, 'sent');

  // Hapus job B yang dibatalkan
  const del = emailQueue.deleteJob(b.job.id);
  assert.equal(del.ok, true);
  assert.equal(emailQueue.getJob(b.job.id), null);
});

test('notifyFriendRequest dan notifyFriendAccepted membaca data user di db dan aman saat tanpa email', async () => {
  emailQueue.resetForTests();

  const uReq = await authApi().registerUser({
    username: 'req_mail_1',
    email: 'req1@playgo.test',
    password: 'Password#123',
    name: 'Requester One'
  });
  const uTgt = await authApi().registerUser({
    username: 'tgt_mail_1',
    email: 'tgt1@playgo.test',
    password: 'Password#123',
    name: 'Target One'
  });

  const fr = emailNotifications.notifyFriendRequest({
    requesterId: uReq.user.id,
    targetUserId: uTgt.user.id
  });
  assert.equal(fr.enqueued, true);
  assert.equal(fr.job.toEmail, 'tgt1@playgo.test');
  assert.equal(fr.job.type, 'friend_request');
  assert.equal(fr.job.payload.platformUrl, 'https://playgo.devgate.my.id');
  assert.equal(fr.job.payload.logoUrl, 'https://playgo.devgate.my.id/playgo-logo.jpg');

  const fa = emailNotifications.notifyFriendAccepted({
    accepterId: uTgt.user.id,
    requesterId: uReq.user.id
  });
  assert.equal(fa.enqueued, true);
  assert.equal(fa.job.toEmail, 'req1@playgo.test');
  assert.equal(fa.job.type, 'friend_accepted');
  assert.equal(fa.job.payload.platformUrl, 'https://playgo.devgate.my.id');
  assert.equal(fa.job.payload.logoUrl, 'https://playgo.devgate.my.id/playgo-logo.jpg');

  // Jika user tujuan tidak punya email (mis. akun bot/lama), harus skip tanpa error
  const skip = emailNotifications.notifyFriendRequest({
    requesterId: uReq.user.id,
    targetUserId: 'bot_quiz_budi'
  });
  assert.equal(skip.skipped, true);
});

test('backfillPendingFriendRequests mengantrekan request lama yang pending saja & idempoten tanpa spam ulang', async () => {
  const socialStore = require('../social/store');
  emailQueue.resetForTests();

  const uA = await authApi().registerUser({
    username: 'bf_sender',
    email: 'bf_sender@playgo.test',
    password: 'Password#123',
    name: 'Backfill Sender'
  });
  const uB = await authApi().registerUser({
    username: 'bf_target_pending',
    email: 'bf_target@playgo.test',
    password: 'Password#123',
    name: 'Backfill Target'
  });
  const uC = await authApi().registerUser({
    username: 'bf_accepted_user',
    email: 'bf_accepted@playgo.test',
    password: 'Password#123',
    name: 'Backfill Accepted'
  });

  // Buat dua request pertemanan sebelum sistem email berjalan (simulasi existing friendships sebelum fitur ada)
  socialStore.requestFriend(uA.user.id, uB.user.username);
  socialStore.requestFriend(uA.user.id, uC.user.username);
  socialStore.acceptFriend(uC.user.id, uA.user.id);

  // Bersihkan seluruh antrean & outbox seolah fitur antrean email baru diaktifkan belakangan
  emailQueue.resetForTests();

  // Panggil backfill -> hanya uA -> uB (status pending) yang masuk antrean; uA -> uC (accepted) diabaikan
  const res1 = await backfillPendingFriendRequests({ triggeredBy: 'test_startup' });
  assert.equal(res1.enqueued, 1);
  assert.equal(res1.totalPending >= 1, true);

  emailQueue.startWorker();
  await emailQueue.waitUntilIdle(1500);
  assert.equal(transport.memoryOutbox.length, 1);
  assert.equal(transport.memoryOutbox[0].to, 'bf_target@playgo.test');

  // Restart / panggil backfill lagi -> idempoten, tidak boleh kirim ulang walaupun > 60 detik atau job failed/cancelled
  const res2 = await backfillPendingFriendRequests({ triggeredBy: 'test_restart' });
  assert.equal(res2.enqueued, 0);
  assert.ok(res2.alreadyQueued >= 1);
  assert.equal(transport.memoryOutbox.length, 1);

  // Bila job tersebut sempat gagal lalu dipanggil backfill lagi, tetap tidak menggandakan job (pakai manual resend di CMS)
  socialStore.acceptFriend(uB.user.id, uA.user.id);
  const uD = await authApi().registerUser({
    username: 'bf_failed_target',
    email: 'bf_failed@playgo.test',
    password: 'Password#123',
    name: 'Backfill Failed Target'
  });
  socialStore.requestFriend(uA.user.id, uD.user.username);
  emailQueue.resetForTests();
  transport.setMemoryBehavior(() => {
    const err = new Error('550 Hard bounce');
    err.permanent = true;
    throw err;
  });
  const resFailed = await backfillPendingFriendRequests({ triggeredBy: 'test_failed_1' });
  assert.equal(resFailed.enqueued, 1);
  emailQueue.startWorker();
  await emailQueue.waitUntilIdle(1500);
  assert.equal(emailQueue.getJob(resFailed.ids[0]).status, 'failed');

  transport.setMemoryBehavior(null);
  const resAfterFail = await backfillPendingFriendRequests({ triggeredBy: 'test_failed_2' });
  assert.equal(resAfterFail.enqueued, 0, 'request yang job-nya failed tidak boleh diduplikasi backfill');
});

test('transport menormalkan header anti-spam & resendJob me-refresh template terbaru', async () => {
  emailQueue.resetForTests();
  const prevFrom = process.env.EMAIL_FROM;
  const prevSmtpUser = process.env.SMTP_USER;
  const prevReplyTo = process.env.EMAIL_REPLY_TO;
  process.env.EMAIL_FROM = 'noreply@devgate.my.id';
  process.env.SMTP_USER = 'noreply@devgate.my.id';
  delete process.env.EMAIL_REPLY_TO;
  appConfig.reload();

  try {
    transport.setMemoryBehavior(() => {
      const err = new Error('550 Temporary block');
      err.permanent = true;
      throw err;
    });

    const enq = emailQueue.enqueue({
      type: 'friend_request',
      toEmail: 'uji@playgo.test',
      payload: {
        requesterName: 'Andi',
        requesterUsername: 'andi_ok',
        recipientName: 'Budi'
      }
    });
    assert.equal(enq.enqueued, true);

    emailQueue.startWorker();
    await emailQueue.waitUntilIdle(1500);
    assert.equal(emailQueue.getJob(enq.job.id).status, 'failed');

    // Simulasikan konten job lama tanpa logo sebelum resend manual
    transport.setMemoryBehavior(null);
    const resendRes = await emailQueue.resendJob(enq.job.id, { adminUsername: 'idan', immediate: true });
    assert.equal(resendRes.ok, true);
    assert.equal(resendRes.sent, true);
    assert.equal(resendRes.job.payload.logoUrl, 'https://playgo.devgate.my.id/playgo-logo.jpg');
    assert.equal(resendRes.job.payload.platformUrl, 'https://playgo.devgate.my.id');
    assert.ok(resendRes.job.html.includes('https://playgo.devgate.my.id/playgo-logo.jpg'));

    const sentMail = transport.memoryOutbox[transport.memoryOutbox.length - 1];
    assert.equal(sentMail.from, '"PlayGo" <noreply@devgate.my.id>');
    assert.equal(sentMail.replyTo, '"PlayGo" <noreply@devgate.my.id>');
    assert.ok(sentMail.messageId.endsWith('@devgate.my.id>'));
    assert.equal(sentMail.envelope.from, 'noreply@devgate.my.id');
    assert.equal(sentMail.envelope.to, 'uji@playgo.test');
    assert.equal(sentMail.headers['Auto-Submitted'], 'auto-generated');
    assert.equal(sentMail.headers['X-Auto-Response-Suppress'], 'OOF, AutoReply');
    assert.equal(sentMail.headers['X-Entity-Ref-ID'], enq.job.id);
  } finally {
    if (prevFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevFrom;
    if (prevSmtpUser === undefined) delete process.env.SMTP_USER;
    else process.env.SMTP_USER = prevSmtpUser;
    if (prevReplyTo === undefined) delete process.env.EMAIL_REPLY_TO;
    else process.env.EMAIL_REPLY_TO = prevReplyTo;
    appConfig.reload();
  }
});

test('template weekly_rewards_campaign merender body editorial bebas XSS & mendukung unsubscribe link', () => {
  const unsubUrl = emailUnsubscribe.buildUnsubscribeUrl('pemain@playgo.test', 'https://playgo.devgate.my.id');
  const rendered = templates.renderEmail('weekly_rewards_campaign', {
    recipientName: '<script>alert(1)</script> & Tim',
    eventName: 'Weekly Rewards PlayGo',
    eventDescription: 'Putar Daily Roulette & kumpulkan streak selama periode Desember.',
    periodText: '2 – 9 Desember 2026 (WIB)',
    unsubscribeUrl: unsubUrl
  });

  assert.ok(rendered.subject.includes('Weekly Rewards'));
  assert.ok(!rendered.html.includes('<script>'));
  assert.ok(rendered.html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Tim'));
  assert.ok(rendered.html.includes('https://playgo.devgate.my.id/playgo-logo.jpg'));
  assert.ok(rendered.html.includes('01 /'));
  assert.ok(rendered.html.includes('02 /'));
  assert.ok(rendered.html.includes('03 /'));
  assert.ok(rendered.html.includes(unsubUrl.replace(/&/g, '&amp;')));
  assert.ok(rendered.text.includes('2 – 9 Desember 2026 (WIB)'));
  assert.ok(rendered.text.includes(unsubUrl));
});

test('email unsubscribe memvalidasi HMAC token & menyimpan status opt-out', async () => {
  emailUnsubscribe.resetForTests();
  const targetEmail = 'BlastOptOut@PlayGo.Test';
  const unsubUrl = emailUnsubscribe.buildUnsubscribeUrl(targetEmail, 'https://playgo.devgate.my.id');
  const parsed = new URL(unsubUrl);
  const emailParam = parsed.searchParams.get('email');
  const sigParam = parsed.searchParams.get('sig');

  assert.equal(emailParam, 'blastoptout@playgo.test');
  assert.equal(emailUnsubscribe.verifyUnsubscribeSignature(emailParam, sigParam), true);
  assert.equal(emailUnsubscribe.verifyUnsubscribeSignature(emailParam, `${sigParam}tampered`), false);
  assert.equal(emailUnsubscribe.isOptedOut(targetEmail), false);

  await emailUnsubscribe.recordOptOut(targetEmail, 'unit_test');
  assert.equal(emailUnsubscribe.isOptedOut('blastoptout@playgo.test'), true);
});

test('enqueueWeeklyRewardsBlast melakukan filter opt-out/duplikat, header RFC 8058, staggered pacing, dan idempotensi kampanye', async () => {
  emailQueue.resetForTests();
  emailUnsubscribe.resetForTests();

  await authApi().registerUser({
    username: 'blast_p1',
    email: 'blast_p1@playgo.test',
    password: 'Password#123',
    name: 'Blast Player One'
  });
  await authApi().registerUser({
    username: 'blast_p2',
    email: 'blast_p2@playgo.test',
    password: 'Password#123',
    name: 'Blast Player Two'
  });
  await authApi().registerUser({
    username: 'blast_opted_out',
    email: 'blast_opted_out@playgo.test',
    password: 'Password#123',
    name: 'Blast Opt Out'
  });
  await emailUnsubscribe.recordOptOut('blast_opted_out@playgo.test', 'user_click');

  const seeded = await wrSeeder.seedWeeklyRewardsDec2026Campaign({
    adminUser: { username: 'test_admin' },
    deactivateDefault: true
  });
  assert.equal(seeded.campaign.id, wrSeeder.DEC_2026_CAMPAIGN_ID);

  // 1. Dry-run preview
  const preview = await emailNotifications.enqueueWeeklyRewardsBlast({
    campaign: seeded.campaign,
    dryRun: true
  });
  assert.equal(preview.dryRun, true);
  assert.ok(preview.eligibleCount >= 2);
  assert.ok(preview.skippedOptOut >= 1);
  assert.ok(preview.preview.html.includes('Weekly Rewards'));
  assert.ok(preview.preview.text.includes('Berhenti menerima email informasi event'));

  // 2. Single test email + header RFC 8058 One-Click Unsubscribe
  const testSend = await emailNotifications.enqueueWeeklyRewardsBlast({
    campaign: seeded.campaign,
    triggeredBy: 'test:admin',
    dryRun: false,
    testEmail: 'qa_blast@playgo.test'
  });
  assert.equal(testSend.mode, 'test');
  assert.equal(testSend.enqueued, 1);

  emailQueue.startWorker();
  await emailQueue.waitUntilIdle(1500);

  const testMail = transport.memoryOutbox.find(m => m.to === 'qa_blast@playgo.test');
  assert.ok(testMail);
  assert.equal(testMail.headers['Auto-Submitted'], 'no');
  assert.equal(testMail.headers.Precedence, 'bulk');
  assert.ok(String(testMail.headers['List-Unsubscribe'] || '').includes('/api/email/unsubscribe'));
  assert.equal(testMail.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');

  // 3. Full blast dengan pacing cepat untuk test + dedupe kampanye pada pemanggilan kedua
  const blast1 = await emailNotifications.enqueueWeeklyRewardsBlast({
    campaign: seeded.campaign,
    triggeredBy: 'test:blast1',
    dryRun: false,
    paceMs: 15
  });
  assert.ok(blast1.enqueued >= 2);
  assert.ok(blast1.skippedOptOut >= 1);

  const blast2 = await emailNotifications.enqueueWeeklyRewardsBlast({
    campaign: seeded.campaign,
    triggeredBy: 'test:blast2',
    dryRun: false,
    paceMs: 15
  });
  assert.equal(blast2.enqueued, 0, 'Pemain yang sudah masuk antrean kampanye tidak boleh dikirimi dua kali');
  assert.ok(blast2.alreadyQueued >= blast1.enqueued);

  await emailQueue.waitUntilIdle(2000);
  const sentTargets = new Set(transport.memoryOutbox.map(m => m.to));
  assert.equal(sentTargets.has('blast_p1@playgo.test'), true);
  assert.equal(sentTargets.has('blast_p2@playgo.test'), true);
  assert.equal(sentTargets.has('blast_opted_out@playgo.test'), false);
});

test('template email_verification & sendAccountVerificationEmail mengirim email transaksional tanpa header bulk/unsubscribe', async () => {
  emailQueue.resetForTests();
  const rawToken = 'a'.repeat(64);
  const rendered = templates.renderEmail('email_verification', {
    recipientName: '<Budi> & Teman',
    username: 'budi_1',
    verifyUrl: `https://playgo.devgate.my.id/?verify_email=${rawToken}`,
    expiresHours: 24
  });

  assert.equal(rendered.subject, 'Verifikasi akun PlayGo kamu');
  assert.ok(!rendered.html.includes('<Budi>'));
  assert.ok(rendered.html.includes('&lt;Budi&gt; &amp; Teman'));
  assert.ok(rendered.html.includes('https://playgo.devgate.my.id/playgo-logo.jpg'));
  assert.ok(rendered.html.includes(`verify_email=${rawToken}`));
  assert.ok(rendered.html.includes('Verifikasi Email &amp; Masuk PlayGo'));
  assert.ok(rendered.text.includes(`https://playgo.devgate.my.id/?verify_email=${rawToken}`));

  const enq = emailNotifications.sendAccountVerificationEmail({
    user: { id: 'u_ver_test', username: 'budi_1', name: 'Budi', email: 'budi@playgo.test' },
    verificationToken: rawToken,
    platformUrl: 'https://playgo.devgate.my.id'
  });
  assert.equal(enq.enqueued, true);

  emailQueue.startWorker();
  await emailQueue.waitUntilIdle(1500);

  const mail = transport.memoryOutbox.find(m => m.to === 'budi@playgo.test');
  assert.ok(mail);
  assert.equal(mail.subject, 'Verifikasi akun PlayGo kamu');
  assert.equal(mail.headers['Auto-Submitted'], 'auto-generated');
  assert.equal(mail.headers.Precedence, undefined);
  assert.equal(mail.headers['List-Unsubscribe'], undefined);
});

test('template feedback_request_campaign dan enqueueFeedbackRequestBlast mendukung Primary Inbox, excludeSubmitted & dedupe', async () => {
  emailQueue.resetForTests();
  emailUnsubscribe.resetForTests();
  feedbackStore.resetLocalCacheForTest();

  const rendered = templates.renderEmail('feedback_request_campaign', {
    recipientName: 'Siti <PlayGo>',
    subject: 'Yuk beri rating PlayGo!',
    introText: 'Pendapatmu bantu kami berkembang.'
  });
  assert.equal(rendered.subject, 'Yuk beri rating PlayGo!');
  assert.ok(!rendered.html.includes('<PlayGo>'));
  assert.ok(rendered.html.includes('Siti &lt;PlayGo&gt;'));
  assert.ok(rendered.html.includes('https://playgo.devgate.my.id/?feedback=1'));
  assert.ok(rendered.text.includes('https://playgo.devgate.my.id/?feedback=1'));

  const regAlready = await authApi().registerUser({
    username: 'fb_done',
    email: 'fb_done@playgo.test',
    password: 'Password#123',
    name: 'Sudah Isi'
  });
  const uAlready = regAlready.user;
  const regFresh = await authApi().registerUser({
    username: 'fb_fresh',
    email: 'fb_fresh@playgo.test',
    password: 'Password#123',
    name: 'Belum Isi'
  });
  const uFresh = regFresh.user;
  await feedbackStore.createFeedback({
    userId: uAlready.id,
    playerName: uAlready.name,
    playerEmail: uAlready.email,
    isGuest: false,
    rating: 5,
    comment: 'Sudah pernah isi'
  });

  // 1. Dry run blast dengan excludeSubmitted
  const dry = await enqueueFeedbackRequestBlast({
    campaignKey: 'fb_v1',
    excludeSubmitted: true,
    dryRun: true
  });
  assert.equal(dry.dryRun, true);
  assert.ok(dry.skippedAlreadySubmitted >= 1);
  assert.ok(dry.preview.html.includes('?feedback=1'));

  // 2. Test email tidak membawa Precedence: bulk maupun List-Unsubscribe agar masuk Primary Inbox
  const testSend = await enqueueFeedbackRequestBlast({
    campaignKey: 'fb_v1',
    testEmail: 'qa_fb@playgo.test',
    dryRun: false
  });
  assert.equal(testSend.enqueued, 1);

  emailQueue.startWorker();
  await emailQueue.waitUntilIdle(1500);
  const qaMail = transport.memoryOutbox.find(m => m.to === 'qa_fb@playgo.test');
  assert.ok(qaMail);
  assert.equal(qaMail.headers['Auto-Submitted'], 'no');
  assert.equal(qaMail.headers.Precedence, undefined);
  assert.equal(qaMail.headers['List-Unsubscribe'], undefined);

  // 3. Blast ke semua user dengan excludeSubmitted: true lalu pastikan dedupe pada pemanggilan kedua
  const blast1 = await enqueueFeedbackRequestBlast({
    campaignKey: 'fb_v1',
    excludeSubmitted: true,
    dryRun: false,
    paceMs: 0
  });
  assert.ok(blast1.enqueued >= 1);
  assert.ok(blast1.skippedAlreadySubmitted >= 1);

  const blast2 = await enqueueFeedbackRequestBlast({
    campaignKey: 'fb_v1',
    excludeSubmitted: true,
    dryRun: false,
    paceMs: 0
  });
  assert.equal(blast2.enqueued, 0);

  await emailQueue.waitUntilIdle(1500);
  const sentTo = new Set(transport.memoryOutbox.map(m => m.to));
  assert.equal(sentTo.has(uFresh.email), true);
  assert.equal(sentTo.has(uAlready.email), false);
});
