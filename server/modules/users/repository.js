// Repository user: state user dan referral di memori, slice hidrasi, penulisan tabel users dan referrals,
// profil, avatar, role, referral, serta daftar dan operasi admin user. Satu-satunya tempat yang menulis
// tabel users dan referrals. Pembacaan tetap sinkron (getUserByToken dan findUserById dipanggil tanpa await).
//
// Data dari modul lain (inventaris, pembayaran, sesi, dan dompet) disuntik sekali lewat bindDeps oleh
// bootstrap/state.js, sehingga modul ini tidak mengimpor shop, payments, auth, economy, atau ludo.
'use strict';

const crypto = require('crypto');
const { runPg, runPgTransaction, persistLocalFallback, getPool } = require('../../core/db');
const { validatePassword, hashPassword, verifyPassword } = require('../../core/lib/password');
const leaderboard = require('../leaderboard');
const { validateUsername, validateEmail } = require('./validation');
const chatKeys = require('./chatKeys');

const REFERRAL_REWARD_COINS = 50; // Hadiah 50 coins saat kode referral digunakan oleh pendaftar baru

// Keadaan user dan referral di memori
const state = {
  usersById: new Map(),       // id -> { id, username, name, passwordHash, authType, avatar, email, googleId, createdAt, referralCode, referredBy }
  usersByUsername: new Map(), // lower(username) -> id
  usersByGoogleId: new Map(), // googleId -> id
  usersByEmail: new Map(),    // lower(email) -> id
  usersByReferralCode: new Map(), // upper(referralCode) -> id
  referrals: new Map(),       // id -> referral record
  referralsByReferrer: new Map() // referrerId -> Array of referral records
};

// Dependensi dari modul lain, diisi sekali oleh bootstrap (bindDeps).
let injected = null;

function bindDeps(deps) {
  injected = deps;
}

function deps() {
  if (!injected) throw new Error('modules/users: bindDeps belum dipanggil (muat bootstrap/state.js lebih dulu)');
  return injected;
}

function getAdminUsernameSet() {
  const raw = process.env.ADMIN_USERNAMES || 'admin';
  return new Set(
    raw
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

function resolveUserRole(role, username) {
  if (role === 'admin') return 'admin';
  const uname = String(username || '').trim().toLowerCase();
  if (uname && getAdminUsernameSet().has(uname)) return 'admin';
  return 'player';
}

function isUserAdmin(userOrRow) {
  if (!userOrRow) return false;
  return resolveUserRole(userOrRow.role, userOrRow.username) === 'admin';
}

function generateUniqueReferralCode() {
  for (let i = 0; i < 500; i++) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!state.usersByReferralCode.has(code)) {
      return code;
    }
  }
  return String(Date.now()).slice(-6);
}

function findUserByReferralCode(code) {
  if (!code || typeof code !== 'string') return null;
  const clean = code.trim().toUpperCase();
  const id = state.usersByReferralCode.get(clean);
  return id ? findUserById(id) : null;
}

function recordReferralInState(ref) {
  if (!ref || !ref.id) return;
  const normalized = {
    id: ref.id,
    referrerId: ref.referrerId || ref.referrer_id,
    referredUserId: ref.referredUserId || ref.referred_user_id,
    referralCode: (ref.referralCode || ref.referral_code || '').toUpperCase(),
    rewardPoints: Number(ref.rewardPoints || ref.reward_points || REFERRAL_REWARD_COINS),
    createdAt: ref.createdAt || ref.created_at || new Date().toISOString()
  };
  state.referrals.set(normalized.id, normalized);
  if (!state.referralsByReferrer.has(normalized.referrerId)) {
    state.referralsByReferrer.set(normalized.referrerId, []);
  }
  const arr = state.referralsByReferrer.get(normalized.referrerId);
  if (!arr.some(r => r.id === normalized.id)) {
    arr.push(normalized);
  }
}

function setUserInState(u) {
  let referralCode = u.referralCode || u.referral_code || null;
  if (!referralCode && u.username) {
    referralCode = generateUniqueReferralCode();
  }
  const referredBy = u.referredBy || u.referred_by || null;
  const row = {
    id: u.id,
    username: u.username,
    name: u.name || u.username,
    passwordHash: u.passwordHash ?? u.password_hash ?? null,
    authType: u.authType || u.auth_type || 'password',
    avatar: u.avatar || null,
    email: u.email || null,
    googleId: u.googleId || u.google_id || null,
    role: resolveUserRole(u.role, u.username),
    referralCode,
    referredBy,
    emailVerified:
      u.emailVerified !== undefined
        ? Boolean(u.emailVerified)
        : u.email_verified !== undefined
        ? Boolean(u.email_verified)
        : true,
    emailVerifiedAt: u.emailVerifiedAt ?? u.email_verified_at ?? null,
    emailVerificationTokenHash: u.emailVerificationTokenHash ?? u.email_verification_token_hash ?? null,
    emailVerificationExpiresAt: u.emailVerificationExpiresAt ?? u.email_verification_expires_at ?? null,
    emailVerificationSentAt: u.emailVerificationSentAt ?? u.email_verification_sent_at ?? null,
    createdAt: u.createdAt || u.created_at || new Date().toISOString()
  };
  state.usersById.set(row.id, row);
  state.usersByUsername.set(row.username.toLowerCase(), row.id);
  if (row.googleId) {
    state.usersByGoogleId.set(String(row.googleId), row.id);
  }
  if (row.email) {
    state.usersByEmail.set(String(row.email).toLowerCase(), row.id);
  }
  if (referralCode) {
    state.usersByReferralCode.set(referralCode.toUpperCase(), row.id);
  }
}

