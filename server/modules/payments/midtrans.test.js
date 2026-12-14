process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const paymentGateway = require('./paymentGateway');
const appConfig = require('../../core/config');
const midtrans = require('./midtrans');

test('Midtrans Snap API: Gateway name is midtrans by default', () => {
  const active = paymentGateway.getActiveGatewayName();
  assert.equal(active, 'midtrans');
});

test('Midtrans Snap API: Catalog contains snap, qris, and bank_transfer', () => {
  const catalog = paymentGateway.getPaymentMethodsCatalog('midtrans');
  assert.equal(catalog.length, 3);

  const codes = catalog.map(m => m.code);
  assert.deepEqual(codes, ['snap', 'qris', 'bank_transfer']);
  assert.equal(catalog[0].enabledPayments, null);
  assert.equal(catalog[1].label, 'GoPay Dynamic QRIS');
  assert.equal(catalog[2].label, 'Virtual Account Bank');
});

test('Midtrans Snap API: createInvoice generates Snap token & paymentUrl, resolves aliases, and rejects unsupported methods', async () => {
  const pkg = { id: 'diamond_50', name: '50 Coins', price: 5000, totalDiamonds: 50 };
  const user = { id: 'u1', username: 'player1', name: 'Player One' };

  // 1. Default Midtrans Snap
  const snapRes = await paymentGateway.createInvoice({
    gateway: 'midtrans',
    orderId: 'PGD_TEST_SNAP',
    pkg,
    user,
    paymentMethod: 'snap'
  });
  assert.equal(snapRes.success, true);
  assert.equal(snapRes.gateway, 'midtrans');
  assert.equal(snapRes.mode, 'snap');
  assert.ok(snapRes.snapToken, 'Must return Snap token');
  assert.ok(snapRes.paymentUrl, 'Must return Snap redirect paymentUrl');
  assert.ok(snapRes.snapJsUrl, 'Must return snapJsUrl');
  assert.ok(snapRes.clientKey, 'Must return clientKey');
  assert.equal(snapRes.paymentMethod, 'snap');

  // 2. Alias gopay otomatis memakai GoPay Dynamic QRIS via Snap
  const gopayAliasRes = await paymentGateway.createInvoice({
    gateway: 'midtrans',
    orderId: 'PGD_TEST_GOPAY_ALIAS',
    pkg,
    user,
    paymentMethod: 'gopay'
  });
  assert.equal(gopayAliasRes.success, true);
  assert.equal(gopayAliasRes.paymentMethod, 'qris');
  assert.ok(gopayAliasRes.snapToken);

  // 3. Alias bca_va dipetakan ke Virtual Account Bank via Snap
  const bcaRes = await paymentGateway.createInvoice({
    gateway: 'midtrans',
    orderId: 'PGD_TEST_BCA',
    pkg,
    user,
    paymentMethod: 'bca_va'
  });
  assert.equal(bcaRes.success, true);
  assert.equal(bcaRes.gateway, 'midtrans');
  assert.equal(bcaRes.paymentMethod, 'bank_transfer');
  assert.ok(bcaRes.snapToken);
  assert.ok(bcaRes.paymentUrl);

  // 4. Metode tidak dikenal ditolak dengan status 400
  for (const unsupported of ['shopeepay', 'dana', 'ovo', 'invalid_channel']) {
    await assert.rejects(
      () =>
        paymentGateway.createInvoice({
          gateway: 'midtrans',
          orderId: `PGD_TEST_${unsupported.toUpperCase()}`,
          pkg,
          user,
          paymentMethod: unsupported
        }),
      err => err.status === 400
    );
  }
});

