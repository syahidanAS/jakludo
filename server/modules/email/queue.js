'use strict';

// Antrean email transaksional (Outbox Pattern) untuk PlayGo.
// Mendukung PostgreSQL + fallback file JSON lokal (mode dev/test tanpa PG),
// retry otomatis dengan exponential backoff, deduplikasi, dan kontrol penuh Admin CMS
// (inspect, jeda/lanjutkan worker, batalkan, hapus, serta re-send manual).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const coreDb = require('../../core/db');
const templates = require('./templates');
const transport = require('./transport');

const LOCAL_QUEUE_FILE = path.join(coreDb.DATA_DIR, 'jakludo-email-queue.json');
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STALE_LOCK_MS = 5 * 60 * 1000;
const DEDUPE_SENT_WINDOW_MS = 60 * 1000;
const MAX_HISTORY_ENTRIES = 30;

const jobs = new Map(); // id -> job
const inFlightIds = new Set();

let workerStarted = false;
let paused = false;
let pollTimer = null;
let wakeTimer = null;
let wakeTargetAt = Infinity;
let activeCycle = null;

function getPollMs() {
  const n = Number(process.env.EMAIL_QUEUE_POLL_MS);
  if (Number.isFinite(n) && n >= 20) return n;
  return process.env.NODE_ENV === 'test' ? 150 : 3000;
}

function getConcurrency() {
  const n = Number(process.env.EMAIL_QUEUE_CONCURRENCY);
  return Number.isFinite(n) && n >= 1 ? Math.min(10, Math.floor(n)) : 2;
}

function getDefaultMaxAttempts() {
  const n = Number(process.env.EMAIL_QUEUE_MAX_ATTEMPTS);
  return Number.isFinite(n) && n >= 1 ? Math.min(20, Math.floor(n)) : 5;
}

function getBaseBackoffMs() {
  const n = Number(process.env.EMAIL_QUEUE_BASE_BACKOFF_MS);
  if (Number.isFinite(n) && n >= 10) return n;
  return process.env.NODE_ENV === 'test' ? 30 : 15000;
}

function pushHistory(job, event, note = '', extra = null) {
  if (!Array.isArray(job.history)) job.history = [];
  job.history.push({
    at: Date.now(),
    event,
    ...(note ? { note: String(note) } : {}),
    ...(extra && typeof extra === 'object' ? extra : {})
  });
  if (job.history.length > MAX_HISTORY_ENTRIES) {
    job.history.splice(0, job.history.length - MAX_HISTORY_ENTRIES);
  }
}

function persistLocalQueue() {
  if (coreDb.getPool()) return;
  try {
    fs.mkdirSync(path.dirname(LOCAL_QUEUE_FILE), { recursive: true });
    fs.writeFileSync(LOCAL_QUEUE_FILE, JSON.stringify({ jobs: Array.from(jobs.values()) }));
  } catch (err) {
    console.error('[EMAIL QUEUE LOCAL]', err.message);
  }
}

function saveJobPg(job) {
  return coreDb.execPg(
    `INSERT INTO email_queue (
       id, type, to_email, to_user_id, to_name, subject, html, text_body, payload,
       status, attempts, max_attempts, last_error, next_attempt_at, locked_at, sent_at,
       provider, provider_message_id, dedupe_key, history, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb,
       $10, $11, $12, $13, $14, $15, $16,
       $17, $18, $19, $20::jsonb, $21, $22
     )
     ON CONFLICT (id) DO UPDATE SET
       subject = EXCLUDED.subject,
       html = EXCLUDED.html,
       text_body = EXCLUDED.text_body,
       payload = EXCLUDED.payload,
       status = EXCLUDED.status,
       attempts = EXCLUDED.attempts,
       max_attempts = EXCLUDED.max_attempts,
       last_error = EXCLUDED.last_error,
       next_attempt_at = EXCLUDED.next_attempt_at,
       locked_at = EXCLUDED.locked_at,
       sent_at = EXCLUDED.sent_at,
       provider = EXCLUDED.provider,
       provider_message_id = EXCLUDED.provider_message_id,
       history = EXCLUDED.history,
       updated_at = EXCLUDED.updated_at`,
    [
      job.id,
      job.type,
      job.toEmail,
      job.toUserId || null,
      job.toName || null,
      job.subject,
      job.html,
      job.textBody,
      JSON.stringify(job.payload || {}),
      job.status,
      job.attempts,
      job.maxAttempts,
      job.lastError || null,
      job.nextAttemptAt ?? null,
      job.lockedAt ?? null,
      job.sentAt ?? null,
      job.provider || null,
      job.providerMessageId || null,
      job.dedupeKey || null,
      JSON.stringify(job.history || []),
      job.createdAt,
      job.updatedAt
    ]
  );
}

