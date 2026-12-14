// Validasi aturan hadiah Coins (tahap 2, B9). Skema diturunkan dari config.js, jadi bentuknya selalu sama
// dengan kode engine: setiap key di config wajib ada dan tidak boleh bertambah.
// - Angka (hadiah, bonus harian, hadiah seri, ambang langkah/giliran) boleh diubah admin: bilangan bulat
//   0..MAX_REWARD_VALUE. Hadiah Ludo per jumlah pemain harus berisi tepat sejumlah pemain itu, dan peringkat
//   yang lebih rendah tidak boleh mendapat lebih banyak dari peringkat di atasnya.
// - countBotMatches boleh diubah admin: true atau false.
// - Struktur (kind, soloBots, daftar alasan selesai) harus sama dengan config, karena engine bergantung padanya.
//   Admin tidak bisa mengubahnya lewat API.
// - Kompatibilitas: override lama dari sebelum countBotMatches tetap valid. Kunci botOpponent dan
//   winnerMustBeHuman (format lama) dibuang, dan countBotMatches / soloBots yang belum ada diisi dari config.
'use strict';

const { GAMES } = require('./config');

const MAX_REWARD_VALUE = 1000;

// Kunci format lama yang sudah tidak dipakai engine. Diabaikan saat membaca input atau override tersimpan.
const LEGACY_KEYS = Object.freeze(['botOpponent', 'winnerMustBeHuman']);
// Kunci yang boleh tidak ada di input dan diisi dari config (format lama belum punya kunci ini).
const OPTIONAL_KEYS = Object.freeze(['countBotMatches', 'soloBots']);

class RewardRulesError extends Error {
  constructor(message, status = 400, reason = message) {
    super(message);
    this.name = 'RewardRulesError';
    this.status = status;
    // Alasan singkat untuk peringatan di panel admin, mis. "placement.4 harus berupa daftar 4 angka ...".
    this.reason = reason;
  }
}

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cloneJson = value => JSON.parse(JSON.stringify(value));
const joinPath = (base, key) => (base ? `${base}.${key}` : String(key));

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function fail(path, message) {
  const reason = path ? `${path} ${message}` : message;
  throw new RewardRulesError(`Aturan tidak valid di ${path || 'root'}: ${message}`, 400, reason);
}

function checkInteger(value, path) {
  if (!Number.isInteger(value)) fail(path, 'harus bilangan bulat');
  if (value < 0) fail(path, 'tidak boleh negatif');
  if (value > MAX_REWARD_VALUE) fail(path, `maksimal ${MAX_REWARD_VALUE}`);
}

function checkKeys(template, value, path) {
  const expected = Object.keys(template);
  for (const key of Object.keys(value)) {
    if (!expected.includes(key)) fail(joinPath(path, key), 'tidak dikenal');
  }
  for (const key of expected) {
    if (!(key in value)) fail(joinPath(path, key), 'wajib diisi');
  }
}

// Hadiah menurut peringkat: placement[jumlahPemain] harus berisi tepat jumlahPemain angka, menurun.
function checkPlacement(template, value, path) {
  if (!isPlainObject(value)) fail(path, 'harus berupa objek');
  checkKeys(template, value, path);
  for (const count of Object.keys(template)) {
    const rowPath = joinPath(path, count);
    const row = value[count];
    if (!Array.isArray(row) || row.length !== Number(count)) {
      fail(rowPath, `harus berupa daftar ${count} angka sesuai jumlah pemain`);
    }
    row.forEach((amount, index) => checkInteger(amount, `${rowPath}[${index}]`));
    for (let i = 1; i < row.length; i += 1) {
      if (row[i] > row[i - 1]) fail(rowPath, 'peringkat yang lebih rendah tidak boleh mendapat lebih banyak');
    }
  }
}

function checkNode(template, value, path) {
  if (path === 'placement') return checkPlacement(template, value, path);
  if (typeof template === 'number') return checkInteger(value, path);
  if (typeof template === 'boolean') {
    if (typeof value !== 'boolean') fail(path, 'harus true atau false');
    return undefined;
  }
  if (isPlainObject(template)) {
    if (!isPlainObject(value)) fail(path, 'harus berupa objek');
    checkKeys(template, value, path);
    for (const key of Object.keys(template)) checkNode(template[key], value[key], joinPath(path, key));
    return undefined;
  }
  if (JSON.stringify(template) !== JSON.stringify(value)) {
    fail(path, 'tidak boleh diubah, struktur aturan ini dikunci kode');
  }
  return undefined;
}

// Config kode sebagai objek biasa (bukan beku) untuk dibandingkan dan dijadikan nilai awal.
function defaultTemplate(game) {
  if (!Object.prototype.hasOwnProperty.call(GAMES, game)) {
    throw new RewardRulesError(`game tidak dikenal: ${game}`, 404);
  }
  return cloneJson(GAMES[game]);
}

// Buang kunci format lama dan isi kunci opsional yang belum ada dari config.
function normalizeInput(template, input) {
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!LEGACY_KEYS.includes(key)) out[key] = value;
  }
  for (const key of OPTIONAL_KEYS) {
    if (!(key in out)) out[key] = template[key];
  }
  return out;
}

// Validasi input admin atau override tersimpan. Mengembalikan salinan beku yang aman disimpan atau dipakai snapshot.
function validateRules(game, input) {
  const template = defaultTemplate(game);
  if (!isPlainObject(input)) fail('', 'harus berupa objek aturan');
  const normalized = normalizeInput(template, input);
  checkNode(template, normalized, '');
  return deepFreeze(cloneJson(normalized));
}

// Baca aturan dari snapshot atau baris database tanpa melempar. Mengembalikan { rules, reason }:
// rules null dan reason berisi alasan bila tidak valid. Kunci format lama tidak dianggap alasan (tidak ada peringatan).
function readStoredRules(game, raw) {
  try {
    return { rules: validateRules(game, raw), reason: null };
  } catch (err) {
    return { rules: null, reason: err.reason || err.message };
  }
}

// Sama seperti readStoredRules, tetapi hanya mengembalikan aturan (atau null).
function parseStoredRules(game, raw) {
  return readStoredRules(game, raw).rules;
}

module.exports = {
  LEGACY_KEYS,
  MAX_REWARD_VALUE,
  RewardRulesError,
  defaultTemplate,
  deepFreeze,
  parseStoredRules,
  readStoredRules,
  validateRules
};
