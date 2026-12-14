// Event socket sosial (social:*): identifikasi sesi dan logout. Pelepasan saat disconnect ada di bootstrap/socket.js.
const { on } = require('../../core/realtime/handlers');
const social = require('./store');

function register(_io, socket) {
  // Identifikasi sesi user pada koneksi Socket.IO untuk fitur teman, chat grup, & undangan room
  on(socket, 'social:identify', ({ token }, cb) => {
    const user = social.identifySocket(socket, token);
    if (typeof cb === 'function') cb({ ok: Boolean(user) });
  });

  on(socket, 'social:logout', () => {
    social.detachSocket(socket);
  });
}

module.exports = { register };
