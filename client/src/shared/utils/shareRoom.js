// Link room lintas game (?game=...&room=...) serta aksi salin atau bagikan. Satu tempat untuk format link dan
// teks undangan, dipakai panel undangan dan tombol bagikan di tiap lobby.

// Nilai ?game= di link room (sama dengan yang dibaca hook tiap game saat membuka link).
const LINK_GAME_TEXT = {
  ludo: { gameTitle: 'JakLudo', inviteText: 'Ayo main JakLudo bareng aku di PlayGo!' },
  quiz: { gameTitle: 'Monster Quiz Battle', inviteText: 'Ayo tanding Monster Quiz Battle bareng aku di PlayGo!' },
  chess: { gameTitle: 'Chess Master', inviteText: 'Ayo duel Catur (Chess Master) bareng aku di PlayGo!' },
  snakes: { gameTitle: 'Ular Tangga', inviteText: 'Ayo main Ular Tangga bareng aku di PlayGo!' },
  echo: { gameTitle: 'Balap Mobil Echo', inviteText: 'Ayo balapan Mobil Echo bareng aku di PlayGo!' }
};

export function normalizeLinkGame(game) {
  const g = String(game || '').toLowerCase();
  if (g === 'monster-quiz') return 'quiz';
  if (g === 'chess-master') return 'chess';
  if (g === 'snakes-and-ladders' || g === 'ular-tangga') return 'snakes';
  return LINK_GAME_TEXT[g] ? g : 'ludo';
}

export function buildRoomShareData({ game, roomCode }) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const cleanCode = String(roomCode || '').trim().toUpperCase();
  const linkGame = normalizeLinkGame(game);
  const { gameTitle, inviteText } = LINK_GAME_TEXT[linkGame];

  const url = `${origin}${pathname}?game=${linkGame}&room=${cleanCode}`;
  return {
    url,
    title: `PlayGo · ${gameTitle}`,
    text: `${inviteText} Masuk room: ${cleanCode}\n${url}`
  };
}

// Bagikan link room: menu Bagikan bawaan HP bila tersedia, lalu salin ke clipboard.
export async function copyOrShareRoom({ game, roomCode }) {
  const { url, title, text } = buildRoomShareData({ game, roomCode });

  // Di perangkat seluler (Android / iOS), prioritaskan menu Bagikan (Web Share API)
  if (
    typeof navigator !== 'undefined' &&
    navigator.share &&
    /android|iphone|ipad|ipod/i.test(navigator.userAgent)
  ) {
    try {
      await navigator.share({ title, text, url });
      return { status: 'shared', url };
    } catch (err) {
      if (err?.name === 'AbortError') return { status: 'cancelled', url };
    }
  }

  // Fallback ke Clipboard API
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      return { status: 'copied', url };
    } catch {}
  }

  // Fallback textarea jika clipboard API diblokir
  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = url;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      if (ok) return { status: 'copied', url };
    } catch {}
  }

  return { status: 'failed', url };
}
