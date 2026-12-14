// Integrasi Midtrans Snap API untuk PlayGo
// Dokumentasi resmi: https://docs.midtrans.com/reference/snap-overview
// - Snap Transaction : POST https://app(.sandbox).midtrans.com/snap/v1/transactions
// - Snap.js Popup    : https://app(.sandbox).midtrans.com/snap/snap.js
// - Status API v2    : GET  https://api(.sandbox).midtrans.com/v2/{order_id}/status
// - Cancel API v2    : POST https://api(.sandbox).midtrans.com/v2/{order_id}/cancel
// - Callback Verify  : SHA512(order_id + status_code + gross_amount + ServerKey)
const crypto = require('crypto');
const { reloadDotEnvIfChanged } = require('../../core/config/env');

// Metode Pembayaran Resmi Midtrans Snap API untuk PlayGo:
// 1. Midtrans Snap (Semua Channel Aktif) -> enabled_payments dihilangkan agar memakai semua channel aktif di Dashboard
// 2. GoPay Dynamic QRIS -> enabled_payments: ['other_qris', 'gopay']
// 3. Virtual Account Bank -> enabled_payments: ['bca_va', 'bni_va', 'bri_va', 'echannel', 'permata_va', 'cimb_va']
const MIDTRANS_PAYMENT_METHODS = [
  {
    code: 'snap',
    category: 'snap',
    bank: 'Midtrans',
    label: 'Midtrans Snap (QRIS, GoPay & VA)',
    badge: 'Instan',
    enabledPayments: null,
    description: 'Bayar instan via GoPay Dynamic QRIS, GoPay, atau Virtual Account aktif melalui pop-up resmi Midtrans Snap.'
  },
  {
    code: 'qris',
    category: 'qris',
    bank: 'QRIS',
    label: 'GoPay Dynamic QRIS',
    categoryBadge: 'QRIS',
    badge: 'Instan',
    enabledPayments: ['other_qris', 'gopay'],
    description: 'Scan QRIS dinamis atau bayar via aplikasi GoPay melalui Midtrans Snap.'
  },
  {
    code: 'bank_transfer',
    category: 'va',
    bank: 'VA Bank',
    badge: 'Populer',
    label: 'Virtual Account Bank',
    enabledPayments: ['bca_va', 'bni_va', 'bri_va', 'echannel', 'permata_va', 'cimb_va'],
    description: 'Transfer Virtual Account (BNI, BRI, Mandiri, Permata, CIMB, BCA) via Midtrans Snap.'
  }
];

function findPaymentMethodMeta(code) {
  const raw = String(code || '').trim().toLowerCase();
  if (!raw) {
    return MIDTRANS_PAYMENT_METHODS[0]; // default Midtrans Snap (semua channel aktif)
  }
  const aliasMap = {
    snap: 'snap',
    midtrans: 'snap',
    midtrans_snap: 'snap',
    sp: 'snap',
    qris: 'qris',
    gopay_qris: 'qris',
    gopay: 'qris',
    gp: 'qris',
    qr: 'qris',
    bank_transfer: 'bank_transfer',
    va: 'bank_transfer',
    bca_va: 'bank_transfer',
    bca: 'bank_transfer',
    bc: 'bank_transfer',
    bni_va: 'bank_transfer',
    bri_va: 'bank_transfer',
    mandiri_va: 'bank_transfer',
    echannel: 'bank_transfer',
    permata_va: 'bank_transfer',
    cimb_va: 'bank_transfer'
  };

  const resolvedCode = aliasMap[raw];
  if (!resolvedCode) return null;
  return MIDTRANS_PAYMENT_METHODS.find(m => m.code === resolvedCode) || null;
}

