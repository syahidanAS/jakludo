// Kunci chat end-to-end per user (docs/RENCANA-E2EE-CHAT.md). Server hanya menyimpan public key dan private key
// yang sudah dibungkus. Pembukaan dan enkripsi pesan terjadi di browser.
//
// Mode private key aktif:
//   'password' : dibungkus klien dengan kunci turunan dari password login. Server tidak bisa membukanya.
//   'server'   : dibungkus server (CHAT_SERVER_KEY atau data/chat-server.key). Untuk user tanpa password, dan kunci
//                sementara setelah reset password admin sampai user login lagi.
// Mode 'lost' hanya untuk sisa tahap 1 (baris lama); saat dibaca langsung diubah menjadi 'server' (versi tetap).
//
// Riwayat (user_chat_key_history): setiap versi yang sudah diganti. Public key disimpan untuk semua versi supaya
// pesan lama bisa dibuka lawan bicara. Private key hanya disimpan untuk versi mode server (dibungkus server),
// sehingga pemiliknya masih bisa membaca pesan lama itu. Versi mode password yang direset admin tidak punya
// private key lagi, jadi pesan yang hanya bisa dibuka dengannya tampil "kunci lama".
//
// Peralihan versi:
//   server -> password (login pertama dengan password, atau ganti password): pasangan baru, versi naik.
//   password -> reset admin: versi naik, kunci mode server sementara dibuat (supaya teman tetap bisa mengirim DM).
//   password -> ganti password: pasangan sama dibungkus ulang, versi tetap.
//
// Penulisan write-through: DB dulu (runPg atau transaksi milik pemanggil), memori setelah sukses.
// Pembuatan kunci mode server dilakukan malas saat user pertama kali butuh kunci (GET /me atau public key).
'use strict';

const appConfig = require('../../core/config');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { runPg, runPgTransaction, persistLocalFallback, getPool, DATA_DIR } = require('../../core/db');

const SPKI_P256_BYTES = 91;          // public key ECDH P-256 format SPKI DER
const WRAPPED_MAX_BYTES = 512;       // private key PKCS8 P-256 (~138 byte) + tag AES-GCM
const IV_BYTES = 12;
const SALT_BYTES = 16;
const PBKDF2_MIN_ITERATIONS = 100000;
const PBKDF2_MAX_ITERATIONS = 10000000;
const SERVER_KEY_FILE = path.join(DATA_DIR, 'chat-server.key');

// Keadaan kunci di memori: userId -> baris kunci aktif; userId -> Map(versi -> baris riwayat)
const state = {
  keysByUser: new Map(),
  historyByUser: new Map()
};

// Dipakai pemanggil (updateUserProfile) untuk membatalkan transaksi bila versi kunci berubah.
const CONFLICT_MESSAGE = 'Kunci chat sudah berubah. Muat ulang halaman lalu coba lagi.';

class ChatKeyConflictError extends Error {
  constructor(message = CONFLICT_MESSAGE) {
    super(message);
    this.name = 'ChatKeyConflictError';
    this.status = 409;
    this.chatKeyConflict = true;
  }
}

function isCanonicalBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  return Buffer.from(value, 'base64').toString('base64') === value;
}

function decodedLength(value) {
  return Buffer.from(value, 'base64').length;
}

// Validasi bentuk kunci dari klien. Bentuk saja: server tidak bisa memeriksa isi yang terbungkus.
function parseOwnKeyPayload(input = {}) {
  const { publicKey, wrappedPrivateKey, wrapIv, kdfSalt, kdfIterations } = input;
  if (!isCanonicalBase64(publicKey) || decodedLength(publicKey) !== SPKI_P256_BYTES) {
    return { error: 'Public key chat tidak valid.' };
  }
  if (!isCanonicalBase64(wrappedPrivateKey) || decodedLength(wrappedPrivateKey) > WRAPPED_MAX_BYTES) {
    return { error: 'Private key chat tidak valid.' };
  }
  if (!isCanonicalBase64(wrapIv) || decodedLength(wrapIv) !== IV_BYTES) {
    return { error: 'IV kunci chat tidak valid.' };
  }
  if (!isCanonicalBase64(kdfSalt) || decodedLength(kdfSalt) !== SALT_BYTES) {
    return { error: 'Salt kunci chat tidak valid.' };
  }
  const iterations = Number(kdfIterations);
  if (!Number.isInteger(iterations) || iterations < PBKDF2_MIN_ITERATIONS || iterations > PBKDF2_MAX_ITERATIONS) {
    return { error: 'Jumlah iterasi kunci chat tidak valid.' };
  }
  return { value: { publicKey, wrappedPrivateKey, wrapIv, kdfSalt, kdfIterations: iterations } };
}

