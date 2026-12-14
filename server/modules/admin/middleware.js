'use strict';

const crypto = require('crypto');
const usersApi = () => require('../users');
const authApi = () => require('../auth');
const coreDb = require('../../core/db');
const { createLimiter } = require('../../core/lib/limiter');
const { csvEscape } = require('../../core/lib/csv');

// Memori menyimpan 200 entri terbaru (yang dibaca API). Di PostgreSQL semua entri disimpan di admin_audit_logs
// (migrasi 041); saat boot 200 entri terbaru dimuat lagi ke memori lewat stateSlice.
const MAX_AUDIT_LOGS = 200;
const auditLogs = [];

const WEEKLY_REWARDS_PERMISSIONS = Object.freeze([
  'weekly_rewards.view',
  'weekly_rewards.create',
  'weekly_rewards.update',
  'weekly_rewards.publish',
  'weekly_rewards.pause',
  'weekly_rewards.manage_rewards',
  'weekly_rewards.view_analytics',
  'weekly_rewards.view_transactions'
]);

function hasAdminPermission(user, permission) {
  if (!user || !usersApi().isUserAdmin(user)) return false;
  if (!permission) return true;
  if (Array.isArray(user.adminPermissions)) {
    return user.adminPermissions.includes('*') || user.adminPermissions.includes(permission);
  }
  return true;
}

function requireAdminPermission(req, res, permission) {
  const user = requireAdmin(req, res);
  if (!user) return null;
  if (!hasAdminPermission(user, permission)) {
    res.status(403).json({
      success: false,
      error: `Akses ditolak: izin '${permission}' diperlukan.`
    });
    return null;
  }
  return user;
}

function bearerToken(req) {
  return (
    String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() ||
    String(req.query?.token || '').trim()
  );
}

function requireAdmin(req, res) {
  const token = bearerToken(req);
  const user = authApi().getUserByToken(token);
  if (!user) {
    res.status(401).json({ success: false, error: 'Silakan login terlebih dahulu.' });
    return null;
  }
  if (!usersApi().isUserAdmin(user)) {
    res.status(403).json({ success: false, error: 'Akses ditolak: khusus admin.' });
    return null;
  }
  return user;
}

const allowAdminMutation = createLimiter({ windowMs: 60 * 1000, max: 120 });

function adminMutationLimiter(req, res, next) {
  if (process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1') {
    return next();
  }
  const token = bearerToken(req);
  const user = authApi().getUserByToken(token);
  const key = user?.id ? `admin:${user.id}` : `ip:${req.ip || 'anon'}`;
  if (!allowAdminMutation(key)) {
    return res.status(429).json({ success: false, error: 'Terlalu banyak aksi admin dalam waktu singkat. Coba lagi sebentar.' });
  }
  next();
}

const asyncRoute = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(err => {
    const status = Number(err.status) || 500;
    if (status >= 500) {
      console.error('[ADMIN API ERROR]', err);
      return res.status(500).json({ success: false, error: 'Terjadi kesalahan internal pada modul Admin CMS.' });
    }
    return res.status(status).json({ success: false, error: err.message });
  });

// Tulisan ke PostgreSQL best-effort: error dicatat dan tidak menggagalkan aksi admin. Tanpa pool (mode lokal) tidak menulis.
function persistAuditEntry(entry) {
  try {
    coreDb
      .runPg(
        `INSERT INTO admin_audit_logs
           (id, admin_user_id, admin_username, action, target_type, target_id, summary, meta, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
        [
          entry.id,
          entry.adminId,
          entry.adminUsername,
          entry.action,
          entry.targetType,
          entry.targetId,
          entry.summary,
          entry.meta === null ? null : JSON.stringify(entry.meta),
          Date.parse(entry.timestamp)
        ]
      )
      .catch(err => console.error('[ADMIN AUDIT] gagal menyimpan audit ke database:', err.message));
  } catch (err) {
    console.error('[ADMIN AUDIT] gagal menyiapkan audit untuk database:', err.message);
  }
}

function recordAdminAudit({ adminUser, action, targetType, targetId = '', summary = '', meta = null }) {
  const entry = {
    id: 'adm_' + crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    adminId: adminUser?.id || null,
    adminUsername: adminUser?.username || 'system',
    action: String(action || ''),
    targetType: String(targetType || ''),
    targetId: String(targetId || ''),
    summary: String(summary || ''),
    meta: meta && typeof meta === 'object' ? meta : null
  };
  auditLogs.unshift(entry);
  if (auditLogs.length > MAX_AUDIT_LOGS) {
    auditLogs.length = MAX_AUDIT_LOGS;
  }
  persistAuditEntry(entry);
  console.log(`[ADMIN CMS] @${entry.adminUsername} -> ${entry.action} (${entry.targetType}:${entry.targetId}) ${entry.summary}`);
  return entry;
}

function getRecentAuditLogs(limit = 50) {
  const safeLimit = Math.min(MAX_AUDIT_LOGS, Math.max(1, Number(limit) || 50));
  return auditLogs.slice(0, safeLimit);
}

// Bentuk entri sama dengan yang dibuat recordAdminAudit, supaya respons API tidak berubah.
function rowToAuditEntry(row) {
  return {
    id: row.id,
    timestamp: new Date(Number(row.created_at)).toISOString(),
    adminId: row.admin_user_id || null,
    adminUsername: row.admin_username,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    summary: row.summary,
    meta: row.meta && typeof row.meta === 'object' ? row.meta : null
  };
}

// Hidrasi PostgreSQL: 200 entri terbaru dimuat ke memori saat boot. Gagal memuat hanya dicatat (audit bukan syarat boot).
const stateSlice = {
  name: 'admin_audit_logs',
  fetch: activePool =>
    activePool
      .query(
        `SELECT id, admin_user_id, admin_username, action, target_type, target_id, summary, meta, created_at
         FROM admin_audit_logs
         ORDER BY created_at DESC, id DESC
         LIMIT $1`,
        [MAX_AUDIT_LOGS]
      )
      .catch(err => {
        console.error('[ADMIN AUDIT] gagal memuat audit dari database:', err.message);
        return { rows: [] };
      }),
  apply: res => {
    auditLogs.length = 0;
    for (const row of res.rows.slice(0, MAX_AUDIT_LOGS)) auditLogs.push(rowToAuditEntry(row));
  }
};

// Sanitasi sel CSV tinggal di core/lib/csv.js (modul bersama) agar modul lain tidak perlu mengimpor admin.
// Re-export dipertahankan supaya konsumen lama di dalam admin tetap bekerja.

module.exports = {
  WEEKLY_REWARDS_PERMISSIONS,
  hasAdminPermission,
  requireAdmin,
  requireAdminPermission,
  adminMutationLimiter,
  asyncRoute,
  recordAdminAudit,
  getRecentAuditLogs,
  stateSlice,
  csvEscape
};