function stripEnvQuotes(val) {
  return String(val || '').trim().replace(/^['"]|['"]$/g, '');
}

let lastKeyMismatchWarning = '';

function getMidtransConfig() {
  reloadDotEnvIfChanged();
  const serverKey = stripEnvQuotes(process.env.MIDTRANS_SERVER_KEY);
  const clientKey = stripEnvQuotes(process.env.MIDTRANS_CLIENT_KEY);
  const merchantId = stripEnvQuotes(process.env.MIDTRANS_MERCHANT_ID);
  const envIsProd =
    process.env.MIDTRANS_IS_PRODUCTION === 'true' ||
    process.env.MIDTRANS_IS_PRODUCTION === '1';

  let isProduction = envIsProd;
  if (serverKey.startsWith('SB-Mid-') || serverKey.startsWith('SB-')) {
    isProduction = false;
    if (envIsProd && lastKeyMismatchWarning !== 'sandbox_override') {
      lastKeyMismatchWarning = 'sandbox_override';
      console.warn('[MIDTRANS CONFIG] MIDTRANS_SERVER_KEY memakai prefix Sandbox (SB-Mid-), otomatis memakai endpoint Sandbox.');
    }
  } else if (serverKey.startsWith('Mid-server-') || serverKey.startsWith('Mid-')) {
    isProduction = true;
    if (!envIsProd && lastKeyMismatchWarning !== 'prod_override') {
      lastKeyMismatchWarning = 'prod_override';
      console.warn('[MIDTRANS CONFIG] MIDTRANS_SERVER_KEY memakai prefix Production (Mid-server-), otomatis memakai endpoint Production.');
    }
  }

  const baseUrl = isProduction
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';
  const snapBaseUrl = isProduction
    ? 'https://app.midtrans.com'
    : 'https://app.sandbox.midtrans.com';

  return {
    gateway: 'midtrans',
    mode: 'snap',
    serverKey,
    clientKey,
    merchantId,
    isProduction,
    isConfigured: Boolean(serverKey),
    baseUrl,
    snapBaseUrl,
    snapUrl: `${snapBaseUrl}/snap/v1/transactions`,
    snapJsUrl: `${snapBaseUrl}/snap/snap.js`,
    statusUrl: orderId => `${baseUrl}/v2/${encodeURIComponent(orderId)}/status`,
    cancelUrl: orderId => `${baseUrl}/v2/${encodeURIComponent(orderId)}/cancel`
  };
}

async function sendMidtransSnap(config, snapPayload) {
  const basicAuthHeader = `Basic ${Buffer.from(`${config.serverKey}:`).toString('base64')}`;

  let res;
  try {
    res = await fetch(config.snapUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: basicAuthHeader
      },
      body: JSON.stringify(snapPayload),
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(15000)
        : undefined
    });
  } catch (netErr) {
    console.error('[MIDTRANS SNAP NETWORK ERROR]', {
      url: config.snapUrl,
      isProduction: config.isProduction,
      enabledPayments: snapPayload.enabled_payments || null,
      error: netErr.message
    });
    const err = new Error('Tidak dapat terhubung ke server Midtrans Snap. Silakan coba beberapa saat lagi.');
    err.status = 502;
    err.expose = true;
    throw err;
  }

  const rawText = await res.text();
  let data = {};
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch {
    data = { status_message: rawText };
  }

  if (res.ok && Boolean(data.token)) {
    return {
      ok: true,
      httpStatus: res.status,
      statusCode: String(data.status_code || '201'),
      data
    };
  }

  const snapErrors = Array.isArray(data.error_messages) && data.error_messages.length > 0
    ? data.error_messages.join(', ')
    : '';
  const validationMsg = Array.isArray(data.validation_messages) && data.validation_messages.length > 0
    ? data.validation_messages.join(', ')
    : '';
  const parts = [snapErrors, data.status_message, validationMsg].filter(Boolean);
  const errorMsg = parts.length > 0 ? parts.join(' - ') : rawText || `Midtrans Snap Error (${res.status})`;

  const codeStr = data.status_code !== undefined && data.status_code !== null
    ? String(data.status_code)
    : String(res.status);

  console.error('[MIDTRANS SNAP ERROR]', {
    url: config.snapUrl,
    isProduction: config.isProduction,
    enabledPayments: snapPayload.enabled_payments || null,
    httpStatus: res.status,
    statusCode: codeStr,
    errorMessages: data.error_messages,
    statusMessage: data.status_message,
    validationMessages: data.validation_messages
  });

  return {
    ok: false,
    httpStatus: res.status,
    statusCode: codeStr,
    errorMsg,
    data
  };
}

function buildMidtransFailureError(result) {
  const code = String(result?.statusCode || result?.httpStatus || '502');
  let detail = result?.errorMsg || 'Transaksi Midtrans Snap gagal diproses.';
  if (code === '401') {
    detail += ' Pastikan MIDTRANS_SERVER_KEY & MIDTRANS_CLIENT_KEY sesuai dengan mode Sandbox/Production di Dashboard Midtrans.';
  } else if (code === '402') {
    detail += ' Pastikan Snap Checkout dan channel pembayaran sudah diaktifkan di Dashboard Midtrans.';
  }
  const err = new Error(`Midtrans (${code}): ${detail}`);
  err.status = ['400', '401', '402', '404', '406', '409', '412', '422'].includes(code) ? 400 : 502;
  err.expose = true;
  err.midtransCode = code;
  return err;
}

