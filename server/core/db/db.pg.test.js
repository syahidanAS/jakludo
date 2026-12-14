// Tes karakterisasi fungsi pemilik data (pengganti db.js lama) terhadap PostgreSQL sungguhan (persiapan rencana Jalur A langkah 6).
//
// Hanya jalan bila JAKLUDO_TEST_DATABASE_URL ada. Tanpa itu semua tes di-skip, jadi npm test tetap
// lewat. Jalankan lewat skrip yang menyalakan container sementara:
//   npm run test:pg   (server/run-pg-tests.cjs)
//
// Tes hanya memakai API publik: objek gabungan loadApi() dari db.pg.reader.test.js (yang memanggil modul pemilik)
// dan modules/economy/store.js. Isi tabel diperiksa lewat SQL,
// dan setiap bagian diuji ulang di proses baru (hidrasi dari PostgreSQL) lalu hasil bacanya dibandingkan.
//
// Tes ini MENGUNCI PERILAKU SEKARANG. Bila ada yang tampak keliru, perilakunya dikunci dan ditandai BUG
// di komentar. Perbaikannya tidak dikerjakan di sini.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { clientKeyPayload } = require('../../testing/chatKeyFixture');

const PG_URL = process.env.JAKLUDO_TEST_DATABASE_URL || '';
const SKIP = PG_URL ? false : 'JAKLUDO_TEST_DATABASE_URL belum diset (jalankan: npm run test:pg)';
const PASSWORD = 'Rahasia#123';
const NEW_PASSWORD = 'Rahasia#456';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Tolak sebelum menyentuh apa pun bila URL bukan milik tes lokal.
function assertSafeTestUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('JAKLUDO_TEST_DATABASE_URL tidak valid.');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error(`Tes menolak protokol "${url.protocol}".`);
  }
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error(`Tes menolak host "${url.hostname}": hanya 127.0.0.1 atau localhost.`);
  }
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!dbName.startsWith('jakludo_test')) {
    throw new Error(`Tes menolak database "${dbName}": nama wajib berawalan jakludo_test.`);
  }
}

// Env diset sebelum modul dimuat, karena core/db membaca JAKLUDO_DATA_DIR saat dimuat.
let db = null;
let economy = null;
let skins = null;
let migrate = null;
let collectReads = null;
let rootDir = null;
let ownsRootDir = false;
let restartSeq = 0;
const READER = path.join(__dirname, 'db.pg.reader.test.js');

if (PG_URL) {
  assertSafeTestUrl(PG_URL);
  process.env.NODE_ENV = 'test';
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('PG') || key === 'DATABASE_URL') delete process.env[key];
  }
  // Folder data milik runner dibersihkan runner. Folder yang dibuat di sini dibersihkan di bawah.
  ownsRootDir = !process.env.JAKLUDO_DATA_DIR;
  rootDir = process.env.JAKLUDO_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-pg-test-'));
  if (!path.resolve(rootDir).startsWith(path.resolve(os.tmpdir()))) {
    throw new Error(`JAKLUDO_DATA_DIR harus berada di folder temp: ${rootDir}`);
  }
  process.env.JAKLUDO_DATA_DIR = rootDir;
  db = require('./db.pg.reader.test').loadApi();
  economy = require('../../modules/economy/store');
  skins = require('../../modules/ludo/skins');
  migrate = require('./migrate');
  ({ collectReads } = require('./db.pg.reader.test'));
  if (ownsRootDir) test.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
}

const ctx = { userIds: [], tokens: [], orderIds: [] };
const track = id => {
  if (id && !ctx.userIds.includes(id)) ctx.userIds.push(id);
  return id;
};

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const q = (text, params = []) => db.getPool().query(text, params).then(r => r.rows);
const scalar = async (text, params = []) => Number((await q(text, params))[0].n);

async function register(username, extra = {}) {
  const res = await db.registerUser({
    username,
    email: `${username}@example.test`,
    password: PASSWORD,
    name: username,
    requireEmailVerification: false,
    ...extra
  });
  if (res.error) throw new Error(`registerUser ${username}: ${res.error}`);
  track(res.user.id);
  if (res.token) ctx.tokens.push(res.token);
  return res;
}

// Geser Date.now sementara (uji kedaluwarsa). Selalu dikembalikan.
async function withClockOffset(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

// Bandingkan hasil baca di proses ini dengan hasil baca di proses baru yang memuat ulang db.js dari PG.
async function restartCheck(label) {
  await db.flush();
  const before = JSON.parse(JSON.stringify(await collectReads(db, economy, ctx, skins)));
  const out = path.join(rootDir, `reads-${++restartSeq}.json`);
  const res = spawnSync(process.execPath, [READER], {
    input: JSON.stringify(ctx),
    env: { ...process.env, JAKLUDO_PG_READ_OUT: out },
    encoding: 'utf8',
    timeout: 120000
  });
  assert.equal(res.status, 0, `${label}: proses baru gagal.\n${res.stderr}`);
  const after = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(after, before, `${label}: hasil baca setelah restart berbeda dari sebelum restart`);
}

const t = (name, fn) => test(name, { skip: SKIP }, fn);

// Akun dan id yang dipakai lintas tes (diisi berurutan, jadi tes berjalan dalam urutan file).
const acc = {};

// ==========================================
// INIT, STATUS, FLUSH, CLOSE
// ==========================================

t('database kosong: tabel inti belum ada sebelum init', async () => {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: PG_URL, max: 1 });
  try {
    const { rows } = await pool.query("SELECT to_regclass('public.users') AS r");
    assert.equal(rows[0].r, null);
  } finally {
    await pool.end();
  }
});

t('init di database kosong menerapkan semua migrasi dan menyemai bot quiz serta katalog', async () => {
  assert.equal(db.getStatus().engine, 'local-fallback');
  await db.init({ env: { DATABASE_URL: PG_URL } });

  const status = db.getStatus();
  assert.equal(status.engine, 'postgresql');
  assert.equal(status.initialized, true);

  const expected = migrate.listMigrationFiles().length;
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM schema_migrations'), expected);

  // Akun bot quiz disemai ke users (auth_type bot), sesuai BOT_PROFILES.
  const { BOT_PROFILES } = require('../../modules/quiz/monsters');
  const botIds = (await q("SELECT id FROM users WHERE auth_type = 'bot'")).map(r => r.id);
  assert.deepEqual([...botIds].sort(), BOT_PROFILES.map(b => b.id).sort());

  // Katalog dari migrasi 016 dan default ekonomi dari migrasi 020.
  assert.ok((await scalar('SELECT COUNT(*)::int AS n FROM shop_items WHERE is_active')) >= 5);
  assert.ok((await scalar('SELECT COUNT(*)::int AS n FROM diamond_packages WHERE is_active')) >= 1);
  const [settings] = await q('SELECT coins_per_diamond FROM economy_settings');
  assert.equal(Number(settings.coins_per_diamond), 100);
});

t('init kedua kali tidak menambah migrasi dan tidak mengubah data', async () => {
  const migrationsBefore = await scalar('SELECT COUNT(*)::int AS n FROM schema_migrations');
  const usersBefore = await scalar('SELECT COUNT(*)::int AS n FROM users');
  await db.init();
  await db.init({ env: { DATABASE_URL: PG_URL } });
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM schema_migrations'), migrationsBefore);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM users'), usersBefore);
  assert.equal(db.getStatus().engine, 'postgresql');
});

t('getStatus melaporkan pendingWrites dan flush mengosongkannya', async () => {
  await register('pg_status_probe');
  await db.flush();
  assert.equal(db.getStatus().pendingWrites, 0);
});

// ==========================================
// REGISTRASI, LOGIN, SESI, VERIFIKASI, GOOGLE
// ==========================================

t('registerUser menulis users, leaderboard, dan sesi ke tabel', async () => {
  const res = await db.registerUser({
    username: 'pg_alice',
    email: 'Alice@Example.test',
    password: PASSWORD,
    name: 'Alice',
    requireEmailVerification: false
  });
  assert.equal(res.error, undefined);
  assert.equal(res.requiresEmailVerification, false);
  assert.ok(res.token);
  acc.alice = res.user.id;
  track(acc.alice);
  ctx.tokens.push(res.token);

  await db.flush();
  const [row] = await q(
    'SELECT username, name, email, auth_type, referral_code, email_verified, password_hash FROM users WHERE id = $1',
    [acc.alice]
  );
  assert.equal(row.username, 'pg_alice');
  assert.equal(row.email, 'alice@example.test');
  assert.equal(row.auth_type, 'password');
  assert.match(row.referral_code, /^\d{6}$/);
  assert.equal(row.email_verified, true);
  assert.match(row.password_hash, /^scrypt:/);

  const [lb] = await q('SELECT points, wins, matches_played FROM leaderboard WHERE user_id = $1', [acc.alice]);
  assert.equal(Number(lb.points), 200);
  assert.equal(Number(lb.wins), 0);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM sessions WHERE user_id = $1', [acc.alice]), 1);

  assert.equal(db.getUserByUsername('PG_ALICE').id, acc.alice);
  assert.equal(db.getUserByToken(res.token).id, acc.alice);
  assert.equal(db.getUserById(acc.alice).email, 'alice@example.test');
});

