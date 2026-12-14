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

const ORIGIN_RE = /^(https?):\/\/([a-z0-9.-]+(?::\d{1,5})?)\/?$/i;
const HOST_RE = /^[a-z0-9.-]+(?::\d{1,5})?$/i;

// Origin publik untuk link room. Urutan: PUBLIC_URL, header Origin dari browser (halaman yang sedang
// dibuka pemain), lalu X-Forwarded-Host/Host. Semua nilai dari header divalidasi hanya http/https dan
// host berformat domain/IP + port. Berbeda dengan resolvePublicUrl untuk redirect pembayaran yang
// ketat, link ini hanya teks chat yang dikirim pemain sendiri, jadi aman memakai origin browser.
function publicBaseUrl(socket) {
  const handshake = socket.handshake || {};
  const headers = handshake.headers || {};
  const fromEnv = resolvePublicUrl({ get: () => '', protocol: 'http' });
  if (fromEnv) return fromEnv;

  const origin = ORIGIN_RE.exec(String(headers.origin || '').trim());
  if (origin) return `${origin[1].toLowerCase()}://${origin[2]}`;

  const first = value => String(value || '').split(',')[0].trim();
  const host = first(headers['x-forwarded-host']) || first(headers.host);
  if (!HOST_RE.test(host)) return undefined;
  const proto = first(headers['x-forwarded-proto']).toLowerCase() === 'https' || handshake.secure ? 'https' : 'http';
  return `${proto}://${host}`;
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

module.exports = { register, publicBaseUrl };