function recoverStaleJobs(now = Date.now()) {
  let recovered = 0;
  for (const job of jobs.values()) {
    if (job.status === 'processing' && !inFlightIds.has(job.id) && now - (job.lockedAt || 0) > STALE_LOCK_MS) {
      job.status = 'pending';
      job.lockedAt = null;
      job.nextAttemptAt = now;
      job.updatedAt = now;
      pushHistory(job, 'recovered_stale_lock', 'Dipulihkan setelah proses sebelumnya terhenti.');
      saveJobPg(job);
      recovered++;
    }
  }
  if (recovered > 0) persistLocalQueue();
  return recovered;
}

function bootstrapLocalQueue() {
  if (!fs.existsSync(LOCAL_QUEUE_FILE)) return;
  try {
    const dump = JSON.parse(fs.readFileSync(LOCAL_QUEUE_FILE, 'utf8'));
    for (const j of dump.jobs || []) {
      if (j && j.id) jobs.set(j.id, j);
    }
    recoverStaleJobs();
  } catch {
    // Abaikan jika korup saat test
  }
}

bootstrapLocalQueue();

async function hydrateFromPostgres() {
  const pool = coreDb.getPool();
  if (!pool) return;
  const { rows } = await pool.query('SELECT * FROM email_queue ORDER BY created_at DESC LIMIT 2000');
  jobs.clear();
  for (const r of rows) {
    jobs.set(r.id, {
      id: r.id,
      type: r.type,
      toEmail: r.to_email,
      toUserId: r.to_user_id || null,
      toName: r.to_name || '',
      subject: r.subject,
      html: r.html,
      textBody: r.text_body,
      payload: typeof r.payload === 'object' && r.payload ? r.payload : {},
      status: r.status,
      attempts: Number(r.attempts) || 0,
      maxAttempts: Number(r.max_attempts) || getDefaultMaxAttempts(),
      lastError: r.last_error || null,
      nextAttemptAt: r.next_attempt_at !== null ? Number(r.next_attempt_at) : null,
      lockedAt: r.locked_at !== null ? Number(r.locked_at) : null,
      sentAt: r.sent_at !== null ? Number(r.sent_at) : null,
      provider: r.provider || null,
      providerMessageId: r.provider_message_id || null,
      dedupeKey: r.dedupe_key || null,
      history: Array.isArray(r.history) ? r.history : [],
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    });
  }
  recoverStaleJobs();
}

function summarizeJob(job) {
  return {
    id: job.id,
    type: job.type,
    toEmail: job.toEmail,
    toUserId: job.toUserId || null,
    toName: job.toName || '',
    subject: job.subject,
    payload: job.payload || {},
    status: job.status,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    lastError: job.lastError || null,
    nextAttemptAt: job.nextAttemptAt ? new Date(job.nextAttemptAt).toISOString() : null,
    sentAt: job.sentAt ? new Date(job.sentAt).toISOString() : null,
    provider: job.provider || null,
    providerMessageId: job.providerMessageId || null,
    dedupeKey: job.dedupeKey || null,
    createdAt: new Date(job.createdAt).toISOString(),
    updatedAt: new Date(job.updatedAt).toISOString()
  };
}

function getJob(id) {
  const job = jobs.get(String(id || ''));
  if (!job) return null;
  return {
    ...summarizeJob(job),
    html: job.html,
    textBody: job.textBody,
    history: Array.isArray(job.history)
      ? job.history.map(h => ({ ...h, atIso: h.at ? new Date(h.at).toISOString() : null }))
      : []
  };
}