test('Midtrans Snap API: Webhook signature verification and normalization', () => {
  const prevKey = process.env.MIDTRANS_SERVER_KEY;
  const serverKey = 'SB-Mid-server-playgo-sandbox-key';
  process.env.MIDTRANS_SERVER_KEY = serverKey;
  appConfig.reload();
  try {
    const orderId = 'PGD_ORDER_123';
    const statusCode = '200';
    const grossAmount = '5000.00';

    const validSig = crypto
      .createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
      .digest('hex');

    const validPayload = {
      order_id: orderId,
      status_code: statusCode,
      gross_amount: grossAmount,
      signature_key: validSig,
      transaction_status: 'settlement',
      payment_type: 'qris',
      transaction_id: 'midtrans_tx_123'
    };

    assert.equal(paymentGateway.verifyCallback(validPayload), true);

    const invalidPayload = { ...validPayload, signature_key: 'invalid_sha512_hash' };
    assert.equal(paymentGateway.verifyCallback(invalidPayload), false);

    // Normalization
    const normalized = paymentGateway.normalizeCallback(validPayload);
    assert.equal(normalized.gateway, 'midtrans');
    assert.equal(normalized.merchantOrderId, orderId);
    assert.equal(normalized.resultCode, '00');
    assert.equal(normalized.statusMessage, 'SUCCESS');
    assert.equal(normalized.reference, 'midtrans_tx_123');
  } finally {
    if (prevKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = prevKey;
    appConfig.reload();
  }
});

test('Midtrans Snap API: getMidtransConfig menyesuaikan endpoint Production/Sandbox otomatis berdasar prefix key', () => {
  const prevKey = process.env.MIDTRANS_SERVER_KEY;
  const prevProd = process.env.MIDTRANS_IS_PRODUCTION;
  try {
    process.env.MIDTRANS_SERVER_KEY = 'Mid-server-live-example-key';
    process.env.MIDTRANS_IS_PRODUCTION = 'false';
    appConfig.reload();
    const prodCfg = midtrans.getMidtransConfig();
    assert.equal(prodCfg.isProduction, true);
    assert.equal(prodCfg.snapUrl, 'https://app.midtrans.com/snap/v1/transactions');
    assert.equal(prodCfg.snapJsUrl, 'https://app.midtrans.com/snap/snap.js');

    process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-sandbox-example-key';
    process.env.MIDTRANS_IS_PRODUCTION = 'true';
    appConfig.reload();
    const sbCfg = midtrans.getMidtransConfig();
    assert.equal(sbCfg.isProduction, false);
    assert.equal(sbCfg.snapUrl, 'https://app.sandbox.midtrans.com/snap/v1/transactions');
    assert.equal(sbCfg.snapJsUrl, 'https://app.sandbox.midtrans.com/snap/snap.js');
  } finally {
    if (prevKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = prevKey;
    if (prevProd === undefined) delete process.env.MIDTRANS_IS_PRODUCTION;
    else process.env.MIDTRANS_IS_PRODUCTION = prevProd;
    appConfig.reload();
  }
});

test('Midtrans Snap API: fallback otomatis tanpa enabled_payments saat ditolak 400/402 & error terstruktur (expose=true)', async () => {
  const prevEnv = {
    MIDTRANS_SERVER_KEY: process.env.MIDTRANS_SERVER_KEY,
    MIDTRANS_CLIENT_KEY: process.env.MIDTRANS_CLIENT_KEY,
    MIDTRANS_LIVE_TEST: process.env.MIDTRANS_LIVE_TEST,
    MIDTRANS_SIMULATION: process.env.MIDTRANS_SIMULATION
  };
  const origFetch = global.fetch;

  try {
    process.env.MIDTRANS_SERVER_KEY = 'Mid-server-live-mock-key-123';
    process.env.MIDTRANS_CLIENT_KEY = 'Mid-client-live-mock-key-123';
    process.env.MIDTRANS_LIVE_TEST = '1';
    delete process.env.MIDTRANS_SIMULATION;
    appConfig.reload();

    const pkg = { id: 'pkg_starter', name: 'Starter', price: 5000, totalDiamonds: 10 };
    const user = { id: 'u_live', username: 'pemain1', name: 'Pemain Satu', email: 'pemain1@gmail.com' };

    // 1. Request pertama dengan enabled_payments ditolak 400/402 -> retry otomatis tanpa enabled_payments
    const calls = [];
    global.fetch = async (targetUrl, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ targetUrl, enabledPayments: body.enabled_payments || null });
      if (Array.isArray(body.enabled_payments)) {
        return {
          ok: false,
          status: 400,
          text: async () =>
            JSON.stringify({
              error_messages: ['enabled_payments not activated for this merchant']
            })
        };
      }
      return {
        ok: true,
        status: 201,
        text: async () =>
          JSON.stringify({
            token: 'snap-live-token-xyz',
            redirect_url: 'https://app.midtrans.com/snap/v4/redirection/snap-live-token-xyz'
          })
      };
    };

    const res = await midtrans.createInvoice({ orderId: 'PGD_LIVE_SNAP_1', pkg, user, paymentMethod: 'qris' });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].targetUrl, 'https://app.midtrans.com/snap/v1/transactions');
    assert.deepEqual(calls[0].enabledPayments, ['other_qris', 'gopay']);
    assert.equal(calls[1].enabledPayments, null);
    assert.equal(res.mode, 'snap');
    assert.equal(res.snapToken, 'snap-live-token-xyz');
    assert.equal(res.paymentUrl, 'https://app.midtrans.com/snap/v4/redirection/snap-live-token-xyz');
    assert.equal(res.snapJsUrl, 'https://app.midtrans.com/snap/snap.js');
    assert.equal(res.clientKey, 'Mid-client-live-mock-key-123');

    // 2. Penolakan 401/400 mempertahankan error_messages dengan expose=true & status=400
    global.fetch = async () => ({
      ok: false,
      status: 400,
      text: async () =>
        JSON.stringify({
          error_messages: ['customer_details.email format is invalid']
        })
    });
    await assert.rejects(
      () => midtrans.createInvoice({ orderId: 'PGD_LIVE_SNAP_2', pkg, user, paymentMethod: 'snap' }),
      err =>
        err.status === 400 &&
        err.expose === true &&
        /customer_details\.email/.test(err.message)
    );
  } finally {
    global.fetch = origFetch;
    if (prevEnv.MIDTRANS_SERVER_KEY === undefined) delete process.env.MIDTRANS_SERVER_KEY;
    else process.env.MIDTRANS_SERVER_KEY = prevEnv.MIDTRANS_SERVER_KEY;
    if (prevEnv.MIDTRANS_CLIENT_KEY === undefined) delete process.env.MIDTRANS_CLIENT_KEY;
    else process.env.MIDTRANS_CLIENT_KEY = prevEnv.MIDTRANS_CLIENT_KEY;
    if (prevEnv.MIDTRANS_LIVE_TEST === undefined) delete process.env.MIDTRANS_LIVE_TEST;
    else process.env.MIDTRANS_LIVE_TEST = prevEnv.MIDTRANS_LIVE_TEST;
    if (prevEnv.MIDTRANS_SIMULATION === undefined) delete process.env.MIDTRANS_SIMULATION;
    else process.env.MIDTRANS_SIMULATION = prevEnv.MIDTRANS_SIMULATION;
    appConfig.reload();
  }
});