function buildQrImageUrl(qrString) {
  if (!qrString) return null;
  return `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(qrString)}`;
}

async function getPaymentMethods(amount = 10000) {
  return {
    success: true,
    gateway: 'midtrans',
    source: 'midtrans_snap_catalog',
    amount: Number(amount) || 10000,
    methods: MIDTRANS_PAYMENT_METHODS
  };
}

/**
 * Buat transaksi via Midtrans Snap API
 * Endpoint: POST https://app(.sandbox).midtrans.com/snap/v1/transactions
 * Auth: Basic base64(serverKey + ':')
 */
async function createInvoice({
  orderId,
  pkg,
  user,
  host = '',
  callbackPath = '/api/topup/notification',
  returnUrlOverride = '',
  paymentMethod = 'snap'
}) {
  const config = getMidtransConfig();
  const unitPrice = Number(pkg?.price ?? pkg?.priceIdr ?? pkg?.amountIdr ?? 0);
  const totalDiamonds = Number(pkg?.totalDiamonds ?? pkg?.diamonds ?? pkg?.coins ?? 0);
  const methodMeta = findPaymentMethodMeta(paymentMethod);
  if (!methodMeta) {
    const err = new Error(
      'Metode pembayaran tidak didukung. Gunakan Midtrans Snap (snap), GoPay Dynamic QRIS (qris), atau Virtual Account Bank (bank_transfer).'
    );
    err.status = 400;
    err.expose = true;
    throw err;
  }
  const paymentAmount = Math.trunc(unitPrice);

  const isDummyKey =
    !config.serverKey ||
    config.serverKey.includes('sandbox-key') ||
    config.serverKey.includes('test-key') ||
    config.serverKey.startsWith('SB-Mid-server-playgo');

  const shouldMockInTest =
    (process.env.NODE_ENV === 'test' && process.env.MIDTRANS_LIVE_TEST !== '1') ||
    process.env.MIDTRANS_SIMULATION === 'true' ||
    isDummyKey;

  if (shouldMockInTest) {
    const mockToken = `snap_mock_${orderId}`;
    return {
      success: true,
      gateway: 'midtrans',
      mode: 'snap',
      orderId,
      reference: mockToken,
      snapToken: mockToken,
      paymentUrl: `${config.snapBaseUrl}/snap/v4/redirection/${mockToken}`,
      clientKey: config.clientKey || 'SB-Mid-client-playgo-mock',
      snapJsUrl: config.snapJsUrl,
      isProduction: config.isProduction,
      vaNumber: null,
      qrString: null,
      qrCodeUrl: null,
      deeplinkUrl: null,
      actions: [],
      paymentMethod: methodMeta.code,
      paymentMethodName: methodMeta.label,
      paymentCategory: methodMeta.category,
      bank: methodMeta.bank || null,
      statusCode: '201',
      statusMessage: 'SUCCESS (MIDTRANS SNAP SIMULATION)',
      grossAmount: paymentAmount,
      diamonds: totalDiamonds,
      status: 'pending',
      isSimulation: true
    };
  }

  if (!config.isConfigured) {
    const err = new Error(
      'Sistem pembayaran Midtrans Snap belum dikonfigurasi. Pastikan MIDTRANS_SERVER_KEY telah diisi di file .env.'
    );
    err.status = 503;
    err.expose = true;
    throw err;
  }

  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    const err = new Error('Nominal pembayaran harus lebih dari 0.');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const configuredBaseUrl = String(process.env.PUBLIC_URL || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const sanitizedHost = String(host || '').replace(/[^a-zA-Z0-9.:-]/g, '');

  let returnUrl = returnUrlOverride;
  if (!returnUrl && configuredBaseUrl) returnUrl = configuredBaseUrl;
  if (!returnUrl && sanitizedHost) {
    const proto = sanitizedHost.includes('localhost') || sanitizedHost.startsWith('127.0.0.1') ? 'http' : 'https';
    returnUrl = `${proto}://${sanitizedHost}`;
  }
  if (!returnUrl) returnUrl = 'https://playgo.devgate.my.id';

  const cleanUsername = String(user?.username || 'player').replace(/[^a-zA-Z0-9._-]/g, '') || 'player';
  const cleanCustomerName =
    String(user?.name || user?.username || 'PlayGo Player')
      .replace(/[^a-zA-Z0-9 ]/g, ' ')
      .trim()
      .slice(0, 30) || 'PlayGo Player';
  const rawEmail = String(user?.email || '').trim().toLowerCase();
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
    ? rawEmail
    : `${cleanUsername}@playgo.devgate.my.id`;
  const digitsPhone = String(user?.phone || '').replace(/\D/g, '');
  const phoneNumber = digitsPhone.length >= 8 && digitsPhone.length <= 15 ? digitsPhone : '081234567890';
  const rawTitle = `${pkg?.name || 'Diamonds'} (${totalDiamonds} ${callbackPath.includes('economy') ? 'Diamonds' : 'Coins'})`;
  const productTitle = rawTitle.replace(/[^a-zA-Z0-9 ()_+\-.,]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50) || 'PlayGo Topup';

  const buildSnapPayload = (includeEnabledPayments = true) => {
    const payload = {
      transaction_details: {
        order_id: orderId,
        gross_amount: paymentAmount
      },
      customer_details: {
        first_name: cleanCustomerName,
        email,
        phone: phoneNumber
      },
      item_details: [
        {
          id: String(pkg?.id || 'diamonds_topup').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50) || 'diamonds_topup',
          price: paymentAmount,
          quantity: 1,
          name: productTitle
        }
      ],
      callbacks: {
        finish: returnUrl
      }
    };
    if (
      includeEnabledPayments &&
      Array.isArray(methodMeta.enabledPayments) &&
      methodMeta.enabledPayments.length > 0
    ) {
      payload.enabled_payments = methodMeta.enabledPayments;
    }
    return payload;
  };

  let snapRes = await sendMidtransSnap(config, buildSnapPayload(true));

  if (
    !snapRes.ok &&
    Array.isArray(methodMeta.enabledPayments) &&
    methodMeta.enabledPayments.length > 0 &&
    (snapRes.statusCode === '400' ||
      snapRes.statusCode === '402' ||
      /enabled_payments|not activated|not enabled|payment channel/i.test(snapRes.errorMsg || ''))
  ) {
    console.warn(
      '[MIDTRANS SNAP] Channel enabled_payments tertentu ditolak oleh merchant, fallback otomatis ke semua channel Snap aktif.'
    );
    snapRes = await sendMidtransSnap(config, buildSnapPayload(false));
  }

  if (!snapRes.ok) {
    throw buildMidtransFailureError(snapRes);
  }

  const data = snapRes.data;
  const redirectUrl = data.redirect_url || `${config.snapBaseUrl}/snap/v4/redirection/${data.token}`;

  return {
    success: true,
    gateway: 'midtrans',
    mode: 'snap',
    orderId,
    reference: data.token,
    snapToken: data.token,
    paymentUrl: redirectUrl,
    clientKey: config.clientKey || null,
    snapJsUrl: config.snapJsUrl,
    isProduction: config.isProduction,
    vaNumber: null,
    qrString: null,
    qrCodeUrl: null,
    deeplinkUrl: null,
    actions: [],
    paymentMethod: methodMeta.code,
    paymentMethodName: methodMeta.label,
    paymentCategory: methodMeta.category,
    bank: methodMeta.bank || null,
    statusCode: String(snapRes.statusCode || '201'),
    statusMessage: 'SUCCESS',
    grossAmount: paymentAmount,
    diamonds: totalDiamonds,
    status: 'pending'
  };
}