function scheduleTick(delayMs = 0) {
  if (!workerStarted || paused) return;
  const safeDelay = Math.max(0, Number(delayMs) || 0);
  const targetAt = Date.now() + safeDelay;
  if (wakeTimer && wakeTargetAt <= targetAt) {
    return;
  }
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
  wakeTargetAt = targetAt;
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
    wakeTargetAt = Infinity;
    if (!workerStarted || paused) return;
    processDue().catch(err => console.error('[EMAIL QUEUE]', err));
  }, safeDelay);
  if (wakeTimer.unref) wakeTimer.unref();
}

function enqueue({
  type,
  toEmail,
  toUserId = null,
  toName = '',
  payload = {},
  dedupeKey = null,
  dedupePermanent = false,
  maxAttempts = null,
  delayMs = 0
}) {
  const cleanEmail = String(toEmail || '').trim().toLowerCase();
  if (!EMAIL_REGEX.test(cleanEmail)) {
    return { skipped: true, reason: 'no_email' };
  }

  const now = Date.now();
  const safeDelay = Math.max(0, Number(delayMs) || 0);
  const cleanDedupe = dedupeKey ? String(dedupeKey).trim() : null;
  if (cleanDedupe) {
    for (const existing of jobs.values()) {
      if (existing.dedupeKey !== cleanDedupe) continue;
      if (
        dedupePermanent ||
        existing.status === 'pending' ||
        existing.status === 'processing' ||
        (existing.status === 'sent' && now - (existing.sentAt || 0) < DEDUPE_SENT_WINDOW_MS)
      ) {
        return { deduped: true, job: summarizeJob(existing) };
      }
    }
  }

  const rendered = templates.renderEmail(type, payload);
  const attemptsLimit = Number.isInteger(maxAttempts) && maxAttempts >= 1 ? maxAttempts : getDefaultMaxAttempts();

  const job = {
    id: 'eml_' + crypto.randomUUID(),
    type: String(type),
    toEmail: cleanEmail,
    toUserId: toUserId || null,
    toName: String(toName || '').trim(),
    subject: rendered.subject,
    html: rendered.html,
    textBody: rendered.text,
    payload: payload && typeof payload === 'object' ? payload : {},
    status: 'pending',
    attempts: 0,
    maxAttempts: attemptsLimit,
    lastError: null,
    nextAttemptAt: now + safeDelay,
    lockedAt: null,
    sentAt: null,
    provider: null,
    providerMessageId: null,
    dedupeKey: cleanDedupe,
    history: [{ at: now, event: 'enqueued', note: `Masuk antrean untuk ${cleanEmail}` }],
    createdAt: now,
    updatedAt: now
  };

  jobs.set(job.id, job);
  persistLocalQueue();
  saveJobPg(job);
  scheduleTick(safeDelay);

  return { enqueued: true, job: summarizeJob(job) };
}