t('registerUser menolak input tidak valid dan duplikat tanpa menulis ke tabel', async () => {
  const usersBefore = await scalar('SELECT COUNT(*)::int AS n FROM users');
  const short = await db.registerUser({ username: 'ab', email: 'x1@example.test', password: PASSWORD });
  assert.equal(short.error, 'Username harus memiliki panjang 3-20 karakter.');
  const dupUser = await db.registerUser({ username: 'pg_alice', email: 'other@example.test', password: PASSWORD });
  assert.equal(dupUser.error, 'Username sudah digunakan, silakan pilih username lain.');
  const dupEmail = await db.registerUser({ username: 'pg_otheralice', email: 'alice@example.test', password: PASSWORD });
  assert.equal(dupEmail.error, 'Email sudah terdaftar, silakan gunakan email lain.');
  await db.flush();
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM users'), usersBefore);
});

t('loginUser berhasil dengan password benar dan gagal dengan yang salah', async () => {
  const ok = await db.loginUser({ username: 'pg_alice', password: PASSWORD });
  assert.equal(ok.user.id, acc.alice);
  ctx.tokens.push(ok.token);
  const bad = await db.loginUser({ username: 'pg_alice', password: 'SalahTotal#1' });
  assert.equal(bad.error, 'Username atau password salah.');
  assert.equal(bad.token, undefined);
  assert.equal(await db.verifyPassword(PASSWORD, await db.hashPassword(PASSWORD)), true);
});

t('sesi: buat, baca, hapus, kedaluwarsa, dan revoke tercermin di tabel sessions', async () => {
  const s1 = await db.loginUser({ username: 'pg_alice', password: PASSWORD });
  const s2 = await db.loginUser({ username: 'pg_alice', password: PASSWORD });
  ctx.tokens.push(s1.token, s2.token);
  await db.flush();
  const sessionCount = () => scalar('SELECT COUNT(*)::int AS n FROM sessions WHERE user_id = $1', [acc.alice]);
  const beforeCount = await sessionCount();
  assert.ok(beforeCount >= 3, 'register + dua login harus menambah baris sessions');

  // Baca
  assert.equal(db.getUserByToken(s1.token).id, acc.alice);
  assert.equal(await sessionCount(), beforeCount);

  // Hapus
  assert.equal(db.deleteSession(s1.token), true);
  assert.equal(db.deleteSession(s1.token), false);
  await db.flush();
  assert.equal(db.getUserByToken(s1.token), null);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM sessions WHERE token_hash = $1', [sha256(s1.token)]), 0);

  // Kedaluwarsa: jam dimajukan 8 hari (TTL 7 hari). Baris DB ikut dihapus saat dibaca.
  await withClockOffset(8 * ONE_DAY_MS, async () => {
    assert.equal(db.getUserByToken(s2.token), null);
  });
  await db.flush();
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM sessions WHERE token_hash = $1', [sha256(s2.token)]), 0);

  // Revoke semua sesi pemain
  const revoked = await db.revokeUserSessions(acc.alice);
  assert.ok(revoked.revokedCount >= 1);
  await db.flush();
  assert.equal(await sessionCount(), 0);
  assert.equal(db.countUserSessions(acc.alice), 0);

  const again = await db.loginUser({ username: 'pg_alice', password: PASSWORD });
  ctx.tokens.push(again.token);
  assert.equal(db.getUserByToken(again.token).id, acc.alice);
});

t('verifikasi email: token baru, kedaluwarsa, cooldown, dan sekali pakai', async () => {
  const reg = await db.registerUser({
    username: 'pg_bob',
    email: 'bob@example.test',
    password: PASSWORD,
    name: 'Bob',
    requireEmailVerification: true
  });
  assert.equal(reg.requiresEmailVerification, true);
  assert.equal(reg.token, null);
  assert.match(reg.verificationToken, /^[a-f0-9]{64}$/);
  acc.bob = reg.user.id;
  track(acc.bob);
  await db.flush();

  const [pending] = await q('SELECT email_verified, email_verification_token_hash FROM users WHERE id = $1', [acc.bob]);
  assert.equal(pending.email_verified, false);
  assert.equal(pending.email_verification_token_hash, sha256(reg.verificationToken));

  // Login ditolak sampai email diverifikasi
  const blocked = await db.loginUser({ username: 'pg_bob', password: PASSWORD });
  assert.equal(blocked.code, 'EMAIL_NOT_VERIFIED');
  assert.equal(blocked.token, undefined);

  // Cooldown kirim ulang
  const cooldown = await db.issueNewEmailVerificationToken('bob@example.test');
  assert.equal(cooldown.cooldown, true);
  assert.ok(cooldown.retryAfterSeconds >= 1);

  // Kirim ulang tanpa cooldown menggantikan token lama
  const resent = await db.issueNewEmailVerificationToken('pg_bob', { cooldownMs: 0 });
  assert.match(resent.verificationToken, /^[a-f0-9]{64}$/);
  await db.flush();
  const [afterResend] = await q('SELECT email_verification_token_hash FROM users WHERE id = $1', [acc.bob]);
  assert.equal(afterResend.email_verification_token_hash, sha256(resent.verificationToken));

  const stale = await db.verifyUserEmailByToken(reg.verificationToken);
  assert.equal(stale.code, 'INVALID_VERIFICATION_TOKEN');

  const ok = await db.verifyUserEmailByToken(resent.verificationToken);
  assert.equal(ok.alreadyVerified, false);
  assert.equal(ok.user.emailVerified, true);
  ctx.tokens.push(ok.token);
  await db.flush();
  const [verified] = await q(
    'SELECT email_verified, email_verification_token_hash FROM users WHERE id = $1',
    [acc.bob]
  );
  assert.equal(verified.email_verified, true);
  assert.equal(verified.email_verification_token_hash, null);

  const reused = await db.verifyUserEmailByToken(resent.verificationToken);
  assert.equal(reused.code, 'INVALID_VERIFICATION_TOKEN');

  // Token kedaluwarsa setelah 24 jam
  const carol = await db.registerUser({
    username: 'pg_carol',
    email: 'carol@example.test',
    password: PASSWORD,
    name: 'Carol',
    requireEmailVerification: true
  });
  track(carol.user.id);
  const expired = await withClockOffset(2 * ONE_DAY_MS, () => db.verifyUserEmailByToken(carol.verificationToken));
  assert.equal(expired.code, 'EXPIRED_VERIFICATION_TOKEN');
  assert.equal(expired.maskedEmail, 'ca***@example.test');
});

t('loginOrRegisterGoogleUser membuat akun Google baru dan menautkan email yang sudah ada', async () => {
  const created = await db.loginOrRegisterGoogleUser({
    googleId: 'g-dina-1',
    email: 'Dina.Google@Example.test',
    name: 'Dina',
    avatar: '🦊'
  });
  assert.equal(created.isNewUser, true);
  assert.equal(created.user.username, 'dinagoogle');
  acc.dina = created.user.id;
  track(acc.dina);
  ctx.tokens.push(created.token);
  await db.flush();

  const [row] = await q(
    'SELECT auth_type, google_id, email, email_verified, password_hash FROM users WHERE id = $1',
    [acc.dina]
  );
  assert.equal(row.auth_type, 'google');
  assert.equal(row.google_id, 'g-dina-1');
  assert.equal(row.email, 'dina.google@example.test');
  assert.equal(row.email_verified, true);
  assert.equal(row.password_hash, null);
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.dina]))[0].points), 200);

  const again = await db.loginOrRegisterGoogleUser({ googleId: 'g-dina-1', email: 'dina.google@example.test' });
  assert.equal(again.isNewUser, undefined);
  assert.equal(again.user.id, acc.dina);

  // Email akun password yang sudah ada ditautkan ke Google, bukan membuat akun kedua.
  const erin = await register('pg_erin');
  acc.erin = erin.user.id;
  const linked = await db.loginOrRegisterGoogleUser({ googleId: 'g-erin-1', email: 'pg_erin@example.test' });
  assert.equal(linked.user.id, acc.erin);
  await db.flush();
  const [erinRow] = await q('SELECT google_id FROM users WHERE id = $1', [acc.erin]);
  assert.equal(erinRow.google_id, 'g-erin-1');
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM users WHERE email = 'pg_erin@example.test'"), 1);
});

test('hidrasi setelah restart: auth dan sesi', { skip: SKIP }, () => restartCheck('setelah auth'));

// ==========================================
// REFERRAL DAN PROFIL
// ==========================================