// Slice user milik modul ini. Urutan pendaftaran diatur bootstrap/state.js.
const stateSlice = {
  name: 'users',
  dump: () => ({
    users: Array.from(state.usersById.values()),
    referrals: Array.from(state.referrals.values())
  }),
  load: dump => {
    for (const u of dump.users || []) setUserInState(u);
    for (const ref of dump.referrals || []) recordReferralInState(ref);
  },
  fetch: activePool => Promise.all([
    activePool.query('SELECT * FROM users'),
    activePool.query('SELECT * FROM referrals ORDER BY created_at ASC').catch(() => ({ rows: [] }))
  ]),
  apply: ([usersRes, refRes]) => {
    state.usersById.clear();
    state.usersByUsername.clear();
    state.usersByEmail.clear();
    state.usersByGoogleId.clear();
    state.usersByReferralCode.clear();
    state.referrals.clear();
    state.referralsByReferrer.clear();
    for (const r of usersRes.rows) setUserInState(r);
    for (const r of refRes.rows || []) recordReferralInState(r);
  }
};

function buildUserObject(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    passwordHash: row.passwordHash,
    authType: row.authType,
    avatar: row.avatar,
    email: row.email || undefined,
    googleId: row.googleId || undefined,
    role: resolveUserRole(row.role, row.username),
    adminPermissions: Array.isArray(row.adminPermissions) ? row.adminPermissions : undefined,
    referralCode: row.referralCode,
    referredBy: row.referredBy,
    emailVerified: row.emailVerified !== false,
    emailVerifiedAt: row.emailVerifiedAt || null,
    createdAt: row.createdAt,
    inventory: deps().inventory.getUserItems(row.id)
  };
}

function findUserById(id) {
  if (typeof id !== 'string') return null;
  const row = state.usersById.get(id);
  if (row) return buildUserObject(row);
  if (id.startsWith('bot_')) {
    const botProfileMap = {
      bot_quiz_rex: { name: 'Rian Pratama', username: 'rian_pratama', avatar: '1' },
      bot_quiz_luna: { name: 'Nadia Safitri', username: 'nadiasafitri', avatar: '2' },
      bot_quiz_blaze: { name: 'Dimas Setiawan', username: 'dimas_stw', avatar: '3' },
      bot_quiz_terra: { name: 'Citra Kirana', username: 'citrakirana', avatar: '4' },
      bot_quiz_flora: { name: 'Reza Aditya', username: 'reza_aditya', avatar: '5' },
      bot_quiz_frosty: { name: 'Indah Permata', username: 'indah_prm', avatar: '6' },
      bot_quiz_budi: { name: 'Budi Santoso', username: 'budi_santoso', avatar: '1' },
      bot_quiz_alya: { name: 'Alya Putri', username: 'alya_putri', avatar: '2' },
      bot_quiz_fajar: { name: 'Fajar Nugraha', username: 'fajar_nugraha', avatar: '3' },
      bot_quiz_sitir: { name: 'Siti Rahma', username: 'siti_rahma', avatar: '4' },
      bot_quiz_kevin: { name: 'Kevin Wijaya', username: 'kevin_wijaya', avatar: '5' },
      bot_quiz_dewi: { name: 'Dewi Lestari', username: 'dewi_lestari', avatar: '6' }
    };
    const mapped = botProfileMap[id];
    const rawName = id.replace(/^bot_(quiz_)?/, '');
    const cleanName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
    return {
      id,
      username: mapped?.username || id,
      name: mapped?.name || cleanName || 'Pemain',
      passwordHash: '',
      authType: 'bot',
      avatar: mapped?.avatar || '1',
      createdAt: Date.now(),
      inventory: {}
    };
  }
  return null;
}

function findUserByUsername(username) {
  if (!username) return null;
  const id = state.usersByUsername.get(String(username).toLowerCase());
  return id ? findUserById(id) : null;
}

function findUserByGoogleId(googleId) {
  if (!googleId) return null;
  const id = state.usersByGoogleId.get(String(googleId));
  return id ? findUserById(id) : null;
}

function findUserByEmail(email) {
  if (!email) return null;
  const id = state.usersByEmail.get(String(email).toLowerCase());
  return id ? findUserById(id) : null;
}

// ==========================================
// BARIS MENTAH (dipakai auth untuk verifikasi dan login Google)
// ==========================================

function findRowLogin(clean) {
  const userId = clean.includes('@') ? state.usersByEmail.get(clean) : state.usersByUsername.get(clean);
  return userId ? state.usersById.get(userId) : null;
}

function findRowByEmail(cleanEmail) {
  const existingId = state.usersByEmail.get(cleanEmail);
  return existingId ? state.usersById.get(existingId) : null;
}

function findRowWhere(predicate) {
  for (const u of state.usersById.values()) {
    if (predicate(u)) return u;
  }
  return undefined;
}