async function processJob(job) {
  if (!job || inFlightIds.has(job.id)) return false;
  inFlightIds.add(job.id);
  const startedAt = Date.now();
  job.status = 'processing';
  job.attempts = (Number(job.attempts) || 0) + 1;
  job.lockedAt = startedAt;
  job.updatedAt = startedAt;
  pushHistory(job, 'processing', `Percobaan #${job.attempts}/${job.maxAttempts}`);
  persistLocalQueue();
  saveJobPg(job);

  try {
    let extraHeaders = {};
    if (job.type === 'weekly_rewards_campaign') {
      const unsubscribe = require('./unsubscribe');
      const unsubUrl =
        job.payload?.unsubscribeUrl ||
        unsubscribe.buildUnsubscribeUrl(job.toEmail, templates.publicBaseUrl(job.payload?.platformUrl));
      const senderDomain = transport.getSenderDomain();
      extraHeaders = {
        'Auto-Submitted': 'no',
        Precedence: 'bulk',
        'List-Unsubscribe': `<mailto:no-reply@${senderDomain}?subject=unsubscribe>, <${unsubUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
      };
    } else if (job.type === 'echo_launch_campaign' || job.type === 'feedback_request_campaign') {
      extraHeaders = {
        'Auto-Submitted': 'no'
      };
    }

    const result = await transport.send({
      to: job.toEmail,
      subject: job.subject,
      html: job.html,
      text: job.textBody,
      entityRefId: job.id,
      headers: extraHeaders
    });
    const doneAt = Date.now();
    job.status = 'sent';
    job.sentAt = doneAt;
    job.lockedAt = null;
    job.nextAttemptAt = null;
    job.lastError = null;
    job.provider = result?.provider || transport.getDriverName();
    job.providerMessageId = result?.messageId || null;
    job.updatedAt = doneAt;
    pushHistory(job, 'sent', `Terkirim lewat ${job.provider}`, { messageId: job.providerMessageId });
    persistLocalQueue();
    saveJobPg(job);
    return true;
  } catch (err) {
    const failedAt = Date.now();
    const message = String(err?.message || err || 'Gagal mengirim email.');
    job.lockedAt = null;
    job.lastError = message;
    job.updatedAt = failedAt;

    if (err?.permanent || job.attempts >= job.maxAttempts) {
      job.status = 'failed';
      job.nextAttemptAt = null;
      pushHistory(job, 'failed', message, { permanent: Boolean(err?.permanent) });
    } else {
      const backoff = Math.min(30 * 60 * 1000, getBaseBackoffMs() * Math.pow(2, Math.max(0, job.attempts - 1)));
      job.status = 'pending';
      job.nextAttemptAt = failedAt + backoff;
      pushHistory(job, 'retry_scheduled', `${message} · Coba lagi dalam ${backoff} ms`);
    }
    persistLocalQueue();
    saveJobPg(job);
    return false;
  } finally {
    inFlightIds.delete(job.id);
  }
}

async function processDue() {
  if (activeCycle) return activeCycle;
  activeCycle = (async () => {
    const now = Date.now();
    recoverStaleJobs(now);
    const concurrency = getConcurrency();
    const slots = Math.max(0, concurrency - inFlightIds.size);
    if (slots === 0) return { processed: 0 };

    const due = Array.from(jobs.values())
      .filter(j => j.status === 'pending' && !inFlightIds.has(j.id) && (j.nextAttemptAt || 0) <= now)
      .sort((a, b) => (a.nextAttemptAt || a.createdAt) - (b.nextAttemptAt || b.createdAt));

    const batch = due.slice(0, slots);
    if (batch.length > 0) {
      await Promise.all(batch.map(job => processJob(job)));
    }

    // Jika masih ada job pending siap kirim atau dijadwalkan backoff sebelum interval poll berikutnya
    if (workerStarted && !paused) {
      let earliestNext = Infinity;
      const afterNow = Date.now();
      for (const j of jobs.values()) {
        if (j.status === 'pending' && !inFlightIds.has(j.id)) {
          earliestNext = Math.min(earliestNext, j.nextAttemptAt ?? afterNow);
        }
      }
      if (Number.isFinite(earliestNext)) {
        const delay = Math.max(10, earliestNext - afterNow);
        if (delay < getPollMs()) scheduleTick(delay);
      }
    }

    return { processed: batch.length };
  })().finally(() => {
    activeCycle = null;
  });
  return activeCycle;
}

function startWorker() {
  if (workerStarted) return getWorkerStatus();
  workerStarted = true;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (!workerStarted || paused) return;
    processDue().catch(err => console.error('[EMAIL QUEUE]', err));
  }, getPollMs());
  if (pollTimer.unref) pollTimer.unref();
  if (!paused) scheduleTick(0);
  return getWorkerStatus();
}

function stopWorker() {
  workerStarted = false;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
}

function pauseWorker() {
  paused = true;
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
  return getWorkerStatus();
}

function resumeWorker() {
  paused = false;
  if (workerStarted) scheduleTick(0);
  return getWorkerStatus();
}

function getWorkerStatus() {
  return {
    started: workerStarted,
    paused,
    inFlight: inFlightIds.size,
    pollMs: getPollMs(),
    concurrency: getConcurrency(),
    maxAttempts: getDefaultMaxAttempts()
  };
}

async function waitUntilIdle(timeoutMs = 3000) {
  const deadline = Date.now() + Math.max(100, Number(timeoutMs) || 3000);
  while (Date.now() < deadline) {
    if (activeCycle) {
      await activeCycle.catch(() => {});
    }
    const hasDueOrBusy =
      inFlightIds.size > 0 ||
      Array.from(jobs.values()).some(j => {
        if (j.status === 'processing') return true;
        if (j.status !== 'pending') return false;
        return (workerStarted && !paused) || (j.nextAttemptAt || 0) <= Date.now();
      });
    if (!hasDueOrBusy) return true;
    await processDue();
    await new Promise(r => setTimeout(r, 15));
  }
  return false;
}

function getSummary() {
  const counts = {
    total: jobs.size,
    pending: 0,
    processing: 0,
    sent: 0,
    failed: 0,
    cancelled: 0,
    sentLast24h: 0,
    failedLast24h: 0
  };
  const since = Date.now() - 24 * 60 * 60 * 1000;
  for (const j of jobs.values()) {
    if (counts[j.status] !== undefined) counts[j.status]++;
    if (j.status === 'sent' && (j.sentAt || j.updatedAt) >= since) counts.sentLast24h++;
    if (j.status === 'failed' && j.updatedAt >= since) counts.failedLast24h++;
  }
  return counts;
}

function listJobs({ status = 'all', type = 'all', q = '', page = 1, pageSize = 20 } = {}) {
  const statusFilter = String(status || 'all').trim().toLowerCase();
  const typeFilter = String(type || 'all').trim().toLowerCase();
  const search = String(q || '').trim().toLowerCase();

  let filtered = Array.from(jobs.values()).filter(j => {
    if (statusFilter !== 'all' && j.status !== statusFilter) return false;
    if (typeFilter !== 'all' && j.type.toLowerCase() !== typeFilter) return false;
    if (search) {
      const hit =
        String(j.id).toLowerCase().includes(search) ||
        String(j.toEmail).toLowerCase().includes(search) ||
        String(j.toName || '').toLowerCase().includes(search) ||
        String(j.subject || '').toLowerCase().includes(search) ||
        String(j.lastError || '').toLowerCase().includes(search) ||
        String(j.payload?.requesterUsername || '').toLowerCase().includes(search) ||
        String(j.payload?.accepterUsername || '').toLowerCase().includes(search);
      if (!hit) return false;
    }
    return true;
  });

  filtered.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));

  const safeSize = Math.min(100, Math.max(1, Number(pageSize) || 20));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const safePage = Math.min(totalPages, Math.max(1, Number(page) || 1));
  const start = (safePage - 1) * safeSize;

  return {
    items: filtered.slice(start, start + safeSize).map(summarizeJob),
    total,
    page: safePage,
    pageSize: safeSize,
    totalPages,
    summary: getSummary(),
    worker: getWorkerStatus(),
    transport: transport.describe()
  };
}

function refreshRenderedContent(job) {
  if (!job || !templates.EMAIL_TYPES.includes(job.type)) return;
  const payload = job.payload && typeof job.payload === 'object' ? { ...job.payload } : {};
  const platformUrl = templates.publicBaseUrl(payload.platformUrl);
  if (!payload.platformUrl) payload.platformUrl = platformUrl;
  if (!payload.logoUrl) payload.logoUrl = templates.resolveLogoUrl(payload, platformUrl);
  const rendered = templates.renderEmail(job.type, payload);
  job.payload = payload;
  job.subject = rendered.subject;
  job.html = rendered.html;
  job.textBody = rendered.text;
}

async function resendJob(id, { adminUsername = 'admin', immediate = true } = {}) {
  const job = jobs.get(String(id || ''));
  if (!job) return { error: 'Antrean email tidak ditemukan.', status: 404 };
  if (job.status === 'processing' || inFlightIds.has(job.id)) {
    return { error: 'Email ini sedang diproses. Tunggu sebentar sebelum mengirim ulang.', status: 409 };
  }

  const now = Date.now();
  refreshRenderedContent(job);
  job.status = 'pending';
  job.attempts = 0;
  job.lastError = null;
  job.nextAttemptAt = now;
  job.lockedAt = null;
  job.updatedAt = now;
  pushHistory(job, 'manual_resend', `Dikirim ulang manual oleh @${adminUsername}`, { by: adminUsername });
  persistLocalQueue();
  saveJobPg(job);

  if (immediate) {
    await processJob(job);
    return { ok: true, sent: job.status === 'sent', job: getJob(job.id) };
  }

  scheduleTick(0);
  return { ok: true, sent: false, job: getJob(job.id) };
}

function resendAllFailed({ adminUsername = 'admin', limit = 50 } = {}) {
  const maxCount = Math.min(200, Math.max(1, Number(limit) || 50));
  const failed = Array.from(jobs.values())
    .filter(j => j.status === 'failed' && !inFlightIds.has(j.id))
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, maxCount);

  const now = Date.now();
  const ids = [];
  for (const job of failed) {
    refreshRenderedContent(job);
    job.status = 'pending';
    job.attempts = 0;
    job.lastError = null;
    job.nextAttemptAt = now;
    job.lockedAt = null;
    job.updatedAt = now;
    pushHistory(job, 'bulk_resend', `Dimasukkan ulang ke antrean oleh @${adminUsername}`, { by: adminUsername });
    saveJobPg(job);
    ids.push(job.id);
  }
  if (ids.length > 0) {
    persistLocalQueue();
    scheduleTick(0);
  }
  return { count: ids.length, ids };
}

function cancelJob(id, { adminUsername = 'admin', reason = '' } = {}) {
  const job = jobs.get(String(id || ''));
  if (!job) return { error: 'Antrean email tidak ditemukan.', status: 404 };
  if (job.status === 'processing' || inFlightIds.has(job.id)) {
    return { error: 'Email sedang dikirim dan tidak bisa dibatalkan.', status: 409 };
  }
  if (job.status === 'sent') {
    return { error: 'Email sudah terkirim.', status: 400 };
  }
  if (job.status === 'cancelled') {
    return { error: 'Email ini sudah dibatalkan.', status: 400 };
  }

  const now = Date.now();
  job.status = 'cancelled';
  job.nextAttemptAt = null;
  job.lockedAt = null;
  job.updatedAt = now;
  pushHistory(job, 'cancelled', reason ? `Dibatalkan @${adminUsername}: ${reason}` : `Dibatalkan oleh @${adminUsername}`);
  persistLocalQueue();
  saveJobPg(job);
  return { ok: true, job: getJob(job.id) };
}

function deleteJob(id) {
  const job = jobs.get(String(id || ''));
  if (!job) return { error: 'Antrean email tidak ditemukan.', status: 404 };
  if (job.status === 'processing' || inFlightIds.has(job.id)) {
    return { error: 'Email sedang diproses dan tidak dapat dihapus.', status: 409 };
  }
  jobs.delete(job.id);
  persistLocalQueue();
  coreDb.execPg('DELETE FROM email_queue WHERE id = $1', [job.id]);
  return { ok: true, id: job.id };
}

async function loadExistingDedupeKeys(type = null) {
  const keys = new Set();
  for (const job of jobs.values()) {
    if (job.dedupeKey && (!type || job.type === type)) {
      keys.add(job.dedupeKey);
    }
  }
  const pool = coreDb.getPool();
  if (pool) {
    const sql = type
      ? 'SELECT DISTINCT dedupe_key FROM email_queue WHERE dedupe_key IS NOT NULL AND type = $1'
      : 'SELECT DISTINCT dedupe_key FROM email_queue WHERE dedupe_key IS NOT NULL';
    const params = type ? [String(type)] : [];
    const { rows } = await pool.query(sql, params);
    for (const r of rows) {
      if (r.dedupe_key) keys.add(r.dedupe_key);
    }
  }
  return keys;
}

function resetForTests() {
  stopWorker();
  paused = false;
  jobs.clear();
  inFlightIds.clear();
  transport.memoryOutbox.length = 0;
  transport.setMemoryBehavior(null);
  persistLocalQueue();
}

module.exports = {
  enqueue,
  processDue,
  processJob,
  startWorker,
  stopWorker,
  pauseWorker,
  resumeWorker,
  getWorkerStatus,
  waitUntilIdle,
  getSummary,
  listJobs,
  getJob,
  resendJob,
  resendAllFailed,
  cancelJob,
  deleteJob,
  loadExistingDedupeKeys,
  hydrateFromPostgres,
  resetForTests
};