t('referral saat registrasi: hadiah 50 Coins ke pengundang di tabel dan memori', async () => {
  const pointsBefore = Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.alice]))[0].points);
  const frank = await register('pg_frank', { referralCode: db.getUserById(acc.alice).referralCode });
  acc.frank = frank.user.id;
  await db.flush();

  const [refRow] = await q('SELECT id, referrer_id, referred_user_id, reward_points FROM referrals WHERE referred_user_id = $1', [acc.frank]);
  assert.equal(refRow.referrer_id, acc.alice);
  assert.equal(Number(refRow.reward_points), 50);
  // Dulu (bug): registerUser membuat id referral dua kali, sehingga id di memori tidak sama dengan id di tabel
  // referrals sampai restart. Sekarang satu id dipakai untuk keduanya.
  assert.equal(db.getReferralInfo(acc.alice).history[0].id, refRow.id);
  const [frankRow] = await q('SELECT referred_by FROM users WHERE id = $1', [acc.frank]);
  assert.equal(frankRow.referred_by, acc.alice);
  const pointsAfter = Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.alice]))[0].points);
  assert.equal(pointsAfter, pointsBefore + 50);
  assert.equal(db.sanitizeUser(db.getUserById(acc.alice)).coins, pointsAfter);
});

t('claimReferral: klaim sekali, kode tidak valid dan kode sendiri ditolak', async () => {
  const gina = await register('pg_gina');
  acc.gina = gina.user.id;
  const code = db.getUserById(acc.alice).referralCode;

  const self = await db.claimReferral({ userId: acc.alice, referralCode: code });
  assert.equal(self.error, 'Tidak dapat menggunakan kode referral milik sendiri.');
  const invalid = await db.claimReferral({ userId: acc.gina, referralCode: '000000' });
  assert.equal(invalid.error, 'Kode referral tidak valid atau tidak ditemukan.');

  const ok = await db.claimReferral({ userId: acc.gina, referralCode: code });
  assert.equal(ok.success, true);
  assert.equal(ok.referrer.username, 'pg_alice');
  await db.flush();
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM referrals WHERE referred_user_id = $1', [acc.gina]), 1);
  const [ginaRow] = await q('SELECT referred_by FROM users WHERE id = $1', [acc.gina]);
  assert.equal(ginaRow.referred_by, acc.alice);

  const again = await db.claimReferral({ userId: acc.gina, referralCode: code });
  assert.equal(again.error, 'Anda sudah pernah menggunakan kode referral.');

  const info = db.getReferralInfo(acc.alice);
  assert.equal(info.referralCode, code);
  assert.equal(info.rewardCoins, 50);
  assert.equal(info.totalReferrals, 2);
  assert.equal(info.totalCoinsEarned, 100);
});

t('profil: ganti nama, username, email, password, avatar, dan role tercermin di users dan leaderboard', async () => {
  const name = await db.updateUserProfile(acc.alice, { name: 'Alice B' });
  assert.equal(name.success, true);
  await db.flush();
  let [row] = await q('SELECT name FROM users WHERE id = $1', [acc.alice]);
  assert.equal(row.name, 'Alice B');
  assert.equal((await q('SELECT name FROM leaderboard WHERE user_id = $1', [acc.alice]))[0].name, 'Alice B');

  const taken = await db.updateUserProfile(acc.alice, { username: 'pg_bob' });
  assert.equal(taken.error, 'Username sudah digunakan oleh akun lain.');

  const renamed = await db.updateUserProfile(acc.alice, { username: 'pg_alice2' });
  assert.equal(renamed.success, true);
  assert.equal(db.getUserByUsername('pg_alice2').id, acc.alice);
  assert.equal(db.getUserByUsername('pg_alice'), null);

  const noCurrent = await db.updateUserProfile(acc.alice, { newPassword: NEW_PASSWORD });
  assert.equal(noCurrent.error, 'Password saat ini wajib diisi untuk mengubah password.');
  const wrongCurrent = await db.updateUserProfile(acc.alice, { currentPassword: 'Salah#999', newPassword: NEW_PASSWORD });
  assert.equal(wrongCurrent.error, 'Password saat ini tidak sesuai.');
  // Ganti password wajib membawa kunci chat yang sudah dibungkus ulang (satu transaksi dengan password)
  const noChatKey = await db.updateUserProfile(acc.alice, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
  assert.equal(noChatKey.error, 'Kunci chat wajib dikirim bersama password baru.');
  const aliceKey = await require('../../modules/users').chatKeys.getOwnKeyForClient(acc.alice);
  // Mode server -> password: pasangan baru, versi naik (kunci server lama pindah ke riwayat)
  const passwordKey = clientKeyPayload({ expectedVersion: aliceKey.keyVersion });
  const changed = await db.updateUserProfile(acc.alice, {
    currentPassword: PASSWORD,
    newPassword: NEW_PASSWORD,
    chatKey: passwordKey
  });
  assert.equal(changed.success, true);
  assert.equal((await db.loginUser({ username: 'pg_alice2', password: NEW_PASSWORD })).user.id, acc.alice);
  assert.equal((await db.loginUser({ username: 'pg_alice2', password: PASSWORD })).error, 'Username atau password salah.');

  // Kunci chat tersimpan di PostgreSQL dalam mode password (transaksi yang sama dengan password), versi 2
  const storedKey = await db.getPool().query('SELECT mode, key_version, public_key FROM user_chat_keys WHERE user_id = $1', [acc.alice]);
  assert.equal(storedKey.rows[0].mode, 'password');
  assert.equal(storedKey.rows[0].key_version, 2);
  assert.equal(storedKey.rows[0].public_key, passwordKey.publicKey);
  // Riwayat: kunci server versi 1 disimpan dengan private key yang tetap dibungkus server
  const archived = await db.getPool().query(
    'SELECT key_version, mode, public_key, wrapped_private_key FROM user_chat_key_history WHERE user_id = $1 ORDER BY key_version',
    [acc.alice]
  );
  assert.deepEqual(archived.rows.map(r => [r.key_version, r.mode]), [[1, 'server']]);
  assert.equal(archived.rows[0].public_key, aliceKey.publicKey);
  assert.notEqual(archived.rows[0].wrapped_private_key, '');

  // Reset password admin di PostgreSQL: versi 2 (password) diarsipkan tanpa private key; kunci server sementara versi 3
  const adminReset = await db.adminUpdateUser(acc.alice, { newPassword: 'Reset#Admin999' });
  assert.equal(adminReset.success, true);
  const tempRow = await db.getPool().query('SELECT mode, key_version, public_key FROM user_chat_keys WHERE user_id = $1', [acc.alice]);
  assert.equal(tempRow.rows[0].mode, 'server');
  assert.equal(tempRow.rows[0].key_version, 3);
  assert.notEqual(tempRow.rows[0].public_key, '');
  assert.notEqual(tempRow.rows[0].public_key, passwordKey.publicKey);
  const retired = await db.getPool().query(
    "SELECT key_version, mode, public_key, wrapped_private_key FROM user_chat_key_history WHERE user_id = $1 AND key_version = 2",
    [acc.alice]
  );
  assert.deepEqual(retired.rows, [{ key_version: 2, mode: 'password', public_key: passwordKey.publicKey, wrapped_private_key: '' }]);
  assert.equal((await db.loginUser({ username: 'pg_alice2', password: 'Reset#Admin999' })).user.id, acc.alice);

  const emailed = await db.updateUserProfile(acc.alice, { email: 'alice2@example.test' });
  assert.equal(emailed.success, true);
  await db.flush();
  [row] = await q('SELECT username, email, password_hash FROM users WHERE id = $1', [acc.alice]);
  assert.equal(row.username, 'pg_alice2');
  assert.equal(row.email, 'alice2@example.test');
  assert.match(row.password_hash, /^scrypt:/);
  assert.equal(db.findUserByEmail('alice2@example.test').id, acc.alice);

  db.updateUserAvatar(acc.alice, '🦊');
  db.updateUserEmail(acc.alice, 'alice3@example.test');
  await db.flush();
  [row] = await q('SELECT avatar, email FROM users WHERE id = $1', [acc.alice]);
  assert.equal(row.avatar, '🦊');
  assert.equal(row.email, 'alice3@example.test');
  assert.equal((await q('SELECT avatar FROM leaderboard WHERE user_id = $1', [acc.alice]))[0].avatar, '🦊');

  await db.setUserRole(acc.alice, 'admin');
  await db.flush();
  assert.equal((await q('SELECT role FROM users WHERE id = $1', [acc.alice]))[0].role, 'admin');
  assert.equal(db.isUserAdmin(db.getUserById(acc.alice)), true);
  await db.setUserRole(acc.alice, 'player');
  await db.flush();
  assert.equal((await q('SELECT role FROM users WHERE id = $1', [acc.alice]))[0].role, 'player');
});

t('admin: create, update, dan delete user tercermin di users, leaderboard, dan sesi', async () => {
  const created = await db.adminCreateUser({
    username: 'pg_ops',
    password: PASSWORD,
    name: 'Ops',
    email: 'ops@example.test',
    role: 'admin',
    points: 777
  });
  assert.equal(created.success, true);
  acc.ops = created.user.id;
  track(acc.ops);
  await db.flush();
  const [opsRow] = await q('SELECT role, email_verified, auth_type FROM users WHERE id = $1', [acc.ops]);
  assert.equal(opsRow.role, 'admin');
  assert.equal(opsRow.email_verified, true);
  assert.equal(opsRow.auth_type, 'password');
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.ops]))[0].points), 777);

  const dup = await db.adminCreateUser({ username: 'pg_ops', password: PASSWORD });
  assert.equal(dup.status, 400);
  const badPoints = await db.adminCreateUser({ username: 'pg_ops2', password: PASSWORD, points: -5 });
  assert.equal(badPoints.status, 400);

  const updated = await db.adminUpdateUser(acc.ops, { points: 800, role: 'player', name: 'Ops Baru' });
  assert.equal(updated.success, true);
  await db.flush();
  assert.equal((await q('SELECT role, name FROM users WHERE id = $1', [acc.ops]))[0].role, 'player');
  assert.equal((await q('SELECT points, name FROM leaderboard WHERE user_id = $1', [acc.ops]))[0].name, 'Ops Baru');
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.ops]))[0].points), 800);
  assert.equal((await db.adminUpdateUser(acc.ops, { authType: 'bogus' })).status, 400);

  const temp = await register('pg_temp');
  acc.temp = temp.user.id;
  await db.flush();
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM sessions WHERE user_id = $1', [acc.temp]), 1);
  const deleted = await db.adminDeleteUser(acc.temp);
  assert.equal(deleted.success, true);
  await db.flush();
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM users WHERE id = $1', [acc.temp]), 0);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM leaderboard WHERE user_id = $1', [acc.temp]), 0);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM sessions WHERE user_id = $1', [acc.temp]), 0);
  assert.equal(db.findUserById(acc.temp), null);
  assert.equal(db.listAllUsers().some(u => u.id === acc.temp), false);
});

