// Setup Express untuk server PlayGo: trust proxy, CORS, security headers, body parser,
// error handler, dan berkas statis. Modul ini tidak mengimpor modul domain; route domain dipasang di index.js.
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

// Origin CORS dari env CORS_ORIGIN (dipisah koma). Null berarti CORS tidak dibuka.
function parseCorsOrigin(raw) {
  return raw ? raw.split(',').map(s => s.trim()) : null;
}

// Membuat app Express dasar. Urutan middleware di sini harus tetap sama seperti sebelum dipindah.
function createApp({ corsOrigin = null } = {}) {
  const app = express();
  // Set TRUST_PROXY=1 jika server berada di belakang Nginx / Cloudflare Tunnel agar req.ip memakai IP asli
  if (process.env.TRUST_PROXY && process.env.TRUST_PROXY !== '0') {
    app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
  }
  // Klien dilayani dari origin yang sama (Vite dev memakai proxy). CORS hanya dibuka bila diminta.
  if (corsOrigin) app.use(cors({ origin: corsOrigin }));

  // Security Headers (Proteksi Clickjacking, MIME-Sniffing, dan XSS)
  app.use((req, res, next) => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '10kb' }));
  app.use(express.urlencoded({ extended: true, limit: '20kb' }));
  return app;
}

// Dipasang setelah route API agar error dari route tertangkap di sini.
function attachErrorHandler(app) {
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large' || err instanceof SyntaxError) {
      return res.status(400).json({ success: false, error: 'Permintaan tidak valid.' });
    }
    console.error('[http]', err);
    res.status(500).json({ success: false, error: 'Terjadi kesalahan pada server.' });
  });
}

// Berkas statis: aset ber-hash, engine Stockfish, halaman admin, dan build klien. Dipasang setelah SEO routes.
function mountStaticRoutes(app, { dist }) {
  // File di /assets punya hash di namanya, jadi aman di-cache selamanya. HTML, sw.js, dan manifest
  // harus selalu dicek ulang agar update langsung sampai; file publik lain (musik, ikon) cukup sehari.
  app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));

  // Engine Stockfish untuk review catur. Nama file memuat versi, jadi aman di-cache selamanya. File wasm ~7 MB
  // dikirim versi gzip (dibuat saat build) bila browser mendukung karena Nginx default tidak mengompres wasm.
  app.get('/engine/:file', (req, res) => {
    const file = path.basename(req.params.file);
    const fullPath = path.join(dist, 'engine', file);
    if (file.endsWith('.gz') || !fs.existsSync(fullPath)) return res.status(404).end();
    res.type(file.endsWith('.wasm') ? 'application/wasm' : 'application/javascript');
    res.setHeader('Vary', 'Accept-Encoding');
    const gzPath = `${fullPath}.gz`;
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '') && fs.existsSync(gzPath)) {
      res.setHeader('Content-Encoding', 'gzip');
      return res.sendFile(gzPath, { maxAge: '1y', immutable: true });
    }
    res.sendFile(fullPath, { maxAge: '1y', immutable: true });
  });

  // Panel Admin CMS terpisah (Vite MPA entry: dist/admin.html)
  app.get(['/admin', '/admin/*', '/admin.html'], (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const adminHtmlPath = path.join(dist, 'admin.html');
    if (!fs.existsSync(adminHtmlPath)) {
      return res.status(404).send('Build Admin CMS belum tersedia.');
    }
    res.sendFile(adminHtmlPath);
  });

  app.use(express.static(dist, {
    index: false,
    setHeaders(res, filePath) {
      const noCache = /\.(html|webmanifest|json)$/.test(filePath) || filePath.endsWith('sw.js');
      res.setHeader('Cache-Control', noCache ? 'no-cache' : 'public, max-age=86400');
    }
  }));
}

module.exports = { createApp, parseCorsOrigin, attachErrorHandler, mountStaticRoutes };
