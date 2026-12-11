// Sesi login (token): state sesi di memori, slice hidrasi, pembuatan dan pencabutan token, serta
// pembacaan identitas dari token. Satu-satunya yang menulis tabel sessions. getUserByToken tetap sinkron.
'use strict';

const crypto = require('crypto');
const { execPg, persistLocalFallback, getPool } = require('../../core/db');
const users = require('../users');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 hari

// tokenHash -> { tokenHash, userId, createdAt, expiresAt }
const state = {
  sessions: new Map()
};

const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

// Slice sesi. Urutan pendaftaran diatur bootstrap/state.js.
const sessionsSlice = {
  name: 'sessions',
  dump: () => ({ sessions: Array.from(state.sessions.values()) }),
  load: dump => {
    for (const s of dump.sessions || []) {
      if (s.expiresAt > Date.now()) state.sessions.set(s.tokenHash, s);
    }
  },
  fetch: activePool => activePool.query(
    'SELECT token_hash, user_id, created_at, expires_at FROM sessions WHERE expires_at > $1',
    [Date.now()]
  ),
  apply: res => {
    state.sessions.clear();
    for (const r of res.rows) {
      state.sessions.set(r.token_hash, {
        tokenHash: r.token_hash,
        userId: r.user_id,
        createdAt: Number(r.created_at),
        expiresAt: Number(r.expires_at)
      });
    }
  }
};

// Dipakai impor data lama (sessions.json, SQLite) saat penyusunan state lokal.
function setSessionInState(session) {
  state.sessions.set(session.tokenHash, session);
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const tokenHash = hashToken(token);

  state.sessions.set(tokenHash, { tokenHash, userId, createdAt: now, expiresAt });
  execPg(
    `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
    [tokenHash, userId, now, expiresAt]
  );
  persistLocalFallback();
  return token;
}

function getUserByToken(token) {
  if (!token || typeof token !== 'string') return null;
  const hash = hashToken(token);
  const session = state.sessions.get(hash);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    state.sessions.delete(hash);
    execPg('DELETE FROM sessions WHERE token_hash = $1', [hash]);
    persistLocalFallback();
    return null;
  }
  const user = users.findUserById(session.userId);
  if (user && user.authType === 'password' && user.emailVerified === false) {
    return null;
  }
  return user;
}

function deleteSession(token) {
  if (!token || typeof token !== 'string') return false;
  const hash = hashToken(token);
  const existed = state.sessions.delete(hash);
  if (existed) {
    execPg('DELETE FROM sessions WHERE token_hash = $1', [hash]);
    persistLocalFallback();
  }
  return existed;
}

function countUserSessions(userId) {
  if (!userId) return 0;
  const now = Date.now();
  let count = 0;
  for (const s of state.sessions.values()) {
    if (s.userId === userId && s.expiresAt > now) count++;
  }
  return count;
}

async function revokeUserSessions(userId) {
  if (!userId) return { revokedCount: 0 };
  let revokedCount = 0;
  for (const [tokenHash, s] of state.sessions.entries()) {
    if (s.userId === userId) {
      state.sessions.delete(tokenHash);
      revokedCount++;
    }
  }
  if (getPool()) {
    const res = await getPool().query('DELETE FROM sessions WHERE user_id = $1', [userId]);
    if (typeof res?.rowCount === 'number') {
      revokedCount = Math.max(revokedCount, res.rowCount);
    }
  }
  persistLocalFallback();
  return { revokedCount };
}

// Hapus sesi user dari memori saja (dipanggil saat user dihapus admin; penghapusan tabel ada di users).
function forgetUserSessions(userId) {
  for (const [tokenHash, s] of state.sessions.entries()) {
    if (s.userId === userId) state.sessions.delete(tokenHash);
  }
}

function pruneExpiredSessions() {
  const now = Date.now();
  let removed = 0;
  for (const [hash, s] of state.sessions.entries()) {
    if (s.expiresAt < now) {
      state.sessions.delete(hash);
      removed++;
    }
  }
  if (removed > 0) persistLocalFallback();
  execPg('DELETE FROM sessions WHERE expires_at < $1', [now]);
  return removed;
}

// Dipanggil sekali oleh bootstrap/state.js setelah state lokal dimuat (dulu saat db.js dimuat).
function startSessionPruning() {
  pruneExpiredSessions();
  setInterval(pruneExpiredSessions, 60 * 60 * 1000).unref();
}

module.exports = {
  sessionsSlice,
  setSessionInState,
  hashToken,
  createSession,
  getUserByToken,
  deleteSession,
  countUserSessions,
  revokeUserSessions,
  forgetUserSessions,
  pruneExpiredSessions,
  startSessionPruning
};