test('hidrasi setelah restart: referral, profil, dan admin', { skip: SKIP }, () => restartCheck('setelah profil'));

// ==========================================
// LEADERBOARD, POIN, DAN LUDO KING
// ==========================================

t('recordMatchResult: poin peringkat, bonus harian, dan aturan minimal dua pemain', async () => {
  const lb1 = await register('pg_lb1');
  const lb2 = await register('pg_lb2');
  acc.lb1 = lb1.user.id;
  acc.lb2 = lb2.user.id;
  const players = [
    { id: 'p1', userId: acc.lb1, isBot: false },
    { id: 'p2', userId: acc.lb2, isBot: false }
  ];

  const awards = await db.recordMatchResult({ winnerPlayerId: 'p1', players });
  assert.deepEqual(awards, {
    p1: { points: 30, dailyBonus: 5 },
    p2: { points: 5, dailyBonus: 5 }
  });
  await db.flush();
  let [r1] = await q('SELECT points, wins, matches_played, last_daily_bonus FROM leaderboard WHERE user_id = $1', [acc.lb1]);
  let [r2] = await q('SELECT points, wins, matches_played FROM leaderboard WHERE user_id = $1', [acc.lb2]);
  assert.equal(Number(r1.points), 235);
  assert.equal(Number(r1.wins), 1);
  assert.equal(Number(r1.matches_played), 1);
  assert.notEqual(r1.last_daily_bonus, null);
  assert.equal(Number(r2.points), 210);
  assert.equal(Number(r2.wins), 0);

  // Hari yang sama: bonus harian tidak diberikan lagi.
  const second = await db.recordMatchResult({ winnerPlayerId: 'p1', players });
  assert.deepEqual(second, { p1: { points: 30, dailyBonus: 0 }, p2: { points: 5, dailyBonus: 0 } });
  await db.flush();
  [r1] = await q('SELECT points, wins FROM leaderboard WHERE user_id = $1', [acc.lb1]);
  [r2] = await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb2]);
  assert.equal(Number(r1.points), 265);
  assert.equal(Number(r1.wins), 2);
  assert.equal(Number(r2.points), 215);

  // Tidak ada poin untuk forfeit atau match dengan satu manusia.
  assert.deepEqual(await db.recordMatchResult({ winnerPlayerId: 'p1', players, endReason: 'forfeit' }), {});
  const solo = [{ id: 'p1', userId: acc.lb1, isBot: false }, { id: 'b1', isBot: true }];
  assert.deepEqual(await db.recordMatchResult({ winnerPlayerId: 'p1', players: solo }), {});
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), 265);

  assert.equal(db.rankPoints(4, 0), 30);
  assert.equal(db.rankPoints(4, 3), 5);
  assert.equal(db.rankPoints(3, 1), 15);
  assert.equal(db.rankPoints(2, 9), 5);
});

t('poin: award, adjust, deduct, dan set tercermin di tabel; adjustUserPointsInState hanya di memori', async () => {
  const awarded = await db.awardUserPoints(acc.lb1, 10);
  assert.equal(awarded.pointsAwarded, 10);
  assert.equal(await db.awardUserPoints(acc.lb1, 0), null);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), 275);

  const adjusted = await db.adjustUserPoints(acc.lb1, -25);
  assert.equal(adjusted.current, 250);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), 250);
  assert.equal((await db.adjustUserPoints(acc.lb1, -999999)).status, 400);
  assert.equal((await db.adjustUserPoints(acc.lb1, 0)).status, 400);

  const deducted = await db.deductUserPoints(acc.lb1, 100);
  assert.deepEqual(deducted, { previous: 250, current: 150 });
  assert.equal(await db.deductUserPoints(acc.lb1, 999999), null);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), 150);

  assert.equal(await db.setUserPoints(acc.lb1, 500), 500);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), 500);

  // BUG (dikunci): adjustUserPointsInState hanya mengubah memori, tidak menulis ke PostgreSQL.
  // Pemanggil di modules/economy/store.js selalu menulis DB dalam transaksi lebih dulu, jadi aman di sana.
  assert.equal(db.adjustUserPointsInState(acc.lb1, 5), 505);
  assert.equal(db.getUserPoints(acc.lb1), 505);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), 500);
  db.adjustUserPointsInState(acc.lb1, -5);
});

t('deductUserPoints: tulisan DB gagal melempar error dan saldo memori tidak berubah', async () => {
  // Trigger sementara hanya untuk baris acc.lb1 (id dari registerUser, format user_<uuid>). Dilepas di finally.
  assert.match(acc.lb1, /^user_[0-9a-f-]+$/);
  const before = db.getUserPoints(acc.lb1);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), before);

  await db.getPool().query(`CREATE OR REPLACE FUNCTION jakludo_test_fail_deduct() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'gagal tulis (uji)'; END $$ LANGUAGE plpgsql`);
  await db.getPool().query(`CREATE TRIGGER jakludo_test_fail_deduct BEFORE UPDATE ON leaderboard
    FOR EACH ROW WHEN (OLD.user_id = '${acc.lb1}') EXECUTE FUNCTION jakludo_test_fail_deduct()`);
  try {
    await assert.rejects(db.deductUserPoints(acc.lb1, 40), /gagal tulis \(uji\)/);
    assert.equal(db.getUserPoints(acc.lb1), before, 'memori tidak boleh berkurang bila database gagal');
    await db.flush();
    assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), before);
  } finally {
    await db.getPool().query('DROP TRIGGER IF EXISTS jakludo_test_fail_deduct ON leaderboard');
    await db.getPool().query('DROP FUNCTION IF EXISTS jakludo_test_fail_deduct()');
  }

  // Setelah trigger dilepas, pengurangan kembali berhasil di memori dan database.
  assert.deepEqual(await db.deductUserPoints(acc.lb1, 40), { previous: before, current: before - 40 });
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), before - 40);
});

t('leaderboard: ranking memori dan DB sama, admin dikecualikan, dan Ludo King', async () => {
  const memory = db.getLeaderboard().map(e => e.userId);
  assert.ok(memory.includes(acc.lb1));
  assert.ok(memory.includes(acc.ops), 'pemain biasa masuk leaderboard');
  assert.equal(memory.includes(acc.temp), false);

  // Admin dikeluarkan dari leaderboard, baik dari memori maupun dari query DB.
  await db.setUserRole(acc.ops, 'admin');
  await db.flush();
  assert.equal(db.getLeaderboard().some(e => e.userId === acc.ops), false);
  assert.equal((await db.queryGlobalLeaderboard()).some(e => e.userId === acc.ops), false);
  await db.setUserRole(acc.ops, 'player');
  await db.flush();

  const memoryAfter = db.getLeaderboard().map(e => e.userId);
  const fromDb = (await db.queryGlobalLeaderboard()).map(e => e.userId);
  assert.deepEqual([...fromDb].sort(), [...memoryAfter].sort());
  assert.equal(db.getLeaderboard()[0].userId, acc.lb1);
  assert.equal(db.getLeaderboard()[0].rank, 1);
  assert.equal(db.checkIsLudoKing(acc.lb1), true);
  assert.equal(db.checkIsLudoKing(acc.lb2), false);
  assert.equal(db.checkIsLudoKing(null), false);
});

// ==========================================
// EKONOMI: KONVERSI COINS <-> DIAMONDS (menulis ke leaderboard)
// ==========================================