function rowFromDb(r) {
  return {
    userId: r.user_id,
    keyVersion: Number(r.key_version),
    mode: r.mode,
    publicKey: r.public_key || '',
    wrappedPrivateKey: r.wrapped_private_key || '',
    wrapIv: r.wrap_iv || '',
    kdfSalt: r.kdf_salt || null,
    kdfIterations: r.kdf_iterations == null ? null : Number(r.kdf_iterations),
    updatedAt: Number(r.updated_at)
  };
}

function historyRowFromDb(r) {
  return {
    userId: r.user_id,
    keyVersion: Number(r.key_version),
    mode: r.mode,
    publicKey: r.public_key || '',
    wrappedPrivateKey: r.wrapped_private_key || '',
    wrapIv: r.wrap_iv || '',
    retiredAt: Number(r.retired_at)
  };
}

function getRow(userId) {
  return state.keysByUser.get(userId) || null;
}

// Riwayat satu user, urut versi naik.
function historyOf(userId) {
  const versions = state.historyByUser.get(userId);
  if (!versions) return [];
  return [...versions.values()].sort((a, b) => a.keyVersion - b.keyVersion);
}

// Baris aktif yang akan diganti dicatat ke riwayat. Private key hanya dibawa bila mode server.
function retiredRowFrom(row, retiredAt) {
  const keepPrivate = row.mode === 'server';
  return {
    userId: row.userId,
    keyVersion: row.keyVersion,
    mode: row.mode,
    publicKey: row.publicKey,
    wrappedPrivateKey: keepPrivate ? row.wrappedPrivateKey : '',
    wrapIv: keepPrivate ? row.wrapIv : '',
    retiredAt
  };
}

function rememberRetired(retired) {
  if (!state.historyByUser.has(retired.userId)) state.historyByUser.set(retired.userId, new Map());
  state.historyByUser.get(retired.userId).set(retired.keyVersion, retired);
}

// ==========================================
// KUNCI SERVER (mode 'server')
// ==========================================

let serverKeyCache = null;

function loadServerKey() {
  if (serverKeyCache) return serverKeyCache;
  const fromEnv = appConfig.chat.serverKey;
  if (fromEnv) {
    const buf = Buffer.from(fromEnv, 'base64');
    if (buf.length !== 32) throw new Error('CHAT_SERVER_KEY harus 32 byte dalam base64.');
    serverKeyCache = buf;
    return buf;
  }
  if (!fs.existsSync(SERVER_KEY_FILE)) {
    fs.mkdirSync(path.dirname(SERVER_KEY_FILE), { recursive: true });
    try {
      fs.writeFileSync(SERVER_KEY_FILE, crypto.randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err; // proses lain membuatnya lebih dulu; baca berkas itu
    }
  }
  const buf = Buffer.from(fs.readFileSync(SERVER_KEY_FILE, 'utf8').trim(), 'base64');
  if (buf.length !== 32) throw new Error('chat-server.key rusak: harus 32 byte.');
  serverKeyCache = buf;
  return buf;
}

function wrapWithServerKey(plainBuf) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadServerKey(), iv);
  const body = Buffer.concat([cipher.update(plainBuf), cipher.final(), cipher.getAuthTag()]);
  return { wrapped: body.toString('base64'), iv: iv.toString('base64') };
}

function unwrapWithServerKey(wrappedB64, ivB64) {
  const body = Buffer.from(wrappedB64, 'base64');
  const tag = body.subarray(body.length - 16);
  const data = body.subarray(0, body.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', loadServerKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

// Pasangan kunci baru untuk mode server. Private key langsung dibungkus; tidak pernah disimpan polos.
function newServerKeyMaterial() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const wrapped = wrapWithServerKey(privateKey.export({ type: 'pkcs8', format: 'der' }));
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    wrappedPrivateKey: wrapped.wrapped,
    wrapIv: wrapped.iv
  };
}

