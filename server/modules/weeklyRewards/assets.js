'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_ROULETTE_ASSET_BYTES = 2 * 1024 * 1024; // 2 MB

const BUILTIN_ROULETTE_ASSETS = Object.freeze([
  { id: 'coin_small', label: 'Small Coins (Vector SVG)', url: '/rewards/coin-small.svg', format: 'svg', builtin: true },
  { id: 'coin_medium', label: 'Medium Coins Stack (Vector SVG)', url: '/rewards/coin-medium.svg', format: 'svg', builtin: true },
  { id: 'coin_large', label: 'Large Coins Pouch (Vector SVG)', url: '/rewards/coin-large.svg', format: 'svg', builtin: true },
  { id: 'coin_jackpot', label: 'Jackpot Trophy (Vector SVG)', url: '/rewards/coin-jackpot.svg', format: 'svg', builtin: true },
  { id: 'coin_mega', label: 'Mega Jackpot Crown (Vector SVG)', url: '/rewards/coin-mega.svg', format: 'svg', builtin: true },
  { id: 'diamond', label: 'Diamond Gem (Vector SVG)', url: '/rewards/diamond.svg', format: 'svg', builtin: true },
  { id: 'diamond_bundle', label: 'Diamond Bundle (Vector SVG)', url: '/rewards/diamond-bundle.svg', format: 'svg', builtin: true },
  { id: 'mystery_box', label: 'Mystery Box Chest (Vector SVG)', url: '/rewards/mystery-box.svg', format: 'svg', builtin: true },
  { id: 'ludo_skin', label: 'JakLudo Skin Pawn (Vector SVG)', url: '/rewards/ludo-skin.svg', format: 'svg', builtin: true },
  { id: 'shop_item', label: 'Item Toko Shield (Vector SVG)', url: '/rewards/shop-item.svg', format: 'svg', builtin: true },
  { id: 'daily_spin', label: 'Daily Spin Wheel (Vector SVG)', url: '/rewards/daily-spin.svg', format: 'svg', builtin: true },
  { id: 'streak_flame', label: 'Login Streak Flame (Vector SVG)', url: '/rewards/streak-flame.svg', format: 'svg', builtin: true }
]);

function getAssetsDir() {
  const dataDir = process.env.JAKLUDO_DATA_DIR || path.join(__dirname, '..', '..', 'data');
  return path.join(dataDir, 'weekly-rewards-assets');
}

function isSafeImageAssetUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return false;
  if (/^(javascript|vbscript|data):/i.test(val)) return false;
  if (val.startsWith('/rewards/') && /\.(svg|png)$/i.test(val)) return true;
  if (/^\/api\/weekly-rewards\/assets\/[a-z0-9_-]+\.(svg|png)$/i.test(val)) return true;
  if (/^(\/|https?:\/\/)/i.test(val) && /\.(svg|png)(\?.*)?$/i.test(val)) return true;
  return false;
}

function resolveDefaultAssetForSlot(slot = {}) {
  const id = String(slot.id || '').toLowerCase();
  const type = String(slot.rewardType || 'coins').toLowerCase();
  const qty = Number(slot.quantity || 0);
  const rarity = String(slot.rarity || '').toLowerCase();

  if (type === 'daily_spin') return '/rewards/daily-spin.svg';
  if (type === 'diamonds') return qty >= 2 ? '/rewards/diamond-bundle.svg' : '/rewards/diamond.svg';
  if (type === 'mystery_box') return '/rewards/mystery-box.svg';
  if (type === 'ludo_skin' || type === 'temp_ludo_skin') {
    if (rarity === 'legendary' || id.includes('rare')) return '/rewards/coin-mega.svg';
    return '/rewards/ludo-skin.svg';
  }
  if (type === 'shop_item') return '/rewards/shop-item.svg';

  if (id.includes('mega')) return '/rewards/coin-mega.svg';
  if (id.includes('jackpot')) return '/rewards/coin-jackpot.svg';
  if (id.includes('large') || qty >= 3) return '/rewards/coin-large.svg';
  if (id.includes('medium') || qty === 2) return '/rewards/coin-medium.svg';
  return '/rewards/coin-small.svg';
}

