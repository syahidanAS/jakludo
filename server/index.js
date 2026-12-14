// Entry point server PlayGo: bootstrap yang menyusun core (Express, Socket.IO, SEO, env) dan state permainan (JakLudo & Monster Quiz).
//   server/core/              infrastruktur bersama: http/app.js, http/seo.js, realtime/io.js, config/env.js, events.js, lib/
//   server/bootstrap/routes.js     REST API (penyusun; route tiap modul didaftarkan modulnya sendiri)
//   server/bootstrap/socket.js event Socket.IO
//   server/modules/ludo/      JakLudo: state room, engine permainan, aturan, inventaris item (lewat index.js)
//   server/modules/shop/items/ definisi item toko (tambah item baru di sini)
//   server/bootstrap/state.js penyusun state: state lokal (dev/test) dan init PostgreSQL, dipanggil eksplisit di sini
const http = require('http');
const path = require('path');
const { loadDotEnv } = require('./core/config/env');
loadDotEnv();
const config = require('./core/config');
const bootstrap = require('./bootstrap/state');
const coreDb = require('./core/db');
// Muat state lokal (seed dan jakludo-state.json) sekali per proses. Init PostgreSQL menyusul di bawah.
bootstrap.initLocal();
const ludo = require('./modules/ludo');
const leaderboard = require('./modules/leaderboard');
const quizEngine = require('./modules/quiz/engine');
const chessEngine = require('./modules/chess/engine');
const snakesEngine = require('./modules/snakes/engine');
const adminSpectator = require('./modules/admin/spectator');
const emailQueue = require('./modules/email/queue');
const social = require('./modules/social/store');
const socialEmailBackfill = require('./modules/social/emailBackfill');
const { createApiRouter } = require('./bootstrap/routes');
const { registerSocketHandlers } = require('./bootstrap/socket');
const { createApp, attachErrorHandler, mountStaticRoutes } = require('./core/http/app');
const { registerSeoRoutes, registerSsrRoutes } = require('./core/http/seo');
const { createIo } = require('./core/realtime/io');
const metrics = require('./core/metrics');
const roomRestore = require('./core/rooms/restore');

// Klien dilayani dari origin yang sama (Vite dev memakai proxy). CORS hanya dibuka bila diminta.
const corsOrigin = config.server.corsOrigin;
const app = createApp({ corsOrigin });
const server = http.createServer(app);
const io = createIo(server, { corsOrigin });

ludo.init(io);
social.init(io);
// Pendengar match:finished untuk siaran leaderboard:update global (semua game)
leaderboard.init(io);
quizEngine.init(io);
chessEngine.init(io);
snakesEngine.init(io);
adminSpectator.init(io);
registerSocketHandlers(io);
// Jumlah room per game untuk pengukuran (core/metrics.js). Core tidak mengimpor game, jadi penyedianya didaftarkan di sini.
metrics.registerGauge('rooms.ludo', () => ludo.rooms.size);
metrics.registerGauge('rooms.quiz', () => quizEngine.quizRooms.size);
metrics.registerGauge('rooms.chess', () => chessEngine.chessRooms.size);
metrics.registerGauge('rooms.snakes', () => snakesEngine.snakesRooms.size);

app.get('/health', (_, res) => {
  const emailStats = emailQueue.getSummary();
  return res.json({
    ok: true,
    rooms: ludo.rooms.size,
    quizRooms: quizEngine.quizRooms.size,
    chessRooms: chessEngine.chessRooms.size,
    snakesRooms: snakesEngine.snakesRooms.size,
    emailQueue: { pending: emailStats.pending, failed: emailStats.failed },
    db: coreDb.getStatus().engine
  });
});
app.use('/api', createApiRouter());
attachErrorHandler(app);

// Folder build klien di root repository (dist/), dipakai untuk berkas statis dan SSR.
const dist = path.join(__dirname, '../dist');
registerSeoRoutes(app);
mountStaticRoutes(app, { dist });
registerSsrRoutes(app, { dist });

// ==========================================
// PROSES: simpan room saat berhenti, jangan mati karena satu error
// ==========================================

process.on('uncaughtException', err => {
  console.error('[uncaughtException]', err);
  ludo.flushRooms();
});
process.on('unhandledRejection', err => {
  console.error('[unhandledRejection]', err);
});
// Simpan snapshot semua room lalu tutup koneksi database. Room dipulihkan saat server start lagi.
function shutdown() {
  ludo.stopAllTimers();
  quizEngine.closeAllRoomsForShutdown();
  quizEngine.stopAllTimers();
  chessEngine.closeAllRoomsForShutdown();
  chessEngine.stopAllTimers();
  require('./modules/chess/botPool').shutdownBotPool();
  snakesEngine.closeAllRoomsForShutdown();
  snakesEngine.stopAllTimers();
  roomRestore.stopFailedSnapshotSweep();
  emailQueue.stopWorker();
  ludo.flushRooms();
  return coreDb.close();
}

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    await shutdown();
    process.exit(0);
  });
}

const PORT = config.server.port;
if (require.main === module) {
  bootstrap.init()
    .then(async () => {
      // Harus sebelum server.listen: semua game dipulihkan dan kode snapshot diklaim di registry sebelum room baru boleh dibuat
      roomRestore.restoreAllRooms();
      // Setelah room dipulihkan: match 'active' yang tidak punya room hidup ditutup, lalu dibersihkan tiap jam
      chessEngine.startStaleMatchSweep();
      roomRestore.startFailedSnapshotSweep();
      await socialEmailBackfill.backfillPendingFriendRequests({ triggeredBy: 'startup' }).catch(err => {
        console.error('[EMAIL BACKFILL]', err);
      });
      emailQueue.startWorker();
      server.listen(PORT, () => {
        metrics.markListening();
        metrics.start();
        console.log(`JakLudo server listening on ${server.address().port}`);
      });
    })
    .catch(err => {
      console.error('[FATAL] Gagal menginisialisasi database:', err);
      process.exit(1);
    });
} else {
  roomRestore.restoreAllRooms();
  chessEngine.startStaleMatchSweep();
  roomRestore.startFailedSnapshotSweep();
  emailQueue.startWorker();
}

module.exports = { server, io, rooms: ludo.rooms, shutdown };