t('konversi Coins <-> Diamonds: saldo leaderboard dan wallet tercermin, idempoten, dan batas dijaga', async () => {
  await db.setUserPoints(acc.lb2, 5000);

  const toDiamonds = await economy.convertCoinsToDiamonds({ userId: acc.lb2, diamonds: 10, idempotencyKey: 'pg-k1' });
  assert.equal(toDiamonds.success, true);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb2]))[0].points), 4000);
  assert.equal(Number((await q('SELECT balance FROM diamond_wallets WHERE user_id = $1', [acc.lb2]))[0].balance), 10);
  assert.equal(economy.getDiamondBalanceSync(acc.lb2), 10);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM coin_conversion_transactions WHERE user_id = $1', [acc.lb2]), 1);

  const replay = await economy.convertCoinsToDiamonds({ userId: acc.lb2, diamonds: 10, idempotencyKey: 'pg-k1' });
  assert.equal(replay.idempotentReplay, true);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb2]))[0].points), 4000);

  const toCoins = await economy.convertDiamondsToCoins({ userId: acc.lb2, diamonds: 10 });
  assert.equal(toCoins.success, true);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb2]))[0].points), 5000);
  assert.equal(Number((await q('SELECT balance FROM diamond_wallets WHERE user_id = $1', [acc.lb2]))[0].balance), 0);

  await assert.rejects(
    economy.convertCoinsToDiamonds({ userId: acc.lb2, diamonds: 5 }),
    /Konversi per transaksi harus antara 10 hingga 50 Diamonds/
  );
  await db.setUserPoints(acc.lb2, 50);
  await assert.rejects(
    economy.convertCoinsToDiamonds({ userId: acc.lb2, diamonds: 10 }),
    /Coins tidak mencukupi/
  );
  await db.setUserPoints(acc.lb2, 215);
  await db.flush();
});

// ==========================================
// KEGAGALAN TRANSAKSI (PERILAKU ROLLBACK SEKARANG)
// ==========================================

t('transaksi yang melempar: rollback di DB, error ditelan, dan tidak pernah sampai ke pemanggil', async () => {
  const before = Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points);
  // Tidak reject: execPgTransaction menelan error (trackQuery) dan hanya mencatatnya.
  await db.execPgTransaction(async client => {
    await client.query('UPDATE leaderboard SET points = points + 1 WHERE user_id = $1', [acc.lb1]);
    throw new Error('uji rollback');
  });
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), before);
});

t('registrasi yang bentrok di DB: error unique dibalas error dan user tidak ada di memori', async () => {
  // Username sudah ada di DB tapi belum di memori, jadi cek memori lolos dan INSERT kena unique index.
  await q(
    "INSERT INTO users (id, username, name, auth_type, created_at, email_verified) VALUES ('user_direct_clash', 'pg_clash', 'Clash', 'password', $1, TRUE)",
    [new Date().toISOString()]
  );
  const res = await db.registerUser({
    username: 'pg_clash',
    email: 'clash@example.test',
    password: PASSWORD,
    name: 'Clash',
    requireEmailVerification: false
  });
  assert.match(res.error, /Username sudah digunakan/);
  assert.equal(res.user, undefined);
  await db.flush();
  assert.equal(db.findUserByUsername('pg_clash'), null, 'user tidak boleh ada di memori');
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM users WHERE username = 'pg_clash'"), 1);

  await q("DELETE FROM users WHERE id = 'user_direct_clash'");
  await db.flush();
});

// ==========================================
// WRITE-THROUGH: ERROR DATABASE DILANJUTKAN, MEMORI TIDAK BERUBAH
// ==========================================

// Trigger uji: tulisan (insert, update, delete) ke baris yang kolom `column`-nya bernilai `value` gagal.
// Nama dan nilai dikutip; hanya dipakai dengan data tes. Trigger dilepas di finally.
async function withFailingWrite(table, column, value, fn) {
  const pool = db.getPool();
  const lit = s => `'${String(s).replace(/'/g, "''")}'`;
  await pool.query(`CREATE OR REPLACE FUNCTION jakludo_test_fail_write() RETURNS trigger AS $$
    DECLARE r record;
    BEGIN
      IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
      IF (to_jsonb(r) ->> TG_ARGV[0]) = TG_ARGV[1] THEN
        RAISE EXCEPTION 'gagal tulis (uji)';
      END IF;
      RETURN r;
    END $$ LANGUAGE plpgsql`);
  const name = `jakludo_test_fail_${table}`;
  await pool.query(`DROP TRIGGER IF EXISTS ${name} ON ${table}`);
  await pool.query(`CREATE TRIGGER ${name} BEFORE INSERT OR UPDATE OR DELETE ON ${table}
    FOR EACH ROW EXECUTE FUNCTION jakludo_test_fail_write(${lit(column)}, ${lit(value)})`);
  try {
    return await fn();
  } finally {
    await pool.query(`DROP TRIGGER IF EXISTS ${name} ON ${table}`);
  }
}

const DB_FAIL = /gagal tulis \(uji\)/;

t('runPgTransaction: error diteruskan ke pemanggil dan transaksi di-rollback', async () => {
  const before = db.getUserPoints(acc.lb1);
  await assert.rejects(
    db.runPgTransaction(async client => {
      await client.query('UPDATE leaderboard SET points = points + 1 WHERE user_id = $1', [acc.lb1]);
      throw new Error('uji rollback');
    }),
    /uji rollback/
  );
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), before);
});

t('registrasi password: tulisan DB gagal melempar error, akun tidak ada di memori maupun database', async () => {
  const input = { username: 'pg_fx_reg', email: 'pg_fx_reg@example.test', password: PASSWORD, name: 'FX Reg', requireEmailVerification: false };
  await withFailingWrite('users', 'username', 'pg_fx_reg', async () => {
    await assert.rejects(db.registerUser(input), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.findUserByUsername('pg_fx_reg'), null);
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM users WHERE username = 'pg_fx_reg'"), 0);
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM leaderboard WHERE username = 'pg_fx_reg'"), 0);

  // Setelah trigger dilepas, pendaftaran yang sama berhasil di memori dan database.
  const ok = await db.registerUser(input);
  assert.equal(ok.error, undefined);
  await db.flush();
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM users WHERE username = 'pg_fx_reg'"), 1);
  assert.equal(db.findUserByUsername('pg_fx_reg').id, ok.user.id);
});

t('registrasi Google: tulisan DB gagal melempar error dan akun tidak dibuat', async () => {
  const input = { googleId: 'g-pg-fx-1', email: 'pg_fx_g@example.test', name: 'FX Google' };
  await withFailingWrite('users', 'username', 'pg_fx_g', async () => {
    await assert.rejects(db.loginOrRegisterGoogleUser(input), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.findUserByGoogleId('g-pg-fx-1'), null);
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM users WHERE google_id = 'g-pg-fx-1'"), 0);

  const ok = await db.loginOrRegisterGoogleUser(input);
  assert.ok(ok.user);
  await db.flush();
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM users WHERE google_id = 'g-pg-fx-1'"), 1);
});

t('login Google menautkan akun belum verifikasi: tulisan DB gagal tidak mengubah memori', async () => {
  const reg = await db.registerUser({
    username: 'pg_fx_lnk',
    email: 'pg_fx_lnk@example.test',
    password: PASSWORD,
    name: 'FX Link',
    requireEmailVerification: true
  });
  const id = reg.user.id;
  await db.flush();
  assert.equal(db.findUserById(id).emailVerified, false);

  await withFailingWrite('users', 'username', 'pg_fx_lnk', async () => {
    await assert.rejects(
      db.loginOrRegisterGoogleUser({ googleId: 'g-pg-fx-2', email: 'pg_fx_lnk@example.test', name: 'FX Link' }),
      DB_FAIL
    );
  });
  await db.flush();
  assert.equal(db.findUserByGoogleId('g-pg-fx-2'), null);
  assert.equal(db.findUserById(id).emailVerified, false);
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM users WHERE google_id = 'g-pg-fx-2'"), 0);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM users WHERE id = $1 AND email_verified = FALSE', [id]), 1);
});

t('verifikasi email: token ulang dan verifikasi yang gagal di DB tidak mengubah memori', async () => {
  const reg = await db.registerUser({
    username: 'pg_fx_ver',
    email: 'pg_fx_ver@example.test',
    password: PASSWORD,
    name: 'FX Ver',
    requireEmailVerification: true
  });
  const id = reg.user.id;
  const rawToken = reg.verificationToken;
  await db.flush();
  const hashBefore = (await q('SELECT email_verification_token_hash AS h FROM users WHERE id = $1', [id]))[0].h;

  await withFailingWrite('users', 'username', 'pg_fx_ver', async () => {
    await assert.rejects(db.issueNewEmailVerificationToken('pg_fx_ver', { cooldownMs: 0 }), DB_FAIL);
    await assert.rejects(db.verifyUserEmailByToken(rawToken), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.findUserById(id).emailVerified, false);
  assert.equal((await q('SELECT email_verification_token_hash AS h FROM users WHERE id = $1', [id]))[0].h, hashBefore);

  // Token lama masih berlaku karena memori tidak berubah; verifikasi sekarang berhasil di memori dan database.
  const verified = await db.verifyUserEmailByToken(rawToken);
  assert.equal(verified.error, undefined);
  await db.flush();
  assert.equal(db.findUserById(id).emailVerified, true);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM users WHERE id = $1 AND email_verified = TRUE', [id]), 1);
});

t('ubah profil: tulisan DB gagal melempar error dan nama tidak berubah di memori', async () => {
  const u = await register('pg_fx_prof');
  const id = u.user.id;
  await db.flush();
  await withFailingWrite('users', 'username', 'pg_fx_prof', async () => {
    await assert.rejects(db.updateUserProfile(id, { name: 'Nama Baru' }), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.findUserById(id).name, 'pg_fx_prof');
  assert.equal((await q('SELECT name FROM users WHERE id = $1', [id]))[0].name, 'pg_fx_prof');

  const ok = await db.updateUserProfile(id, { name: 'Nama Baru' });
  assert.equal(ok.success, true);
  await db.flush();
  assert.equal((await q('SELECT name FROM users WHERE id = $1', [id]))[0].name, 'Nama Baru');
});

t('klaim referral: tulisan DB gagal tidak menambah referral atau Coins di memori', async () => {
  const referrer = await register('pg_fx_ref');
  const referee = await register('pg_fx_rfd');
  const refId = referrer.user.id;
  const rfdId = referee.user.id;
  const code = db.getReferralInfo(refId).referralCode;
  await db.flush();
  const pointsBefore = db.getUserPoints(refId);

  await withFailingWrite('referrals', 'referred_user_id', rfdId, async () => {
    await assert.rejects(db.claimReferral({ userId: rfdId, referralCode: code }), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.getReferralInfo(refId).totalReferrals, 0);
  assert.equal(db.getUserPoints(refId), pointsBefore);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM referrals WHERE referred_user_id = $1', [rfdId]), 0);
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [refId]))[0].points), pointsBefore);

  const ok = await db.claimReferral({ userId: rfdId, referralCode: code });
  assert.equal(ok.success, true);
  await db.flush();
  assert.equal(db.getReferralInfo(refId).totalReferrals, 1);
  assert.equal(db.getUserPoints(refId), pointsBefore + db.REFERRAL_REWARD_COINS);
});

t('admin: buat user dengan tulisan DB gagal tidak membuat user di memori', async () => {
  const input = { username: 'pg_fx_adm', password: PASSWORD, name: 'FX Adm', points: 300 };
  await withFailingWrite('users', 'username', 'pg_fx_adm', async () => {
    await assert.rejects(db.adminCreateUser(input), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.findUserByUsername('pg_fx_adm'), null);
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM leaderboard WHERE username = 'pg_fx_adm'"), 0);

  const ok = await db.adminCreateUser(input);
  assert.equal(ok.success, true);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [ok.user.id]))[0].points), 300);
});

t('admin: ubah user dan hapus user dengan tulisan DB gagal tidak mengubah memori', async () => {
  const u = await register('pg_fx_upd');
  const id = u.user.id;
  await db.flush();
  const pts = db.getUserPoints(id);

  await withFailingWrite('users', 'username', 'pg_fx_upd', async () => {
    await assert.rejects(db.adminUpdateUser(id, { name: 'Ganti', points: pts + 100 }), DB_FAIL);
    await assert.rejects(db.adminDeleteUser(id), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.findUserById(id).name, 'pg_fx_upd');
  assert.equal(db.getUserPoints(id), pts);
  assert.equal((await q('SELECT name FROM users WHERE id = $1', [id]))[0].name, 'pg_fx_upd');
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [id]))[0].points), pts);

  const ok = await db.adminUpdateUser(id, { name: 'Ganti', points: pts + 100 });
  assert.equal(ok.success, true);
  await db.flush();
  assert.equal((await q('SELECT name FROM users WHERE id = $1', [id]))[0].name, 'Ganti');
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [id]))[0].points), pts + 100);
});