// Membuat baris kunci mode server bila user belum punya, atau mengubah baris 'lost' sisa tahap 1 menjadi mode server.
// Aman dipanggil berulang dan paralel: INSERT ... ON CONFLICT lalu membaca ulang baris dari DB.
async function ensureServerKeyRow(userId) {
  const existing = getRow(userId);
  if (existing && existing.mode !== 'lost') return existing;

  const material = newServerKeyMaterial();
  const now = Date.now();

  if (getPool()) {
    await runPg(
      `INSERT INTO user_chat_keys
        (user_id, key_version, mode, public_key, wrapped_private_key, wrap_iv, kdf_salt, kdf_iterations, updated_at)
       VALUES ($1, 1, 'server', $2, $3, $4, NULL, NULL, $5)
       ON CONFLICT (user_id) DO UPDATE SET
         mode = 'server',
         public_key = EXCLUDED.public_key,
         wrapped_private_key = EXCLUDED.wrapped_private_key,
         wrap_iv = EXCLUDED.wrap_iv,
         kdf_salt = NULL,
         kdf_iterations = NULL,
         updated_at = EXCLUDED.updated_at
       WHERE user_chat_keys.mode = 'lost'`,
      [userId, material.publicKey, material.wrappedPrivateKey, material.wrapIv, now]
    );
    // Baca ulang dari DB: bila ada pembuat paralel, baris yang menang yang dipakai
    const { rows } = await getPool().query('SELECT * FROM user_chat_keys WHERE user_id = $1', [userId]);
    if (rows[0]) state.keysByUser.set(userId, rowFromDb(rows[0]));
    return getRow(userId);
  }

  const row = {
    userId,
    keyVersion: existing ? existing.keyVersion : 1,
    mode: 'server',
    publicKey: material.publicKey,
    wrappedPrivateKey: material.wrappedPrivateKey,
    wrapIv: material.wrapIv,
    kdfSalt: null,
    kdfIterations: null,
    updatedAt: now
  };
  state.keysByUser.set(userId, row);
  persistLocalFallback();
  return row;
}

// Private key mode server untuk user (dipakai klien hanya saat user sendiri login)
function serverPrivateKeyBase64(row) {
  return unwrapWithServerKey(row.wrappedPrivateKey, row.wrapIv).toString('base64');
}

// Private key riwayat mode server milik user sendiri (sudah dibuka server, dikirim lewat TLS).
function retiredServerPrivateKeys(userId) {
  return historyOf(userId)
    .filter(r => r.mode === 'server' && r.wrappedPrivateKey)
    .map(r => ({
      keyVersion: r.keyVersion,
      privateKey: unwrapWithServerKey(r.wrappedPrivateKey, r.wrapIv).toString('base64')
    }));
}

// ==========================================
// BACA UNTUK KLIEN
// ==========================================

// Kunci milik user sendiri. Mode password: blob terbungkus (klien membuka). Mode server: private key (lewat TLS).
// history: private key versi mode server yang sudah diganti (klien memakainya untuk pesan lama).
async function getOwnKeyForClient(userId) {
  const row = await ensureServerKeyRow(userId);
  const base = { keyVersion: row.keyVersion, mode: row.mode, publicKey: row.publicKey };
  const history = retiredServerPrivateKeys(userId);
  if (row.mode === 'password') {
    return {
      ...base,
      wrappedPrivateKey: row.wrappedPrivateKey,
      wrapIv: row.wrapIv,
      kdfSalt: row.kdfSalt,
      kdfIterations: row.kdfIterations,
      history
    };
  }
  return { ...base, privateKey: serverPrivateKeyBase64(row), history };
}

// Public key untuk lawan bicara (versi aktif).
async function getPublicKeysFor(userIds) {
  const out = new Map();
  for (const userId of userIds) {
    const row = await ensureServerKeyRow(userId);
    out.set(userId, { userId, keyVersion: row.keyVersion, mode: row.mode, publicKey: row.publicKey });
  }
  return out;
}

// Semua public key yang pernah dipakai user, termasuk versi aktif, urut versi naik. Dipakai klien untuk
// membuka pesan yang dikirim atau diterima dengan versi lama lawan bicara.
async function getPublicKeyHistoryFor(userId) {
  const row = await ensureServerKeyRow(userId);
  const past = historyOf(userId).map(r => ({ keyVersion: r.keyVersion, publicKey: r.publicKey }));
  return [...past, { keyVersion: row.keyVersion, publicKey: row.publicKey }].sort((a, b) => a.keyVersion - b.keyVersion);
}

// ==========================================
// TULIS
// ==========================================

