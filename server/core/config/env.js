// Pemuat file .env di root repository. Dipakai bersama oleh server, migrasi, dan layanan pembayaran.
// State mtime hanya ada di sini, sehingga semua pemanggil berbagi satu salinan.
// Setiap kali .env dimuat, config server ikut dimuat ulang (hot-reload .env hanya berlaku di dev lokal;
// di Docker .env tidak ada di dalam container).
const fs = require('fs');
const path = require('path');
const config = require('./index');

// Root repository: server/core/config -> ../../../.env
const ENV_FILE = path.join(__dirname, '../../../.env');
let lastEnvMtimeMs = 0;

function loadDotEnv(force = false) {
  if (process.env.NODE_ENV === 'test') return;
  readDotEnv(force);
  config.reload();
}

function readDotEnv(force) {
  try {
    if (fs.existsSync(ENV_FILE)) {
      lastEnvMtimeMs = fs.statSync(ENV_FILE).mtimeMs;
    }
  } catch {}

  if (!force && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(ENV_FILE);
      return;
    } catch {
      // Lanjut ke parser manual
    }
  }
  try {
    if (!fs.existsSync(ENV_FILE)) return;
    const content = fs.readFileSync(ENV_FILE, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key) {
        // Jangan timpa variabel jika di file kosong namun process.env sudah diisi oleh Docker/environment
        if (val || process.env[key] === undefined) {
          if (force || process.env[key] === undefined || process.env[key] === '') {
            process.env[key] = val;
          }
        }
      }
    }
  } catch {
    // Abaikan jika .env tidak ada
  }
}

// Baca ulang .env secara otomatis saat file diubah tanpa perlu restart server (dinonaktifkan saat test)
function reloadDotEnvIfChanged() {
  if (process.env.NODE_ENV === 'test') return false;
  try {
    if (!fs.existsSync(ENV_FILE)) return false;
    const mtimeMs = fs.statSync(ENV_FILE).mtimeMs;
    if (mtimeMs !== lastEnvMtimeMs) {
      loadDotEnv(true);
      return true;
    }
  } catch {}
  return false;
}

module.exports = { loadDotEnv, reloadDotEnvIfChanged };
