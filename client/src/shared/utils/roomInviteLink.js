// Membaca link undangan room dari teks pesan chat. Server menulis link berbentuk
// `${baseUrl}/?game=<linkGame>&room=<kode>` (lihat server/modules/social/invites.js). Link ini hanya dipakai
// untuk mengambil kode dan jenis game: join tetap lewat kode, jadi domainnya tidak dicek.

// Nilai ?game= pada link -> gameType yang dipakai klien (sama dengan payload room:invite).
const LINK_GAME_TO_GAME_TYPE = {
  ludo: 'ludo',
  quiz: 'quiz',
  chess: 'chess',
  snakes: 'snakes',
  echo: 'echo_race'
};

// Sama dengan CODE_ALPHABET dan CODE_LENGTH di server/core/rooms/registry.js.
const ROOM_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{5}$/;

const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;

function parseSingleLink(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const gameType = LINK_GAME_TO_GAME_TYPE[url.searchParams.get('game')];
  if (!gameType) return null;

  const code = (url.searchParams.get('room') || '').toUpperCase();
  if (!ROOM_CODE_PATTERN.test(code)) return null;

  return { code, gameType };
}

// Mengembalikan { code, gameType } dari link undangan pertama yang valid di teks, atau null.
export function parseRoomInviteLink(text) {
  if (typeof text !== 'string' || !text) return null;
  for (const match of text.matchAll(URL_PATTERN)) {
    const invite = parseSingleLink(match[0]);
    if (invite) return invite;
  }
  return null;
}