function buildOwnRow(userId, keyVersion, parsed) {
  return {
    userId,
    keyVersion,
    mode: 'password',
    publicKey: parsed.publicKey,
    wrappedPrivateKey: parsed.wrappedPrivateKey,
    wrapIv: parsed.wrapIv,
    kdfSalt: parsed.kdfSalt,
    kdfIterations: parsed.kdfIterations,
    updatedAt: Date.now()
  };
}

// Menyimpan kunci mode password (dari server mode, ganti password, atau pertama kali).
// Aturan:
//   - belum ada kunci: versi 1.
//   - mode server: wajib pasangan BARU (public key berbeda), versi naik; baris server lama diarsipkan.
//   - mode password (atau sisa lost): public key harus sama, versi tetap (bungkus ulang).
function planOwnKeyWrite(userId, input, expectedVersion) {
  const parsed = parseOwnKeyPayload(input);
  if (parsed.error) return { error: parsed.error, status: 400 };
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    return { error: 'Versi kunci chat (expectedVersion) wajib diisi.', status: 400 };
  }
  const current = getRow(userId);
  if (!current) {
    if (expectedVersion !== 1) return { error: CONFLICT_MESSAGE, status: 409 };
    return { row: buildOwnRow(userId, 1, parsed.value), expectedVersion, archive: null };
  }
  if (current.keyVersion !== expectedVersion) {
    return { error: CONFLICT_MESSAGE, status: 409 };
  }
  if (current.mode === 'server') {
    if (parsed.value.publicKey === current.publicKey) {
      return { error: 'Kunci chat baru harus berbeda dari kunci server.', status: 400 };
    }
    return {
      row: buildOwnRow(userId, current.keyVersion + 1, parsed.value),
      expectedVersion,
      archive: retiredRowFrom(current, Date.now())
    };
  }
  if (current.mode !== 'lost' && current.publicKey !== parsed.value.publicKey) {
    return { error: 'Kunci chat tidak cocok dengan kunci yang tersimpan. Muat ulang halaman.', status: 409 };
  }
  return { row: buildOwnRow(userId, current.keyVersion, parsed.value), expectedVersion, archive: null };
}

// SQL upsert bersyarat: hanya menulis bila versi masih sesuai rencana (atomik di DB).
const UPSERT_OWN_KEY_SQL = `
  INSERT INTO user_chat_keys
    (user_id, key_version, mode, public_key, wrapped_private_key, wrap_iv, kdf_salt, kdf_iterations, updated_at)
  VALUES ($1, $2, 'password', $3, $4, $5, $6, $7, $8)
  ON CONFLICT (user_id) DO UPDATE SET
    key_version = EXCLUDED.key_version,
    mode = 'password',
    public_key = EXCLUDED.public_key,
    wrapped_private_key = EXCLUDED.wrapped_private_key,
    wrap_iv = EXCLUDED.wrap_iv,
    kdf_salt = EXCLUDED.kdf_salt,
    kdf_iterations = EXCLUDED.kdf_iterations,
    updated_at = EXCLUDED.updated_at
  WHERE user_chat_keys.key_version = $9
    AND (user_chat_keys.mode IN ('lost', 'server') OR user_chat_keys.public_key = EXCLUDED.public_key)`;

const ARCHIVE_KEY_SQL = `
  INSERT INTO user_chat_key_history
    (user_id, key_version, mode, public_key, wrapped_private_key, wrap_iv, retired_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7)
  ON CONFLICT (user_id, key_version) DO NOTHING`;

function archiveParams(retired) {
  return [retired.userId, retired.keyVersion, retired.mode, retired.publicKey, retired.wrappedPrivateKey, retired.wrapIv, retired.retiredAt];
}

function upsertParams(row, expectedVersion) {
  return [
    row.userId,
    row.keyVersion,
    row.publicKey,
    row.wrappedPrivateKey,
    row.wrapIv,
    row.kdfSalt,
    row.kdfIterations,
    row.updatedAt,
    expectedVersion
  ];
}

// Dipanggil di dalam transaksi milik pemanggil. Melempar ChatKeyConflictError bila versi tidak cocok (transaksi batal).
async function writeOwnKeyTx(client, plan) {
  if (plan.archive) await client.query(ARCHIVE_KEY_SQL, archiveParams(plan.archive));
  const result = await client.query(UPSERT_OWN_KEY_SQL, upsertParams(plan.row, plan.expectedVersion));
  if (result.rowCount !== 1) throw new ChatKeyConflictError();
}

