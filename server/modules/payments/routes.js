// Route top-up Coins: paket, pembuatan order, webhook gateway, riwayat, verifikasi, dan simulasi.
// requireUser dan withKing diterima dari bootstrap/routes.js (argumen `users`), supaya modul ini tidak
// mengimpor modules/users dan tidak masuk siklus impor.

const appConfig = require('../../core/config');
const usersApi = () => require('../users');
const repo = require('./repository');
const economy = require('../economy/store');
const paymentGateway = require('./paymentGateway');
const { asyncRoute } = require('../../core/http/routeHelpers');

function registerPaymentsRoutes(api, { users }) {
  const { requireUser, withKing } = users;

  // ==========================================
  // TOPUP COINS (MULTI-GATEWAY: DOKU / DUITKU)
  // ==========================================

  api.get('/topup/config', asyncRoute(async (req, res) => {
    const config = paymentGateway.getActiveConfig();
    const packages = await repo.queryDiamondPackages();
    res.json({
      success: true,
      gateway: config.gateway,
      mode: config.gateway === 'midtrans' ? 'snap' : 'direct_api',
      packages,
      paymentMethods: paymentGateway.getPaymentMethodsCatalog(config.gateway),
      merchantCode: config.merchantCode || config.clientId || '',
      clientKey: config.clientKey || '',
      snapJsUrl: config.snapJsUrl || null,
      isProduction: config.isProduction,
      isConfigured: config.isConfigured
    });
  }));

  // Buat transaksi pembayaran via gateway aktif (Midtrans Snap / DOKU / Duitku sesuai .env)
  api.post(['/topup/create', '/topup/charge'], asyncRoute(async (req, res) => {
    const user = requireUser(req, res, 'Silakan login terlebih dahulu untuk melakukan topup Coins.');
    if (!user) return;

    const { packageId, paymentMethod } = req.body || {};
    const activeGateway = paymentGateway.getActiveGatewayName();
    const selectedMethod = String(paymentMethod || (activeGateway === 'midtrans' ? 'snap' : 'qris')).trim() || 'snap';
    // Ambil detail paket resmi langsung dari database PostgreSQL
    const pkg = await repo.getDiamondPackageById(packageId);
    if (!pkg) {
      return res.status(400).json({ success: false, error: 'Paket Coins tidak valid atau sudah tidak aktif.' });
    }

    const orderId = `TOPUP-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

    try {
      const host = req.get('host') || '';
      const gwRes = await paymentGateway.createInvoice({
        gateway: activeGateway,
        orderId,
        pkg,
        user,
        host,
        callbackPath: '/api/topup/notification',
        paymentMethod: selectedMethod
      });

      await repo.createTopupOrder({
        orderId,
        userId: user.id,
        packageId: pkg.id,
        diamonds: pkg.diamonds,
        grossAmount: pkg.price,
        snapToken: gwRes.snapToken || gwRes.reference,
        paymentType: gwRes.paymentMethod || selectedMethod,
        paymentDetails: gwRes
      });

      res.json({
        success: true,
        gateway: gwRes.gateway || activeGateway,
        mode: gwRes.mode || null,
        orderId,
        package: pkg,
        reference: gwRes.reference,
        snapToken: gwRes.snapToken || null,
        clientKey: gwRes.clientKey || null,
        snapJsUrl: gwRes.snapJsUrl || null,
        isProduction: Boolean(gwRes.isProduction),
        paymentUrl: gwRes.paymentUrl,
        vaNumber: gwRes.vaNumber || null,
        qrString: gwRes.qrString || null,
        qrCodeUrl: gwRes.qrCodeUrl || null,
        deeplinkUrl: gwRes.deeplinkUrl || null,
        actions: gwRes.actions || null,
        paymentMethod: gwRes.paymentMethod || selectedMethod,
        paymentMethodName: gwRes.paymentMethodName || null,
        paymentCategory: gwRes.paymentCategory || null,
        bank: gwRes.bank || null,
        payment: gwRes,
        isSimulation: gwRes.isSimulation || false
      });
    } catch (err) {
      console.error('[TOPUP GATEWAY ERROR]', err.message);
      // Galat 5xx (termasuk database) tidak diteruskan mentah ke klien; pesan aslinya sudah di log di atas
      const status = Number(err.status) || 500;
      const message = status >= 500 ? 'Gagal memproses pembayaran.' : (err.message || 'Gagal memproses pembayaran.');
      res.status(status).json({ success: false, error: message });
    }
  }));

  // Ambil detail pembayaran order yang sedang aktif
  api.get('/topup/order/:orderId', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    const order = await repo.getTopupOrder(req.params.orderId);
    if (!order || order.userId !== user.id) {
      return res.status(404).json({ success: false, error: 'Order tidak ditemukan.' });
    }
    res.json({ success: true, order });
  }));

  // Fallback GET jika browser user diarahkan ke URL notifikasi (Back to Merchant)
  api.get('/topup/notification', (req, res) => {
    const targetUrl = appConfig.app.publicUrl || appConfig.app.appUrl || '/';
    return res.redirect(302, targetUrl);
  });

  // Webhook notifikasi Payment Gateway (DOKU / Duitku Callback URL)
  api.post('/topup/notification', asyncRoute(async (req, res) => {
    const notif = req.body || {};
    const headers = {
      ...(req.headers || {}),
      'x-resolved-target': String(req.originalUrl || '/api/topup/notification').split('?')[0]
    };
    const preNormalized = paymentGateway.normalizeCallback(notif, headers);
    const orderId = preNormalized.merchantOrderId;

    if (!orderId) {
      return res.status(400).send('Bad Parameter: missing merchantOrderId');
    }

    // Delegasikan callback order Diamonds (PGD_*) ke economy store jika Callback URL diarahkan ke endpoint ini
    if (orderId.startsWith('PGD_')) {
      const result = await economy.handleDuitkuDiamondCallback(notif, headers);
      if (result.httpStatus && result.httpStatus >= 400) {
        return res.status(result.httpStatus).send(result.error || 'Bad Callback');
      }
      return res.status(200).send('OK');
    }

    const order = await repo.getTopupOrder(orderId);
    if (!order) {
      console.warn('[PAYMENT NOTIFICATION] Order not found:', orderId);
      return res.status(404).send('Bad Parameter: order not found');
    }

    const orderGateway = order.paymentDetails?.gateway || preNormalized.gateway;
    const normalized = paymentGateway.normalizeCallback(notif, headers, orderGateway);
    const isValid = paymentGateway.verifyCallback(notif, headers, orderGateway);
    if (!isValid) {
      console.warn(`[${String(orderGateway).toUpperCase()} NOTIFICATION] Invalid signature for order`, orderId);
      return res.status(400).send('Bad Signature');
    }

    const resultCode = String(normalized.resultCode || '');
    if (order.status === 'cancelled') {
      return res.status(200).send('OK');
    }
    if (resultCode === '00') {
      const paidAmount = Number(normalized.amount);
      if (!Number.isFinite(paidAmount) || paidAmount <= 0 || paidAmount !== Number(order.grossAmount)) {
        console.warn(`[${String(orderGateway).toUpperCase()} NOTIFICATION] Amount mismatch for order`, orderId, 'expected', order.grossAmount, 'got', normalized.amount);
        return res.status(400).send('Bad Parameter: amount mismatch');
      }
      const paymentMethod = normalized.paymentMethod || orderGateway || 'doku';
      await repo.completeTopupOrder(orderId, paymentMethod);
      console.log(`[${String(orderGateway).toUpperCase()} NOTIFICATION] Order completed successfully:`, orderId);
    }

    // Gateway callback standar mengharapkan balasan HTTP 200 dengan text "OK"
    res.status(200).send('OK');
  }));

  // Riwayat & pembatalan order top-up Coins milik pemain
  api.get('/topup/history', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const limit = Number(req.query?.limit || 30);
    res.json({
      success: true,
      orders: repo.listUserTopupOrders(user.id, limit)
    });
  }));

  api.post('/topup/cancel', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    const orderId = String(req.body?.orderId || '').trim();
    const result = await repo.cancelTopupOrder(orderId, user.id);
    if (result.error) {
      return res.status(result.status || 400).json({ success: false, error: result.error });
    }
    res.json({ success: true, order: result.order });
  }));

  // Verifikasi status order oleh client (polling berkala selama pembayaran aktif)
  api.post('/topup/verify', asyncRoute(async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;

    const { orderId } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ success: false, error: 'Order ID wajib diisi.' });
    }

    const order = await repo.getTopupOrder(orderId);
    if (!order || order.userId !== user.id) {
      return res.status(404).json({ success: false, error: 'Order topup tidak ditemukan.' });
    }

    if (order.status === 'success') {
      const freshUser = usersApi().sanitizeUser(usersApi().findUserById(user.id));
      return res.json({ success: true, status: 'success', user: withKing(freshUser), diamonds: order.diamonds, coins: order.diamonds });
    }
    if (order.status !== 'pending') {
      return res.json({ success: true, status: order.status, message: `Pesanan top-up berstatus ${order.status}.` });
    }

    // Coba polling status ke Payment Gateway Status API secara realtime
    try {
      const orderGateway = order.paymentDetails?.gateway || paymentGateway.getActiveGatewayName();
      const gwStatus = await paymentGateway.checkStatus(orderId, orderGateway);
      if (gwStatus) {
        const isGwSuccess =
          gwStatus.statusCode === '00' ||
          gwStatus.status === '00' ||
          gwStatus.resultCode === '00';

        if (isGwSuccess) {
          if (gwStatus.amount !== undefined && gwStatus.amount !== null && String(gwStatus.amount).trim() !== '') {
            const gwAmount = Number(gwStatus.amount);
            if (!Number.isFinite(gwAmount) || gwAmount <= 0 || gwAmount !== Number(order.grossAmount)) {
              console.warn('[TOPUP VERIFY GATEWAY AMOUNT MISMATCH]', orderId, 'expected', order.grossAmount, 'got', gwStatus.amount);
              return res.status(400).json({ success: false, error: 'Nominal pembayaran tidak sesuai dengan pesanan.' });
            }
          }
          const completed = await repo.completeTopupOrder(orderId, orderGateway);
          return res.json({
            success: true,
            status: 'success',
            user: withKing(completed.user),
            diamonds: order.diamonds,
            coins: order.diamonds
          });
        }
      }
    } catch (err) {
      console.warn('[TOPUP VERIFY GATEWAY STATUS ERROR]', err.message);
    }

    res.json({ success: true, status: order.status, message: 'Transaksi masih menunggu pembayaran.' });
  }));

  // Simulasi pembayaran (HANYA aktif pada mode pengujian internal NODE_ENV === 'test')
  api.post('/topup/simulate', asyncRoute(async (req, res) => {
    if (!appConfig.runtime.isTest) {
      return res.status(403).json({ success: false, error: 'Simulasi pembayaran dinonaktifkan di environment ini.' });
    }

    const user = requireUser(req, res);
    if (!user) return;

    const { orderId } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ success: false, error: 'Order ID wajib diisi.' });
    }

    const order = await repo.getTopupOrder(orderId);
    if (!order || order.userId !== user.id) {
      return res.status(404).json({ success: false, error: 'Order topup tidak ditemukan.' });
    }

    const result = await repo.completeTopupOrder(orderId, 'simulated');
    if (result.error) {
      return res.status(400).json({ success: false, error: result.error });
    }

    res.json({
      success: true,
      message: `Topup berhasil! +${order.diamonds} Coins telah ditambahkan ke akunmu.`,
      order: result.order,
      diamondsAwarded: order.diamonds,
      coinsAwarded: order.diamonds,
      user: withKing(result.user)
    });
  }));
}

module.exports = { registerPaymentsRoutes };
