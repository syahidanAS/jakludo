// Klasifikasi langkah ala chess.com dari hasil analisis Stockfish per posisi.
// Penilaian memakai "peluang menang" (win%) supaya selisih 1 pion saat posisi seimbang dihukum lebih berat
// daripada saat posisi sudah menang/kalah jauh (rumus win% dan akurasi mengikuti lichess).
import { Chess } from 'chess.js';
import { lookupOpening } from './openingBook.js';

export const CLASSIFICATIONS = {
  brilliant: { label: 'Brilian', symbol: '!!', color: '#1baca6' },
  great: { label: 'Hebat', symbol: '!', color: '#5c8bb0' },
  best: { label: 'Terbaik', symbol: '★', color: '#81b64c' },
  excellent: { label: 'Sangat Bagus', symbol: '👍', color: '#96bc4b' },
  good: { label: 'Bagus', symbol: '✓', color: '#95b776' },
  book: { label: 'Teori', symbol: '📖', color: '#a88865' },
  inaccuracy: { label: 'Kurang Tepat', symbol: '?!', color: '#f0c15c', ink: '#3a2a00' },
  mistake: { label: 'Kesalahan', symbol: '?', color: '#e6912c' },
  miss: { label: 'Terlewat', symbol: '✕', color: '#ee6b55' },
  blunder: { label: 'Blunder', symbol: '??', color: '#ca3431' }
};

export const CLASSIFICATION_ORDER = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder'
];

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAME = { p: 'pion', n: 'kuda', b: 'gajah', r: 'benteng', q: 'menteri', k: 'raja' };
const MATE_CP = 10000;

// Batas kehilangan win% (poin persen) untuk tiap kategori
const LOSS_EXCELLENT = 2;
const LOSS_GOOD = 5;
const LOSS_INACCURACY = 10;
const LOSS_MISTAKE = 20;

