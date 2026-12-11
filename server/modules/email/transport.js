'use strict';

// Driver pengiriman email. Dipilih lewat EMAIL_DRIVER:
//   smtp     -> SMTP via nodemailer (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS)
//   log      -> hanya mencetak ke console (default development tanpa SMTP)
//   memory   -> disimpan di memori (default NODE_ENV=test, untuk pengujian)
//   disabled -> selalu gagal permanen (default production tanpa SMTP; admin bisa kirim ulang setelah dikonfigurasi)

const crypto = require('crypto');

const memoryOutbox = [];
let memoryBehavior = null; // (message) => void | throws, khusus test
let smtpTransporter = null;
let smtpSignature = '';

function getDriverName() {
  const raw = String(process.env.EMAIL_DRIVER || '').trim().toLowerCase();
  if (process.env.NODE_ENV === 'test' && process.env.ALLOW_REAL_EMAIL_IN_TEST !== '1') {
    if (raw === 'log' || raw === 'disabled') return raw;
    return 'memory';
  }
  if (['smtp', 'log', 'memory', 'disabled'].includes(raw)) return raw;
  if (process.env.SMTP_HOST) return 'smtp';
  if (process.env.NODE_ENV === 'production') return 'disabled';
  return 'log';
}

function extractEmailAddress(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  const match = str.match(/<([^>\s]+@[^>\s]+)>/);
  if (match) return match[1].trim().toLowerCase();
  const bare = str.replace(/^["']|["']$/g, '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bare) ? bare.toLowerCase() : '';
}

function getFromAddress() {
  const displayName = String(process.env.EMAIL_FROM_NAME || 'PlayGo').replace(/["\r\n]/g, '').trim() || 'PlayGo';
  const raw = String(process.env.EMAIL_FROM || '').trim();
  if (raw) {
    if (/<[^>\s]+@[^>\s]+>/.test(raw)) return raw;
    const bare = extractEmailAddress(raw);
    if (bare) return `"${displayName}" <${bare}>`;
    return raw;
  }
  const smtpUser = extractEmailAddress(process.env.SMTP_USER);
  if (smtpUser) return `"${displayName}" <${smtpUser}>`;
  return `"${displayName}" <no-reply@playgo.local>`;
}

function getSenderDomain(fromHeader = getFromAddress()) {
  const email = extractEmailAddress(fromHeader);
  const domain = email.split('@')[1] || '';
  if (domain && domain.includes('.') && !domain.endsWith('.local') && !domain.endsWith('.test')) {
    return domain;
  }
  return 'playgo.devgate.my.id';
}

function getReplyToAddress(fromHeader = getFromAddress()) {
  const custom = String(process.env.EMAIL_REPLY_TO || '').trim();
  return custom || fromHeader;
}

function getEnvelopeFrom(fromHeader = getFromAddress()) {
  const smtpUser = extractEmailAddress(process.env.SMTP_USER);
  if (smtpUser) return smtpUser;
  return extractEmailAddress(fromHeader);
}

function permanentError(message) {
  const err = new Error(message);
  err.permanent = true;
  return err;
}

function getSmtpTransporter() {
  let nodemailer;
  try {
    nodemailer = require('nodemailer');
  } catch {
    throw permanentError('Paket "nodemailer" belum terpasang. Jalankan: npm install nodemailer');
  }
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE ? ['1', 'true', 'yes'].includes(String(process.env.SMTP_SECURE).toLowerCase()) : port === 465;
  const senderDomain = getSenderDomain();
  const signature = [process.env.SMTP_HOST, port, secure, process.env.SMTP_USER, senderDomain].join('|');
  if (!process.env.SMTP_HOST) throw permanentError('SMTP_HOST belum dikonfigurasi.');
  if (!smtpTransporter || smtpSignature !== signature) {
    smtpTransporter = nodemailer.createTransport({
      name: senderDomain,
      host: process.env.SMTP_HOST,
      port,
      secure,
      pool: true,
      maxConnections: 3,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    });
    smtpSignature = signature;
  }
  return smtpTransporter;
}

async function send(message) {
  const driver = getDriverName();
  const { entityRefId = null, headers: customHeaders = {}, ...rest } = message || {};
  const from = rest.from || getFromAddress();
  const senderDomain = getSenderDomain(from);
  const replyTo = rest.replyTo || getReplyToAddress(from);
  const envelopeFrom = getEnvelopeFrom(from);
  const messageId = rest.messageId || `<${crypto.randomUUID()}@${senderDomain}>`;

  const headers = {
    'Auto-Submitted': 'auto-generated',
    'X-Auto-Response-Suppress': 'OOF, AutoReply',
    ...(entityRefId ? { 'X-Entity-Ref-ID': String(entityRefId) } : {}),
    ...(customHeaders && typeof customHeaders === 'object' ? customHeaders : {})
  };

  const mail = {
    ...rest,
    from,
    replyTo,
    messageId,
    headers,
    ...(envelopeFrom && rest.to ? { envelope: { from: envelopeFrom, to: rest.to } } : {})
  };

  if (driver === 'disabled') {
    throw permanentError('Pengiriman email belum dikonfigurasi (set EMAIL_DRIVER=smtp dan SMTP_HOST). Kirim ulang setelah konfigurasi siap.');
  }

  if (driver === 'memory') {
    if (memoryBehavior) memoryBehavior(mail);
    const outId = mail.messageId || `<mem-${Date.now()}-${memoryOutbox.length}@playgo.test>`;
    memoryOutbox.push({ ...mail, messageId: outId, sentAt: Date.now() });
    return { provider: 'memory', messageId: outId };
  }

  if (driver === 'log') {
    console.log(`[EMAIL:log] To: ${mail.to} | Subject: ${mail.subject}\n${mail.text}`);
    return { provider: 'log', messageId: mail.messageId || `<log-${Date.now()}@playgo.local>` };
  }

  try {
    const info = await getSmtpTransporter().sendMail(mail);
    return { provider: 'smtp', messageId: info?.messageId || mail.messageId || null };
  } catch (err) {
    if (err.permanent) throw err;
    // 5xx dari server SMTP = penolakan permanen (alamat tidak ada, auth ditolak, dll.); selain itu bisa dicoba lagi
    const code = Number(err.responseCode) || 0;
    const wrapped = new Error(`${err.code ? `[${err.code}] ` : ''}${err.response || err.message}`);
    wrapped.permanent = code >= 500 && code < 600;
    throw wrapped;
  }
}

function describe() {
  const driver = getDriverName();
  return {
    driver,
    from: getFromAddress(),
    smtpHost: driver === 'smtp' ? String(process.env.SMTP_HOST || '') : null,
    configured: driver === 'smtp' || driver === 'memory' || driver === 'log'
  };
}

module.exports = {
  send,
  describe,
  getDriverName,
  getFromAddress,
  getSenderDomain,
  // Hook pengujian
  memoryOutbox,
  setMemoryBehavior(fn) {
    memoryBehavior = typeof fn === 'function' ? fn : null;
  }
};