t('admin: atur dan ubah Coins dengan tulisan DB gagal tidak mengubah saldo di memori', async () => {
  const u = await register('pg_fx_pts');
  const id = u.user.id;
  await db.flush();
  const pts = db.getUserPoints(id);

  await withFailingWrite('leaderboard', 'user_id', id, async () => {
    await assert.rejects(db.setUserPoints(id, 777), DB_FAIL);
    await assert.rejects(db.adjustUserPoints(id, 50), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.getUserPoints(id), pts);
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [id]))[0].points), pts);

  assert.equal(await db.setUserPoints(id, 777), 777);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [id]))[0].points), 777);
  const adj = await db.adjustUserPoints(id, 23);
  assert.equal(adj.current, 800);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [id]))[0].points), 800);
});

t('ubah role, avatar, dan email: tulisan DB gagal tidak mengubah memori', async () => {
  const u = await register('pg_fx_acc');
  const id = u.user.id;
  await db.flush();

  await withFailingWrite('users', 'username', 'pg_fx_acc', async () => {
    await assert.rejects(db.setUserRole(id, 'admin'), DB_FAIL);
    await assert.rejects(db.updateUserAvatar(id, '🦊'), DB_FAIL);
    await assert.rejects(db.updateUserEmail(id, 'baru_pg_fx@example.test'), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.isUserAdmin(db.findUserById(id)), false);
  assert.equal((await q('SELECT role FROM users WHERE id = $1', [id]))[0].role, 'player');
  assert.equal(db.findUserById(id).avatar, '🎯');
  assert.equal((await q('SELECT avatar FROM users WHERE id = $1', [id]))[0].avatar, '🎯');
  assert.equal(db.findUserByEmail('baru_pg_fx@example.test'), null);
  assert.equal(db.findUserByEmail('pg_fx_acc@example.test').id, id);

  assert.equal((await db.setUserRole(id, 'admin')).role, 'admin');
  assert.equal((await db.updateUserAvatar(id, '🦊')).avatar, '🦊');
  await db.updateUserEmail(id, 'baru_pg_fx@example.test');
  await db.flush();
  assert.equal((await q('SELECT role FROM users WHERE id = $1', [id]))[0].role, 'admin');
  assert.equal((await q('SELECT avatar FROM users WHERE id = $1', [id]))[0].avatar, '🦊');
  assert.equal((await q('SELECT email FROM users WHERE id = $1', [id]))[0].email, 'baru_pg_fx@example.test');
});

t('stok item admin dan toko: tulisan DB gagal tidak mengubah poin atau inventaris di memori', async () => {
  const u = await register('pg_fx_buy');
  const id = u.user.id;
  await db.setUserPoints(id, 1000);
  await db.setUserItemQuantities(id, { quizHint: 2 });
  await db.flush();

  await withFailingWrite('user_items', 'user_id', id, async () => {
    await assert.rejects(db.setUserItemQuantities(id, { quizHint: 5 }), DB_FAIL);
    const bought = await db.purchaseItem({ userId: id, itemId: 'blackholeShield' });
    assert.deepEqual(bought, { error: 'Pembelian gagal diproses, coba lagi sebentar lagi.', status: 500 });
  });
  await db.flush();
  assert.equal(db.getUserItems(id).quizHint, 2);
  assert.equal(db.getUserItems(id).blackholeShield || 0, 0);
  assert.equal(db.getUserPoints(id), 1000);
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [id]))[0].points), 1000);
  assert.equal(Number((await q("SELECT quantity FROM user_items WHERE user_id = $1 AND item_id = 'quizHint'", [id]))[0].quantity), 2);

  assert.equal((await db.setUserItemQuantities(id, { quizHint: 5 })).quizHint, 5);
  await db.flush();
  assert.equal(Number((await q("SELECT quantity FROM user_items WHERE user_id = $1 AND item_id = 'quizHint'", [id]))[0].quantity), 5);
});

t('konversi Coins ke Diamonds: tulisan DB gagal tidak mengubah saldo Coins atau wallet di memori', async () => {
  const u = await register('pg_fx_conv');
  const id = u.user.id;
  await db.setUserPoints(id, 5000);
  await db.flush();

  await withFailingWrite('diamond_wallets', 'user_id', id, async () => {
    await assert.rejects(economy.convertCoinsToDiamonds({ userId: id, diamonds: 10 }), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.getUserPoints(id), 5000);
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [id]))[0].points), 5000);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM diamond_transactions WHERE user_id = $1', [id]), 0);

  const ok = await economy.convertCoinsToDiamonds({ userId: id, diamonds: 10 });
  assert.equal(ok.success, true);
  await db.flush();
  assert.equal(db.getUserPoints(id), 5000 - ok.conversion.coinsSpent);
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [id]))[0].points), 5000 - ok.conversion.coinsSpent);
});

t('hapus akun uji write-through: akun pg_fx_ dibersihkan dari memori dan database', async () => {
  const rows = await q("SELECT id FROM users WHERE username LIKE 'pg\\_fx\\_%' OR username = 'pg_clash'");
  for (const row of rows) await db.adminDeleteUser(row.id);
  await db.flush();
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM users WHERE username LIKE 'pg\\_fx\\_%'"), 0);
  for (const name of ['pg_fx_reg', 'pg_fx_g', 'pg_fx_lnk', 'pg_fx_ver', 'pg_fx_prof', 'pg_fx_ref', 'pg_fx_rfd', 'pg_fx_adm', 'pg_fx_upd', 'pg_fx_pts', 'pg_fx_acc', 'pg_fx_buy', 'pg_fx_conv']) {
    assert.equal(db.findUserByUsername(name), null, name);
  }
});

