'use strict';

const { requireAdmin, adminMutationLimiter, asyncRoute, recordAdminAudit } = require('./middleware');
const feedbackStore = require('../feedback/store');
const feedbackBlast = require('../feedback/blast');

function registerAdminFeedbackRoutes(router) {
  // Daftar rating & masukan + ringkasan KPI untuk Admin CMS
  router.get('/admin/feedback', asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const status = String(req.query.status || '').trim().toLowerCase();
    const rating = Number(req.query.rating || 0);
    const gameType = String(req.query.gameType || '').trim().toLowerCase();
    const search = String(req.query.search || '').trim();
    const limit = Number(req.query.limit || 60);
    const offset = Number(req.query.offset || 0);

    const data = await feedbackStore.listFeedback({
      status,
      rating,
      gameType,
      search,
      limit,
      offset
    });

    res.json({
      success: true,
      items: data.items,
      totalFiltered: data.totalFiltered,
      summary: data.summary
    });
  }));

  // Perbarui status ('new' | 'read' | 'resolved') atau catatan admin
  router.patch('/admin/feedback/:id', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const { id } = req.params;
    const { status, adminNote } = req.body || {};

    const result = await feedbackStore.updateFeedback(id, {
      ...(status !== undefined ? { status } : {}),
      ...(adminNote !== undefined ? { adminNote } : {})
    });

    if (result.error) {
      return res.status(result.notFound ? 404 : 400).json({ success: false, error: result.error });
    }

    recordAdminAudit({
      adminUser: admin,
      action: 'FEEDBACK_UPDATE',
      targetType: 'player_feedback',
      targetId: id,
      summary: `Memperbarui status masukan menjadi '${result.item.status}'`
    });

    res.json({ success: true, item: result.item });
  }));

  // Hapus feedback
  router.delete('/admin/feedback/:id', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const { id } = req.params;
    const result = await feedbackStore.deleteFeedback(id);
    if (result.error) {
      return res.status(result.notFound ? 404 : 400).json({ success: false, error: result.error });
    }

    recordAdminAudit({
      adminUser: admin,
      action: 'FEEDBACK_DELETE',
      targetType: 'player_feedback',
      targetId: id,
      summary: `Menghapus masukan pemain (${id})`
    });
    res.json({ success: true, id: result.id });
  }));

  // Email broadcast permintaan rating, kritik & saran game PlayGo
  router.post('/admin/feedback/email-blast', adminMutationLimiter, asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const {
      dryRun = false,
      testEmail = '',
      campaignKey = 'feedback_request_v1',
      customSubject = '',
      customIntro = '',
      excludeSubmitted = false,
      paceMs
    } = req.body || {};

    const result = await feedbackBlast.enqueueFeedbackRequestBlast({
      campaignKey,
      customSubject,
      customIntro,
      triggeredBy: admin.username || admin.id,
      dryRun: Boolean(dryRun),
      testEmail,
      excludeSubmitted: Boolean(excludeSubmitted),
      paceMs
    });

    if (!result.dryRun) {
      recordAdminAudit({
        adminUser: admin,
        action: result.mode === 'test' ? 'FEEDBACK_EMAIL_TEST' : 'FEEDBACK_EMAIL_BLAST',
        targetType: 'feedback_campaign',
        targetId: result.campaignKey,
        summary:
          result.mode === 'test'
            ? `Mengirim 1 email uji broadcast Rating & Masukan (${result.campaignKey}) ke ${testEmail}`
            : `Broadcast email Rating & Masukan PlayGo (${result.campaignKey}) ke ${result.enqueued} penerima baru`
      });
    }

    res.json({ success: true, ...result });
  }));
}

module.exports = { registerAdminFeedbackRoutes };
