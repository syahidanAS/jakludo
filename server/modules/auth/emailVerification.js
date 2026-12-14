// Verifikasi email: pembuatan dan pencocokan token, kedaluwarsa, cooldown kirim ulang, dan penyamaran
// alamat email untuk tampilan. Penulisan tabel users dilakukan lewat modules/users.
'use strict';

const crypto = require('crypto');
const { persistLocalFallback } = require('../../core/db');
const users = require('../users');
const { hashToken, createSession } = require('./sessions');

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const EMAIL_VERIFICATION_RESEND_COOLDOWN_MS = 60 * 1000;

function isEmailVerificationRequired() {
  const flag = String(process.env.REQUIRE_EMAIL_VERIFICATION || '').trim().toLowerCase();
  if (flag === '0' || flag === 'false') return false;
  if (flag === '1' || flag === 'true') return true;
  return process.env.NODE_ENV !== 'test';
}

function maskEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 0) return clean;
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function createVerificationTokenRecord(nowMs = Date.now()) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  return {
    rawToken,
    tokenHash: hashToken(rawToken),
    expiresAt: new Date(nowMs + EMAIL_VERIFICATION_TTL_MS).toISOString(),
    sentAt: new Date(nowMs).toISOString()
  };
}

function timingSafeHexEqual(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (!strA || strA.length !== strB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(strA, 'utf8'), Buffer.from(strB, 'utf8'));
  } catch {
    return false;
  }
}

async function verifyUserEmailByToken(rawToken) {
  const token = typeof rawToken === 'string' ? rawToken.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return { error: 'Tautan verifikasi tidak valid.', code: 'INVALID_VERIFICATION_TOKEN' };
  }
  const incomingHash = hashToken(token);
  const matchedUser = users.findRowWhere(
    u => u.emailVerificationTokenHash && timingSafeHexEqual(u.emailVerificationTokenHash, incomingHash)
  );
  if (!matchedUser) {
    return { error: 'Tautan verifikasi tidak valid atau sudah pernah digunakan.', code: 'INVALID_VERIFICATION_TOKEN' };
  }
  if (matchedUser.emailVerified === true) {
    return { user: users.sanitizeUser(users.findUserById(matchedUser.id)), token: createSession(matchedUser.id), alreadyVerified: true };
  }
  const expiresMs = matchedUser.emailVerificationExpiresAt ? Date.parse(matchedUser.emailVerificationExpiresAt) : 0;
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    return {
      error: 'Tautan verifikasi sudah kedaluwarsa. Silakan kirim ulang tautan verifikasi baru.',
      code: 'EXPIRED_VERIFICATION_TOKEN',
      email: matchedUser.email,
      maskedEmail: maskEmail(matchedUser.email)
    };
  }

  const nowIso = new Date().toISOString();
  // Write-through: database dulu, memori berubah setelah berhasil.
  await users.persistEmailVerified(matchedUser.id, nowIso);
  users.markEmailVerifiedInState(matchedUser, nowIso);
  persistLocalFallback();

  return {
    user: users.sanitizeUser(users.findUserById(matchedUser.id)),
    token: createSession(matchedUser.id),
    alreadyVerified: false
  };
}

async function issueNewEmailVerificationToken(identifier, { cooldownMs = EMAIL_VERIFICATION_RESEND_COOLDOWN_MS } = {}) {
  const clean = typeof identifier === 'string' ? identifier.trim().toLowerCase() : '';
  if (!clean) {
    return { error: 'Email atau username wajib diisi.' };
  }
  const row = users.findRowLogin(clean);
  if (!row) {
    return { notFound: true };
  }
  if (row.emailVerified !== false) {
    return { alreadyVerified: true };
  }
  if (!row.email) {
    return { error: 'Akun ini belum memiliki alamat email.' };
  }

  const nowMs = Date.now();
  const sentMs = row.emailVerificationSentAt ? Date.parse(row.emailVerificationSentAt) : 0;
  if (Number.isFinite(sentMs) && sentMs > 0 && nowMs - sentMs < cooldownMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - (nowMs - sentMs)) / 1000));
    return {
      cooldown: true,
      retryAfterSeconds,
      email: row.email,
      maskedEmail: maskEmail(row.email)
    };
  }

  const verif = createVerificationTokenRecord(nowMs);
  await users.persistVerificationToken(row.id, verif);
  users.setVerificationTokenInState(row, verif);
  persistLocalFallback();

  return {
    user: users.sanitizeUser(users.findUserById(row.id)),
    email: row.email,
    maskedEmail: maskEmail(row.email),
    verificationToken: verif.rawToken,
    verificationExpiresAt: verif.expiresAt
  };
}

module.exports = {
  isEmailVerificationRequired,
  maskEmail,
  createVerificationTokenRecord,
  verifyUserEmailByToken,
  issueNewEmailVerificationToken
};