// ==========================================
// TOKO DAN INVENTARIS ITEM
// ==========================================

t('toko: beli item menulis poin, inventaris, dan kuota bulanan ke tabel', async () => {
  const shop = await register('pg_shop');
  acc.shop = shop.user.id;
  await db.setUserPoints(acc.shop, 1000);
  await db.flush();

  const catalog = await db.queryShopItems();
  const ids = catalog.map(i => i.id);
  for (const id of ['blackholeShield', 'universalShield', 'forceReturn', 'quizHint', 'chessHint']) {
    assert.ok(ids.includes(id), `katalog harus memuat ${id}`);
  }
  const [forceRow] = await q("SELECT price FROM shop_items WHERE id = 'forceReturn'");
  assert.equal((await db.getShopItemById('forceReturn')).price, Number(forceRow.price));
  assert.equal(await db.getShopItemById('tidak_ada'), null);

  const bought = await db.purchaseItem({ userId: acc.shop, itemId: 'blackholeShield' });
  assert.equal(bought.success, true);
  assert.equal(bought.user.inventory.blackholeShield, 1);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.shop]))[0].points), 1000 - 50);
  assert.equal(Number((await q("SELECT quantity FROM user_items WHERE user_id = $1 AND item_id = 'blackholeShield'", [acc.shop]))[0].quantity), 1);
  assert.equal(Number((await q("SELECT count FROM item_purchase_monthly WHERE user_id = $1 AND item_id = 'blackholeShield'", [acc.shop]))[0].count), 1);

  assert.equal((await db.purchaseItem({ userId: acc.shop, itemId: 'nope' })).error, 'Item toko tidak valid atau sudah tidak dijual.');

  await db.setUserPoints(acc.shop, 10);
  await db.flush();
  const poor = await db.purchaseItem({ userId: acc.shop, itemId: 'forceReturn' });
  assert.match(poor.error, /Poin tidak mencukupi/);
  await db.setUserPoints(acc.shop, 250);
  await db.flush();
});

t('toko: pembelian bersamaan tidak membuat saldo negatif dan kuota tidak tembus', async () => {
  const results = await Promise.all(
    Array.from({ length: 5 }, () => db.purchaseItem({ userId: acc.shop, itemId: 'forceReturn' }))
  );
  const ok = results.filter(r => r.success).length;
  const failed = results.filter(r => r.error).length;
  assert.equal(ok, 2, 'saldo 250 dan harga 100: hanya 2 yang lolos');
  assert.equal(failed, 3);
  await db.flush();
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.shop]))[0].points), 50);
  assert.equal(Number((await q("SELECT quantity FROM user_items WHERE user_id = $1 AND item_id = 'forceReturn'", [acc.shop]))[0].quantity), 2);
  assert.equal(db.getUserItems(acc.shop).forceReturn, 2);

  await db.setUserPoints(acc.shop, 100000);
  await db.flush();
  const limit = db.MONTHLY_ITEM_PURCHASE_LIMIT;
  for (let i = 0; i < limit; i++) {
    const r = await db.purchaseItem({ userId: acc.shop, itemId: 'quizHint' });
    assert.equal(r.success, true, `pembelian ke-${i + 1} harus lolos`);
  }
  const over = await db.purchaseItem({ userId: acc.shop, itemId: 'quizHint' });
  assert.equal(over.limitReached, true);
  await db.flush();
  assert.equal(Number((await q("SELECT count FROM item_purchase_monthly WHERE user_id = $1 AND item_id = 'quizHint'", [acc.shop]))[0].count), limit);
  assert.equal(db.getMonthlyPurchases(acc.shop).quizHint, limit);
});

t('toko: konsumsi item dan setUserItemQuantities menulis ke user_items', async () => {
  assert.equal(await db.consumeUserItem({ userId: acc.shop, itemId: 'blackholeShield' }), true);
  assert.equal(await db.consumeUserItem({ userId: acc.shop, itemId: 'blackholeShield' }), false);
  await db.flush();
  // consumeUserItem hanya menurunkan quantity ke 0 dan tidak menghapus baris. Hidrasi mengabaikan quantity 0.
  assert.equal(Number((await q("SELECT quantity FROM user_items WHERE user_id = $1 AND item_id = 'blackholeShield'", [acc.shop]))[0].quantity), 0);
  assert.equal(db.getUserItems(acc.shop).blackholeShield, undefined);

  const after = await db.setUserItemQuantities(acc.shop, { forceReturn: 3, blackholeShield: 0 });
  assert.equal(after.forceReturn, 3);
  await db.flush();
  assert.equal(Number((await q("SELECT quantity FROM user_items WHERE user_id = $1 AND item_id = 'forceReturn'", [acc.shop]))[0].quantity), 3);
});

t('penulisan hadiah dan item gagal di PG: error dilempar atau false, dan memori tidak berubah', async () => {
  const pointsBefore = db.getUserPoints(acc.lb1);
  const rankBefore = db.getLeaderboard().find(e => e.userId === acc.lb1);
  const players = [
    { id: 'w1', userId: acc.lb1, isBot: false },
    { id: 'w2', userId: acc.lb2, isBot: false }
  ];
  await withFailingWrite('leaderboard', 'user_id', acc.lb1, async () => {
    await assert.rejects(db.awardUserPoints(acc.lb1, 15), DB_FAIL);
    await assert.rejects(db.recordMatchResult({ winnerPlayerId: 'w1', players }), DB_FAIL);
  });
  await db.flush();
  assert.equal(db.getUserPoints(acc.lb1), pointsBefore, 'saldo memori tidak boleh berubah');
  const rankAfter = db.getLeaderboard().find(e => e.userId === acc.lb1);
  assert.equal(rankAfter.wins, rankBefore.wins);
  assert.equal(rankAfter.matchesPlayed, rankBefore.matchesPlayed);
  assert.equal(Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.lb1]))[0].points), pointsBefore);

  const forceBefore = db.getUserItems(acc.shop).forceReturn;
  await withFailingWrite('user_items', 'user_id', acc.shop, async () => {
    assert.equal(await db.consumeUserItem({ userId: acc.shop, itemId: 'forceReturn' }), false);
  });
  await db.flush();
  assert.equal(db.getUserItems(acc.shop).forceReturn, forceBefore, 'stok memori tidak boleh berkurang');
  assert.equal(Number((await q("SELECT quantity FROM user_items WHERE user_id = $1 AND item_id = 'forceReturn'", [acc.shop]))[0].quantity), forceBefore);
  assert.equal(await db.consumeUserItem({ userId: acc.shop, itemId: 'forceReturn' }), true);
  assert.equal(db.getUserItems(acc.shop).forceReturn, forceBefore - 1);
});