/**
 * Verifikasi signature webhook notifikasi dari Midtrans secara aman (constant-time)
 * Rumus signature webhook Midtrans:
 * SHA512(order_id + status_code + gross_amount + ServerKey)
 */
function verifyMidtransCallback(payload) {
  const config = getMidtransConfig();
  const orderId = String(payload?.order_id || payload?.orderId || '').trim();
  const statusCode = String(payload?.status_code || payload?.statusCode || '').trim();
  const grossAmount = String(payload?.gross_amount || payload?.grossAmount || '').trim();
  const signatureKey = String(payload?.signature_key || payload?.signature || '').trim();

  if (!signatureKey || !orderId || !statusCode || !grossAmount || !config.serverKey) {
    return false;
  }

  const hashPayload = `${orderId}${statusCode}${grossAmount}${config.serverKey}`;
  const expectedSignature = crypto.createHash('sha512').update(hashPayload).digest('hex');

  try {
    const receivedBuf = Buffer.from(signatureKey, 'utf-8');
    const expectedBuf = Buffer.from(expectedSignature, 'utf-8');
    return (
      receivedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(receivedBuf, expectedBuf)
    );
  } catch {
    return false;
  }
}

/**
 * Normalisasi payload callback webhook Midtrans ke format standar PlayGo
 */
