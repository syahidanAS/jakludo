// Kerangka siklus snapshot room lintas game. Setiap game mendaftar dengan:
//   game                 nama game, juga nilai kolom game di tabel rooms
//   serialize(room)      state room -> objek JSON (tanpa timer dan objek runtime)
//   restore(data)        data = { code, state, updatedAt }; membangun room dari state, memasangnya ke Map game,
//                        dan mengembalikan room. Mengembalikan null bila state tidak bisa dipulihkan.
//   resume(room)         memasang ulang timer (giliran, bot, lobi, masa tenggang) untuk room yang dipulihkan
//   onDiscard({code, state, updatedAt, reason})  opsional. Dipanggil saat snapshot tidak dipulihkan: 'expired' (terlalu
//                        tua, lalu snapshot ditutup) atau 'failed' (gagal dipulihkan, snapshot dibiarkan untuk diperiksa).
//                        Dipakai game untuk membereskan catatan di luar snapshot, misalnya rekaman match yang masih 'active'.
//
// Urutan pemulihan per snapshot: cek umur, klaim kode di registry, restore, lalu resume. Semua dijalankan di
// server/index.js sebelum server listen, sehingga room baru tidak mungkin memakai kode snapshot.
// Core tidak mengimpor game: pendaftaran dilakukan oleh modul game saat dimuat.
'use strict';

const roomSnapshot = require('./snapshot');
const registry = require('./registry');

// Snapshot yang lebih tua dari batas ini ditutup dan tidak dipulihkan. Dapat diatur lewat ROOM_RESTORE_MAX_AGE_MS
// (milidetik). Nilai kosong atau tidak valid memakai default.
const DEFAULT_RESTORE_MAX_AGE_MS = 30 * 60 * 1000;

function getRestoreMaxAgeMs() {
  const raw = process.env.ROOM_RESTORE_MAX_AGE_MS;
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_RESTORE_MAX_AGE_MS;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_RESTORE_MAX_AGE_MS;
}

// Snapshot yang gagal dipulihkan dibiarkan untuk diperiksa, lalu dihapus sweep setelah batas ini (sejak kegagalan
// tercatat). Dapat diatur lewat ROOM_FAILED_SNAPSHOT_MAX_AGE_MS (milidetik). Nilai kosong atau tidak valid memakai default.
const DEFAULT_FAILED_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const FAILED_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

function getFailedSnapshotMaxAgeMs() {
  const raw = process.env.ROOM_FAILED_SNAPSHOT_MAX_AGE_MS;
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_FAILED_SNAPSHOT_MAX_AGE_MS;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_FAILED_SNAPSHOT_MAX_AGE_MS;
}

const games = new Map(); // game -> { serialize, restore, resume }
// code -> { game, updatedAt, failedAt }: snapshot yang gagal dipulihkan di proses ini
const failedSnapshots = new Map();
let failedSweepTimer = null;

function registerRoomGame({ game, serialize, restore, resume, onDiscard } = {}) {
  if (typeof game !== 'string' || !game.trim()) throw new Error('room: nama game wajib diisi');
  for (const [name, fn] of Object.entries({ serialize, restore, resume })) {
    if (typeof fn !== 'function') throw new Error(`room: ${game} wajib menyediakan ${name}()`);
  }
  if (onDiscard !== undefined && typeof onDiscard !== 'function') throw new Error(`room: ${game} onDiscard harus fungsi`);
  games.set(game, { serialize, restore, resume, onDiscard: onDiscard || null });
}

// Panggil hook onDiscard game (bila ada) lalu biarkan pemanggil memutuskan nasib snapshot. Galat hook dicatat saja
// supaya pemulihan game lain tidak ikut berhenti.
function notifyDiscard(def, game, row, reason) {
  if (!def.onDiscard) return;
  try {
    def.onDiscard({ code: row.code, state: row.state, updatedAt: row.updatedAt, reason });
  } catch (err) {
    console.error(`[room ${row.code}] onDiscard ${game} gagal:`, err.message);
  }
}

function requireGame(game) {
  const def = games.get(game);
  if (!def) throw new Error(`room: game ${game} belum terdaftar`);
  return def;
}

// Simpan snapshot room. Dipanggil setiap perubahan state penting (mulai, giliran, selesai, dan seterusnya).
function saveRoomSnapshot(game, room) {
  const def = requireGame(game);
  roomSnapshot.saveRoom(room.code, def.serialize(room), game);
}

// Tutup snapshot: dipakai saat room ditutup, atau saat snapshot sudah terlalu tua untuk dipulihkan.
function deleteRoomSnapshot(code) {
  roomSnapshot.deleteRoom(code);
}

