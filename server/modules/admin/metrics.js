'use strict';

const metrics = require('../../core/metrics');
const { requireAdmin, asyncRoute } = require('./middleware');

// Pengukuran runtime untuk panel overview: lag event loop, koneksi, room per game, memori, byte per event,
// dan riwayat per menit selama 24 jam. Data hanya di memori; restart proses mengosongkannya.
function registerAdminMetricsRoutes(router) {
  router.get('/admin/metrics', asyncRoute(async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    res.json({ success: true, ...metrics.snapshot() });
  }));
}

module.exports = { registerAdminMetricsRoutes };
