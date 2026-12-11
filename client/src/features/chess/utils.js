// Helper murni Chess Master: tidak menyentuh React, state, atau socket.

export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const REACTIONS = ['🎲', '🔥', '👏', '😂', '😭', '👑'];
export const CHESS_QUICK_CHATS = ['Good Game! 👏', 'Langkah bagus! 🔥', 'Skak! 👑', 'Ampun master! 😂', 'Ayo cepat jalan! ⚡'];

export function formatChessClock(ms) {
  const safe = Math.max(0, Math.floor(Number(ms) || 0));
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safe % 1000) / 100);

  if (totalSeconds < 10 && safe > 0) {
    return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s}d`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m}m ${rem}d` : `${m}m`;
}

export function formatResultReason(reason) {
  switch (reason) {
    case 'checkmate':
      return 'Skakmat (Checkmate)';
    case 'timeout':
      return 'Waktu Habis (Timeout)';
    case 'resigned':
      return 'Menyerah (Resignation)';
    case 'stalemate':
      return 'Pat (Stalemate)';
    case 'threefold_repetition':
      return 'Pengulangan 3 Kali (Threefold Repetition)';
    case 'insufficient_material':
      return 'Bidak Tidak Cukup (Insufficient Material)';
    case 'fifty_move_rule':
      return 'Aturan 50 Langkah (50-Move Rule)';
    case 'draw_agreement':
      return 'Kesepakatan Remis (Draw Agreement)';
    case 'abandoned':
      return 'Lawan Terputus (Forfeit)';
    case 'draw':
      return 'Remis (Draw)';
    default:
      return reason || 'Selesai';
  }
}

export function groupMovePairs(moves = []) {
  const pairs = [];
  for (let i = 0; i < moves.length; i += 2) {
    pairs.push({
      moveNumber: Math.floor(i / 2) + 1,
      white: moves[i] || null,
      black: moves[i + 1] || null
    });
  }
  return pairs;
}

export function computeMatchReviewStats(moves = []) {
  const stats = {
    totalPlies: moves.length,
    totalTurns: Math.ceil(moves.length / 2),
    whiteCaptures: 0,
    blackCaptures: 0,
    whiteChecks: 0,
    blackChecks: 0,
    promotions: 0
  };
  for (const m of moves) {
    const san = String(m.san || '');
    const isCap = Boolean(m.captured) || san.includes('x');
    const isChk = san.includes('+') || san.includes('#');
    const isPromo = Boolean(m.promotion) || san.includes('=');
    if (m.color === 'w') {
      if (isCap) stats.whiteCaptures += 1;
      if (isChk) stats.whiteChecks += 1;
    } else {
      if (isCap) stats.blackCaptures += 1;
      if (isChk) stats.blackChecks += 1;
    }
    if (isPromo) stats.promotions += 1;
  }
  return stats;
}