function linkGoogleIdInState(row, googleId) {
  row.googleId = String(googleId);
  state.usersByGoogleId.set(String(googleId), row.id);
}

function markEmailVerifiedInState(row, nowIso) {
  row.emailVerified = true;
  row.emailVerifiedAt = nowIso;
  row.emailVerificationTokenHash = null;
  row.emailVerificationExpiresAt = null;
}

function setVerificationTokenInState(row, verif) {
  row.emailVerificationTokenHash = verif.tokenHash;
  row.emailVerificationExpiresAt = verif.expiresAt;
  row.emailVerificationSentAt = verif.sentAt;
}

function countUsers() {
  return state.usersById.size;
}

function hasUser(id) {
  return state.usersById.has(id);
}

// ==========================================
// PENULISAN TABEL users DAN referrals (dipanggil auth)
// ==========================================

// Akun password baru: users, starter leaderboard, dan referral dalam satu transaksi.
// acc.verif = null atau { tokenHash, expiresAt, sentAt }. acc.referralId wajib diisi bila ada referrerId
// (id dibuat sekali di auth/accounts.js dan dipakai juga untuk memori). Error diteruskan ke pemanggil.
async function persistPasswordAccount(acc) {
  if (!getPool()) return;
  await runPgTransaction(async client => {
    await client.query(
      `INSERT INTO users (
         id, username, name, password_hash, auth_type, avatar, email, created_at, referral_code, referred_by,
         email_verified, email_verified_at, email_verification_token_hash, email_verification_expires_at, email_verification_sent_at
       )
       VALUES ($1, $2, $3, $4, 'password', '🎯', $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        acc.id,
        acc.username,
        acc.displayName,
        acc.passwordHash,
        acc.email,
        acc.createdAt,
        acc.referralCode,
        acc.referredBy,
        acc.emailVerified,
        acc.emailVerifiedAt,
        acc.verif ? acc.verif.tokenHash : null,
        acc.verif ? acc.verif.expiresAt : null,
        acc.verif ? acc.verif.sentAt : null
      ]
    );
    await leaderboard.insertStarterRowTx(client, {
      id: acc.id,
      username: acc.username,
      name: acc.displayName,
      avatar: '🎯',
      points: leaderboard.STARTER_POINTS,
      authType: 'password'
    });
    if (acc.referrerId) {
      const refId = acc.referralId; // id yang sama dengan yang dicatat di memori (accounts.js)
      await client.query(
        `INSERT INTO referrals (id, referrer_id, referred_user_id, referral_code, reward_points, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (referred_user_id) DO NOTHING`,
        [refId, acc.referrerId, acc.id, acc.refCode, REFERRAL_REWARD_COINS, acc.createdAt]
      );
      await leaderboard.addPointsTx(client, acc.referrerId, REFERRAL_REWARD_COINS);
    }
  });
}

// Akun Google baru: users, starter leaderboard, dan referral dalam satu transaksi.
async function persistGoogleAccount(acc) {
  if (!getPool()) return;
  await runPgTransaction(async client => {
    await client.query(
      `INSERT INTO users (id, username, name, password_hash, auth_type, avatar, email, google_id, created_at, referral_code, referred_by, email_verified, email_verified_at)
       VALUES ($1, $2, $3, NULL, 'google', $4, $5, $6, $7, $8, $9, TRUE, $7)`,
      [acc.id, acc.username, acc.displayName, acc.avatar, acc.email, acc.googleId, acc.createdAt, acc.referralCode, acc.referredBy]
    );
    await leaderboard.insertStarterRowTx(client, {
      id: acc.id,
      username: acc.username,
      name: acc.displayName,
      avatar: acc.avatar,
      points: leaderboard.STARTER_POINTS,
      authType: 'google'
    });
    if (acc.referrerId) {
      const refId = acc.referralId; // id yang sama dengan yang dicatat di memori (accounts.js)
      await client.query(
        `INSERT INTO referrals (id, referrer_id, referred_user_id, referral_code, reward_points, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (referred_user_id) DO NOTHING`,
        [refId, acc.referrerId, acc.id, acc.refCode, REFERRAL_REWARD_COINS, acc.createdAt]
      );
      await leaderboard.addPointsTx(client, acc.referrerId, REFERRAL_REWARD_COINS);
    }
  });
}

async function persistEmailVerified(userId, nowIso) {
  if (getPool()) {
    await runPg(
      `UPDATE users
       SET email_verified = TRUE,
           email_verified_at = $1,
           email_verification_token_hash = NULL,
           email_verification_expires_at = NULL
       WHERE id = $2`,
      [nowIso, userId]
    );
  }
}

async function persistVerificationToken(userId, verif) {
  if (getPool()) {
    await runPg(
      `UPDATE users
       SET email_verification_token_hash = $1,
           email_verification_expires_at = $2,
           email_verification_sent_at = $3
       WHERE id = $4`,
      [verif.tokenHash, verif.expiresAt, verif.sentAt, userId]
    );
  }
}

async function persistGoogleLink(row, googleId) {
  if (getPool()) {
    await runPg(
      `UPDATE users
       SET google_id = COALESCE(google_id, $1),
           email_verified = TRUE,
           email_verified_at = COALESCE(email_verified_at, $2),
           email_verification_token_hash = NULL,
           email_verification_expires_at = NULL
       WHERE id = $3`,
      [googleId ? String(googleId) : null, row.emailVerifiedAt || new Date().toISOString(), row.id]
    );
  }
}

// ==========================================
// PROFIL, ROLE, DAN REFERRAL
// ==========================================

function syncUserRoleInState(userId, role) {
  const row = state.usersById.get(userId);
  if (!row) return null;
  row.role = resolveUserRole(role, row.username);
  return row;
}

async function setUserRole(userId, role) {
  const row = state.usersById.get(userId);
  if (!row) return null;
  const resolved = role === 'admin' ? 'admin' : 'player';
  const nextRole = resolveUserRole(resolved, row.username);
  await runPg('UPDATE users SET role = $1 WHERE id = $2', [nextRole, userId]);
  row.role = nextRole;
  persistLocalFallback();
  return sanitizeUser(findUserById(userId));
}

function setAdminPermissionsInState(userId, permissions) {
  const row = state.usersById.get(userId);
  if (!row) return false;
  row.adminPermissions = Array.isArray(permissions) ? [...permissions] : undefined;
  return true;
}

function sanitizeUser(u) {
  if (!u) return null;
  const entry = leaderboard.getEntry(u.id);
  const points = entry ? entry.points : 0;
  let diamonds = 0;
  let equippedLudoSkin = null;
  let ownedLudoSkins = [];
  // Saldo dari ekonomi, skin dari modul skin Ludo (keduanya disuntik bootstrap; users tidak mengimpornya)
  diamonds = deps().wallet.getDiamondBalanceSync(u.id);
  equippedLudoSkin = deps().skins.getEquippedSkinSync(u.id);
  ownedLudoSkins = deps().skins.getOwnedSkinIdsSync(u.id);
  const role = resolveUserRole(u.role, u.username);
  const myRefs = state.referralsByReferrer.get(u.id) || [];
  const referralCount = myRefs.length;
  const referralBonusCoins = myRefs.reduce((acc, r) => acc + (Number(r.rewardPoints || r.reward_points) || REFERRAL_REWARD_COINS), 0);

  return {
    id: u.id,
    username: u.username,
    name: u.name,
    avatar: u.avatar,
    email: u.email,
    emailVerified: u.emailVerified !== false,
    authType: u.authType,
    role,
    isAdmin: role === 'admin',
    points,
    coins: points,
    diamonds,
    referralCode: u.referralCode,
    referredBy: u.referredBy,
    referralCount,
    referralBonusCoins,
    equippedLudoSkin,
    ownedLudoSkins,
    inventory: { ...u.inventory },
    itemPurchaseLimit: deps().inventory.monthlyLimit,
    itemPurchasesThisMonth: deps().inventory.getMonthlyPurchases(u.id)
  };
}

function getReferralInfo(userId) {
  const user = findUserById(userId);
  if (!user) return null;
  const rawRefs = state.referralsByReferrer.get(user.id) || [];
  const history = rawRefs.map(r => {
    const u = findUserById(r.referredUserId);
    return {
      id: r.id,
      userId: r.referredUserId,
      username: u ? u.username : 'Pemain',
      name: u ? u.name : 'Pemain',
      avatar: u ? u.avatar : '🎯',
      rewardPoints: Number(r.rewardPoints || r.reward_points) || REFERRAL_REWARD_COINS,
      createdAt: r.createdAt
    };
  }).reverse();

  const totalCoinsEarned = history.reduce((sum, h) => sum + h.rewardPoints, 0);

  return {
    referralCode: user.referralCode,
    rewardCoins: REFERRAL_REWARD_COINS,
    totalReferrals: history.length,
    totalCoinsEarned,
    history
  };
}

async function claimReferral({ userId, referralCode }) {
  if (!userId) return { error: 'Silakan login terlebih dahulu.' };
  if (!referralCode || typeof referralCode !== 'string') {
    return { error: 'Kode referral wajib diisi.' };
  }
  const cleanCode = referralCode.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return { error: 'Kode referral harus berupa 6 digit angka.' };
  }

  const user = findUserById(userId);
  if (!user) return { error: 'User tidak ditemukan.' };

  // Pastikan user belum pernah klaim kode referral
  if (user.referredBy) {
    return { error: 'Anda sudah pernah menggunakan kode referral.' };
  }

  for (const ref of state.referrals.values()) {
    if (ref.referredUserId === user.id) {
      return { error: 'Anda sudah pernah menggunakan kode referral.' };
    }
  }

  const referrer = findUserByReferralCode(cleanCode);
  if (!referrer) {
    return { error: 'Kode referral tidak valid atau tidak ditemukan.' };
  }
  if (referrer.id === user.id || referrer.username.toLowerCase() === user.username.toLowerCase()) {
    return { error: 'Tidak dapat menggunakan kode referral milik sendiri.' };
  }

  const createdAt = new Date().toISOString();
  const refId = 'ref_' + crypto.randomUUID();

  if (getPool()) {
    try {
      await runPgTransaction(async client => {
        await client.query(
          `INSERT INTO referrals (id, referrer_id, referred_user_id, referral_code, reward_points, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (referred_user_id) DO NOTHING`,
          [refId, referrer.id, user.id, cleanCode, REFERRAL_REWARD_COINS, createdAt]
        );
        await client.query(
          'UPDATE users SET referred_by = $1 WHERE id = $2 AND referred_by IS NULL',
          [referrer.id, user.id]
        );
        await leaderboard.addPointsTx(client, referrer.id, REFERRAL_REWARD_COINS);
      });
    } catch (err) {
      if (String(err.code) === '23505' || String(err.message).includes('unique')) {
        return { error: 'Anda sudah pernah menggunakan kode referral.' };
      }
      throw err;
    }
  }

  // Update in-memory state
  const row = state.usersById.get(user.id);
  if (row) {
    row.referredBy = referrer.id;
  }

  const refRecord = {
    id: refId,
    referrerId: referrer.id,
    referredUserId: user.id,
    referralCode: cleanCode,
    rewardPoints: REFERRAL_REWARD_COINS,
    createdAt
  };
  recordReferralInState(refRecord);

  const referrerEntry = leaderboard.getEntry(referrer.id);
  if (referrerEntry) {
    referrerEntry.points += REFERRAL_REWARD_COINS;
  }

  persistLocalFallback();

  return {
    success: true,
    message: `Berhasil! Kode referral dari ${referrer.name} diterapkan. Hadiah +50 Coins telah dikirimkan ke ${referrer.name}!`,
    user: sanitizeUser(findUserById(user.id)),
    referrer: {
      username: referrer.username,
      name: referrer.name
    }
  };
}

// Write-through: database ditulis dan di-await dulu, memori berubah hanya jika berhasil.
async function updateUserAvatar(userId, avatarUrl) {
  const row = state.usersById.get(userId);
  if (!row) return null;
  const cleanAvatar = String(avatarUrl || '🎯').trim();
  await runPgTransaction(async client => {
    await client.query('UPDATE users SET avatar = $1 WHERE id = $2', [cleanAvatar, userId]);
    await leaderboard.setAvatarTx(client, userId, cleanAvatar);
  });

  row.avatar = cleanAvatar;
  const lb = leaderboard.getEntry(userId);
  if (lb) lb.avatar = cleanAvatar;
  persistLocalFallback();

  return sanitizeUser(findUserById(userId));
}

// Write-through seperti updateUserAvatar. Belum ada pemanggil di luar repository.
async function updateUserEmail(userId, email) {
  const row = state.usersById.get(userId);
  if (!row) return null;
  const cleanEmail = email ? String(email).trim().toLowerCase() : null;
  await runPg('UPDATE users SET email = $1 WHERE id = $2', [cleanEmail, userId]);

  if (row.email) {
    state.usersByEmail.delete(String(row.email).toLowerCase());
  }
  row.email = cleanEmail;
  if (cleanEmail) {
    state.usersByEmail.set(cleanEmail, userId);
  }
  persistLocalFallback();
  return sanitizeUser(findUserById(userId));
}

async function updateUserProfile(userId, { name, username, email, currentPassword, newPassword, chatKey } = {}) {
  const row = state.usersById.get(userId);
  if (!row) return { error: 'Pemain tidak ditemukan.' };

  let nextName = row.name;
  if (name !== undefined) {
    if (typeof name !== 'string') return { error: 'Format nama tidak valid.' };
    const cleanName = name.trim().slice(0, 30);
    if (!cleanName) return { error: 'Nama tampilan tidak boleh kosong.' };
    nextName = cleanName;
  }

  let nextUsername = row.username;
  if (username !== undefined) {
    const userValid = validateUsername(username);
    if (!userValid.valid) return { error: userValid.message };
    const cleanUsername = userValid.cleanUsername;
    if (cleanUsername.toLowerCase() !== row.username.toLowerCase()) {
      const existing = findUserByUsername(cleanUsername);
      if (existing && existing.id !== userId) {
        return { error: 'Username sudah digunakan oleh akun lain.' };
      }
      nextUsername = cleanUsername;
    }
  }

  let nextEmail = row.email || null;
  if (email !== undefined) {
    if (email === null || email === '') {
      nextEmail = null;
    } else {
      if (typeof email !== 'string') return { error: 'Format email tidak valid.' };
      const cleanEmail = email.trim().toLowerCase();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return { error: 'Format email tidak valid.' };
      }
      const existing = findUserByEmail(cleanEmail);
      if (existing && existing.id !== userId) {
        return { error: 'Email sudah digunakan oleh akun lain.' };
      }
      nextEmail = cleanEmail;
    }
  }

  let nextPasswordHash = row.passwordHash;
  if (newPassword) {
    if (row.passwordHash) {
      if (!currentPassword) {
        return { error: 'Password saat ini wajib diisi untuk mengubah password.' };
      }
      const match = await verifyPassword(currentPassword, row.passwordHash);
      if (!match) {
        return { error: 'Password saat ini tidak sesuai.' };
      }
    }
    const passValid = validatePassword(newPassword);
    if (!passValid.valid) return { error: passValid.message };
    nextPasswordHash = await hashPassword(newPassword);
  }

  // Ganti password wajib membawa kunci chat yang sudah dibungkus ulang dengan password baru (satu request, satu transaksi)
  let keyPlan = null;
  if (newPassword) {
    if (!chatKey || typeof chatKey !== 'object') {
      return { error: 'Kunci chat wajib dikirim bersama password baru.', status: 400 };
    }
    keyPlan = chatKeys.planOwnKeyWrite(userId, chatKey, chatKey.expectedVersion);
    if (keyPlan.error) return { error: keyPlan.error, status: keyPlan.status };
  }

  // Update PostgreSQL jika aktif
  if (getPool()) {
    try {
      await runPgTransaction(async client => {
        await client.query(
          `UPDATE users
           SET name = $1, username = $2, email = $3, password_hash = $4
           WHERE id = $5`,
          [nextName, nextUsername, nextEmail, nextPasswordHash, userId]
        );
        await leaderboard.setNameTx(client, userId, nextName, nextUsername);
        if (keyPlan) await chatKeys.writeOwnKeyTx(client, keyPlan);
      });
    } catch (err) {
      if (err.chatKeyConflict) return { error: err.message, status: 409 };
      if (String(err.code) === '23505' || String(err.message).includes('unique')) {
        return { error: 'Username atau email sudah digunakan oleh akun lain.' };
      }
      throw err;
    }
  }

  // Update in-memory state
  const prevUsername = row.username;
  const prevEmail = row.email;

  if (prevUsername.toLowerCase() !== nextUsername.toLowerCase()) {
    state.usersByUsername.delete(prevUsername.toLowerCase());
    state.usersByUsername.set(nextUsername.toLowerCase(), userId);
  }

  if (prevEmail && (!nextEmail || prevEmail.toLowerCase() !== nextEmail.toLowerCase())) {
    state.usersByEmail.delete(prevEmail.toLowerCase());
  }
  if (nextEmail) {
    state.usersByEmail.set(nextEmail.toLowerCase(), userId);
  }

  row.name = nextName;
  row.username = nextUsername;
  row.email = nextEmail;
  row.passwordHash = nextPasswordHash;

  const lb = leaderboard.getEntry(userId);
  if (lb) {
    lb.name = nextName;
    lb.username = nextUsername;
  }

  if (keyPlan) chatKeys.applyOwnKeyToState(keyPlan);
  persistLocalFallback();

  return { success: true, user: sanitizeUser(findUserById(userId)) };
}

// ==========================================
// DAFTAR DAN OPERASI ADMIN USER
// ==========================================

function listAllUsers() {
  const result = [];
  for (const row of state.usersById.values()) {
    const sanitized = sanitizeUser(row);
    const lb = leaderboard.getEntry(row.id);
    result.push({
      ...sanitized,
      createdAt: row.createdAt || null,
      wins: lb ? Number(lb.wins || 0) : 0,
      matchesPlayed: lb ? Number(lb.matchesPlayed || 0) : 0,
      googleLinked: Boolean(row.googleId),
      hasPassword: Boolean(row.passwordHash),
      activeSessionsCount: deps().sessions.countUserSessions(row.id)
    });
  }
  return result;
}

async function adminCreateUser({ username, password, name, email = null, role = 'player', points = leaderboard.STARTER_POINTS } = {}) {
  const userValid = validateUsername(username);
  if (!userValid.valid) return { error: userValid.message, status: 400 };

  const passValid = validatePassword(password);
  if (!passValid.valid) return { error: passValid.message, status: 400 };

  if (findUserByUsername(userValid.cleanUsername)) {
    return { error: 'Username sudah digunakan, silakan pilih username lain.', status: 400 };
  }

  let cleanEmail = null;
  if (email !== undefined && email !== null && String(email).trim() !== '') {
    cleanEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return { error: 'Format email tidak valid.', status: 400 };
    }
    if (findUserByEmail(cleanEmail)) {
      return { error: 'Email sudah digunakan oleh akun lain.', status: 400 };
    }
  }

  const parsedPoints = points === undefined || points === null || points === '' ? leaderboard.STARTER_POINTS : Number(points);
  if (!Number.isInteger(parsedPoints) || parsedPoints < 0 || parsedPoints > 100000000) {
    return { error: 'Saldo Coins awal harus bilangan bulat antara 0 dan 100.000.000.', status: 400 };
  }

  const requestedRole = role === 'admin' ? 'admin' : 'player';
  const resolvedRole = resolveUserRole(requestedRole, userValid.cleanUsername);
  const passwordHash = await hashPassword(password);

  // Cek ulang setelah proses scrypt async selesai
  if (findUserByUsername(userValid.cleanUsername)) {
    return { error: 'Username sudah digunakan, silakan pilih username lain.', status: 400 };
  }
  if (cleanEmail && findUserByEmail(cleanEmail)) {
    return { error: 'Email sudah digunakan oleh akun lain.', status: 400 };
  }

  const displayName = (typeof name === 'string' ? name.trim().slice(0, 30) : '') || userValid.cleanUsername;
  const id = 'user_' + crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const myReferralCode = generateUniqueReferralCode();

  if (getPool()) {
    try {
      await runPgTransaction(async client => {
        await client.query(
          `INSERT INTO users (id, username, name, password_hash, auth_type, avatar, email, role, created_at, referral_code, referred_by, email_verified, email_verified_at)
           VALUES ($1, $2, $3, $4, 'password', '🎯', $5, $6, $7, $8, NULL, TRUE, $7)`,
          [id, userValid.cleanUsername, displayName, passwordHash, cleanEmail, resolvedRole, createdAt, myReferralCode]
        );
        await leaderboard.insertRowWithPointsTx(client, {
          id,
          username: userValid.cleanUsername,
          name: displayName,
          avatar: '🎯',
          points: parsedPoints,
          authType: 'password'
        });
      });
    } catch (err) {
      if (String(err.code) === '23505' || String(err.message).includes('unique')) {
        return { error: 'Username atau email sudah digunakan.', status: 400 };
      }
      throw err;
    }
  }

  setUserInState({
    id,
    username: userValid.cleanUsername,
    name: displayName,
    passwordHash,
    authType: 'password',
    avatar: '🎯',
    email: cleanEmail,
    role: resolvedRole,
    createdAt,
    referralCode: myReferralCode,
    referredBy: null,
    emailVerified: true,
    emailVerifiedAt: createdAt
  });
  leaderboard.putEntry({
    userId: id,
    username: userValid.cleanUsername,
    name: displayName,
    avatar: '🎯',
    wins: 0,
    matchesPlayed: 0,
    points: parsedPoints,
    authType: 'password'
  });

  persistLocalFallback();
  return { success: true, user: sanitizeUser(findUserById(id)) };
}

async function adminUpdateUser(userId, { name, username, email, role, newPassword, points, authType } = {}) {
  const row = state.usersById.get(userId);
  if (!row) return { error: 'Pengguna tidak ditemukan.', status: 404 };

  let nextName = row.name;
  if (name !== undefined) {
    if (typeof name !== 'string') return { error: 'Format nama tidak valid.', status: 400 };
    const cleanName = name.trim().slice(0, 30);
    if (!cleanName) return { error: 'Nama tampilan tidak boleh kosong.', status: 400 };
    nextName = cleanName;
  }

  let nextUsername = row.username;
  if (username !== undefined && String(username).trim() !== row.username) {
    const userValid = validateUsername(username);
    if (!userValid.valid) return { error: userValid.message, status: 400 };
    const cleanUsername = userValid.cleanUsername;
    if (cleanUsername.toLowerCase() !== row.username.toLowerCase()) {
      const existing = findUserByUsername(cleanUsername);
      if (existing && existing.id !== userId) {
        return { error: 'Username sudah digunakan oleh akun lain.', status: 400 };
      }
    }
    nextUsername = cleanUsername;
  }

  let nextEmail = row.email || null;
  if (email !== undefined) {
    if (email === null || String(email).trim() === '') {
      nextEmail = null;
    } else {
      if (typeof email !== 'string') return { error: 'Format email tidak valid.', status: 400 };
      const cleanEmail = email.trim().toLowerCase();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return { error: 'Format email tidak valid.', status: 400 };
      }
      const existing = findUserByEmail(cleanEmail);
      if (existing && existing.id !== userId) {
        return { error: 'Email sudah digunakan oleh akun lain.', status: 400 };
      }
      nextEmail = cleanEmail;
    }
  }

  let nextAuthType = row.authType || 'password';
  if (authType !== undefined) {
    if (authType !== 'password' && authType !== 'google') {
      return { error: 'Tipe autentikasi tidak valid.', status: 400 };
    }
    nextAuthType = authType;
  }

  let nextRole = row.role || 'player';
  if (role !== undefined) {
    if (role !== 'admin' && role !== 'player') {
      return { error: 'Role tidak valid (harus admin atau player).', status: 400 };
    }
    if (role === 'player' && getAdminUsernameSet().has(nextUsername.toLowerCase())) {
      return {
        error: `Username "${nextUsername}" terdaftar di ADMIN_USERNAMES (.env) sehingga role-nya tidak dapat diturunkan lewat CMS.`,
        status: 400
      };
    }
    nextRole = resolveUserRole(role, nextUsername);
  } else {
    nextRole = resolveUserRole(nextRole, nextUsername);
  }

  let nextPasswordHash = row.passwordHash;
  // Reset password admin: kunci chat mode password lama tidak bisa dibuka lagi. Kunci mode server sementara dibuat
  // (lihat chatKeys.planKeyReset) supaya teman tetap bisa mengirim DM.
  const passwordReset = newPassword !== undefined && newPassword !== null && String(newPassword) !== '';
  if (passwordReset) {
    const passValid = validatePassword(newPassword);
    if (!passValid.valid) return { error: passValid.message, status: 400 };
    nextPasswordHash = await hashPassword(newPassword);
  }
  const keyReset = passwordReset ? chatKeys.planKeyReset(userId) : null;

  const curEntry = leaderboard.ensureLeaderboardEntry(row);
  let nextPoints = Number(curEntry.points || 0);
  if (points !== undefined && points !== null && points !== '') {
    const parsedPoints = Number(points);
    if (!Number.isInteger(parsedPoints) || parsedPoints < 0 || parsedPoints > 100000000) {
      return { error: 'Coins harus bilangan bulat antara 0 dan 100.000.000.', status: 400 };
    }
    nextPoints = parsedPoints;
  }

  if (getPool()) {
    try {
      await runPgTransaction(async client => {
        await client.query(
          `UPDATE users
           SET name = $1, username = $2, email = $3, password_hash = $4, role = $5, auth_type = $6
           WHERE id = $7`,
          [nextName, nextUsername, nextEmail, nextPasswordHash, nextRole, nextAuthType, userId]
        );
        await leaderboard.ensureGlobalLeaderboardRow(client, {
          ...row,
          name: nextName,
          username: nextUsername,
          authType: nextAuthType
        });
        await leaderboard.setAdminFieldsTx(client, userId, { name: nextName, username: nextUsername, authType: nextAuthType, points: nextPoints });
        if (keyReset) await chatKeys.resetKeyTx(client, keyReset);
      });
    } catch (err) {
      if (err.chatKeyConflict) return { error: err.message, status: 409 };
      if (String(err.code) === '23505' || String(err.message).includes('unique')) {
        return { error: 'Username atau email sudah digunakan oleh akun lain.', status: 400 };
      }
      throw err;
    }
  }

  const prevUsername = row.username;
  const prevEmail = row.email;

  if (prevUsername.toLowerCase() !== nextUsername.toLowerCase()) {
    state.usersByUsername.delete(prevUsername.toLowerCase());
    state.usersByUsername.set(nextUsername.toLowerCase(), userId);
  }
  if (prevEmail && (!nextEmail || prevEmail.toLowerCase() !== nextEmail.toLowerCase())) {
    state.usersByEmail.delete(prevEmail.toLowerCase());
  }
  if (nextEmail) {
    state.usersByEmail.set(nextEmail.toLowerCase(), userId);
  }

  row.name = nextName;
  row.username = nextUsername;
  row.email = nextEmail;
  row.passwordHash = nextPasswordHash;
  row.role = nextRole;
  row.authType = nextAuthType;
  if (keyReset) chatKeys.applyKeyResetToState(keyReset);

  curEntry.name = nextName;
  curEntry.username = nextUsername;
  curEntry.authType = nextAuthType;
  curEntry.points = nextPoints;

  persistLocalFallback();
  return { success: true, user: sanitizeUser(findUserById(userId)) };
}

async function adminDeleteUser(userId) {
  const row = state.usersById.get(userId);
  if (!row) return { error: 'Pengguna tidak ditemukan.', status: 404 };

  if (getPool()) {
    await runPgTransaction(async client => {
      await leaderboard.deleteRowTx(client, userId);
      await client.query('DELETE FROM users WHERE id = $1', [userId]);
    });
  }

  state.usersById.delete(userId);
  if (row.username) state.usersByUsername.delete(row.username.toLowerCase());
  if (row.googleId) state.usersByGoogleId.delete(String(row.googleId));
  if (row.email) state.usersByEmail.delete(String(row.email).toLowerCase());
  if (row.referralCode) state.usersByReferralCode.delete(String(row.referralCode).toUpperCase());
  deps().inventory.forgetUser(userId);
  leaderboard.deleteEntry(userId);

  deps().sessions.forgetUserSessions(userId);
  deps().payments.forgetUser(userId);
  chatKeys.forgetUserInState(userId);
  state.referralsByReferrer.delete(userId);
  for (const [refId, ref] of state.referrals.entries()) {
    if (ref.referrerId === userId || ref.referredUserId === userId) {
      state.referrals.delete(refId);
    }
  }
  for (const [referrerId, arr] of state.referralsByReferrer.entries()) {
    state.referralsByReferrer.set(
      referrerId,
      arr.filter(r => r.referredUserId !== userId && r.referrerId !== userId)
    );
  }

  persistLocalFallback();
  return { success: true, deletedUserId: userId, username: row.username };
}

// Identitas dari token: diteruskan ke sesi milik auth lewat bindDeps. Tetap sinkron.
function getUserByToken(token) {
  return deps().sessions.getUserByToken(token);
}

// Ganti nama pemain di room Ludo yang sedang berjalan (dipanggil setelah profil berubah). Lewat suntikan.
function renameInRooms(userId, name) {
  deps().ludo.renameInRooms(userId, name);
}

function renderAvatarSvg(seed) {
  return deps().ludo.renderAvatarSvg(seed);
}

module.exports = {
  bindDeps,
  stateSlice,
  setUserInState,
  recordReferralInState,
  generateUniqueReferralCode,
  countUsers,
  hasUser,
  findUserById,
  findUserByUsername,
  findUserByGoogleId,
  findUserByEmail,
  findUserByReferralCode,
  findRowLogin,
  findRowByEmail,
  findRowWhere,
  linkGoogleIdInState,
  markEmailVerifiedInState,
  setVerificationTokenInState,
  persistPasswordAccount,
  persistGoogleAccount,
  persistEmailVerified,
  persistVerificationToken,
  persistGoogleLink,
  sanitizeUser,
  resolveUserRole,
  isUserAdmin,
  syncUserRoleInState,
  setUserRole,
  setAdminPermissionsInState,
  getReferralInfo,
  claimReferral,
  updateUserAvatar,
  updateUserEmail,
  updateUserProfile,
  listAllUsers,
  adminCreateUser,
  adminUpdateUser,
  adminDeleteUser,
  getUserByToken,
  renameInRooms,
  renderAvatarSvg,
  REFERRAL_REWARD_COINS
};
