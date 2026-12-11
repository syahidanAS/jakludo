// Restart server sungguhan untuk room Catur. Setiap "server" adalah proses anak yang menjalankan jalur start yang sama
// dengan produksi: bootstrap (PostgreSQL bila ada), pemulihan room sebelum listen, lalu listen.
// Dua mode:
// - lokal (tanpa PostgreSQL): state dan snapshot di JAKLUDO_DATA_DIR sementara.
// - PostgreSQL: hanya jalan bila JAKLUDO_TEST_DATABASE_URL diisi, yaitu lewat `npm run test:pg`.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Client: PgClient } = require('pg');
const { io: ioClient } = require('socket.io-client');

const SERVER_ROOT = path.join(__dirname, '..', '..');
const PG_URL = process.env.JAKLUDO_TEST_DATABASE_URL || '';
const TEST_TIMEOUT_MS = 120000;
// Lama server dibiarkan mati. Jika waktu ini ikut dihitung, jam pemain yang sedang jalan berkurang sekitar 2 detik.
const DEAD_MS = 2000;
// Toleransi selisih jam pemain yang sedang jalan. Sumbernya: jeda antara pembacaan terakhir sebelum server berhenti
// dan shutdown menulis snapshot, serta jeda dari pulih sampai klien membaca state lewat join (jam yang sedang jalan
// berjalan dari waktu pulih). Beberapa ratus ms wajar; 500 ms cukup longgar untuk jitter mesin tes dan tetap jauh
// di bawah DEAD_MS.
const CLOCK_TOLERANCE_MS = 500;

// Proses anak: bootstrap dulu (sama seperti index.js saat start), lalu index memulihkan room, lalu listen.
// Setiap match:finished dicatat ke stdout agar tes bisa menghitung jumlahnya lintas proses.
const CHILD_SCRIPT = `
  const path = require('path');
  const root = process.env.JAKLUDO_TEST_SERVER_ROOT;
  const bootstrap = require(path.join(root, 'bootstrap/state'));
  const events = require(path.join(root, 'core/events'));
  const emitOriginal = events.emit;
  events.emit = function (name, payload) {
    if (name === 'match:finished') {
      console.log('MATCH_FINISHED ' + JSON.stringify({ roomCode: payload.roomCode, reason: payload.reason }));
    }
    return emitOriginal.call(this, name, payload);
  };
  bootstrap.init().then(() => {
    const { server } = require(path.join(root, 'index'));
    server.listen(0, '127.0.0.1', () => console.log('LISTENING ' + server.address().port));
  }).catch(err => {
    console.error(err);
    process.exit(1);
  });
`;

function startServer(dataDir, extraEnv = {}) {
  const env = Object.fromEntries(
    ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP']
      .filter(key => process.env[key] !== undefined)
      .map(key => [key, process.env[key]])
  );
  Object.assign(env, {
    NODE_ENV: 'test',
    JAKLUDO_DATA_DIR: dataDir,
    JAKLUDO_TEST_SERVER_ROOT: SERVER_ROOT,
    ...extraEnv
  });

  const child = spawn(process.execPath, ['-e', CHILD_SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const exited = new Promise(resolve => child.once('exit', resolve));
  const isRunning = () => child.exitCode === null && child.signalCode === null;

  const server = {
    url: null,
    output: () => output,
    isRunning,
    // SIGTERM memicu jalur shutdown produksi: snapshot ditulis ulang dengan jam terkini sebelum proses berhenti
    stop: () => {
      if (isRunning()) child.kill('SIGTERM');
      return exited;
    },
    // SIGKILL: mati mendadak, hanya snapshot yang sudah tertulis yang tersisa
    kill: () => {
      if (isRunning()) child.kill('SIGKILL');
      return exited;
    }
  };

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server anak belum siap: ${output}`)), 30000);
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/LISTENING (\d+)/);
      if (match && !server.url) {
        clearTimeout(timer);
        server.url = `http://127.0.0.1:${match[1]}`;
        resolve(server);
      }
    });
    child.stderr.on('data', chunk => {
      output += chunk;
    });
    child.on('exit', code => {
      clearTimeout(timer);
      if (!server.url) reject(new Error(`server anak keluar sebelum siap (kode ${code}): ${output}`));
    });
  });
}