function resolveSlotImageUrl(slot = {}) {
  if (isSafeImageAssetUrl(slot.imageUrl)) return String(slot.imageUrl).trim();
  if (isSafeImageAssetUrl(slot.icon)) return String(slot.icon).trim();
  return resolveDefaultAssetForSlot(slot);
}

function isPngBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function sanitizeSvgBuffer(buf) {
  const raw = buf.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!/<svg[\s>]/i.test(raw) || !/<\/svg>/i.test(raw)) {
    return null;
  }
  // Tolak SVG yang mengandung skrip atau foreignObject berbahaya
  if (/<script\b|<foreignObject\b|<iframe\b|<object\b|<embed\b/i.test(raw)) {
    const err = new Error('File SVG tidak boleh mengandung elemen <script> atau elemen eksekusi berbahaya.');
    err.status = 400;
    throw err;
  }
  // Hapus event handler inline & skema javascript: jika ada di atribut
  const cleaned = raw
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
  return Buffer.from(cleaned, 'utf8');
}

function saveUploadedRouletteAsset({ buffer, originalName = '', mimeType = '' }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('File gambar tidak boleh kosong.');
    err.status = 400;
    throw err;
  }
  if (buffer.length > MAX_ROULETTE_ASSET_BYTES) {
    const err = new Error('Ukuran file gambar maksimal 2 MB.');
    err.status = 400;
    throw err;
  }

  const extLower = path.extname(String(originalName || '')).toLowerCase();
  const mimeLower = String(mimeType || '').toLowerCase();

  let format = null;
  let finalBuffer = buffer;

  if (isPngBuffer(buffer)) {
    format = 'png';
  } else if (
    mimeLower.includes('svg') ||
    extLower === '.svg' ||
    /^\s*(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(buffer.toString('utf8', 0, Math.min(512, buffer.length)))
  ) {
    const cleanSvg = sanitizeSvgBuffer(buffer);
    if (!cleanSvg) {
      const err = new Error('Konten file SVG tidak valid.');
      err.status = 400;
      throw err;
    }
    format = 'svg';
    finalBuffer = cleanSvg;
  }

  if (!format) {
    const err = new Error('Hanya file gambar berformat SVG (.svg) atau PNG (.png) yang diperbolehkan.');
    err.status = 400;
    throw err;
  }

  const dir = getAssetsDir();
  fs.mkdirSync(dir, { recursive: true });

  const baseClean = path
    .basename(String(originalName || 'reward'), path.extname(String(originalName || '')))
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'reward';

  const filename = `wr_${baseClean}_${crypto.randomBytes(5).toString('hex')}.${format}`;
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, finalBuffer);

  return {
    id: filename,
    label: `${baseClean}.${format}`,
    url: `/api/weekly-rewards/assets/${filename}`,
    format,
    builtin: false
  };
}

function listAvailableRouletteAssets() {
  const uploaded = [];
  const dir = getAssetsDir();
  try {
    if (fs.existsSync(dir)) {
      const files = fs
        .readdirSync(dir)
        .filter(f => /^[a-z0-9_-]+\.(png|svg)$/i.test(f))
        .sort()
        .reverse();
      for (const f of files) {
        const format = f.toLowerCase().endsWith('.svg') ? 'svg' : 'png';
        uploaded.push({
          id: f,
          label: `Upload: ${f}`,
          url: `/api/weekly-rewards/assets/${f}`,
          format,
          builtin: false
        });
      }
    }
  } catch {}
  return [...BUILTIN_ROULETTE_ASSETS, ...uploaded];
}

function readUploadedRouletteAsset(filename) {
  const clean = String(filename || '').trim();
  if (!/^[a-z0-9_-]+\.(png|svg)$/i.test(clean)) return null;
  const dir = getAssetsDir();
  const fullPath = path.join(dir, clean);
  if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) return null;
  const isSvg = clean.toLowerCase().endsWith('.svg');
  return {
    buffer: fs.readFileSync(fullPath),
    contentType: isSvg ? 'image/svg+xml; charset=utf-8' : 'image/png',
    isSvg
  };
}

module.exports = {
  MAX_ROULETTE_ASSET_BYTES,
  BUILTIN_ROULETTE_ASSETS,
  isSafeImageAssetUrl,
  resolveDefaultAssetForSlot,
  resolveSlotImageUrl,
  saveUploadedRouletteAsset,
  listAvailableRouletteAssets,
  readUploadedRouletteAsset
};
