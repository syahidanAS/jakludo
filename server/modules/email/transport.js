'use strict';

// Driver pengiriman email. Dipilih lewat EMAIL_DRIVER:
//   smtp     -> SMTP via nodemailer (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS)
//   log      -> hanya mencetak ke console (default development tanpa SMTP)
//   memory   -> disimpan di memori (default NODE_ENV=test, untuk pengujian)
//   disabled -> selalu gagal permanen (default production tanpa SMTP; admin bisa kirim ulang setelah dikonfigurasi)

const appConfig = require('../../core/config');
const crypto = require('crypto');

const memoryOutbox = [];
let memoryBehavior = null; // (message) => void | throws, khusus test
let smtpTransporter = null;
let smtpSignature = '';

function getDriverName() {
  const raw = appConfig.email.driver;
  if (appConfig.runtime.isTest && !appConfig.email.allowRealInTest) {
    if (raw === 'log' || raw === 'disabled') return raw;
    return 'memory';
  }
  if (['smtp', 'log', 'memory', 'disabled'].includes(raw)) return raw;
  if (appConfig.email.smtp.host) return 'smtp';
  if (appConfig.runtime.isProduction) return 'disabled';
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
  const displayName = String(appConfig.email.fromName).replace(/["\r\n]/g, '').trim() || 'PlayGo';
  const raw = appConfig.email.from;
  if (raw) {
    if (/<[^>\s]+@[^>\s]+>/.test(raw)) return raw;
    const bare = extractEmailAddress(raw);
    if (bare) return `"${displayName}" <${bare}>`;
    return raw;
  }
  const smtpUser = extractEmailAddress(appConfig.email.smtp.user);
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
  const custom = appConfig.email.replyTo;
  return custom || fromHeader;
}

function getEnvelopeFrom(fromHeader = getFromAddress()) {
  const smtpUser = extractEmailAddress(appConfig.email.smtp.user);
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
  const smtp = appConfig.email.smtp;
  const port = smtp.port;
  const secure = smtp.secure ?? port === 465;
  const senderDomain = getSenderDomain();
  const signature = [smtp.host, port, secure, smtp.user, senderDomain].join('|');
  if (!smtp.host) throw permanentError('SMTP_HOST belum dikonfigurasi.');
  if (!smtpTransporter || smtpSignature !== signature) {
    smtpTransporter = nodemailer.createTransport({
      name: senderDomain,
      host: smtp.host,
      port,
      secure,
      pool: true,
      maxConnections: 3,
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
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
    smtpHost: driver === 'smtp' ? String(appConfig.email.smtp.host) : null,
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
