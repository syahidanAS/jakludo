// Pemulihan room catur dari snapshot, dalam satu proses. "Restart" disimulasikan dengan jalur shutdown produksi
// (closeAllRoomsForShutdown: snapshot ditulis, room dilepas dari memori) lalu restoreRooms('chess'), yaitu fungsi
// yang sama dengan yang dipanggil index.js saat start. Restart lewat proses anak sungguhan ada di
// chess.restart.test.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jakludo-chess-restore-'));
process.env.JAKLUDO_DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
// Tiap tes mendaftarkan dua pemain; batas daftar default (30 per jam) tidak cukup untuk seluruh file ini
process.env.REGISTER_RATE_LIMIT = process.env.REGISTER_RATE_LIMIT || '1000';

const { io: ioClient } = require('socket.io-client');
const { server, shutdown } = require('../../index');
const chessEngine = require('./engine');
const chessStore = require('./store');
const roomCodes = require('../../core/rooms/registry');
const roomRestore = require('../../core/rooms/restore');
const roomSnapshot = require('../../core/rooms/snapshot');
const events = require('../../core/events');

let url;
const clients = [];

test.before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach(c => c.close());
  chessEngine.stopAllTimers();
  await shutdown();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function connect() {
  const c = ioClient(url, { forceNew: true, transports: ['websocket'] });
  clients.push(c);
  return new Promise(resolve => c.on('connect', () => resolve(c)));
}

function emitAck(c, event, payload) {
  return new Promise(resolve => c.emit(event, payload, res => resolve(res)));
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() > deadline) return reject(new Error(`timeout: ${label}`));
      setTimeout(tick, 25);
    };
    tick();
  });
}

