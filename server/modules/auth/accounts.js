// Alur akun: registrasi password, login password, dan login/registrasi Google. Validasi dan hash dilakukan
// di sini; penulisan tabel users dan referrals dilakukan lewat modules/users, dan starter Coins lewat leaderboard.
'use strict';

const crypto = require('crypto');
const { persistLocalFallback } = require('../../core/db');
const { validatePassword, hashPassword, verifyPassword } = require('../../core/lib/password');
const leaderboard = require('../leaderboard');
const users = require('../users');
const { createSession } = require('./sessions');
const { isEmailVerificationRequired, maskEmail, createVerificationTokenRecord } = require('./emailVerification');

async function registerUser({ username, email, password, name, referralCode, requireEmailVerification }) {
  const userValid = users.validateUsername(username);
  if (!userValid.valid) return { error: userValid.message };

  const emailValid = users.validateEmail(email);
  if (!emailValid.valid) return { error: emailValid.message };

  const passValid = validatePassword(password);
  if (!passValid.valid) return { error: passValid.message };

  if (users.findUserByUsername(userValid.cleanUsername)) {
    return { error: 'Username sudah digunakan, silakan pilih username lain.' };
  }
  if (users.findUserByEmail(emailValid.cleanEmail)) {
    return { error: 'Email sudah terdaftar, silakan gunakan email lain.' };
  }

  let referrer = null;
  let cleanRefCode = null;
  if (referralCode && typeof referralCode === 'string') {
    cleanRefCode = referralCode.trim().toUpperCase();
    if (cleanRefCode) {
      referrer = users.findUserByReferralCode(cleanRefCode);
      if (!referrer) {
        return { error: 'Kode referral tidak valid atau tidak ditemukan.' };
      }
      if (referrer.username.toLowerCase() === userValid.cleanUsername.toLowerCase()) {
        return { error: 'Tidak dapat menggunakan kode referral milik sendiri.' };
      }
    }
  }

  const passwordHash = await hashPassword(password);
  // Cek ulang setelah proses scrypt async selesai untuk mencegah pendaftaran ganda bersamaan
  if (users.findUserByUsername(userValid.cleanUsername)) {
    return { error: 'Username sudah digunakan, silakan pilih username lain.' };
  }
  if (users.findUserByEmail(emailValid.cleanEmail)) {
    return { error: 'Email sudah terdaftar, silakan gunakan email lain.' };
  }

  const displayName = (typeof name === 'string' ? name.trim().slice(0, 18) : '') || userValid.cleanUsername;
  const id = 'user_' + crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const myReferralCode = users.generateUniqueReferralCode();
  const referredByUserId = referrer ? referrer.id : null;
  // Satu id untuk baris referrals di memori dan di database.
  const referralId = referrer ? 'ref_' + crypto.randomUUID() : null;
  const mustVerify =
    requireEmailVerification !== undefined ? Boolean(requireEmailVerification) : isEmailVerificationRequired();
  const verif = mustVerify ? createVerificationTokenRecord() : null;
  const emailVerified = !mustVerify;
  const emailVerifiedAt = mustVerify ? null : createdAt;

  try {
    await users.persistPasswordAccount({
      id,
      username: userValid.cleanUsername,
      displayName,
      passwordHash,
      email: emailValid.cleanEmail,
      createdAt,
      referralCode: myReferralCode,
      referredBy: referredByUserId,
      emailVerified,
      emailVerifiedAt,
      verif,
      referrerId: referrer ? referrer.id : null,
      referralId,
      refCode: cleanRefCode
    });
  } catch (err) {
    if (String(err.code) === '23505' || String(err.message).includes('unique')) {
      const detail = `${err.constraint || ''} ${err.detail || ''} ${err.message || ''}`.toLowerCase();
      if (detail.includes('email')) {
        return { error: 'Email sudah terdaftar, silakan gunakan email lain.' };
      }
      if (detail.includes('username')) {
        return { error: 'Username sudah digunakan, silakan pilih username lain.' };
      }
      return { error: 'Username atau email sudah digunakan.' };
    }
    throw err;
  }

  users.setUserInState({
    id,
    username: userValid.cleanUsername,
    name: displayName,
    passwordHash,
    authType: 'password',
    avatar: '🎯',
    email: emailValid.cleanEmail,
    createdAt,
    referralCode: myReferralCode,
    referredBy: referredByUserId,
    emailVerified,
    emailVerifiedAt,
    emailVerificationTokenHash: verif ? verif.tokenHash : null,
    emailVerificationExpiresAt: verif ? verif.expiresAt : null,
    emailVerificationSentAt: verif ? verif.sentAt : null
  });
  leaderboard.putEntry({
    userId: id,
    username: userValid.cleanUsername,
    name: displayName,
    avatar: '🎯',
    wins: 0,
    matchesPlayed: 0,
    points: leaderboard.STARTER_POINTS,
    authType: 'password'
  });

  if (referrer) {
    const refRecord = {
      id: referralId,
      referrerId: referrer.id,
      referredUserId: id,
      referralCode: cleanRefCode,
      rewardPoints: users.REFERRAL_REWARD_COINS,
      createdAt
    };
    users.recordReferralInState(refRecord);
    const referrerEntry = leaderboard.getEntry(referrer.id);
    if (referrerEntry) {
      referrerEntry.points += users.REFERRAL_REWARD_COINS;
    }
  }

  persistLocalFallback();

  if (mustVerify) {
    return {
      user: users.sanitizeUser(users.findUserById(id)),
      token: null,
      requiresEmailVerification: true,
      verificationToken: verif.rawToken,
      verificationExpiresAt: verif.expiresAt
    };
  }

  return {
    user: users.sanitizeUser(users.findUserById(id)),
    token: createSession(id),
    requiresEmailVerification: false
  };
}