t('skin: beli memotong Diamonds dan mencatat kepemilikan serta transaksi dalam satu transaksi DB, idempoten, dan tolak saldo kurang', async () => {
  const buyer = await register('pg_skinbuyer');
  acc.skin = buyer.user.id;
  await db.setUserPoints(acc.skin, 3000);
  const conv = await economy.convertCoinsToDiamonds({ userId: acc.skin, diamonds: 20 });
  assert.equal(conv.success, true);
  await db.flush();
  assert.equal(Number((await q('SELECT balance FROM diamond_wallets WHERE user_id = $1', [acc.skin]))[0].balance), 20);

  // Saldo kurang: tidak ada yang berubah di memori maupun di tabel
  await assert.rejects(
    skins.purchaseLudoSkin({ userId: acc.skin, skinId: 'legendary_diamond', idempotencyKey: 'pg-skin-kurang' }),
    /Diamonds tidak mencukupi/
  );
  await db.flush();
  assert.equal(Number((await q('SELECT balance FROM diamond_wallets WHERE user_id = $1', [acc.skin]))[0].balance), 20);
  assert.equal(await scalar('SELECT COUNT(*)::int AS n FROM user_ludo_skins WHERE user_id = $1', [acc.skin]), 0);
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM diamond_transactions WHERE user_id = $1 AND tx_type = 'SKIN_PURCHASE'", [acc.skin]), 0);

  // Beli sukses: saldo, total belanja, kepemilikan, dan ledger tercatat bersama
  const bought = await skins.purchaseLudoSkin({ userId: acc.skin, skinId: 'ruby_crystal', idempotencyKey: 'pg-skin-1' });
  assert.equal(bought.success, true);
  assert.equal(bought.idempotentReplay, false);
  assert.equal(bought.wallet.diamonds, 5);
  await db.flush();
  const wallet = (await q('SELECT balance, total_spent FROM diamond_wallets WHERE user_id = $1', [acc.skin]))[0];
  assert.equal(Number(wallet.balance), 5);
  assert.equal(Number(wallet.total_spent), 15);
  const owned = (await q('SELECT skin_id, price_paid_diamonds, grant_source, expires_at FROM user_ludo_skins WHERE user_id = $1', [acc.skin]));
  assert.equal(owned.length, 1);
  assert.equal(owned[0].skin_id, 'ruby_crystal');
  assert.equal(Number(owned[0].price_paid_diamonds), 15);
  assert.equal(owned[0].grant_source, 'purchase');
  assert.equal(owned[0].expires_at, null);
  const ledger = await q("SELECT id, amount, idempotency_key FROM diamond_transactions WHERE user_id = $1 AND tx_type = 'SKIN_PURCHASE'", [acc.skin]);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].id, bought.transaction.id);
  assert.equal(Number(ledger[0].amount), -15);
  assert.equal(ledger[0].idempotency_key, `skin:${acc.skin}:ruby_crystal:pg-skin-1`);

  // Key sama: replay tanpa memotong dua kali
  const replay = await skins.purchaseLudoSkin({ userId: acc.skin, skinId: 'ruby_crystal', idempotencyKey: 'pg-skin-1' });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.transaction.id, bought.transaction.id);
  await db.flush();
  assert.equal(Number((await q('SELECT balance FROM diamond_wallets WHERE user_id = $1', [acc.skin]))[0].balance), 5);
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM diamond_transactions WHERE user_id = $1 AND tx_type = 'SKIN_PURCHASE'", [acc.skin]), 1);

  // Tanpa key, skin yang sudah dimiliki ditolak dan tidak memotong apa pun
  await assert.rejects(skins.purchaseLudoSkin({ userId: acc.skin, skinId: 'ruby_crystal' }), /sudah memiliki skin/);
  await db.flush();
  assert.equal(Number((await q('SELECT balance FROM diamond_wallets WHERE user_id = $1', [acc.skin]))[0].balance), 5);

  // Equip tersimpan di tabel pilihan skin
  await skins.equipLudoSkin({ userId: acc.skin, skinId: 'ruby_crystal' });
  assert.equal((await q('SELECT skin_id FROM user_ludo_equipped_skins WHERE user_id = $1', [acc.skin]))[0].skin_id, 'ruby_crystal');
});

test('hidrasi setelah restart: leaderboard, konversi, dan toko', { skip: SKIP }, () => restartCheck('setelah toko'));

// ==========================================
// TOP-UP
// ==========================================

t('top-up: create, get, list, complete (idempoten dan aman dari balapan), cancel, dan admin cancel', async () => {
  const [pkg] = await q("SELECT diamonds, price FROM diamond_packages WHERE id = 'diamond_120'");
  const orderId = 'TOPUP-PG-1';
  ctx.orderIds.push(orderId);
  const order = await db.createTopupOrder({
    orderId,
    userId: acc.alice,
    packageId: 'diamond_120',
    paymentDetails: { gateway: 'midtrans', paymentMethod: 'snap' }
  });
  assert.equal(order.status, 'pending');
  assert.equal(order.diamonds, Number(pkg.diamonds));
  assert.equal(order.grossAmount, Number(pkg.price));
  await db.flush();
  const [row] = await q('SELECT status, diamonds, payment_details FROM topup_orders WHERE order_id = $1', [orderId]);
  assert.equal(row.status, 'pending');
  assert.equal(Number(row.diamonds), Number(pkg.diamonds));
  assert.equal(row.payment_details.gateway, 'midtrans');
  assert.equal(db.listUserTopupOrders(acc.alice).some(o => o.orderId === orderId), true);

  const pointsBefore = Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.alice]))[0].points);
  const done = await db.completeTopupOrder(orderId, 'simulated');
  assert.equal(done.success, true);
  assert.equal(done.coinsAwarded, Number(pkg.diamonds));
  const again = await db.completeTopupOrder(orderId, 'simulated');
  assert.equal(again.alreadyCompleted, true);
  await db.flush();
  const pointsAfter = Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.alice]))[0].points);
  assert.equal(pointsAfter, pointsBefore + Number(pkg.diamonds), 'kredit hanya sekali');
  assert.equal((await q('SELECT status FROM topup_orders WHERE order_id = $1', [orderId]))[0].status, 'success');

  // Balapan: dua penyelesaian bersamaan hanya boleh mengkredit sekali.
  const raceId = 'TOPUP-PG-2';
  ctx.orderIds.push(raceId);
  await db.createTopupOrder({ orderId: raceId, userId: acc.alice, packageId: 'diamond_120' });
  const raced = await Promise.all([db.completeTopupOrder(raceId, 'duitku'), db.completeTopupOrder(raceId, 'duitku')]);
  assert.equal(raced.filter(r => r.success).length, 2);
  assert.equal(raced.filter(r => r.alreadyCompleted).length, 1);
  await db.flush();
  assert.equal(
    Number((await q('SELECT points FROM leaderboard WHERE user_id = $1', [acc.alice]))[0].points),
    pointsAfter + Number(pkg.diamonds),
    'balapan tidak boleh menggandakan saldo'
  );

  // Cancel oleh pemilik (pending), oleh orang lain, dan order yang sudah dibayar.
  const cancelId = 'TOPUP-PG-3';
  ctx.orderIds.push(cancelId);
  await db.createTopupOrder({ orderId: cancelId, userId: acc.alice, packageId: 'diamond_50' });
  assert.equal((await db.cancelTopupOrder(cancelId, acc.lb1)).status, 403);
  const cancelled = await db.cancelTopupOrder(cancelId, acc.alice);
  assert.equal(cancelled.order.status, 'cancelled');
  assert.equal((await db.cancelTopupOrder(orderId, acc.alice)).error, 'Order yang sudah dibayar tidak dapat dibatalkan.');
  await db.flush();
  assert.equal((await q('SELECT status FROM topup_orders WHERE order_id = $1', [cancelId]))[0].status, 'cancelled');

  // Admin cancel menyimpan alasan di payment_details.
  const adminId = 'TOPUP-PG-4';
  ctx.orderIds.push(adminId);
  await db.createTopupOrder({ orderId: adminId, userId: acc.lb1, packageId: 'diamond_50' });
  const adminCancel = await db.adminCancelTopupOrder(adminId, 'Uji admin');
  assert.equal(adminCancel.order.status, 'cancelled');
  assert.equal(adminCancel.order.failureReason, 'Uji admin');
  await db.flush();
  const [adminRow] = await q('SELECT status, payment_details FROM topup_orders WHERE order_id = $1', [adminId]);
  assert.equal(adminRow.status, 'cancelled');
  assert.equal(adminRow.payment_details.cancelReason, 'Uji admin');

  const all = db.listAllTopupOrders();
  assert.ok(all.some(o => o.orderId === adminId && o.username === 'pg_lb1'));
  assert.equal(db.findUserById(acc.alice).username, 'pg_alice2');
  const packages = await db.queryDiamondPackages();
  const [{ n }] = await q('SELECT COUNT(*)::int AS n FROM diamond_packages WHERE is_active');
  assert.equal(packages.length, n);
  assert.equal((await db.getDiamondPackageById('diamond_50')).coins, (await db.getDiamondPackageById('diamond_50')).diamonds);
});

// ==========================================
// ROOM SNAPSHOT
// ==========================================

t('snapshot room: saveRoom, loadRooms, dan deleteRoom tercermin di tabel rooms', async () => {
  db.saveRoom('PGROOM1', { phase: 'lobby', players: [{ id: 'a' }] });
  db.saveRoom('PGROOM2', { phase: 'playing', turn: 2 });
  await db.flush();
  const rows = await q('SELECT code, state FROM rooms ORDER BY code');
  assert.deepEqual(rows.map(r => r.code), ['PGROOM1', 'PGROOM2']);
  assert.deepEqual(rows[0].state, { phase: 'lobby', players: [{ id: 'a' }] });

  const loaded = db.loadRooms().map(r => r.code).sort();
  assert.deepEqual(loaded, ['PGROOM1', 'PGROOM2']);

  db.deleteRoom('PGROOM1');
  await db.flush();
  assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM rooms WHERE code = 'PGROOM1'"), 0);
  assert.deepEqual(db.loadRooms().map(r => r.code), ['PGROOM2']);
});

test('hidrasi setelah restart: top-up dan room', { skip: SKIP }, () => restartCheck('setelah top-up dan room'));

// ==========================================
// TUTUP
// ==========================================

test('hidrasi setelah restart: keadaan akhir', { skip: SKIP }, () => restartCheck('akhir'));

t('close menutup pool: status kembali ke fallback dan penulisan tidak sampai ke PG', async () => {
  await db.flush();
  await db.close();
  assert.equal(db.getStatus().engine, 'local-fallback');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: PG_URL, max: 1 });
  try {
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM rooms');
    const before = rows[0].n;
    db.saveRoom('PGROOM_AFTER_CLOSE', { phase: 'lobby' });
    await new Promise(resolve => setTimeout(resolve, 200));
    const after = (await pool.query('SELECT COUNT(*)::int AS n FROM rooms')).rows[0].n;
    assert.equal(after, before);
  } finally {
    await pool.end();
  }
});
