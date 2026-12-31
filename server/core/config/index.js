// Satu-satunya pintu config server. Semua env dan default-nya ada di load() di bawah;
// kode lain membaca objek `config` (mis. config.db.poolConfig, config.payments.gateway), bukan process.env.
//
// Config dimuat sekali saat modul di-require. reload() memuat ulang dari process.env ke objek yang sama
// (dipanggil otomatis saat .env dimuat ulang di dev, dan oleh tes yang mengubah process.env).
// Menambah config baru: tambah satu baris di load(), mis. `port: str(env.PORT, 5172)`.
'use strict';

const path = require('path');

const isBlank = raw => raw === undefined || raw === null || raw === '';
// Kosong atau tidak diset memakai default; selain itu nilai env menimpa default
const str = (raw, def = '') => (isBlank(raw) ? def : String(raw));
const trim = (raw, def = '') => (isBlank(raw) ? def : String(raw).trim());
// Nilai dari .env yang mungkin masih berkutip ("abc" atau 'abc')
const unquote = raw => trim(raw).replace(/^['"]|['"]$/g, '');
// Number(raw), jadi string non-angka menjadi NaN
const toNum = (raw, def) => (isBlank(raw) ? def : Number(raw));
// Benar hanya untuk 'true' atau '1'
const toBool = raw => raw === 'true' || raw === '1';
// Daftar dipisah koma, tiap item di-trim, item kosong dibuang
const toList = (raw, def) => str(raw, def).split(',').map(s => s.trim()).filter(Boolean);
// Milidetik >= 0; kosong, negatif atau tidak valid memakai default
const toMs = (raw, def) => {
  const value = Number(raw);
  return raw === undefined || String(raw).trim() === '' || !Number.isFinite(value) || value < 0 ? def : value;
};
// Angka bulat dalam batas [min, max]; di luar itu memakai default
const clampInt = (raw, min, max, def) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= min ? Math.min(max, Math.floor(n)) : def;
};

function load(env = process.env) {
  const nodeEnv = str(env.NODE_ENV);
  const isTest = nodeEnv === 'test';
  const trustProxy = str(env.TRUST_PROXY, '0');
  const secretKey = trim(env.RECAPTCHA_SECRET_KEY);
  const minScore = Number(str(env.RECAPTCHA_MIN_SCORE, 0.5));
  const emailFlag = String(env.REQUIRE_EMAIL_VERIFICATION ?? '').trim().toLowerCase();
  const pollMs = Number(env.EMAIL_QUEUE_POLL_MS);
  const backoffMs = Number(env.EMAIL_QUEUE_BASE_BACKOFF_MS);
  const gateway = str(env.PAYMENT_GATEWAY, 'midtrans').trim().toLowerCase();
  const dokuClientId = String(str(env.DOKU_CLIENT_ID) || str(env.DOKU_MERCHANT_CODE)).trim();

  return {
    runtime: { isTest, isProduction: nodeEnv === 'production' },
    server: {
      port: str(env.PORT, 5172),
      // Nilai untuk app.set('trust proxy'); null = tidak dipasang
      trustProxy: trustProxy === '0' ? null : Number(trustProxy) || trustProxy,
      // Daftar origin CORS; null = CORS tidak dibuka
      corsOrigin: env.CORS_ORIGIN ? String(env.CORS_ORIGIN).split(',').map(s => s.trim()) : null,
      ffmpegPath: str(env.FFMPEG_PATH)
    },
    app: {
      publicUrl: str(env.PUBLIC_URL),
      appUrl: str(env.APP_URL),
      // PUBLIC_URL atau APP_URL, di-trim dan tanpa garis miring di akhir
      baseUrl: String(str(env.PUBLIC_URL) || str(env.APP_URL)).trim().replace(/\/+$/, '')
    },
    paths: { dataDir: str(env.JAKLUDO_DATA_DIR, path.join(__dirname, '..', '..', 'data')) },
    // Konfigurasi pg.Pool, atau null bila PostgreSQL tidak dikonfigurasi (mode state lokal)
    db: { poolConfig: buildPoolConfig(env) },
    admin: {
      usernames: toList(env.ADMIN_USERNAMES, 'admin'),
      quizUsernames: toList(env.QUIZ_ADMIN_USERNAMES, 'admin'),
      quizKey: str(env.QUIZ_ADMIN_KEY),
      basicRegisterUser: trim(env.BASIC_AUTH_REGISTER_USER),
      basicRegisterPass: str(env.BASIC_AUTH_REGISTER_PASS)
    },
    auth: {
      // 1/true atau 0/false; nilai lain atau kosong = wajib kecuali NODE_ENV=test
      requireEmailVerification: ['1', 'true'].includes(emailFlag) || (!['0', 'false'].includes(emailFlag) && !isTest),
      rateLimits: {
        register: toNum(env.REGISTER_RATE_LIMIT, 30),
        googleAuth: toNum(env.GOOGLE_AUTH_RATE_LIMIT, 30),
        basicRegister: toNum(env.BASIC_REGISTER_RATE_LIMIT, 60),
        availability: toNum(env.AVAILABILITY_RATE_LIMIT, 120),
        verifyEmail: toNum(env.VERIFY_EMAIL_RATE_LIMIT, 30),
        resendVerify: toNum(env.RESEND_VERIFY_RATE_LIMIT, 10)
      }
    },
    chat: { serverKey: trim(env.CHAT_SERVER_KEY) },
    rooms: {
      restoreMaxAgeMs: toMs(env.ROOM_RESTORE_MAX_AGE_MS, 30 * 60 * 1000),
      failedSnapshotMaxAgeMs: toMs(env.ROOM_FAILED_SNAPSHOT_MAX_AGE_MS, 7 * 24 * 60 * 60 * 1000)
    },
    ludo: { matchmakingTimeoutMs: Number(env.LUDO_MATCHMAKING_TIMEOUT_MS) || 12000 },
    snakes: {
      humanSearchTimeoutSeconds: toNum(env.SNAKES_HUMAN_SEARCH_TIMEOUT, 15),
      botFallbackEnabled: env.SNAKES_BOT_FALLBACK_ENABLED !== 'false',
      maxPlayers: toNum(env.SNAKES_MAX_PLAYERS, 4),
      queueExpirySeconds: toNum(env.SNAKES_QUEUE_EXPIRY, 60),
      turnTimeoutSeconds: toNum(env.SNAKES_TURN_TIMEOUT, 30),
      botDelayMinMs: toNum(env.SNAKES_BOT_DELAY_MIN_MS, 2000),
      botDelayMaxMs: toNum(env.SNAKES_BOT_DELAY_MAX_MS, 2800),
      disconnectGraceMs: toNum(env.SNAKES_DISCONNECT_GRACE_MS, 60000),
      lobbyExpireMs: toNum(env.SNAKES_LOBBY_EXPIRE_MS, 5 * 60 * 1000)
    },
    chess: {
      disconnectGraceMs: toNum(env.CHESS_DISCONNECT_GRACE_MS, 60000),
      lobbyExpireMs: toNum(env.CHESS_LOBBY_EXPIRE_MS, 5 * 60 * 1000),
      eloKFactor: toNum(env.CHESS_ELO_K_FACTOR, 32)
    },
    shop: {
      // 'false' = batas pembelian bulanan dimatikan (pembelian tetap dicatat)
      monthlyItemPurchaseLimitEnabled: env.MONTHLY_ITEM_PURCHASE_LIMIT_ENABLED !== 'false',
      monthlyItemPurchaseLimit: Math.max(1, Number(env.MONTHLY_ITEM_PURCHASE_LIMIT) || 10)
    },
    s3: {
      presignTtlSec: toNum(env.S3_PRESIGN_TTL_SEC, 600),
      // Setelan klien S3, atau null bila endpoint/kredensial belum lengkap
      settings: buildS3Settings(env)
    },
    google: { clientId: str(env.GOOGLE_CLIENT_ID), clientSecret: str(env.GOOGLE_CLIENT_SECRET) },
    recaptcha: {
      siteKey: trim(env.RECAPTCHA_SITE_KEY),
      secretKey,
      minScore: Number.isNaN(minScore) ? 0.5 : minScore,
      isConfigured: Boolean(secretKey)
    },
    payments: {
      // 'midtrans' | 'doku' | 'duitku'; nilai lain jatuh ke midtrans
      gateway: gateway === 'duitku' || gateway === 'doku' ? gateway : 'midtrans',
      midtrans: {
        serverKey: unquote(env.MIDTRANS_SERVER_KEY),
        clientKey: unquote(env.MIDTRANS_CLIENT_KEY),
        merchantId: unquote(env.MIDTRANS_MERCHANT_ID),
        isProduction: toBool(env.MIDTRANS_IS_PRODUCTION),
        simulation: env.MIDTRANS_SIMULATION === 'true',
        liveTest: env.MIDTRANS_LIVE_TEST === '1'
      },
      duitku: {
        merchantCode: str(env.DUITKU_MERCHANT_CODE),
        apiKey: str(env.DUITKU_API_KEY),
        isProduction: toBool(env.DUITKU_IS_PRODUCTION),
        callbackUrl: str(env.DUITKU_CALLBACK_URL),
        returnUrl: str(env.DUITKU_RETURN_URL),
        liveTest: env.DUITKU_LIVE_TEST === '1'
      },
      doku: {
        clientId: dokuClientId,
        secretKey: String(str(env.DOKU_SECRET_KEY) || str(env.DOKU_API_KEY)).trim(),
        merchantCode: String(str(env.DOKU_MERCHANT_CODE) || dokuClientId).trim(),
        isProduction: toBool(env.DOKU_IS_PRODUCTION),
        callbackUrl: trim(env.DOKU_CALLBACK_URL),
        returnUrl: trim(env.DOKU_RETURN_URL),
        liveTest: env.DOKU_LIVE_TEST === '1'
      }
    },
    email: {
      // 'smtp' | 'log' | 'memory' | 'disabled'; kosong = otomatis
      driver: String(env.EMAIL_DRIVER || '').trim().toLowerCase(),
      from: trim(env.EMAIL_FROM),
      fromName: str(env.EMAIL_FROM_NAME, 'PlayGo'),
      replyTo: trim(env.EMAIL_REPLY_TO),
      allowRealInTest: env.ALLOW_REAL_EMAIL_IN_TEST === '1',
      // Kunci tanda tangan unsubscribe: EMAIL_UNSUBSCRIBE_SECRET > SESSION_SECRET > SMTP_PASS
      unsubscribeSecret: String(str(env.EMAIL_UNSUBSCRIBE_SECRET) || str(env.SESSION_SECRET) || str(env.SMTP_PASS)).trim(),
      smtp: {
        host: str(env.SMTP_HOST),
        port: Number(env.SMTP_PORT) || 587,
        // true/false bila SMTP_SECURE diisi; null = ikut port (465)
        secure: env.SMTP_SECURE ? ['1', 'true', 'yes'].includes(String(env.SMTP_SECURE).toLowerCase()) : null,
        user: str(env.SMTP_USER),
        pass: str(env.SMTP_PASS)
      },
      queue: {
        pollMs: Number.isFinite(pollMs) && pollMs >= 20 ? pollMs : isTest ? 150 : 3000,
        concurrency: clampInt(env.EMAIL_QUEUE_CONCURRENCY, 1, 10, 2),
        maxAttempts: clampInt(env.EMAIL_QUEUE_MAX_ATTEMPTS, 1, 20, 5),
        baseBackoffMs: Number.isFinite(backoffMs) && backoffMs >= 10 ? backoffMs : isTest ? 30 : 15000
      }
    },
    testing: {
      // Rate limit dimatikan saat NODE_ENV=test kecuali ENABLE_RATE_LIMIT_IN_TEST=1
      skipRateLimit: isTest && env.ENABLE_RATE_LIMIT_IN_TEST !== '1'
    }
  };
}

// URL postgres:// yang aman walaupun password mengandung @, #, !, :, /, % yang membuat `new URL()` gagal
function parseDatabaseUrl(rawUrl) {
  const match = String(rawUrl || '').trim().match(/^postgres(?:ql)?:\/\/([^:]+):(.+)@([^@/:]+)(?::(\d+))?\/([^?#]+)(?:\?(.*))?$/i);
  if (!match) return null;
  const [, user, password, host, port, database] = match;
  const decode = s => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  return { host, port: Number(port || 5432), user: decode(user), password: decode(password), database: decode(database) };
}

// Prioritas: PGHOST (dipakai Docker Compose) > DATABASE_URL > PGUSER/POSTGRES_USER ke 127.0.0.1
function buildPoolConfig(env) {
  const connectionString = str(env.DATABASE_URL).trim();
  const host = str(env.PGHOST);
  const rawUser = env.PGUSER || env.POSTGRES_USER || '';
  const database = str(env.PGDATABASE) || env.POSTGRES_DB || '';
  if (!connectionString && !host && !rawUser) return null;

  const sslMode = str(env.PGSSLMODE).toLowerCase();
  const ssl = sslMode === 'require' || sslMode === 'verify-full' ? { rejectUnauthorized: sslMode === 'verify-full' } : undefined;

  let connParams;
  if (host) {
    // Default kredensial mengikuti container postgres; PGPASSWORD kosong dianggap tidak diset
    connParams = {
      host,
      port: Number(str(env.PGPORT) || 5432),
      user: rawUser || str(env.POSTGRES_USER, 'jakludo'),
      password: env.PGPASSWORD || str(env.POSTGRES_PASSWORD, 'jakludo_secret'),
      database: database || str(env.POSTGRES_DB, 'jakludo')
    };
  } else if (connectionString) {
    connParams = parseDatabaseUrl(connectionString) || { connectionString };
  } else {
    connParams = {
      host: '127.0.0.1',
      port: Number(str(env.PGPORT) || str(env.POSTGRES_PORT) || 5432),
      user: rawUser || 'jakludo',
      password: env.PGPASSWORD ?? env.POSTGRES_PASSWORD ?? '',
      database: database || 'jakludo'
    };
  }
  return {
    ...connParams,
    max: toNum(env.PGPOOL_MAX, 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(ssl ? { ssl } : {})
  };
}

// Alias MINIO_* didukung untuk kompatibilitas
function buildS3Settings(env) {
  const endpointOf = raw => {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    return (/^https?:\/\//i.test(clean) ? '' : 'http://') + clean.replace(/\/+$/, '');
  };
  const endpoint = endpointOf(env.S3_ENDPOINT || env.MINIO_ENDPOINT);
  const publicEndpoint = endpointOf(env.S3_PUBLIC_ENDPOINT || env.MINIO_PUBLIC_ENDPOINT) || endpoint;
  const accessKeyId = String(env.S3_ACCESS_KEY || env.MINIO_ACCESS_KEY || env.MINIO_ROOT_USER || '').trim();
  const secretAccessKey = String(env.S3_SECRET_KEY || env.MINIO_SECRET_KEY || env.MINIO_ROOT_PASSWORD || '').trim();
  const bucket = String(env.S3_BUCKET || env.MINIO_BUCKET || 'jakludo').trim();
  const region = str(env.S3_REGION, 'us-east-1').trim();
  const forcePathStyle = String(env.S3_FORCE_PATH_STYLE ?? 'true').toLowerCase() !== 'false';
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { endpoint, publicEndpoint, accessKeyId, secretAccessKey, bucket, region, forcePathStyle };
}

const config = load();

// Muat ulang dari process.env ke objek yang sama, supaya modul yang memegang `config` ikut melihat nilai baru
function reload() {
  const fresh = load();
  for (const group of Object.keys(fresh)) Object.assign(config[group], fresh[group]);
  return config;
}

module.exports = config;
module.exports.load = load;
module.exports.reload = reload;
module.exports.parseDatabaseUrl = parseDatabaseUrl;