function connect(url) {
  const client = ioClient(url, { forceNew: true, transports: ['websocket'] });
  return new Promise(resolve => client.on('connect', () => resolve(client)));
}

function emitAck(client, event, payload) {
  return new Promise(resolve => client.emit(event, payload, res => resolve(res)));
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
      setTimeout(tick, 50);
    };
    tick();
  });
}

let userCounter = 0;
async function registerUser(url, prefix) {
  userCounter += 1;
  const username = `${prefix}${userCounter}${Date.now().toString(36).slice(-4)}`.slice(0, 20);
  const res = await fetch(`${url}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      email: `${username}@playgo.test`,
      password: 'Password#123',
      name: `RestartPlayer ${userCounter}`
    })
  });
  const body = await res.json();
  assert.equal(res.status, 200, `registrasi gagal: ${JSON.stringify(body)}`);
  return body;
}

// Berapa kali match:finished dicatat proses anak untuk room tertentu
function finishedCount(server, roomCode) {
  return server
    .output()
    .split('\n')
    .filter(line => line.startsWith('MATCH_FINISHED '))
    .map(line => JSON.parse(line.slice('MATCH_FINISHED '.length)))
    .filter(p => p.roomCode === roomCode).length;
}

function summarize(match) {
  return {
    fen: match.currentFen,
    turn: match.currentTurn,
    moveCount: match.moves.length,
    white: match.whiteRemainingTimeMs,
    black: match.blackRemainingTimeMs,
    status: match.status
  };
}

// Host (putih) dan tamu (hitam) main di room privat sampai tiga langkah: e4, e5, Nf3. Giliran hitam, jamnya jalan.
async function playOpening(url, track) {
  const host = await registerUser(url, 'crsth');
  const guest = await registerUser(url, 'crstg');
  const hostC = track(await connect(url));
  const guestC = track(await connect(url));

  const created = await emitAck(hostC, 'chess:room:create', { token: host.token, timeControl: '5+0', preferredSide: 'w' });
  assert.equal(created.ok, true, created.error);
  const roomCode = created.roomCode;
  const joined = await emitAck(guestC, 'chess:room:join', { code: roomCode, token: guest.token });
  assert.equal(joined.ok, true, joined.error);
  await emitAck(hostC, 'chess:player:ready', { code: roomCode, token: host.token, ready: true });
  const started = await emitAck(guestC, 'chess:player:ready', { code: roomCode, token: guest.token, ready: true });
  assert.equal(started.ok, true, started.error);

  const steps = [
    [hostC, host, 'e2', 'e4'],
    [guestC, guest, 'e7', 'e5'],
    [hostC, host, 'g1', 'f3']
  ];
  for (const [c, user, from, to] of steps) {
    const res = await emitAck(c, 'chess:move', { code: roomCode, token: user.token, from, to });
    assert.equal(res.ok, true, res.error);
  }
  return { host, guest, hostC, guestC, roomCode };
}

// Baca state room lewat jalur join. Untuk pemain yang sudah ada di room, join hanya menyambungkan ulang dan
// mengembalikan state terkini (tidak mengubah pertandingan).
async function readState(client, user, roomCode) {
  const res = await emitAck(client, 'chess:room:join', { code: roomCode, token: user.token });
  assert.equal(res.ok, true, res.error);
  return res.room;
}

// Skenario utama: pertandingan manusia vs manusia dipulihkan setelah server berhenti, lalu dilanjutkan sampai menyerah
async function runHumanRestart({ dataDir, pgUrl }) {
  const extra = pgUrl ? { DATABASE_URL: pgUrl } : {};
  const clients = [];
  const track = c => {
    clients.push(c);
    return c;
  };
  const first = await startServer(dataDir, extra);
  let second = null;
  try {
    const { host, guest, hostC, guestC, roomCode } = await playOpening(first.url, track);

    // Jam dibaca dua kali sebelum server berhenti: jam hitam yang sedang berjalan harus berkurang di antaranya
    await delay(400);
    const stopState = summarize((await readState(hostC, host, roomCode)).match);
    assert.equal(stopState.turn, 'b');
    assert.equal(stopState.moveCount, 3);
    clients.splice(0).forEach(c => c.close());

    // Server berhenti (deploy atau listrik padam). Snapshot ditulis ulang saat shutdown, lalu tidak ada yang tersambung.
    await first.stop();
    if (pgUrl) {
      const db = new PgClient({ connectionString: pgUrl });
      await db.connect();
      try {
        const row = await db.query('SELECT game FROM rooms WHERE code = $1', [roomCode]);
        assert.equal(row.rows[0]?.game, 'chess', 'snapshot tersimpan di PostgreSQL dengan game chess');
      } finally {
        await db.end();
      }
    }
    await delay(DEAD_MS);

    second = await startServer(dataDir, extra);
    const hostBack = track(await connect(second.url));
    const guestBack = track(await connect(second.url));

    const hostJoin = await emitAck(hostBack, 'chess:room:join', { code: roomCode, token: host.token });
    assert.equal(hostJoin.ok, true, hostJoin.error);
    assert.equal(hostJoin.reconnected, true, 'host kembali ke kursinya lewat jalur reconnect');
    const guestJoin = await emitAck(guestBack, 'chess:room:join', { code: roomCode, token: guest.token });
    assert.equal(guestJoin.ok, true, guestJoin.error);
    assert.equal(guestJoin.reconnected, true, 'tamu kembali ke kursinya lewat jalur reconnect');

    // Posisi, riwayat, dan giliran sama persis
    const resumed = summarize(guestJoin.room.match);
    assert.equal(resumed.fen, stopState.fen, 'FEN sama setelah restart');
    assert.equal(resumed.moveCount, stopState.moveCount, 'riwayat langkah sama setelah restart');
    assert.equal(resumed.turn, 'b', 'giliran tetap hitam');
    assert.equal(resumed.status, 'active');

    // Jam: putih (tidak jalan) tetap sama; hitam (jalan) hanya berkurang sebesar waktu berjalan sebelum server berhenti
    assert.equal(resumed.white, stopState.white, 'jam putih yang tidak jalan tidak berubah');
    const blackLoss = stopState.black - resumed.black;
    assert.ok(Math.abs(blackLoss) < CLOCK_TOLERANCE_MS, `jam hitam berubah ${blackLoss} ms, batas ${CLOCK_TOLERANCE_MS} ms`);
    assert.ok(blackLoss < DEAD_MS - CLOCK_TOLERANCE_MS, 'waktu server mati tidak dihitung ke jam');

    // Lanjut sampai selesai: hitam menyerah. Hadiah dan match:finished tepat sekali.
    const completed = [];
    guestBack.on('MatchCompleted', payload => {
      if (payload.roomCode === roomCode) completed.push(payload);
    });
    const resigned = await emitAck(guestBack, 'chess:resign', { code: roomCode, token: guest.token });
    assert.equal(resigned.ok, true, resigned.error);
    assert.equal(resigned.result, '1-0');
    await waitFor(() => completed.length >= 1, 5000, 'MatchCompleted diterima setelah pulih');
    await waitFor(() => finishedCount(second, roomCode) >= 1, 5000, 'match:finished tercatat setelah pulih');
    await delay(300);
    assert.equal(completed.length, 1, 'MatchCompleted tepat sekali');
    assert.equal(finishedCount(second, roomCode), 1, 'match:finished tepat sekali');
    assert.equal(finishedCount(first, roomCode), 0, 'server pertama tidak menyelesaikan pertandingan');

    return { roomCode, stopState, resumed, blackLoss };
  } finally {
    clients.forEach(c => c.close());
    if (second) await second.stop();
    if (first.isRunning()) await first.stop();
  }
}

// Restart saat giliran bot: bot (putih) belum melangkah ketika server berhenti. Setelah pulih, bot harus melangkah.
async function runBotTurnRestart({ dataDir, pgUrl }) {
  const extra = pgUrl ? { DATABASE_URL: pgUrl } : {};
  const clients = [];
  const track = c => {
    clients.push(c);
    return c;
  };
  const first = await startServer(dataDir, extra);
  let second = null;
  try {
    const user = await registerUser(first.url, 'crbot');
    const c = track(await connect(first.url));
    // Bot putih melangkah dulu. Langkahnya dijadwalkan (ratusan ms), jadi server berhenti sebelum bot bergerak.
    const res = await emitAck(c, 'chess:bot:play', { token: user.token, timeControl: '5+0', preferredSide: 'b', difficulty: 'easy' });
    assert.equal(res.ok, true, res.error);
    const roomCode = res.roomCode;
    clients.splice(0).forEach(x => x.close());
    await first.stop();

    second = await startServer(dataDir, extra);
    const back = track(await connect(second.url));
    const join = await emitAck(back, 'chess:room:join', { code: roomCode, token: user.token });
    assert.equal(join.ok, true, join.error);
    assert.equal(join.reconnected, true);
    assert.equal(join.room.match.moves.length, 0, 'bot belum melangkah sebelum restart');
    assert.equal(join.room.match.turn, 'w', 'giliran bot (putih)');

    // Tanpa aksi pemain, bot harus melangkah sendiri setelah pulih
    let latest = join.room;
    const deadline = Date.now() + 12000;
    while (latest.match.moves.length === 0 && Date.now() < deadline) {
      await delay(200);
      latest = await readState(back, user, roomCode);
    }
    assert.ok(latest.match.moves.length >= 1, 'bot melangkah sendiri setelah pulih');
    assert.equal(latest.match.moves[0].color, 'w', 'langkah pertama dibuat bot (putih)');
    assert.equal(latest.match.turn, 'b', 'giliran kembali ke pemain');
    return { roomCode, moves: latest.match.moves.length };
  } finally {
    clients.forEach(c => c.close());
    if (second) await second.stop();
    if (first.isRunning()) await first.stop();
  }
}

// Mati mendadak (SIGKILL): pulih memakai snapshot langkah terakhir. Waktu sejak langkah terakhir tidak tersimpan,
// jadi jam hitam kembali ke nilai saat langkah putih terakhir, bukan nilai saat server mati.
async function runSigkillRestart({ dataDir }) {
  const clients = [];
  const track = c => {
    clients.push(c);
    return c;
  };
  const first = await startServer(dataDir);
  let second = null;
  try {
    const { host, guest, hostC, roomCode } = await playOpening(first.url, track);

    // Dibaca tepat setelah langkah terakhir (nilai ini = snapshot), lalu dibiarkan berjalan sebelum mati mendadak
    const atMove = summarize((await readState(hostC, host, roomCode)).match);
    await delay(1000);
    const atKill = summarize((await readState(hostC, host, roomCode)).match);
    clients.splice(0).forEach(c => c.close());

    await first.kill();
    await delay(DEAD_MS);

    second = await startServer(dataDir);
    const hostBack = track(await connect(second.url));
    const restored = summarize((await readState(hostBack, host, roomCode)).match);
    assert.equal(restored.fen, atMove.fen, 'FEN dari snapshot langkah terakhir');
    assert.equal(restored.moveCount, 3);
    assert.equal(restored.turn, 'b');
    assert.ok(Math.abs(restored.black - atMove.black) < CLOCK_TOLERANCE_MS, 'jam hitam kembali ke nilai snapshot terakhir');
    assert.ok(restored.black - atKill.black > 800, 'waktu sejak langkah terakhir hilang saat mati mendadak');
    return { roomCode, atMove, atKill, restored };
  } finally {
    clients.forEach(c => c.close());
    if (second) await second.stop();
  }
}

function withTempDir(prefix, fn) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return fn(dataDir).finally(() => fs.rmSync(dataDir, { recursive: true, force: true }));
}

test('restart server lokal: pertandingan manusia vs manusia lanjut dari FEN, riwayat, dan jam yang sama, lalu selesai sekali', { timeout: TEST_TIMEOUT_MS }, async () => {
  const result = await withTempDir('jakludo-chess-restart-', dataDir => runHumanRestart({ dataDir, pgUrl: '' }));
  assert.ok(result.roomCode);
});

test('restart server lokal saat giliran bot: bot melangkah sendiri setelah pulih', { timeout: TEST_TIMEOUT_MS }, async () => {
  const result = await withTempDir('jakludo-chess-restart-bot-', dataDir => runBotTurnRestart({ dataDir, pgUrl: '' }));
  assert.ok(result.moves >= 1);
});

test('mati mendadak (SIGKILL) lokal: pulih memakai snapshot langkah terakhir', { timeout: TEST_TIMEOUT_MS }, async () => {
  const result = await withTempDir('jakludo-chess-restart-kill-', dataDir => runSigkillRestart({ dataDir }));
  assert.ok(result.roomCode);
});

// Database sendiri di container yang sama, agar room dari tes PostgreSQL lain tidak ikut dipulihkan saat start
async function withIsolatedDatabase(fn) {
  const name = `jakludo_test_chess_restart_${crypto.randomBytes(4).toString('hex')}`;
  const admin = new PgClient({ connectionString: PG_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const isolatedUrl = new URL(PG_URL);
  isolatedUrl.pathname = `/${name}`;
  try {
    return await fn(isolatedUrl.toString());
  } finally {
    const cleanup = new PgClient({ connectionString: PG_URL });
    await cleanup.connect();
    await cleanup.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await cleanup.end();
  }
}

test('restart server dengan PostgreSQL: pertandingan manusia vs manusia pulih dari tabel rooms dengan game chess', {
  timeout: TEST_TIMEOUT_MS,
  skip: PG_URL ? false : 'JAKLUDO_TEST_DATABASE_URL belum diset (jalankan: npm run test:pg)'
}, async () => {
  const result = await withTempDir('jakludo-chess-restart-pg-', dataDir =>
    withIsolatedDatabase(pgUrl => runHumanRestart({ dataDir, pgUrl }))
  );
  assert.ok(result.roomCode);
});

// Baca satu rekaman match dari PostgreSQL lewat room_code atau id. Dipakai tes pembersihan rekaman yang tertinggal active.
async function readMatchRow(pgUrl, { roomCode = null, id = null }) {
  const db = new PgClient({ connectionString: pgUrl });
  await db.connect();
  try {
    const res = roomCode
      ? await db.query(
        `SELECT id, status, termination_reason, result, white_rating_change, black_rating_change
         FROM chess_matches WHERE room_code = $1`,
        [roomCode]
      )
      : await db.query(
        `SELECT id, status, termination_reason, result, white_rating_change, black_rating_change
         FROM chess_matches WHERE id = $1`,
        [id]
      );
    return res.rows[0] || null;
  } finally {
    await db.end();
  }
}

async function countRatingHistories(pgUrl, matchId) {
  const db = new PgClient({ connectionString: pgUrl });
  await db.connect();
  try {
    const res = await db.query('SELECT COUNT(*)::int AS n FROM chess_rating_histories WHERE match_id = $1', [matchId]);
    return res.rows[0].n;
  } finally {
    await db.end();
  }
}

// Tunggu sampai rekaman match di database memenuhi kondisi (penutupan dilakukan di latar, jadi tidak langsung terlihat)
async function waitForMatchRow(pgUrl, query, predicate, label) {
  const deadline = Date.now() + 5000;
  let row = null;
  while (Date.now() < deadline) {
    row = await readMatchRow(pgUrl, query);
    if (row && predicate(row)) return row;
    await delay(100);
  }
  throw new Error(`timeout: ${label} (status terakhir: ${row ? row.status : 'tidak ada'})`);
}

test('restart server dengan PostgreSQL: snapshot yang lewat batas umur ditutup dan rekamannya dibatalkan tanpa Elo', {
  timeout: TEST_TIMEOUT_MS,
  skip: PG_URL ? false : 'JAKLUDO_TEST_DATABASE_URL belum diset (jalankan: npm run test:pg)'
}, async () => {
  await withTempDir('jakludo-chess-restart-expire-', dataDir =>
    withIsolatedDatabase(async pgUrl => {
      const clients = [];
      const track = c => {
        clients.push(c);
        return c;
      };
      const first = await startServer(dataDir, { DATABASE_URL: pgUrl });
      let second = null;
      try {
        const { roomCode } = await playOpening(first.url, track);
        clients.splice(0).forEach(c => c.close());
        await first.stop();
        await delay(DEAD_MS);

        // Batas umur 1 detik: snapshot yang sudah mati selama DEAD_MS ditutup saat start, tidak dipulihkan
        second = await startServer(dataDir, { DATABASE_URL: pgUrl, ROOM_RESTORE_MAX_AGE_MS: '1000' });
        const row = await waitForMatchRow(pgUrl, { roomCode }, r => r.status === 'cancelled', 'rekaman match ditutup');

        assert.equal(row.termination_reason, 'server_restart_expired');
        assert.ok(!['1-0', '0-1', '1/2-1/2'].includes(row.result), 'tidak ada hasil menang atau remis');
        assert.equal(row.white_rating_change, 0, 'tidak ada perubahan Elo putih');
        assert.equal(row.black_rating_change, 0, 'tidak ada perubahan Elo hitam');
        assert.equal(await countRatingHistories(pgUrl, row.id), 0, 'tidak ada riwayat Elo');
        assert.equal(first.output().includes('MATCH_FINISHED'), false);
        assert.equal(second.output().includes('MATCH_FINISHED'), false, 'pertandingan tidak diselesaikan');

        const db = new PgClient({ connectionString: pgUrl });
        await db.connect();
        try {
          const snap = await db.query('SELECT code FROM rooms WHERE code = $1', [roomCode]);
          assert.equal(snap.rowCount, 0, 'snapshot yang ditutup sudah dihapus');
        } finally {
          await db.end();
        }
      } finally {
        clients.forEach(c => c.close());
        if (second) await second.stop();
        if (first.isRunning()) await first.stop();
      }
    })
  );
});

test('restart server dengan PostgreSQL: match aktif tanpa room dibersihkan saat start, match yang masih baru tidak', {
  timeout: TEST_TIMEOUT_MS,
  skip: PG_URL ? false : 'JAKLUDO_TEST_DATABASE_URL belum diset (jalankan: npm run test:pg)'
}, async () => {
  await withTempDir('jakludo-chess-sweep-pg-', dataDir =>
    withIsolatedDatabase(async pgUrl => {
      const initialFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
      // Server pertama hanya menjalankan migrasi pada database kosong, lalu berhenti
      const bootstrapServer = await startServer(dataDir, { DATABASE_URL: pgUrl });
      await bootstrapServer.stop();
      const now = Date.now();
      const stale = { id: `stale-${crypto.randomBytes(4).toString('hex')}`, room: 'SWPST', updatedAt: now - 2 * 60 * 60 * 1000, status: 'active' };
      const fresh = { id: `fresh-${crypto.randomBytes(4).toString('hex')}`, room: 'SWPFR', updatedAt: now, status: 'active' };
      const staleWaiting = { id: `waiting-${crypto.randomBytes(4).toString('hex')}`, room: 'SWPWT', updatedAt: now - 2 * 60 * 60 * 1000, status: 'waiting' };
      const db = new PgClient({ connectionString: pgUrl });
      await db.connect();
      try {
        for (const m of [stale, fresh, staleWaiting]) {
          await db.query(
            `INSERT INTO chess_matches (id, room_code, match_type, time_control, initial_fen, current_fen, current_turn,
               white_remaining_time_ms, black_remaining_time_ms, increment_seconds, move_version, status,
               started_at, created_at, updated_at)
             VALUES ($1, $2, 'private', '5+0', $3, $3, 'w', 300000, 300000, 0, 0, $5, $4, $4, $4)`,
            [m.id, m.room, initialFen, m.updatedAt, m.status]
          );
        }
      } finally {
        await db.end();
      }

      // Tidak ada snapshot dan tidak ada room: sweep saat start harus menutup rekaman yang lewat batas umur saja
      const server = await startServer(dataDir, { DATABASE_URL: pgUrl });
      try {
        const row = await waitForMatchRow(pgUrl, { id: stale.id }, r => r.status === 'cancelled', 'rekaman lama ditutup');
        assert.equal(row.termination_reason, 'server_restart_expired');
        assert.equal(row.white_rating_change, 0);
        assert.equal(row.black_rating_change, 0);
        const still = await readMatchRow(pgUrl, { id: fresh.id });
        assert.equal(still.status, 'active', 'rekaman yang masih baru tidak ikut ditutup');
        const waitingRow = await waitForMatchRow(pgUrl, { id: staleWaiting.id }, r => r.status === 'cancelled', 'rekaman waiting lama ditutup');
        assert.equal(waitingRow.termination_reason, 'waiting_expired');
        assert.equal(waitingRow.white_rating_change, 0);
      } finally {
        await server.stop();
      }
    })
  );
});
