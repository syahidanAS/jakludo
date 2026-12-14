// Route berhenti berlangganan email (RFC 8058 One-Click Unsubscribe).

const emailUnsubscribe = require('./unsubscribe');
const { asyncRoute } = require('../../core/http/routeHelpers');

function registerEmailRoutes(api) {
  // RFC 8058 One-Click Unsubscribe untuk email informasi/event PlayGo
  api.all('/email/unsubscribe', asyncRoute(async (req, res) => {
    const email = String(req.query?.email || req.body?.email || '').trim().toLowerCase();
    const sig = String(req.query?.sig || req.body?.sig || '').trim().toLowerCase();
    const escapeText = str =>
      String(str || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

    if (!email || !emailUnsubscribe.verifyUnsubscribeSignature(email, sig)) {
      if (req.headers.accept?.includes('application/json') || req.method === 'POST') {
        return res.status(400).json({ success: false, error: 'Tautan berhenti berlangganan tidak valid.' });
      }
      return res
        .status(400)
        .type('html')
        .send('<!DOCTYPE html><html lang="id"><body style="font-family:sans-serif;padding:32px;text-align:center"><h2>Tautan tidak valid</h2><p>Permintaan berhenti berlangganan tidak dapat diverifikasi.</p></body></html>');
    }

    await emailUnsubscribe.recordOptOut(email, req.method === 'POST' ? 'rfc8058_one_click' : 'link_click');
    if (req.method === 'POST' || req.headers.accept?.includes('application/json')) {
      return res.json({ success: true, email, optedOut: true });
    }
    return res
      .status(200)
      .type('html')
      .send(
        `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Berhenti Berlangganan · PlayGo</title></head><body style="margin:0;padding:36px 16px;background:#f4efe6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#231f1b"><div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e2d9c8;border-radius:14px;padding:28px;text-align:center"><h2 style="margin:0 0 10px">Berhasil Berhenti Berlangganan</h2><p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#4a423a">Alamat email <strong>${escapeText(email)}</strong> tidak akan lagi menerima email informasi event dari PlayGo.</p><a href="https://playgo.devgate.my.id" style="display:inline-block;padding:10px 20px;border-radius:8px;background:#ea580c;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px">Kembali ke PlayGo</a></div></body></html>`
      );
  }));
}

module.exports = { registerEmailRoutes };