let userCounter = 0;
async function registerUser(prefix = 'rs') {
  userCounter += 1;
  const username = `${prefix}${userCounter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Password#123',
      name: `RestorePlayer ${userCounter}`
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  return body;
}

// Host (putih) dan tamu (hitam) main di room privat
async function startPrivateMatch(timeControl = '5+0') {
  const host = await registerUser('rh');
  const guest = await registerUser('rg');
  const hostC = await connect();
  const guestC = await connect();
  const created = await emitAck(hostC, 'chess:room:create', { token: host.token, timeControl, preferredSide: 'w' });
  assert.equal(created.ok, true);
  const code = created.roomCode;
  const joined = await emitAck(guestC, 'chess:room:join', { code, token: guest.token });
  assert.equal(joined.ok, true);
  await emitAck(hostC, 'chess:player:ready', { code, token: host.token, ready: true });
  const started = await emitAck(guestC, 'chess:player:ready', { code, token: guest.token, ready: true });
  assert.equal(started.ok, true);
  assert.equal(chessEngine.getRoom(code).phase, 'playing');
  return { host, guest, hostC, guestC, code };
}

async function move(c, user, code, from, to) {
  const res = await emitAck(c, 'chess:move', { code, token: user.token, from, to });
  assert.equal(res.ok, true, res.error);
  return res;
}

// Simulasi restart: shutdown menulis snapshot dan melepas room, lalu pemulihan dijalankan ulang
function simulateRestart(opts = {}) {
  chessEngine.closeAllRoomsForShutdown();
  return roomRestore.restoreRooms('chess', opts);
}

function liveClocks(code) {
  const room = chessEngine.getRoom(code);
  const m = chessEngine.serializeRoomForUser(room, null).match;
  return { white: m.whiteRemainingTimeMs, black: m.blackRemainingTimeMs };
}

// Setiap tes mulai dari keadaan bersih: room yang tertinggal (karena tes gagal di tengah) ditutup beserta snapshotnya
test.afterEach(() => {
  for (const code of Array.from(chessEngine.chessRooms.keys())) {
    chessEngine.adminCloseRoom(code, 'bersih-bersih uji');
  }
  for (const row of roomSnapshot.loadRooms('chess')) {
    roomRestore.deleteRoomSnapshot(row.code);
  }
});

test('pulih: lobi privat dipulihkan dan tetap bisa diisi tamu baru setelah restart', async () => {
  const host = await registerUser('lh');
  const hostC = await connect();
  const created = await emitAck(hostC, 'chess:room:create', { token: host.token, timeControl: '5+0', preferredSide: 'b' });
  assert.equal(created.ok, true);
  const code = created.roomCode;

  const summary = simulateRestart();
  assert.equal(summary.restored, 1);
  const room = chessEngine.getRoom(code);
  assert.equal(room.phase, 'lobby');
  assert.equal(room.match, null);
  assert.equal(room.colorPreference, 'b', 'preferensi warna ikut tersimpan');
  assert.equal(roomCodes.gameOf(code), 'chess', 'kode diklaim lagi di registry');
  assert.ok(room.lobbyExpireTimer, 'kedaluwarsa lobi dipasang ulang');

  const hostBack = await connect();
  const rejoined = await emitAck(hostBack, 'chess:room:join', { code, token: host.token });
  assert.equal(rejoined.ok, true, rejoined.error);
  assert.equal(rejoined.reconnected, true);

  const guest = await registerUser('lg');
  const guestC = await connect();
  const joined = await emitAck(guestC, 'chess:room:join', { code, token: guest.token });
  assert.equal(joined.ok, true, joined.error);
  assert.equal(joined.reconnected, false);
  assert.equal(chessEngine.getRoom(code).players.length, 2);

  chessEngine.adminCloseRoom(code, 'selesai uji');
});

test('pulih: pertandingan berjalan kembali dengan FEN, riwayat langkah, dan giliran yang sama', async () => {
  const { host, guest, hostC, guestC, code } = await startPrivateMatch();
  await move(hostC, host, code, 'e2', 'e4');
  await move(guestC, guest, code, 'e7', 'e5');
  await move(hostC, host, code, 'g1', 'f3');

  const before = chessEngine.getRoom(code).match;
  const expected = {
    id: before.id,
    fen: before.currentFen,
    sans: before.moves.map(m => m.san),
    turn: before.currentTurn
  };

  const summary = simulateRestart();
  assert.equal(summary.restored, 1);

  const restored = chessEngine.getRoom(code);
  assert.equal(restored.phase, 'playing');
  assert.equal(restored.match.id, expected.id);
  assert.equal(restored.match.currentFen, expected.fen);
  assert.equal(restored.match.currentTurn, expected.turn);
  assert.deepEqual(restored.match.moves.map(m => m.san), expected.sans);
  assert.equal(roomCodes.gameOf(code), 'chess');
  assert.ok(roomRestore.registeredGames().includes('chess'));

  // Pemain manusia belum tersambung: ditandai terputus dengan masa tenggang dan timer dipasang
  for (const p of restored.players) {
    assert.equal(p.connected, false);
    assert.ok(p.disconnectTimer, 'masa tenggang dipasang ulang');
  }
  assert.ok(restored.clockTimer, 'jam berjalan lagi');

  // Pemain yang tersambung ulang menerima state lengkap yang sama
  const hostBack = await connect();
  const rejoined = await emitAck(hostBack, 'chess:room:join', { code, token: host.token });
  assert.equal(rejoined.ok, true, rejoined.error);
  assert.equal(rejoined.room.match.currentFen, expected.fen);
  assert.equal(rejoined.room.match.moves.length, expected.sans.length);

  chessEngine.adminCloseRoom(code, 'selesai uji');
});

test('pulih: jam pemain yang sedang jalan tidak berkurang selama server mati, pemain lain tidak berubah', async () => {
  const { host, hostC, code } = await startPrivateMatch();
  await move(hostC, host, code, 'e2', 'e4');
  await delay(400);
  // Giliran hitam: jam hitam yang berjalan
  const beforeClocks = liveClocks(code);

  chessEngine.closeAllRoomsForShutdown();
  // Server "mati" selama 1,5 detik; waktu itu tidak boleh dihitung
  await delay(1500);
  roomRestore.restoreRooms('chess');
  const afterClocks = liveClocks(code);

  // Sudah lewat restart in-process, jadi selisihnya hanya beberapa ms, bukan 1500 ms
  assert.ok(beforeClocks.black - afterClocks.black < 100, `jam hitam berkurang ${beforeClocks.black - afterClocks.black} ms`);
  assert.ok(afterClocks.black > beforeClocks.black - 100);
  assert.equal(afterClocks.white, beforeClocks.white, 'jam putih (tidak jalan) tetap');

  chessEngine.adminCloseRoom(code, 'selesai uji');
});

test('pulih: timeout tetap bekerja setelah restart, dan waktu server mati tidak dihitung', async () => {
  const { code } = await startPrivateMatch();
  const finished = [];
  const off = events.on('match:finished', payload => {
    if (payload.roomCode === code) finished.push(payload);
  });

  // Putih tinggal 1,2 detik; jam putih berjalan sejak pertandingan mulai
  chessEngine.getRoom(code).match.whiteRemainingTimeMs = 1200;
  chessEngine.closeAllRoomsForShutdown();
  await delay(1000);
  roomRestore.restoreRooms('chess');

  await delay(300);
  assert.equal(chessEngine.getRoom(code).phase, 'playing', 'belum habis: waktu mati tidak dihitung');

  await waitFor(() => chessEngine.getRoom(code).phase === 'completed', 5000, 'timeout setelah pulih');
  off();
  const match = chessEngine.getRoom(code).match;
  assert.equal(match.result, '0-1');
  assert.equal(match.terminationReason, 'timeout');
  assert.equal(finished.length, 1, 'match:finished tepat sekali');
  assert.equal(finished[0].reason, 'timeout');

  chessEngine.adminCloseRoom(code, 'selesai uji');
});

test('pulih: pertandingan yang sudah selesai tidak menyelesaikan ulang dan tidak mengirim match:finished lagi', async () => {
  const { host, guest, hostC, guestC, code } = await startPrivateMatch();
  let finishedCount = 0;
  const off = events.on('match:finished', payload => {
    if (payload.roomCode === code) finishedCount += 1;
  });

  const resigned = await emitAck(guestC, 'chess:resign', { code, token: guest.token });
  assert.equal(resigned.ok, true, resigned.error);
  assert.equal(finishedCount, 1);

  const summary = simulateRestart();
  assert.equal(summary.restored, 1);
  await delay(600);
  off();

  assert.equal(finishedCount, 1, 'tidak ada match:finished tambahan setelah pulih');
  const restored = chessEngine.getRoom(code);
  assert.equal(restored.phase, 'completed');
  assert.equal(restored.match.status, 'completed');
  assert.equal(restored.match.result, '1-0');
  const again = await emitAck(hostC, 'chess:resign', { code, token: host.token });
  assert.equal(again.ok, false, 'pertandingan selesai tidak bisa diakhiri lagi');
  assert.equal(finishedCount, 1);

  chessEngine.adminCloseRoom(code, 'selesai uji');
});

test('pulih: restart saat giliran bot, bot melangkah sendiri setelah pulih', async () => {
  const user = await registerUser('bt');
  const c = await connect();
  // Bot berkulit putih dan melangkah dulu; langkah bot dijadwalkan, belum jalan saat restart
  const res = await emitAck(c, 'chess:bot:play', { token: user.token, timeControl: '5+0', preferredSide: 'b', difficulty: 'easy' });
  assert.equal(res.ok, true, res.error);
  const code = res.roomCode;
  assert.equal(chessEngine.getRoom(code).match.currentTurn, 'w');

  simulateRestart();
  const restored = chessEngine.getRoom(code);
  assert.equal(restored.match.moves.length, 0);
  assert.equal(restored.match.currentTurn, 'w');

  await waitFor(() => chessEngine.getRoom(code).match.moves.length >= 1, 10000, 'bot melangkah setelah pulih');
  const first = chessEngine.getRoom(code).match.moves[0];
  assert.equal(first.color, 'w', 'langkah pertama dibuat bot (putih)');
  assert.equal(chessEngine.getRoom(code).match.currentTurn, 'b');

  chessEngine.adminCloseRoom(code, 'selesai uji');
});

test('pulih: snapshot yang lebih tua dari batas umur ditutup dan tidak dipulihkan', async () => {
  const { code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;

  chessEngine.closeAllRoomsForShutdown();
  const summary = roomRestore.restoreRooms('chess', {
    now: Date.now() + roomRestore.DEFAULT_RESTORE_MAX_AGE_MS + 1000
  });

  assert.ok(summary.closed >= 1);
  assert.equal(chessEngine.getRoom(code), undefined, 'room tidak dipulihkan');
  assert.equal(roomCodes.has(code), false, 'kode tidak diklaim');
  assert.equal(roomSnapshot.loadRooms('chess').some(r => r.code === code), false, 'snapshot dihapus');
  assert.equal(chessStore.getStoredMatchStatus(matchId), 'cancelled', 'rekaman match ikut ditutup');
  assert.equal(chessStore.getMatchDetail(matchId).terminationReason, 'server_restart_expired');
});

test('pulih: snapshot yang gagal dipulihkan membatalkan rekaman match dengan alasan server_restart_failed', async () => {
  const { code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;

  chessEngine.closeAllRoomsForShutdown();
  // Snapshot rusak: tanpa players, jadi restore menolak. Snapshot tetap dibiarkan, tetapi match-nya ditutup.
  roomSnapshot.saveRoom(code, { id: 'rusak', code, phase: 'playing', match: { id: matchId, status: 'active' } }, 'chess');
  const errors = console.error;
  console.error = () => {};
  let summary;
  try {
    summary = roomRestore.restoreRooms('chess');
  } finally {
    console.error = errors;
  }

  assert.ok(summary.skipped >= 1);
  assert.equal(chessEngine.getRoom(code), undefined);
  assert.equal(chessStore.getStoredMatchStatus(matchId), 'cancelled');
  assert.equal(chessStore.getMatchDetail(matchId).terminationReason, 'server_restart_failed');
  roomRestore.deleteRoomSnapshot(code);
});

test('sweep: match aktif tanpa room hidup dan lewat batas umur ditutup, tanpa Coins atau Elo', async () => {
  const { code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;

  // Room hilang dari memori tanpa membatalkan match dan tanpa snapshot yang tersisa
  chessEngine.closeAllRoomsForShutdown();
  roomRestore.deleteRoomSnapshot(code);
  assert.equal(chessStore.getStoredMatchStatus(matchId), 'active');

  const result = await chessEngine.sweepStaleMatches({ now: Date.now() + roomRestore.DEFAULT_RESTORE_MAX_AGE_MS + 1000 });

  // Match dari tes sebelumnya yang ditutup tanpa pembatalan juga ikut terhitung; yang dicek di sini match ini
  assert.ok(result.expired >= 1);
  const detail = chessStore.getMatchDetail(matchId);
  assert.equal(detail.status, 'cancelled');
  assert.equal(detail.terminationReason, 'server_restart_expired');
  assert.equal(detail.whiteRatingChange, 0, 'tidak ada perubahan Elo');
  assert.equal(detail.blackRatingChange, 0, 'tidak ada perubahan Elo');
  assert.equal(detail.rewardCoins, 0, 'tidak ada Coins');
});

test('sweep: match yang room-nya masih hidup tidak ditutup walau sudah lewat batas umur', async () => {
  const { code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;

  await chessEngine.sweepStaleMatches({ now: Date.now() + roomRestore.DEFAULT_RESTORE_MAX_AGE_MS + 1000 });

  assert.equal(chessStore.getStoredMatchStatus(matchId), 'active');
  assert.notEqual(chessEngine.getRoom(code), undefined);
  chessEngine.adminCloseRoom(code, 'selesai uji');
});

test('pulih: snapshot yang match-nya sudah dibatalkan di penyimpanan dilewati dan dibiarkan untuk diperiksa', async () => {
  const { code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;

  chessEngine.closeAllRoomsForShutdown();
  chessStore.cancelMatchRecord(matchId, 'uji');
  const summary = roomRestore.restoreRooms('chess');

  assert.ok(summary.skipped >= 1, 'snapshot dihitung sebagai dilewati');
  assert.equal(chessEngine.getRoom(code), undefined, 'room tidak dipulihkan');
  assert.equal(roomCodes.has(code), false, 'kode dilepas kembali');
  assert.equal(roomSnapshot.loadRooms('chess').some(r => r.code === code), true, 'snapshot dibiarkan');

  roomRestore.deleteRoomSnapshot(code);
});

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('tutup room: room ditutup admin saat match sudah ada langkah membatalkan rekaman dengan room_closed, tanpa Coins atau Elo', async () => {
  const { host, guest, hostC, guestC, code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;
  await move(hostC, host, code, 'e2', 'e4');
  await move(guestC, guest, code, 'e7', 'e5');

  const finished = [];
  const off = events.on('match:finished', payload => finished.push(payload));
  try {
    const closed = chessEngine.adminCloseRoom(code, 'uji tutup');
    assert.equal(closed.ok, true);
  } finally {
    off();
  }

  const detail = chessStore.getMatchDetail(matchId);
  assert.equal(detail.status, 'cancelled', 'rekaman tidak lagi active');
  assert.equal(detail.terminationReason, 'room_closed');
  assert.equal(detail.whiteRatingChange, 0);
  assert.equal(detail.blackRatingChange, 0);
  assert.equal(detail.rewardCoins, 0);
  assert.equal(finished.length, 0, 'tidak ada match:finished');
  assert.equal(roomCodes.has(code), false, 'kode dilepas');
});

test('tutup room: pemain keluar setelah ada langkah dihitung menyerah lewat jalur yang ada, bukan dibatalkan', async () => {
  const { host, guest, hostC, guestC, code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;
  await move(hostC, host, code, 'e2', 'e4');
  await move(guestC, guest, code, 'e7', 'e5');

  const fakeSocket = { id: 'uji-keluar', data: {}, leave() {} };
  const res = chessEngine.leaveRoom(fakeSocket, { roomCode: code, token: guest.token });
  assert.equal(res.ok, true);

  const detail = chessStore.getMatchDetail(matchId);
  assert.equal(detail.status, 'completed', 'diselesaikan sebagai hasil, bukan dibatalkan');
  assert.equal(detail.terminationReason, 'resigned');
  assert.equal(detail.result, '1-0');
});

test('tutup room: shutdown tidak membatalkan match yang berjalan, dan pemulihan melanjutkannya', async () => {
  const { host, guest, hostC, guestC, code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;
  await move(hostC, host, code, 'e2', 'e4');
  await move(guestC, guest, code, 'e7', 'e5');

  chessEngine.closeAllRoomsForShutdown();
  assert.equal(chessStore.getStoredMatchStatus(matchId), 'active', 'shutdown tidak menutup rekaman');

  const summary = roomRestore.restoreRooms('chess');
  assert.equal(summary.restored, 1);
  assert.equal(chessEngine.getRoom(code).match.moves.length, 2, 'langkah tetap ada setelah pulih');
});

test('sweep: match waiting tanpa room hidup dan lewat batas umur ditutup dengan waiting_expired, yang punya room dan yang baru tidak', async () => {
  const { code } = await startPrivateMatch();
  const room = chessEngine.getRoom(code);
  const [p0, p1] = room.players;
  const staleId = 'chess_uji_waiting_lama';
  const liveId = 'chess_uji_waiting_hidup';
  const freshId = 'chess_uji_waiting_baru';
  const base = { whitePlayerId: p0.userId, blackPlayerId: p1.userId, initialFen: START_FEN, whiteRemainingTimeMs: 300000, blackRemainingTimeMs: 300000, status: 'waiting' };
  chessStore.createMatchRecord({ ...base, id: staleId });
  chessStore.createMatchRecord({ ...base, id: liveId });
  chessEngine.closeAllRoomsForShutdown();
  roomRestore.deleteRoomSnapshot(code);
  // Match 'liveId' berpura-pura punya room hidup: sweep harus melewatinya walau sudah lewat batas umur
  chessEngine.roomsByMatchId.set(liveId, room);

  await chessEngine.sweepStaleMatches({ now: Date.now() + roomRestore.DEFAULT_RESTORE_MAX_AGE_MS + 1000 });
  chessEngine.roomsByMatchId.delete(liveId);

  const stale = chessStore.getMatchDetail(staleId);
  assert.equal(stale.status, 'cancelled');
  assert.equal(stale.terminationReason, 'waiting_expired');
  assert.equal(stale.whiteRatingChange, 0);
  assert.equal(stale.rewardCoins, 0);
  assert.equal(chessStore.getStoredMatchStatus(liveId), 'waiting', 'match dengan room hidup tidak disentuh');

  // Match yang baru dibuat belum lewat batas umur dan tidak ikut ditutup
  chessStore.createMatchRecord({ ...base, id: freshId });
  await chessEngine.sweepStaleMatches({ now: Date.now() });
  assert.equal(chessStore.getStoredMatchStatus(freshId), 'waiting', 'match baru tidak ditutup');

  chessStore.cancelMatchRecord(liveId, 'uji bersih');
  chessStore.cancelMatchRecord(freshId, 'uji bersih');
});

test('pulih: snapshot catur yang gagal dipulihkan dihapus sweep setelah 7 hari, rekaman match tetap dibatalkan', async () => {
  const { code } = await startPrivateMatch();
  const matchId = chessEngine.getRoom(code).match.id;

  chessEngine.closeAllRoomsForShutdown();
  roomSnapshot.saveRoom(code, { id: 'rusak', code, phase: 'playing', match: { id: matchId, status: 'active' } }, 'chess');
  const errors = console.error;
  const logs = console.log;
  console.error = () => {};
  console.log = () => {};
  try {
    roomRestore.restoreRooms('chess');
  } finally {
    console.error = errors;
    console.log = logs;
  }
  assert.equal(roomSnapshot.loadRooms('chess').some(r => r.code === code), true, 'snapshot dibiarkan untuk diperiksa');

  // Belum 7 hari sejak kegagalan: tetap ada
  roomRestore.sweepFailedSnapshots({ now: Date.now() + 6 * 24 * 60 * 60 * 1000 });
  assert.equal(roomSnapshot.loadRooms('chess').some(r => r.code === code), true);

  const removed = roomRestore.sweepFailedSnapshots({ now: Date.now() + 7 * 24 * 60 * 60 * 1000 + 1000 });
  assert.ok(removed >= 1);
  assert.equal(roomSnapshot.loadRooms('chess').some(r => r.code === code), false, 'snapshot gagal dihapus');
  assert.equal(chessStore.getStoredMatchStatus(matchId), 'cancelled');
  assert.equal(chessStore.getMatchDetail(matchId).terminationReason, 'server_restart_failed');
});
