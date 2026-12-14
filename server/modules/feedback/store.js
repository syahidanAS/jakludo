'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const coreDb = require('../../core/db');

const LOCAL_FEEDBACK_FILE = path.join(coreDb.DATA_DIR, 'jakludo-feedback.json');
const ADMIN_FEEDBACK_ROOM = 'admin:feedback';

const VALID_GAME_TYPES = new Set([
  'ludo',
  'quiz',
  'chess',
  'snakes',
  'echo',
  'echo_runner',
  'echo_car_race',
  'general'
]);

const VALID_SOURCES = new Set(['post_game_modal', 'home_button']);
const VALID_STATUSES = new Set(['new', 'read', 'resolved']);

let ioRef = null;
const records = new Map(); // id -> feedback object
let localLoaded = false;
let ensuredPoolRef = null;
let ensureTablePromise = null;

async function ensurePgTable(pool) {
  if (!pool) return;
  if (ensuredPoolRef === pool && ensureTablePromise) {
    return ensureTablePromise;
  }
  ensuredPoolRef = pool;
  ensureTablePromise = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS player_feedback (
        id TEXT PRIMARY KEY,
        user_id TEXT NULL,
        player_name TEXT NOT NULL DEFAULT 'Tamu PlayGo',
        player_email TEXT NOT NULL DEFAULT '',
        is_guest BOOLEAN NOT NULL DEFAULT FALSE,
        rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment TEXT NOT NULL DEFAULT '',
        game_type TEXT NOT NULL DEFAULT 'general',
        source TEXT NOT NULL DEFAULT 'home_button',
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'resolved')),
        admin_note TEXT NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `);
    await pool.query(
      'CREATE INDEX IF NOT EXISTS idx_player_feedback_created_at ON player_feedback (created_at DESC)'
    );
    await pool.query(
      'CREATE INDEX IF NOT EXISTS idx_player_feedback_user_id ON player_feedback (user_id)'
    );
    await pool.query(
      'CREATE INDEX IF NOT EXISTS idx_player_feedback_status_created ON player_feedback (status, created_at DESC)'
    );
  })().catch(err => {
    if (ensuredPoolRef === pool) {
      ensuredPoolRef = null;
      ensureTablePromise = null;
    }
    throw err;
  });
  return ensureTablePromise;
}

function init(io) {
  ioRef = io || null;
}

function getLocalFilePath() {
  return LOCAL_FEEDBACK_FILE;
}

function ensureLocalLoaded() {
  if (coreDb.getPool() || localLoaded) return;
  localLoaded = true;
  try {
    if (!fs.existsSync(LOCAL_FEEDBACK_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(LOCAL_FEEDBACK_FILE, 'utf8'));
    const list = Array.isArray(raw?.items) ? raw.items : [];
    for (const item of list) {
      if (item && item.id) {
        records.set(String(item.id), normalizeRow(item));
      }
    }
  } catch (err) {
    console.warn('[FEEDBACK STORE LOCAL LOAD]', err.message);
  }
}

function persistLocal() {
  if (coreDb.getPool()) return;
  try {
    fs.mkdirSync(path.dirname(LOCAL_FEEDBACK_FILE), { recursive: true });
    const items = Array.from(records.values()).sort((a, b) => b.createdAt - a.createdAt);
    fs.writeFileSync(LOCAL_FEEDBACK_FILE, JSON.stringify({ items }, null, 2));
  } catch (err) {
    console.warn('[FEEDBACK STORE LOCAL WRITE]', err.message);
  }
}

function resetLocalCacheForTest() {
  records.clear();
  localLoaded = false;
  ensuredPoolRef = null;
  ensureTablePromise = null;
}

function sanitizeGameType(value) {
  const clean = String(value || 'general').trim().toLowerCase();
  return VALID_GAME_TYPES.has(clean) ? clean : 'general';
}

function sanitizeSource(value) {
  const clean = String(value || 'home_button').trim().toLowerCase();
  return VALID_SOURCES.has(clean) ? clean : 'home_button';
}

function sanitizeStatus(value) {
  const clean = String(value || 'new').trim().toLowerCase();
  return VALID_STATUSES.has(clean) ? clean : 'new';
}

function normalizeRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: row.user_id ?? row.userId ?? null,
    playerName: String(row.player_name ?? row.playerName ?? 'Tamu PlayGo'),
    playerEmail: String(row.player_email ?? row.playerEmail ?? ''),
    isGuest: Boolean(row.is_guest ?? row.isGuest),
    rating: Number(row.rating),
    comment: String(row.comment ?? ''),
    gameType: sanitizeGameType(row.game_type ?? row.gameType),
    source: sanitizeSource(row.source),
    status: sanitizeStatus(row.status),
    adminNote: String(row.admin_note ?? row.adminNote ?? ''),
    createdAt: Number(row.created_at ?? row.createdAt ?? Date.now()),
    updatedAt: Number(row.updated_at ?? row.updatedAt ?? Date.now())
  };
}

function emitAdminEvent(eventName, payload) {
  if (!ioRef) return;
  try {
    ioRef.to(ADMIN_FEEDBACK_ROOM).emit(eventName, payload);
  } catch (err) {
    console.warn('[FEEDBACK SOCKET EMIT]', eventName, err.message);
  }
}

async function createFeedback(input = {}) {
  const ratingNum = Number(input.rating);
  if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
    return { error: 'Rating bintang harus berupa angka bulat antara 1 sampai 5.' };
  }

  const comment = String(input.comment || '').trim().slice(0, 1000);
  const playerName = String(input.playerName || 'Tamu PlayGo').trim().slice(0, 60) || 'Tamu PlayGo';
  const playerEmail = String(input.playerEmail || '').trim().slice(0, 120);
  const userId = input.userId ? String(input.userId) : null;
  const isGuest = Boolean(input.isGuest ?? !userId);
  const gameType = sanitizeGameType(input.gameType);
  const source = sanitizeSource(input.source);
  const now = Date.now();
  const id = `fb_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

  const item = normalizeRow({
    id,
    userId,
    playerName,
    playerEmail,
    isGuest,
    rating: ratingNum,
    comment,
    gameType,
    source,
    status: 'new',
    adminNote: '',
    createdAt: now,
    updatedAt: now
  });

  const pool = coreDb.getPool();
  if (pool) {
    await ensurePgTable(pool);
    await pool.query(
      `INSERT INTO player_feedback (
         id, user_id, player_name, player_email, is_guest, rating, comment,
         game_type, source, status, admin_note, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        item.id,
        item.userId,
        item.playerName,
        item.playerEmail,
        item.isGuest,
        item.rating,
        item.comment,
        item.gameType,
        item.source,
        item.status,
        item.adminNote,
        item.createdAt,
        item.updatedAt
      ]
    );
  } else {
    ensureLocalLoaded();
    records.set(item.id, item);
    persistLocal();
  }

  emitAdminEvent('admin:feedback:new', { item });
  return { item };
}

async function hasUserSubmitted(userId) {
  if (!userId) return false;
  const uid = String(userId);
  const pool = coreDb.getPool();
  if (pool) {
    await ensurePgTable(pool);
    const res = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM player_feedback WHERE user_id = $1',
      [uid]
    );
    const cnt = Number(res?.rows?.[0]?.cnt || 0);
    return cnt > 0;
  }
  ensureLocalLoaded();
  for (const item of records.values()) {
    if (item.userId === uid) return true;
  }
  return false;
}

function computeSummary(items) {
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let total = 0;
  let sumRating = 0;
  let newCount = 0;
  let withCommentCount = 0;

  for (const item of items) {
    total += 1;
    const r = Math.min(5, Math.max(1, Number(item.rating) || 0));
    if (r >= 1 && r <= 5) {
      distribution[r] += 1;
      sumRating += r;
    }
    if (item.status === 'new') newCount += 1;
    if (String(item.comment || '').trim()) withCommentCount += 1;
  }

  return {
    total,
    averageRating: total > 0 ? Number((sumRating / total).toFixed(2)) : 0,
    newCount,
    withCommentCount,
    distribution
  };
}

async function getSummary() {
  const pool = coreDb.getPool();
  if (pool) {
    await ensurePgTable(pool);
    const res = await pool.query(
      `SELECT rating, status, comment FROM player_feedback`
    );
    const all = (res?.rows || []).map(row => ({
      rating: Number(row.rating),
      status: sanitizeStatus(row.status),
      comment: String(row.comment || '')
    }));
    return computeSummary(all);
  }
  ensureLocalLoaded();
  return computeSummary(Array.from(records.values()));
}

async function listFeedback({ status = '', rating = 0, gameType = '', search = '', limit = 50, offset = 0 } = {}) {
  const cleanStatus = status && VALID_STATUSES.has(status) ? status : '';
  const cleanRating = Number(rating) >= 1 && Number(rating) <= 5 ? Number(rating) : 0;
  const cleanGame = gameType && VALID_GAME_TYPES.has(gameType) ? gameType : '';
  const cleanSearch = String(search || '').trim().toLowerCase();
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const safeOffset = Math.max(0, Number(offset) || 0);

  let allItems = [];
  const pool = coreDb.getPool();
  if (pool) {
    await ensurePgTable(pool);
    const res = await pool.query(
      `SELECT id, user_id, player_name, player_email, is_guest, rating, comment,
              game_type, source, status, admin_note, created_at, updated_at
       FROM player_feedback
       ORDER BY created_at DESC`
    );
    allItems = (res?.rows || []).map(normalizeRow);
  } else {
    ensureLocalLoaded();
    allItems = Array.from(records.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  const summary = computeSummary(allItems);

  const filtered = allItems.filter(item => {
    if (cleanStatus && item.status !== cleanStatus) return false;
    if (cleanRating && item.rating !== cleanRating) return false;
    if (cleanGame && item.gameType !== cleanGame) return false;
    if (cleanSearch) {
      const hay = `${item.playerName} ${item.playerEmail} ${item.comment} ${item.gameType}`.toLowerCase();
      if (!hay.includes(cleanSearch)) return false;
    }
    return true;
  });

  const paged = filtered.slice(safeOffset, safeOffset + safeLimit);
  return {
    items: paged,
    totalFiltered: filtered.length,
    summary
  };
}

async function updateFeedback(id, patch = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return { error: 'ID feedback tidak valid.' };

  let existing = null;
  const pool = coreDb.getPool();
  if (pool) {
    await ensurePgTable(pool);
    const res = await pool.query(
      `SELECT id, user_id, player_name, player_email, is_guest, rating, comment,
              game_type, source, status, admin_note, created_at, updated_at
       FROM player_feedback WHERE id = $1 LIMIT 1`,
      [cleanId]
    );
    existing = res?.rows?.[0] ? normalizeRow(res.rows[0]) : null;
  } else {
    ensureLocalLoaded();
    existing = records.get(cleanId) || null;
  }

  if (!existing) return { error: 'Feedback tidak ditemukan.', notFound: true };

  const nextStatus = patch.status !== undefined ? sanitizeStatus(patch.status) : existing.status;
  if (patch.status !== undefined && !VALID_STATUSES.has(String(patch.status).trim().toLowerCase())) {
    return { error: 'Status feedback tidak valid (pilih: new, read, resolved).' };
  }

  const nextNote =
    patch.adminNote !== undefined ? String(patch.adminNote || '').trim().slice(0, 500) : existing.adminNote;
  const now = Date.now();

  const updated = {
    ...existing,
    status: nextStatus,
    adminNote: nextNote,
    updatedAt: now
  };

  if (pool) {
    await pool.query(
      `UPDATE player_feedback SET status = $2, admin_note = $3, updated_at = $4 WHERE id = $1`,
      [cleanId, updated.status, updated.adminNote, updated.updatedAt]
    );
  } else {
    records.set(cleanId, updated);
    persistLocal();
  }

  emitAdminEvent('admin:feedback:updated', { item: updated });
  return { item: updated };
}

async function deleteFeedback(id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return { error: 'ID feedback tidak valid.' };

  let removed = null;
  const pool = coreDb.getPool();
  if (pool) {
    await ensurePgTable(pool);
    const res = await pool.query(
      `DELETE FROM player_feedback WHERE id = $1 RETURNING id`,
      [cleanId]
    );
    if (!res?.rows?.length) {
      return { error: 'Feedback tidak ditemukan.', notFound: true };
    }
    removed = cleanId;
  } else {
    ensureLocalLoaded();
    if (!records.has(cleanId)) {
      return { error: 'Feedback tidak ditemukan.', notFound: true };
    }
    records.delete(cleanId);
    persistLocal();
    removed = cleanId;
  }

  emitAdminEvent('admin:feedback:deleted', { id: removed });
  return { id: removed };
}

module.exports = {
  ADMIN_FEEDBACK_ROOM,
  VALID_GAME_TYPES,
  VALID_SOURCES,
  VALID_STATUSES,
  init,
  getLocalFilePath,
  resetLocalCacheForTest,
  createFeedback,
  hasUserSubmitted,
  getSummary,
  listFeedback,
  updateFeedback,
  deleteFeedback
};