// Pulihkan semua room satu game dari snapshot. opts.resume menggantikan resume bawaan (dipakai tes dan Ludo).
// Mengembalikan ringkasan: berapa room dipulihkan, ditutup karena terlalu tua, dan dilewati karena kode bentrok.
function restoreRooms(game, { now = Date.now(), maxAgeMs = getRestoreMaxAgeMs(), resume } = {}) {
  const def = requireGame(game);
  const resumeRoom = resume || def.resume;
  const summary = { restored: 0, closed: 0, skipped: 0 };

  for (const row of roomSnapshot.loadRooms(game)) {
    const { code, state, updatedAt } = row;

    if (now - updatedAt > maxAgeMs) {
      console.log(`[room ${code}] snapshot ${game} lebih tua dari batas pemulihan, ditutup tanpa dipulihkan.`);
      notifyDiscard(def, game, row, 'expired');
      deleteRoomSnapshot(code);
      failedSnapshots.delete(code);
      summary.closed += 1;
      continue;
    }

    // Kode snapshot harus diklaim sebelum room baru boleh dibuat
    if (!registry.claim(code, game)) {
      console.error(`[room ${code}] kode sudah dipakai game lain, snapshot dilewati`);
      summary.skipped += 1;
      continue;
    }

    // Satu snapshot rusak (mis. state tanpa players) tidak boleh menggagalkan boot: dilewati seperti state
    // yang tidak bisa dipulihkan, snapshot dibiarkan untuk diperiksa.
    let room = null;
    try {
      room = def.restore({ code, state, updatedAt });
    } catch (err) {
      console.error(`[room ${code}] gagal memulihkan snapshot ${game}:`, err.message);
    }
    if (!room) {
      if (registry.gameOf(code) === game) registry.release(code);
      console.error(`[room ${code}] snapshot ${game} tidak bisa dipulihkan, dilewati`);
      notifyDiscard(def, game, row, 'failed');
      failedSnapshots.set(code, { game, updatedAt, failedAt: now });
      summary.skipped += 1;
      continue;
    }

    failedSnapshots.delete(code);
    summary.restored += 1;
    resumeRoom(room);
  }

  if (summary.restored > 0) console.log(`[room] ${summary.restored} room ${game} dipulihkan dari database.`);
  return summary;
}

// Hapus snapshot yang gagal dipulihkan dan sudah lewat batas sejak kegagalan. Snapshot dilewati bila kodenya sudah
// dipakai room hidup (game mana pun) atau barisnya sudah berubah sejak kegagalan dicatat, karena berarti snapshot itu
// sudah dipakai ulang dan bukan lagi sisa yang gagal. Mengembalikan jumlah snapshot yang dihapus.
function sweepFailedSnapshots({ now = Date.now(), maxAgeMs = getFailedSnapshotMaxAgeMs() } = {}) {
  let removed = 0;
  for (const [code, info] of Array.from(failedSnapshots.entries())) {
    if (now - info.failedAt <= maxAgeMs) continue;
    failedSnapshots.delete(code);
    if (registry.has(code)) continue;
    if (roomSnapshot.roomUpdatedAt(code) !== info.updatedAt) continue;
    deleteRoomSnapshot(code);
    removed += 1;
  }
  if (removed > 0) console.log(`[room] ${removed} snapshot yang gagal dipulihkan dihapus setelah melewati batas umur.`);
  return removed;
}

// Sweep berkala untuk snapshot gagal. Timer di-unref agar tidak menahan proses; dihentikan lewat stopFailedSnapshotSweep.
function startFailedSnapshotSweep(intervalMs = FAILED_SWEEP_INTERVAL_MS) {
  stopFailedSnapshotSweep();
  failedSweepTimer = setInterval(() => {
    try {
      sweepFailedSnapshots();
    } catch (err) {
      console.error('[room] sweep snapshot gagal:', err.message);
    }
  }, intervalMs);
  failedSweepTimer.unref?.();
}

function stopFailedSnapshotSweep() {
  if (failedSweepTimer) clearInterval(failedSweepTimer);
  failedSweepTimer = null;
}

// Pulihkan semua game yang sudah terdaftar, berurutan sesuai urutan pendaftaran
function restoreAllRooms(opts = {}) {
  const out = {};
  for (const game of games.keys()) out[game] = restoreRooms(game, opts);
  return out;
}

function registeredGames() {
  return Array.from(games.keys());
}

module.exports = {
  DEFAULT_RESTORE_MAX_AGE_MS,
  DEFAULT_FAILED_SNAPSHOT_MAX_AGE_MS,
  getRestoreMaxAgeMs,
  getFailedSnapshotMaxAgeMs,
  sweepFailedSnapshots,
  startFailedSnapshotSweep,
  stopFailedSnapshotSweep,
  registerRoomGame,
  saveRoomSnapshot,
  deleteRoomSnapshot,
  restoreRooms,
  restoreAllRooms,
  registeredGames
};