function normalizeMidtransCallbackPayload(payload) {
  const orderId = String(payload?.order_id || payload?.orderId || '').trim();
  const transactionStatus = String(payload?.transaction_status || '').toLowerCase().trim();
  const fraudStatus = String(payload?.fraud_status || '').toLowerCase().trim();
  const paymentType = String(payload?.payment_type || '').toLowerCase().trim();
  const statusCode = String(payload?.status_code || '').trim();

  let resultCode = '01'; // Default: PENDING
  let statusMessage = payload?.status_message || transactionStatus || 'PENDING';

  if (transactionStatus === 'settlement') {
    resultCode = '00';
    statusMessage = 'SUCCESS';
  } else if (transactionStatus === 'capture') {
    if (fraudStatus === 'accept' || !fraudStatus) {
      resultCode = '00';
      statusMessage = 'SUCCESS';
    } else {
      resultCode = '02';
      statusMessage = `CAPTURE_${fraudStatus.toUpperCase()}`;
    }
  } else if (['deny', 'cancel', 'expire', 'failure'].includes(transactionStatus)) {
    resultCode = '02';
    statusMessage = transactionStatus.toUpperCase();
  }

  return {
    gateway: 'midtrans',
    merchantOrderId: orderId,
    amount: payload?.gross_amount ? Number(payload.gross_amount) : null,
    merchantCode: payload?.merchant_id || null,
    resultCode,
    statusCode: resultCode,
    statusMessage,
    reference: payload?.transaction_id || null,
    signature: payload?.signature_key || null,
    paymentMethod: paymentType || 'midtrans',
    rawStatus: transactionStatus,
    rawFraudStatus: fraudStatus
  };
}

/**
 * Cek status transaksi via Midtrans Status API v2
 * GET https://api.sandbox.midtrans.com/v2/{order_id}/status
 */
async function checkMidtransStatus(orderId) {
  const config = getMidtransConfig();
  const isDummyKey =
    !config.serverKey ||
    config.serverKey.includes('sandbox-key') ||
    config.serverKey.includes('test-key') ||
    config.serverKey.startsWith('SB-Mid-server-playgo');

  if (!config.isConfigured || process.env.NODE_ENV === 'test' || isDummyKey) {
    return {
      statusCode: '01',
      status: '01',
      resultCode: '01',
      statusMessage: 'PENDING_SIMULATION',
      amount: null
    };
  }

  try {
    const basicAuthHeader = `Basic ${Buffer.from(`${config.serverKey}:`).toString('base64')}`;
    const res = await fetch(config.statusUrl(orderId), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: basicAuthHeader
      }
    });

    if (!res.ok) {
      return {
        statusCode: '01',
        status: '01',
        resultCode: '01',
        statusMessage: `Midtrans Status Error (${res.status})`
      };
    }

    const data = await res.json();
    const transactionStatus = String(data?.transaction_status || '').toLowerCase().trim();
    const fraudStatus = String(data?.fraud_status || '').toLowerCase().trim();

    let resultCode = '01';
    if (transactionStatus === 'settlement') {
      resultCode = '00';
    } else if (transactionStatus === 'capture' && (fraudStatus === 'accept' || !fraudStatus)) {
      resultCode = '00';
    } else if (['deny', 'cancel', 'expire', 'failure'].includes(transactionStatus)) {
      resultCode = '02';
    }

    return {
      statusCode: resultCode,
      status: resultCode,
      resultCode,
      statusMessage: data.status_message || transactionStatus.toUpperCase(),
      amount: data.gross_amount ? Number(data.gross_amount) : null,
      raw: data
    };
  } catch (err) {
    console.warn('[MIDTRANS CHECK STATUS ERROR]', err.message);
    return {
      statusCode: '01',
      status: '01',
      resultCode: '01',
      statusMessage: err.message
    };
  }
}

module.exports = {
  MIDTRANS_PAYMENT_METHODS,
  findPaymentMethodMeta,
  getMidtransConfig,
  getPaymentMethods,
  createInvoice,
  verifyMidtransCallback,
  normalizeMidtransCallbackPayload,
  checkMidtransStatus,
  buildQrImageUrl
};
