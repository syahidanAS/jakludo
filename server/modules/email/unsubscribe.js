'use strict';

// Manajemen berhenti berlangganan email informasi/event PlayGo (RFC 8058 One-Click Unsubscribe).
// Menggunakan token HMAC-SHA256 tertandatangani sehingga aman dari penyalahgunaan tanpa login.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const coreDb = require('../../core/db');

function getOptOutFile() {
  const dir = process.env.JAKLUDO_DATA_DIR || path.join(__dirname, '..', '..', 'data');
  return path.join(dir, 'email-opt-outs.json');
}

const optOuts = new Map(); // normalized email -> { email, reason, createdAt }

function getSigningSecret() {
  return (
    String(process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.SESSION_SECRET || process.env.SMTP_PASS || '').trim() ||
    'playgo-weekly-rewards-unsub-secret-v1'
  );
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function createUnsubscribeSignature(email) {
  const clean = normalizeEmail(email);
  return crypto.createHmac('sha256', getSigningSecret()).update(`unsub:${clean}`, 'utf8').digest('hex').slice(0, 32);
}

function verifyUnsubscribeSignature(email, sig) {
  const clean = normalizeEmail(email);
  const provided = String(sig || '').trim().toLowerCase();
  if (!clean || !/^[a-f0-9]{32}$/.test(provided)) return false;
  const expected = createUnsubscribeSignature(clean);
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
}

function buildUnsubscribeUrl(email, platformUrl = 'https://playgo.devgate.my.id') {
  const clean = normalizeEmail(email);
  const base = String(platformUrl || 'https://playgo.devgate.my.id').replace(/\/+$/, '');
  const sig = createUnsubscribeSignature(clean);
  return `${base}/api/email/unsubscribe?email=${encodeURIComponent(clean)}&sig=${sig}`;
}

function persistLocal() {
  if (typeof coreDb.getPool === 'function' && coreDb.getPool()) return;
  try {
    const file = getOptOutFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ optOuts: Array.from(optOuts.values()) }));
  } catch (err) {
    console.warn('[EMAIL OPTOUT LOCAL]', err.message);
  }
}

function loadLocal() {
  try {
    const file = getOptOutFile();
    if (!fs.existsSync(file)) return;
    const dump = JSON.parse(fs.readFileSync(file, 'utf8'));
    optOuts.clear();
    for (const row of dump.optOuts || []) {
      const em = normalizeEmail(row.email);
      if (em) optOuts.set(em, { email: em, reason: row.reason || 'one_click_unsubscribe', createdAt: row.createdAt || new Date().toISOString() });
    }
  } catch (err) {
    console.warn('[EMAIL OPTOUT LOAD]', err.message);
  }
}

loadLocal();

async function hydrateFromPostgres() {
  const pool = typeof coreDb.getPool === 'function' ? coreDb.getPool() : null;
  if (!pool) return;
  try {
    const res = await pool.query('SELECT email, reason, created_at FROM email_marketing_opt_outs');
    optOuts.clear();
    for (const r of res.rows || []) {
      const em = normalizeEmail(r.email);
      if (em) {
        optOuts.set(em, {
          email: em,
          reason: r.reason || 'one_click_unsubscribe',
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString()
        });
      }
    }
  } catch (err) {
    console.warn('[EMAIL OPTOUT PG]', err.message);
  }
}

function isOptedOut(email) {
  const clean = normalizeEmail(email);
  if (!clean) return false;
  return optOuts.has(clean);
}

async function recordOptOut(email, reason = 'one_click_unsubscribe') {
  const clean = normalizeEmail(email);
  if (!clean) return null;
  const nowIso = new Date().toISOString();
  const rec = { email: clean, reason: String(reason || 'one_click_unsubscribe').slice(0, 80), createdAt: nowIso };
  optOuts.set(clean, rec);
  persistLocal();

  const pool = typeof coreDb.getPool === 'function' ? coreDb.getPool() : null;
  if (pool) {
    await pool.query(
      `INSERT INTO email_marketing_opt_outs (email, reason, created_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason`,
      [clean, rec.reason, nowIso]
    );
  }
  return rec;
}

function resetForTests() {
  optOuts.clear();
  try {
    const file = getOptOutFile();
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {}
}

module.exports = {
  createUnsubscribeSignature,
  verifyUnsubscribeSignature,
  buildUnsubscribeUrl,
  hydrateFromPostgres,
  isOptedOut,
  recordOptOut,
  resetForTests
};