async function loginUser({ username, password }) {
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return { error: 'Username dan password wajib diisi.' };
  }

  const user = users.findUserByUsername(username.trim());
  if (!user || !user.passwordHash) {
    return { error: 'Username atau password salah.' };
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    return { error: 'Username atau password salah.' };
  }
  if (user.authType === 'password' && user.emailVerified === false) {
    return {
      error: 'Email akun kamu belum diverifikasi. Silakan cek kotak masuk email atau kirim ulang tautan verifikasi.',
      code: 'EMAIL_NOT_VERIFIED',
      requiresEmailVerification: true,
      email: user.email,
      maskedEmail: maskEmail(user.email)
    };
  }
  return { user: users.sanitizeUser(user), token: createSession(user.id) };
}

async function loginOrRegisterGoogleUser({ googleId, email, name, avatar, referralCode }) {
  if (!googleId && !email) {
    return { error: 'Identitas akun Google tidak lengkap.' };
  }

  // 1. Cek apakah user sudah pernah terdaftar dengan Google ID ini
  if (googleId) {
    const existingByGoogleId = users.findUserByGoogleId(googleId);
    if (existingByGoogleId) {
      return { user: users.sanitizeUser(existingByGoogleId), token: createSession(existingByGoogleId.id) };
    }
  }

  // 2. Cek apakah ada akun yang terdaftar dengan email yang sama (link akun & verifikasi email via Google)
  if (email) {
    const cleanEmail = String(email).trim().toLowerCase();
    const row = users.findRowByEmail(cleanEmail);
    if (row) {
      // Write-through: database ditulis dulu, memori berubah setelah berhasil.
      const linkGoogle = Boolean(googleId && !row.googleId);
      const verifyEmail = row.emailVerified === false;
      if (linkGoogle || verifyEmail) {
        await users.persistGoogleLink(row, googleId);
        if (linkGoogle) users.linkGoogleIdInState(row, googleId);
        if (verifyEmail) users.markEmailVerifiedInState(row, new Date().toISOString());
        persistLocalFallback();
      }
      return { user: users.sanitizeUser(users.findUserById(row.id)), token: createSession(row.id) };
    }
  }

  // 3. User baru: buat username yang unik
  let referrer = null;
  let cleanRefCode = null;
  if (referralCode && typeof referralCode === 'string') {
    cleanRefCode = referralCode.trim().toUpperCase();
    if (cleanRefCode) {
      referrer = users.findUserByReferralCode(cleanRefCode);
    }
  }

  const rawBase = (email ? email.split('@')[0] : '') || (name || 'player');
  let cleanUsername = rawBase.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 15);
  if (cleanUsername.length < 3) cleanUsername = 'player_' + crypto.randomInt(100, 999);

  let finalUsername = cleanUsername;
  let counter = 1;
  while (users.findUserByUsername(finalUsername)) {
    const suffix = String(counter);
    finalUsername = cleanUsername.slice(0, 20 - suffix.length) + suffix;
    counter++;
  }

  const displayName = (typeof name === 'string' ? name.trim().slice(0, 18) : '') || finalUsername;
  const id = 'user_' + crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const userAvatar = (typeof avatar === 'string' && avatar.trim()) ? avatar.trim() : '🎯';
  const userEmail = (typeof email === 'string' && email.trim()) ? email.trim().toLowerCase() : null;
  const userGoogleId = googleId ? String(googleId) : null;
  const myReferralCode = users.generateUniqueReferralCode();
  const referredByUserId = referrer ? referrer.id : null;
  // Satu id untuk baris referrals di memori dan di database.
  const referralId = referrer ? 'ref_' + crypto.randomUUID() : null;

  try {
    await users.persistGoogleAccount({
      id,
      username: finalUsername,
      displayName,
      avatar: userAvatar,
      email: userEmail,
      googleId: userGoogleId,
      createdAt,
      referralCode: myReferralCode,
      referredBy: referredByUserId,
      referrerId: referrer ? referrer.id : null,
      referralId,
      refCode: cleanRefCode
    });
  } catch (err) {
    if (String(err.code) === '23505' || String(err.message).includes('unique')) {
      if (userGoogleId && users.findUserByGoogleId(userGoogleId)) {
        const u = users.findUserByGoogleId(userGoogleId);
        return { user: users.sanitizeUser(u), token: createSession(u.id) };
      }
      if (userEmail && users.findUserByEmail(userEmail)) {
        const u = users.findUserByEmail(userEmail);
        return { user: users.sanitizeUser(u), token: createSession(u.id) };
      }
    }
    throw err;
  }

  users.setUserInState({
    id,
    username: finalUsername,
    name: displayName,
    passwordHash: null,
    authType: 'google',
    avatar: userAvatar,
    email: userEmail,
    googleId: userGoogleId,
    createdAt,
    referralCode: myReferralCode,
    referredBy: referredByUserId,
    emailVerified: true,
    emailVerifiedAt: createdAt
  });

  leaderboard.putEntry({
    userId: id,
    username: finalUsername,
    name: displayName,
    avatar: userAvatar,
    wins: 0,
    matchesPlayed: 0,
    points: leaderboard.STARTER_POINTS,
    authType: 'google'
  });

  if (referrer) {
    const refRecord = {
      id: referralId,
      referrerId: referrer.id,
      referredUserId: id,
      referralCode: cleanRefCode,
      rewardPoints: users.REFERRAL_REWARD_COINS,
      createdAt
    };
    users.recordReferralInState(refRecord);
    const referrerEntry = leaderboard.getEntry(referrer.id);
    if (referrerEntry) {
      referrerEntry.points += users.REFERRAL_REWARD_COINS;
    }
  }

  persistLocalFallback();

  return {
    user: users.sanitizeUser(users.findUserById(id)),
    token: createSession(id),
    isNewUser: true
  };
}

module.exports = { registerUser, loginUser, loginOrRegisterGoogleUser };