function applyOwnKeyToState(plan) {
  if (plan.archive) rememberRetired(plan.archive);
  state.keysByUser.set(plan.row.userId, plan.row);
  persistLocalFallback();
}

// Simpan dari endpoint PUT /api/chat-keys/me
async function saveOwnKey(userId, input, expectedVersion) {
  const plan = planOwnKeyWrite(userId, input, expectedVersion);
  if (plan.error) return plan;
  if (getPool()) {
    try {
      await runPgTransaction(client => writeOwnKeyTx(client, plan));
    } catch (err) {
      if (err.chatKeyConflict) return { error: err.message, status: 409 };
      throw err;
    }
  }
  applyOwnKeyToState(plan);
  return { row: plan.row };
}

// Reset password admin: kunci mode password diarsipkan (public key saja, private key dibuang) dan diganti
// kunci mode server baru dengan versi berikutnya. Teman tetap bisa mengirim DM; saat user login dengan
// password, kunci server itu diganti pasangan baru dari browser. Null bila user tidak punya kunci mode password.
function planKeyReset(userId) {
  const current = getRow(userId);
  if (!current || current.mode !== 'password') return null;
  const now = Date.now();
  const material = newServerKeyMaterial();
  return {
    archive: retiredRowFrom(current, now),
    expectedVersion: current.keyVersion,
    row: {
      userId,
      keyVersion: current.keyVersion + 1,
      mode: 'server',
      publicKey: material.publicKey,
      wrappedPrivateKey: material.wrappedPrivateKey,
      wrapIv: material.wrapIv,
      kdfSalt: null,
      kdfIterations: null,
      updatedAt: now
    }
  };
}

const RESET_KEY_SQL = `
  UPDATE user_chat_keys
  SET key_version = $2 + 1, mode = 'server', public_key = $3, wrapped_private_key = $4, wrap_iv = $5,
      kdf_salt = NULL, kdf_iterations = NULL, updated_at = $6
  WHERE user_id = $1 AND key_version = $2 AND mode = 'password'`;

async function resetKeyTx(client, plan) {
  await client.query(ARCHIVE_KEY_SQL, archiveParams(plan.archive));
  const r = plan.row;
  const result = await client.query(RESET_KEY_SQL, [r.userId, plan.expectedVersion, r.publicKey, r.wrappedPrivateKey, r.wrapIv, r.updatedAt]);
  if (result.rowCount !== 1) throw new ChatKeyConflictError();
}

function applyKeyResetToState(plan) {
  rememberRetired(plan.archive);
  state.keysByUser.set(plan.row.userId, plan.row);
}

function forgetUserInState(userId) {
  state.keysByUser.delete(userId);
  state.historyByUser.delete(userId);
}

// ==========================================
// STATE SLICE (persistensi lokal dan hidrasi PostgreSQL)
// ==========================================

const stateSlice = {
  name: 'chatKeys',
  dump: () => ({
    keys: Array.from(state.keysByUser.values()).map(row => ({ ...row })),
    history: Array.from(state.historyByUser.values()).flatMap(versions => [...versions.values()]).map(row => ({ ...row }))
  }),
  load: dump => {
    for (const row of dump.keys || []) state.keysByUser.set(row.userId, row);
    for (const row of dump.history || []) rememberRetired(row);
  },
  fetch: async activePool => ({
    keys: (await activePool.query('SELECT * FROM user_chat_keys')).rows,
    history: (await activePool.query('SELECT * FROM user_chat_key_history')).rows
  }),
  apply: res => {
    state.keysByUser.clear();
    state.historyByUser.clear();
    for (const r of res.keys) state.keysByUser.set(r.user_id, rowFromDb(r));
    for (const r of res.history) rememberRetired(historyRowFromDb(r));
  }
};

module.exports = {
  stateSlice,
  ChatKeyConflictError,
  parseOwnKeyPayload,
  ensureServerKeyRow,
  getOwnKeyForClient,
  getPublicKeysFor,
  getPublicKeyHistoryFor,
  getRow,
  saveOwnKey,
  planOwnKeyWrite,
  writeOwnKeyTx,
  applyOwnKeyToState,
  planKeyReset,
  resetKeyTx,
  applyKeyResetToState,
  forgetUserInState,
  // untuk tes dan pemakai kunci server lain (tidak diekspor ke modul lain selain users/index.js)
  _internal: { loadServerKey, wrapWithServerKey, unwrapWithServerKey, SERVER_KEY_FILE }
};
