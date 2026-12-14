// Event socket admin: pantau live room (admin:watch:*) dan stream feedback (admin:feedback:*).
// Dipasang oleh bootstrap/socket.js.
const usersApi = () => require('../users');
const authApi = () => require('../auth');
const adminSpectator = require('./spectator');
const feedbackStore = require('../feedback/store');
const { on } = require('../../core/realtime/handlers');
const { createLimiter } = require('../../core/lib/limiter');

// Mode pantau live senyap khusus admin (terisolasi dari room pemain)
const adminWatchLimiter = createLimiter({ windowMs: 10000, max: 30 });

function register(_io, socket) {
  on(socket, 'admin:watch:join', (payload, cb) => {
    if (!adminWatchLimiter(socket.id)) {
      if (typeof cb === 'function') cb({ ok: false, error: 'Terlalu banyak permintaan pantau room.' });
      return;
    }
    adminSpectator.handleWatchJoin(socket, payload, cb);
  });

  on(socket, 'admin:watch:leave', (_payload, cb) => {
    adminSpectator.handleWatchLeave(socket, cb);
  });

  // Subscribe realtime stream Rating & Saran/Kritik khusus Admin CMS
  on(socket, 'admin:feedback:subscribe', async (payload, cb) => {
    const token = String(payload?.token || socket.handshake?.auth?.token || '').trim();
    const user = token ? authApi().getUserByToken(token) : null;
    if (!user || !usersApi().isUserAdmin(user)) {
      if (typeof cb === 'function') cb({ ok: false, error: 'Akses ditolak: khusus admin.' });
      return;
    }
    socket.join(feedbackStore.ADMIN_FEEDBACK_ROOM);
    const summary = await feedbackStore.getSummary().catch(() => null);
    if (typeof cb === 'function') cb({ ok: true, summary });
  });

  on(socket, 'admin:feedback:unsubscribe', (_payload, cb) => {
    socket.leave(feedbackStore.ADMIN_FEEDBACK_ROOM);
    if (typeof cb === 'function') cb({ ok: true });
  });
}

module.exports = { register };
