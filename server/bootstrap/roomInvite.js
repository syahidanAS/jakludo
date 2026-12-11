// Event undangan room lintas game: room:invite (satu teman), room:invite_friends (semua teman online),
// dan room:share_chat (link room ke grup atau chat pribadi). Logikanya ada di modules/social/invites.js;
// file ini hanya menghubungkan event socket ke service dan membatasi frekuensinya.
const invites = require('../modules/social/invites');
const { on } = require('../core/realtime/handlers');
const { resolvePublicUrl } = require('../core/http/routeHelpers');
const { createLimiter } = require('../core/lib/limiter');

const bulkLimiter = createLimiter({ windowMs: 3000, max: 25 });
const RATE_ERROR = { ok: false, error: 'Terlalu banyak permintaan. Coba lagi sebentar.' };

function reply(cb, payload) {
  if (typeof cb === 'function') cb(payload);
}

// Origin publik untuk link room, dibaca dari handshake dengan aturan yang sama seperti route HTTP.
function publicBaseUrl(socket) {
  const handshake = socket.handshake || {};
  const headers = handshake.headers || {};
  return resolvePublicUrl({
    get: name => headers[String(name).toLowerCase()],
    protocol: handshake.secure ? 'https' : 'http'
  });
}

function register(_io, socket) {
  on(socket, 'room:invite', (payload, cb) => {
    reply(cb, invites.inviteFriend(socket, payload.userId));
  });

  on(socket, 'room:invite_friends', (_payload, cb) => {
    if (!bulkLimiter(socket.id)) return reply(cb, RATE_ERROR);
    reply(cb, invites.inviteOnlineFriends(socket));
  });

  on(socket, 'room:share_chat', async (payload, cb) => {
    if (!bulkLimiter(socket.id)) return reply(cb, RATE_ERROR);
    try {
      reply(cb, await invites.shareRoomToChat(socket, payload.target, { baseUrl: publicBaseUrl(socket) }));
    } catch (err) {
      console.error('[room:share_chat]', err);
      reply(cb, { ok: false, error: 'Gagal mengirim link room.' });
    }
  });
}

module.exports = { register };