export function winPercent(cp) {
  const clamped = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

// Skor engine (sudut pandang pihak yang jalan) -> centipawn sudut pandang putih. Mat = ±MATE_CP.
function lineToWhiteCp(line, turn) {
  if (!line) return null;
  let cp;
  if (line.mate !== null && line.mate !== undefined) cp = line.mate > 0 ? MATE_CP - line.mate : -MATE_CP - line.mate;
  else cp = line.cp ?? 0;
  return turn === 'w' ? cp : -cp;
}

// Evaluasi satu posisi: dari hasil engine, atau langsung dari aturan bila permainan sudah selesai
export function evaluatePosition(fen, analysis) {
  const chess = new Chess(fen);
  const turn = chess.turn();
  if (chess.isCheckmate()) return { whiteCp: turn === 'w' ? -MATE_CP : MATE_CP, mateIn: 0, lines: [], terminal: true };
  if (chess.isDraw() || chess.isStalemate()) return { whiteCp: 0, mateIn: null, lines: [], terminal: true };
  if (!analysis || !analysis.lines?.length) return null;
  const lines = analysis.lines.map(l => ({ ...l, whiteCp: lineToWhiteCp(l, turn) }));
  const top = analysis.lines[0];
  return {
    whiteCp: lines[0].whiteCp,
    // Mat dari sudut pandang putih: positif = putih memberi mat dalam N langkah
    mateIn: top.mate !== null && top.mate !== undefined ? (turn === 'w' ? top.mate : -top.mate) : null,
    lines,
    terminal: false
  };
}

export const whiteWin = whiteCp => (Math.abs(whiteCp) >= MATE_CP - 500 ? (whiteCp > 0 ? 100 : 0) : winPercent(whiteCp));
const povWin = (whiteCp, color) => (color === 'w' ? whiteWin(whiteCp) : 100 - whiteWin(whiteCp));

export function formatEval(whiteCp, mateIn) {
  if (whiteCp === null || whiteCp === undefined) return '';
  if (mateIn !== null && mateIn !== undefined) {
    if (mateIn === 0) return whiteCp > 0 ? '1-0' : '0-1';
    return `${mateIn > 0 ? '' : '-'}M${Math.abs(mateIn)}`;
  }
  const v = whiteCp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}

function uciToMove(fen, uci) {
  if (!uci) return null;
  try {
    const chess = new Chess(fen);
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
  } catch (_) {
    return null;
  }
}

// Bidak bernilai (kuda ke atas) yang bisa dimakan lawan dengan untung pada posisi `fen` (lawan yang jalan).
// Return daftar { piece, square, value } dengan value = kerugian bersih setelah dikurangi bidak yang baru dimakan.
function hangingPieces(fen, capturedValue = 0) {
  let chess;
  try {
    chess = new Chess(fen);
  } catch (_) {
    return [];
  }
  if (chess.isGameOver()) return [];
  const found = [];
  for (const m of chess.moves({ verbose: true })) {
    if (!m.captured || PIECE_VALUE[m.captured] < 3) continue;
    chess.move(m);
    const canRecapture = chess.moves({ verbose: true }).some(r => r.to === m.to);
    chess.undo();
    const net = canRecapture ? PIECE_VALUE[m.captured] - PIECE_VALUE[m.piece] : PIECE_VALUE[m.captured];
    const lost = net - capturedValue;
    if (lost >= 2) found.push({ piece: m.captured, square: m.to, value: lost });
  }
  return found;
}

function canBeRecaptured(fenAfter, square) {
  try {
    return new Chess(fenAfter).moves({ verbose: true }).some(m => m.to === square && m.captured);
  } catch (_) {
    return false;
  }
}

// Posisi yang sama tetapi giliran diberikan ke lawan (null move), untuk melihat ancaman yang sudah ada sebelum langkah
function passTurn(fen) {
  const parts = String(fen).split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  return parts.join(' ');
}

// Bidak yang dikorbankan oleh langkah: bidak yang baru jadi bisa dimakan karena langkah ini (termasuk bidak yang
// baru dipindah). Bidak yang memang sudah terancam sebelum langkah tidak dihitung sebagai pengorbanan.
function findSacrifice(move, fenBefore, fenAfter, capturedValue) {
  const after = hangingPieces(fenAfter, capturedValue);
  if (after.length === 0) return null;
  const before = new Chess(fenBefore).inCheck() ? [] : hangingPieces(passTurn(fenBefore));
  const wasHanging = new Set(before.map(h => h.square));
  const fresh = after.filter(h => h.square === move.to || !wasHanging.has(h.square));
  return fresh.sort((a, b) => b.value - a.value)[0] || null;
}

function describeLoss(ctx) {
  const { before, after, color, bestMove, hanging } = ctx;
  const mateForOpponent = after.mateIn !== null && (color === 'w' ? after.mateIn < 0 : after.mateIn > 0);
  if (mateForOpponent && after.mateIn !== 0) return `Lawan kini punya skakmat dalam ${Math.abs(after.mateIn)} langkah.`;
  const hadMate = before.mateIn !== null && (color === 'w' ? before.mateIn > 0 : before.mateIn < 0);
  if (hadMate && after.mateIn === null) return `Melewatkan skakmat dalam ${Math.abs(before.mateIn)} langkah.`;
  if (hanging) return `${capitalize(PIECE_NAME[hanging.piece])} di ${hanging.square} jadi bisa dimakan.`;
  if (bestMove?.captured && PIECE_VALUE[bestMove.captured] >= 3) {
    return `Melewatkan kesempatan memakan ${PIECE_NAME[bestMove.captured]} di ${bestMove.to}.`;
  }
  return `Evaluasi berubah dari ${formatEval(before.whiteCp, before.mateIn)} ke ${formatEval(after.whiteCp, after.mateIn)}.`;
}

const capitalize = s => s.charAt(0).toUpperCase() + s.slice(1);

// Klasifikasi satu langkah. positions[i] = FEN sebelum langkah, positions[i+1] = sesudahnya.
function classifyMove({ move, fenBefore, fenAfter, before, after, prevResult, prevBefore, inBook, opening }) {
  const color = move.color;
  const san = move.san;
  const bestUci = before.lines[0]?.pv?.[0] || null;
  const bestMove = bestUci ? uciToMove(fenBefore, bestUci) : null;
  const playedUci = `${move.from}${move.to}${move.promotion || ''}`;
  const wpBefore = povWin(before.whiteCp, color);
  const wpAfter = povWin(after.whiteCp, color);
  const isBest = bestUci === playedUci;
  const loss = isBest ? 0 : Math.max(0, wpBefore - wpAfter);
  const base = {
    ply: move.ply,
    color,
    san,
    loss,
    isBest,
    wpBefore,
    wpAfter,
    bestUci,
    bestSan: bestMove?.san || null,
    bestFrom: bestMove?.from || null,
    bestTo: bestMove?.to || null
  };

  if (inBook) {
    return { ...base, classification: 'book', comment: `${san} adalah langkah teori${opening ? ` (${opening})` : ''}.` };
  }

  if (after.terminal && after.mateIn === 0) {
    return { ...base, classification: 'best', comment: `${san} skakmat! Permainan selesai.` };
  }

  const beforeBoard = new Chess(fenBefore);
  const legalCount = beforeBoard.moves().length;
  const inCheck = beforeBoard.inCheck();
  const capturedValue = move.captured ? PIECE_VALUE[move.captured] : 0;

  if (isBest || loss < 0.3) {
    // Brilian: langkah terbaik yang mengorbankan bidak, saat posisi belum menang telak dan tetap baik sesudahnya,
    // atau pengorbanan yang langsung membuka jalan skakmat
    const matingSac = isBest && after.mateIn !== null && (color === 'w' ? after.mateIn > 0 : after.mateIn < 0);
    if (legalCount > 1 && ((wpBefore < 90 && wpAfter >= 50) || matingSac)) {
      const sac = isBest ? findSacrifice(move, fenBefore, fenAfter, capturedValue) : null;
      if (sac) {
        return {
          ...base,
          classification: 'brilliant',
          comment: `${san} langkah brilian! Mengorbankan ${PIECE_NAME[sac.piece]} di ${sac.square} demi ${matingSac ? 'skakmat' : 'keunggulan'}.`
        };
      }
    }
    // Hebat: satu-satunya langkah yang menjaga posisi (alternatif kedua jauh lebih buruk). Makan balik biasa,
    // memakan bidak yang dibiarkan tak terlindungi, dan langkah keluar dari skak tidak dihitung karena
    // langkah seperti itu memang jelas.
    const second = before.lines[1];
    const isRecapture = prevResult && move.captured && prevResult.to === move.to && prevResult.captured;
    const takesFreePiece = move.captured && PIECE_VALUE[move.captured] >= 3 && !canBeRecaptured(fenAfter, move.to);
    if (isBest && legalCount > 1 && second && !isRecapture && !takesFreePiece && !inCheck && wpAfter >= 30) {
      const gap = povWin(before.lines[0].whiteCp, color) - povWin(second.whiteCp, color);
      if (gap >= 20) {
        return { ...base, classification: 'great', comment: `${san} langkah hebat! Satu-satunya langkah yang menjaga posisi.` };
      }
    }
    const mateNote = after.mateIn !== null && (color === 'w' ? after.mateIn > 0 : after.mateIn < 0)
      ? ` Skakmat dalam ${Math.abs(after.mateIn)} langkah lagi.`
      : '';
    if (isBest) return { ...base, classification: 'best', comment: `${san} adalah langkah terbaik.${mateNote}` };
    return { ...base, classification: 'excellent', comment: `${san} sama bagusnya dengan langkah terbaik ${bestMove?.san || ''}.${mateNote}` };
  }

  if (loss <= LOSS_EXCELLENT) {
    return { ...base, classification: 'excellent', comment: `${san} langkah yang sangat bagus. Langkah terbaik: ${base.bestSan}.` };
  }
  if (loss <= LOSS_GOOD) {
    return { ...base, classification: 'good', comment: `${san} langkah yang cukup bagus. Langkah terbaik: ${base.bestSan}.` };
  }

  const hanging = hangingPieces(fenAfter, capturedValue).sort((a, b) => b.value - a.value)[0] || null;
  const reason = describeLoss({ before, after, color, bestMove, hanging });

  let classification = loss <= LOSS_INACCURACY ? 'inaccuracy' : loss <= LOSS_MISTAKE ? 'mistake' : 'blunder';
  // Terlewat: lawan baru saja salah langkah tapi kesempatan menghukumnya dilewatkan, tanpa memperburuk posisi
  // dibanding sebelum kesalahan lawan itu.
  if (
    classification !== 'inaccuracy' &&
    prevResult &&
    prevResult.loss >= LOSS_INACCURACY &&
    prevBefore &&
    wpAfter >= povWin(prevBefore.whiteCp, color) - 5
  ) {
    classification = 'miss';
  }
  const prefix = {
    inaccuracy: `${san} kurang tepat.`,
    mistake: `${san} adalah kesalahan.`,
    miss: `${san} melewatkan kesempatan menghukum kesalahan lawan.`,
    blunder: `${san} adalah blunder.`
  }[classification];
  return { ...base, classification, comment: `${prefix} ${reason} Langkah terbaik: ${base.bestSan}.` };
}

// Akurasi per langkah dari kehilangan win% (rumus lichess)
function moveAccuracy(loss) {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

// Akurasi permainan: rata-rata berbobot volatilitas posisi digabung rata-rata harmonik (seperti lichess),
// jadi satu blunder di posisi tajam menurunkan akurasi lebih dari banyak langkah kecil yang kurang tepat.
function gameAccuracy(results, whiteWins, color) {
  const own = results.filter(r => r && r.color === color);
  if (own.length === 0) return null;
  const windowSize = Math.max(2, Math.min(8, Math.floor(whiteWins.length / 10)));
  const weightAt = ply => {
    const end = Math.min(whiteWins.length, ply + 1);
    const start = Math.max(0, end - windowSize);
    const slice = whiteWins.slice(start, end);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const sd = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length);
    return Math.max(0.5, Math.min(12, sd));
  };
  let weighted = 0;
  let weights = 0;
  let harmonic = 0;
  for (const r of own) {
    const acc = moveAccuracy(r.loss);
    const w = weightAt(r.ply);
    weighted += acc * w;
    weights += w;
    harmonic += 1 / Math.max(acc, 1);
  }
  const weightedMean = weighted / weights;
  const harmonicMean = own.length / harmonic;
  return Math.round(((weightedMean + harmonicMean) / 2) * 10) / 10;
}

// Rangkuman review dari posisi & hasil engine. `analyses[i]` milik `positions[i]` (boleh belum lengkap:
// langkah yang posisinya belum dianalisis bernilai null sehingga review bisa tampil bertahap).
export function buildReview({ startFen, moves, analyses }) {
  const positions = [startFen, ...moves.map(m => m.fenAfter)];
  const evals = positions.map((fen, i) => evaluatePosition(fen, analyses[i]));
  const results = [];
  let inBook = true;
  let opening = null;
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const name = inBook ? lookupOpening(positions[i + 1]) : null;
    if (name === null) inBook = false;
    else if (name) opening = name;
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after) {
      results.push(null);
      continue;
    }
    results.push(
      classifyMove({
        move,
        fenBefore: positions[i],
        fenAfter: positions[i + 1],
        before,
        after,
        prevResult: i > 0 ? (results[i - 1] ? { ...results[i - 1], to: moves[i - 1].to, captured: moves[i - 1].captured } : null) : null,
        prevBefore: i > 0 ? evals[i - 1] : null,
        inBook,
        opening
      })
    );
  }

  const counts = { w: {}, b: {} };
  for (const key of CLASSIFICATION_ORDER) {
    counts.w[key] = 0;
    counts.b[key] = 0;
  }
  for (const r of results) if (r) counts[r.color][r.classification] += 1;

  const complete = evals.every(Boolean);
  const whiteWins = evals.map(e => (e ? whiteWin(e.whiteCp) : 50));
  return {
    complete,
    opening,
    evals,
    results,
    counts,
    accuracy: complete
      ? { w: gameAccuracy(results, whiteWins, 'w'), b: gameAccuracy(results, whiteWins, 'b') }
      : { w: null, b: null }
  };
}
