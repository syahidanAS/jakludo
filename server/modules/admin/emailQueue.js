'use strict';

// Endpoint Admin CMS untuk mengelola antrean email keluar (monitoring, lihat detail,
// jeda/lanjutkan worker, proses antrean sekarang, batalkan, hapus, serta re-send manual).

const emailQueue = require('../email/queue');
const emailTransport = require('../email/transport');
const socialEmailBackfill = require('../social/emailBackfill');
const { requireAdmin, adminMutationLimiter, asyncRoute, recordAdminAudit } = require('./middleware');

function registerAdminEmailQueueRoutes(router) {
  router.get('/admin/email-queue', asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const result = emailQueue.listJobs({
      status: req.query?.status,
      type: req.query?.type,
      q: req.query?.q,
      page: req.query?.page,
      pageSize: req.query?.pageSize
    });
    res.json({ success: true, ...result });
  }));

  router.get('/admin/email-queue/:id', asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const job = emailQueue.getJob(req.params.id);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Antrean email tidak ditemukan.' });
    }
    res.json({
      success: true,
      job,
      transport: emailTransport.describe(),
      worker: emailQueue.getWorkerStatus()
    });
  }));

  router.post('/admin/email-queue/:id/resend', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const immediate = req.body?.immediate !== false;
    const result = await emailQueue.resendJob(req.params.id, {
      adminUsername: admin.username,
      immediate
    });
    if (result.error) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }

    recordAdminAudit({
      adminUser: admin,
      action: 'EMAIL_MANUAL_RESEND',
      targetType: 'email_queue',
      targetId: req.params.id,
      summary: result.sent
        ? `Kirim ulang manual berhasil ke ${result.job.toEmail}`
        : `Kirim ulang manual ${immediate ? 'gagal lagi' : 'dijadwalkan ulang'} untuk ${result.job.toEmail}`,
      meta: { toEmail: result.job.toEmail, status: result.job.status, sent: result.sent }
    });

    res.json({
      success: true,
      sent: Boolean(result.sent),
      job: result.job,
      summary: emailQueue.getSummary(),
      message: result.sent
        ? `Email berhasil dikirim ulang ke ${result.job.toEmail}.`
        : result.job.status === 'failed'
        ? `Pengiriman ulang gagal: ${result.job.lastError || 'Cek konfigurasi SMTP.'}`
        : `Email dijadwalkan ulang ke antrean untuk ${result.job.toEmail}.`
    });
  }));

  router.post('/admin/email-queue/resend-failed', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const result = emailQueue.resendAllFailed({
      adminUsername: admin.username,
      limit: req.body?.limit
    });

    if (result.count > 0) {
      recordAdminAudit({
        adminUser: admin,
        action: 'EMAIL_RESEND_ALL_FAILED',
        targetType: 'email_queue',
        targetId: 'bulk',
        summary: `Memasukkan ulang ${result.count} email gagal ke antrean`,
        meta: { count: result.count, ids: result.ids }
      });
    }

    res.json({
      success: true,
      count: result.count,
      ids: result.ids,
      summary: emailQueue.getSummary(),
      message: result.count > 0
        ? `${result.count} email gagal dimasukkan ulang ke antrean.`
        : 'Tidak ada email gagal yang perlu dikirim ulang.'
    });
  }));

  router.post('/admin/email-queue/process', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const result = await emailQueue.processDue();
    res.json({
      success: true,
      processed: result?.processed || 0,
      summary: emailQueue.getSummary(),
      worker: emailQueue.getWorkerStatus(),
      message: `Proses antrean selesai (${result?.processed || 0} email diproses).`
    });
  }));

  router.post('/admin/email-queue/backfill-friend-requests', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const result = await socialEmailBackfill.backfillPendingFriendRequests({
      triggeredBy: `admin:@${admin.username}`
    });

    if (result.enqueued > 0) {
      recordAdminAudit({
        adminUser: admin,
        action: 'EMAIL_BACKFILL_FRIEND_REQUESTS',
        targetType: 'email_queue',
        targetId: 'backfill',
        summary: `Menyinkronkan ${result.enqueued} permintaan pertemanan pending ke antrean email`,
        meta: result
      });
    }

    res.json({
      success: true,
      ...result,
      summary: emailQueue.getSummary(),
      message: result.enqueued > 0
        ? `${result.enqueued} permintaan pertemanan lama masuk antrean email (${result.alreadyQueued} sudah ada).`
        : `Tidak ada permintaan pertemanan pending baru (${result.alreadyQueued} sudah tercatat, ${result.skippedNoEmail} tanpa email).`
    });
  }));

  router.post('/admin/email-queue/worker', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const action = String(req.body?.action || '').trim().toLowerCase();
    if (action !== 'pause' && action !== 'resume') {
      return res.status(400).json({ success: false, error: 'Aksi worker tidak valid (gunakan "pause" atau "resume").' });
    }

    const worker = action === 'pause' ? emailQueue.pauseWorker() : emailQueue.resumeWorker();
    recordAdminAudit({
      adminUser: admin,
      action: action === 'pause' ? 'EMAIL_WORKER_PAUSE' : 'EMAIL_WORKER_RESUME',
      targetType: 'email_worker',
      targetId: 'default',
      summary: action === 'pause' ? 'Worker antrean email dijeda' : 'Worker antrean email dilanjutkan'
    });

    res.json({
      success: true,
      worker,
      message: action === 'pause' ? 'Worker antrean email dijeda.' : 'Worker antrean email kembali aktif.'
    });
  }));

  router.post('/admin/email-queue/:id/cancel', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const reason = String(req.body?.reason || '').trim().slice(0, 200);
    const result = emailQueue.cancelJob(req.params.id, {
      adminUsername: admin.username,
      reason
    });
    if (result.error) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }

    recordAdminAudit({
      adminUser: admin,
      action: 'EMAIL_JOB_CANCEL',
      targetType: 'email_queue',
      targetId: req.params.id,
      summary: `Antrean email ke ${result.job.toEmail} dibatalkan`,
      meta: { reason }
    });

    res.json({
      success: true,
      job: result.job,
      summary: emailQueue.getSummary(),
      message: `Antrean email ke ${result.job.toEmail} berhasil dibatalkan.`
    });
  }));

  router.delete('/admin/email-queue/:id', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const result = emailQueue.deleteJob(req.params.id);
    if (result.error) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }

    recordAdminAudit({
      adminUser: admin,
      action: 'EMAIL_JOB_DELETE',
      targetType: 'email_queue',
      targetId: req.params.id,
      summary: `Log antrean email ${req.params.id} dihapus`
    });

    res.json({
      success: true,
      id: result.id,
      summary: emailQueue.getSummary(),
      message: 'Item antrean email dihapus.'
    });
  }));
}

module.exports = { registerAdminEmailQueueRoutes };
