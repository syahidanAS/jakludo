import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { StockfishAnalyser, createWorkerTransport } from './engine.js';
import { buildReview } from './classify.js';
import { storage } from '../../../shared/utils/storage';

const CACHE_VERSION = 1;
// HP lebih lambat menganalisis, jadi kedalaman diturunkan sedikit agar review tidak terlalu lama
const isLowPowerDevice = () =>
  typeof navigator !== 'undefined' &&
  ((navigator.hardwareConcurrency || 8) <= 4 || /Android|iPhone|iPad|Mobi/i.test(navigator.userAgent || ''));
const SEARCH = isLowPowerDevice() ? { depth: 12, movetime: 900 } : { depth: 14, movetime: 1500 };

const cacheKey = (matchId, plies) => `chess_review_v${CACHE_VERSION}_${matchId}_${plies}`;

// Simpan hanya yang dipakai klasifikasi (2 langkah pertama tiap variasi cukup) agar localStorage tetap kecil
function compact(analysis) {
  if (!analysis) return null;
  return { depth: analysis.depth, lines: analysis.lines.map(l => ({ cp: l.cp, mate: l.mate, pv: l.pv.slice(0, 2) })) };
}

function readCache(matchId, plies) {
  if (!matchId) return null;
  try {
    const parsed = JSON.parse(storage.get(cacheKey(matchId, plies)) || 'null');
    return Array.isArray(parsed) && parsed.length === plies + 1 ? parsed : null;
  } catch (_) {
    return null;
  }
}

// Analisis seluruh posisi permainan dengan Stockfish secara bertahap (hasil tampil sambil berjalan).
// Hasil akhir disimpan per pertandingan, jadi membuka review yang sama lagi tidak perlu menganalisis ulang.
export default function useGameReview({ matchId, startFen, moves: incomingMoves, attempt = 0 }) {
  // Objek match ikut terkirim ulang pada setiap update room (chat, rematch), jadi analisis hanya dimulai ulang
  // bila isi langkahnya benar-benar berubah
  const movesKey = `${startFen}|${incomingMoves.length}|${incomingMoves[incomingMoves.length - 1]?.fenAfter || ''}`;
  const moves = useMemo(() => incomingMoves, [movesKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const plies = moves.length;
  const positions = useMemo(() => [startFen, ...moves.map(m => m.fenAfter)], [startFen, moves]);
  const [analyses, setAnalyses] = useState(() => readCache(matchId, plies) || new Array(plies + 1).fill(null));
  const [status, setStatus] = useState('idle'); // idle | loading | analyzing | done | error
  const [error, setError] = useState('');
  const runRef = useRef(0);

  useEffect(() => {
    const cached = readCache(matchId, plies);
    if (cached) {
      setAnalyses(cached);
      setStatus('done');
      return undefined;
    }
    const runId = ++runRef.current;
    const results = new Array(plies + 1).fill(null);
    setAnalyses(results.slice());
    setError('');
    setStatus('loading');

    let analyser;
    try {
      analyser = new StockfishAnalyser(createWorkerTransport());
    } catch (_) {
      setStatus('error');
      setError('Browser ini tidak mendukung engine analisis.');
      return undefined;
    }

    (async () => {
      try {
        await analyser.ready;
        if (runRef.current !== runId) return;
        setStatus('analyzing');
        for (let i = 0; i < positions.length; i++) {
          if (runRef.current !== runId) return;
          // Posisi akhir yang sudah skakmat/remis dinilai langsung oleh aturan, tanpa engine
          const over = new Chess(positions[i]).isGameOver();
          results[i] = over ? { depth: 0, lines: [] } : compact(await analyser.analyse(positions[i], SEARCH));
          if (runRef.current !== runId) return;
          setAnalyses(results.slice());
        }
        setStatus('done');
        if (matchId) storage.set(cacheKey(matchId, plies), JSON.stringify(results));
      } catch (err) {
        if (runRef.current !== runId) return;
        setStatus('error');
        setError(err?.message || 'Analisis gagal.');
      } finally {
        analyser.terminate();
      }
    })();

    return () => {
      runRef.current += 1;
      analyser.terminate();
    };
  }, [matchId, plies, positions, attempt]);

  const review = useMemo(() => buildReview({ startFen, moves, analyses }), [startFen, moves, analyses]);
  const analysedCount = analyses.filter(Boolean).length;

  return {
    review,
    status,
    error,
    analysedMoves: Math.max(0, analysedCount - 1),
    progress: positions.length ? analysedCount / positions.length : 1
  };
}
