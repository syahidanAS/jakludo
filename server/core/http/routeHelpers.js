// Helper Express tanpa logika domain, dipakai route di modules/ dan bootstrap/.

const crypto = require('crypto');
const config = require('../config');

function resolvePublicUrl(req) {
  if (config.app.publicUrl) {
    return String(config.app.publicUrl).replace(/\/+$/, '');
  }
  const host = String(req.get('host') || '').trim();
  if (/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i.test(host)) {
    const proto = req.protocol === 'https' ? 'https' : 'http';
    return `${proto}://${host}`;
  }
  return undefined;
}

function safeEqualString(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function bearerToken(req) {
  return String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
}

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { resolvePublicUrl, safeEqualString, bearerToken, asyncRoute };
