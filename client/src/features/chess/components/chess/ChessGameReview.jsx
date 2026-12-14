import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../../../shared/components/Icon';
import PlayerAvatar from '../../../../shared/components/PlayerAvatar';
import ChessBoard from './ChessBoard';
import useGameReview from '../../review/useGameReview';
import {
  CLASSIFICATIONS,
  CLASSIFICATION_ORDER,
  formatEval,
  whiteWin
} from '../../review/classify';
import { useBackHandler } from '../../../../backHandlers';
import { sound } from '../../../../shared/audio/sound';

const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Kategori yang ditandai titik di grafik evaluasi (momen penting)
const GRAPH_MARKERS = new Set(['brilliant', 'great', 'miss', 'mistake', 'blunder']);

function ClassBadge({ kind, size = 'md' }) {
  const info = CLASSIFICATIONS[kind];
  if (!info) return null;
  return (
    <span
      className={`cm-class-badge cm-class-badge--${size}`}
      style={{ '--badge-color': info.color, '--badge-ink': info.ink || '#fff' }}
      title={info.label}
      aria-label={info.label}
    >
      {info.symbol}
    </span>
  );
}

function EvalBar({ evaluation, flipped }) {
  const whitePct = evaluation ? whiteWin(evaluation.whiteCp) : 50;
  const label = evaluation ? formatEval(evaluation.whiteCp, evaluation.mateIn) : '';
  const whiteAhead = whitePct >= 50;
  return (
    <div className={`cm-evalbar ${flipped ? 'is-flipped' : ''}`} aria-label={`Evaluasi ${label || 'belum tersedia'}`}>
      <div className="cm-evalbar__white" style={{ height: `${whitePct}%` }} />
      {label && <span className={`cm-evalbar__label ${whiteAhead ? 'is-white' : 'is-black'}`}>{label.replace('+', '')}</span>}
    </div>
  );
}

function EvalGraph({ review, ply, onSelect }) {
  const { evals, results } = review;
  const n = evals.length - 1;
  if (n < 1) return null;
  const x = i => (i / n) * 100;
  const y = e => 40 - (e ? whiteWin(e.whiteCp) : 50) * 0.4;
  let path = `M0 40`;
  evals.forEach((e, i) => {
    path += ` L${x(i).toFixed(2)} ${y(e).toFixed(2)}`;
  });
  path += ` L100 40 Z`;
  const pick = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSelect(Math.round(ratio * n));
  };
  return (
    <svg className="cm-evalgraph" viewBox="0 0 100 40" preserveAspectRatio="none" onClick={pick} role="img" aria-label="Grafik evaluasi">
      <rect x="0" y="0" width="100" height="40" className="cm-evalgraph__black" />
      <path d={path} className="cm-evalgraph__white" />
      <line x1="0" y1="20" x2="100" y2="20" className="cm-evalgraph__mid" />
      <line x1={x(ply)} y1="0" x2={x(ply)} y2="40" className="cm-evalgraph__cursor" />
      {results.map((r, i) =>
        r && GRAPH_MARKERS.has(r.classification) ? (
          <circle
            key={r.ply}
            cx={x(i + 1)}
            cy={y(evals[i + 1])}
            r="1.6"
            fill={CLASSIFICATIONS[r.classification].color}
            className="cm-evalgraph__dot"
          />
        ) : null
      )}
    </svg>
  );
}

// Layar review penuh ala chess.com: setiap langkah dinilai Stockfish (brilian, terbaik, blunder, dst),
// lengkap dengan bar evaluasi, grafik, akurasi kedua pemain, dan saran langkah terbaik.
export default function ChessGameReview({ match, orientation = 'w', initialPly = 0, subtitle = '', onClose, onDownloadPgn }) {
  const moves = match.moves || [];
  const startFen = match.initialFen || INITIAL_FEN;
  const [attempt, setAttempt] = useState(0);
  const { review, status, progress, analysedMoves, error } = useGameReview({ matchId: match.id, startFen, moves, attempt });
  const [ply, setPly] = useState(() => Math.max(0, Math.min(moves.length, initialPly)));
  const [showBest, setShowBest] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [flipped, setFlipped] = useState(orientation === 'b');

  useBackHandler(true, onClose);

  const goTo = next => {
    setShowBest(false);
    setPly(Math.max(0, Math.min(moves.length, next)));
  };

  // Navigasi keyboard: ← → Home End, Escape menutup. Handler dibaca lewat ref supaya listener cukup dipasang sekali.
  const keyHandler = useRef(null);
  keyHandler.current = e => {
    if (e.target instanceof HTMLElement && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === 'ArrowLeft') goTo(ply - 1);
    else if (e.key === 'ArrowRight') goTo(ply + 1);
    else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(moves.length);
    else if (e.key === 'Escape') onClose();
    else return;
    e.preventDefault();
    setPlaying(false);
  };
  useEffect(() => {
    const onKey = e => keyHandler.current(e);
    document.addEventListener('keydown', onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, []);

  useEffect(() => {
    if (!playing) return undefined;
    if (ply >= moves.length) {
      setPlaying(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      sound.playHop();
      goTo(ply + 1);
    }, 1100);
    return () => clearTimeout(timer);
  }, [playing, ply, moves.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Langkah yang sedang aktif tetap terlihat di daftar langkah. Hanya daftar yang digulir (bukan scrollIntoView)
  // agar papan tidak ikut terdorong keluar layar di HP.
  const movesRef = useRef(null);
  useEffect(() => {
    const list = movesRef.current;
    const active = list?.querySelector('.is-active');
    if (!list || !active) return;
    const top = active.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top - 4;
    else if (top + active.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + active.offsetHeight - list.clientHeight + 4;
    }
  }, [ply]);

  const current = ply > 0 ? review.results[ply - 1] : null;
  const currentMove = ply > 0 ? moves[ply - 1] : null;
  const canShowBest = Boolean(current?.bestFrom && !current.isBest && current.classification !== 'book');
  const bestActive = showBest && canShowBest;
  const positionFen = ply > 0 ? currentMove.fenAfter : startFen;
  const boardFen = bestActive ? (ply > 1 ? moves[ply - 2].fenAfter : startFen) : positionFen;
  const classInfo = current ? CLASSIFICATIONS[current.classification] : null;

  const pairs = useMemo(() => {
    const list = [];
    moves.forEach((m, i) => {
      const no = Math.floor(i / 2);
      if (!list[no]) list[no] = { no: no + 1, items: [] };
      list[no].items.push({ move: m, ply: i + 1, result: review.results[i] });
    });
    return list;
  }, [moves, review.results]);

  const whiteName = match.whitePlayer?.name || 'Putih';
  const blackName = match.blackPlayer?.name || 'Hitam';
  const busy = status === 'loading' || status === 'analyzing';

  const coach = (() => {
    if (status === 'error') return { title: 'Analisis gagal', text: error };
    if (ply === 0) {
      return {
        title: 'Posisi awal',
        text: review.opening ? `Pembukaan: ${review.opening}.` : 'Pilih langkah atau tekan ▶ untuk memutar review.'
      };
    }
    if (!current) return { title: `${currentMove.san}`, text: 'Langkah ini sedang dianalisis...' };
    return { title: `${currentMove.san} · ${classInfo.label}`, text: current.comment };
  })();

  return (
    <div className="cm-rv" role="dialog" aria-modal="true" aria-label="Review Permainan">
      <header className="cm-rv__head">
        <div className="cm-rv__title">
          <strong>Review Permainan</strong>
          <span>
            {whiteName} vs {blackName}
            {subtitle ? ` · ${subtitle}` : ''}
          </span>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Tutup review">
          <Icon name="close" size={18} />
        </button>
      </header>

      <div className="cm-rv__body">
        <section className="cm-rv__board-col">
          <div className="cm-rv__board-row">
            <EvalBar evaluation={review.evals[ply]} flipped={flipped} />
            <div className="cm-rv__board">
              <ChessBoard
                fen={boardFen}
                orientation={flipped ? 'b' : 'w'}
                interactive={false}
                lastMove={bestActive || !currentMove ? null : { from: currentMove.from, to: currentMove.to }}
                hintMove={bestActive ? { from: current.bestFrom, to: current.bestTo } : null}
                moveBadge={
                  !bestActive && currentMove && classInfo
                    ? { square: currentMove.to, symbol: classInfo.symbol, color: classInfo.color, label: classInfo.label }
                    : null
                }
              />
            </div>
          </div>

          <div className="cm-rv__nav">
            <button type="button" className="btn btn--ghost btn--sm" disabled={ply <= 0} onClick={() => { setPlaying(false); goTo(0); }} aria-label="Ke posisi awal">
              |&lt;
            </button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={ply <= 0} onClick={() => { setPlaying(false); goTo(ply - 1); }} aria-label="Langkah sebelumnya">
              &lt;
            </button>
            <button
              type="button"
              className={`btn btn--sm ${playing ? 'btn--danger' : 'btn--primary'}`}
              onClick={() => {
                if (!playing && ply >= moves.length) goTo(0);
                setPlaying(p => !p);
              }}
              aria-label={playing ? 'Jeda' : 'Putar otomatis'}
            >
              <Icon name={playing ? 'pause' : 'play'} size={15} />
            </button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={ply >= moves.length} onClick={() => { setPlaying(false); goTo(ply + 1); }} aria-label="Langkah berikutnya">
              &gt;
            </button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={ply >= moves.length} onClick={() => { setPlaying(false); goTo(moves.length); }} aria-label="Ke langkah terakhir">
              &gt;|
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setFlipped(f => !f)} aria-label="Putar papan">
              <Icon name="rotate" size={15} />
            </button>
          </div>
        </section>

        <aside className="cm-rv__panel">
          {busy && (
            <div className="cm-rv__progress" role="status">
              <span>
                {status === 'loading'
                  ? 'Menyiapkan engine Stockfish...'
                  : `Menganalisis langkah ${analysedMoves}/${moves.length}`}
              </span>
              <div className="cm-rv__progress-track">
                <div className="cm-rv__progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
            </div>
          )}

          <div className={`cm-rv__coach ${current ? `is-${current.classification}` : ''}`}>
            {current && <ClassBadge kind={current.classification} size="lg" />}
            <div className="cm-rv__coach-text">
              <strong>{coach.title}</strong>
              <p>{coach.text}</p>
              {status === 'error' && (
                <button type="button" className="btn btn--primary btn--sm" onClick={() => setAttempt(a => a + 1)}>
                  Coba lagi
                </button>
              )}
              {canShowBest && (
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => setShowBest(v => !v)}>
                  {bestActive ? 'Kembali ke langkah dimainkan' : `Lihat langkah terbaik (${current.bestSan})`}
                </button>
              )}
            </div>
          </div>

          <EvalGraph review={review} ply={ply} onSelect={p => { setPlaying(false); goTo(p); }} />

          <div className="cm-rv__summary">
            <div className="cm-rv__players">
              {[
                ['w', match.whitePlayer, whiteName],
                ['b', match.blackPlayer, blackName]
              ].map(([color, player, name]) => (
                <div key={color} className={`cm-rv__player cm-rv__player--${color}`}>
                  <PlayerAvatar player={player || { name }} size={32} />
                  <span className="cm-rv__player-name">{name}</span>
                  <span className="cm-rv__accuracy" title="Akurasi">
                    {review.accuracy[color] !== null ? `${review.accuracy[color].toFixed(1)}%` : '...'}
                  </span>
                </div>
              ))}
            </div>
            <table className="cm-rv__counts">
              <tbody>
                {CLASSIFICATION_ORDER.map(kind => (
                  <tr key={kind}>
                    <td className="is-num">{review.counts.w[kind]}</td>
                    <td className="cm-rv__count-label">
                      <ClassBadge kind={kind} size="sm" />
                      <span>{CLASSIFICATIONS[kind].label}</span>
                    </td>
                    <td className="is-num">{review.counts.b[kind]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="cm-rv-moves" ref={movesRef} aria-label="Daftar langkah">
            {pairs.map(pair => (
              <div key={pair.no} className="cm-rv-moves__row">
                <span className="cm-rv-moves__no">{pair.no}.</span>
                {pair.items.map(item => (
                  <button
                    key={item.ply}
                    type="button"
                    className={`cm-rv-moves__san ${ply === item.ply ? 'is-active' : ''}`}
                    onClick={() => { setPlaying(false); goTo(item.ply); }}
                  >
                    {item.result && <ClassBadge kind={item.result.classification} size="xs" />}
                    <span>{item.move.san}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>

          <div className="cm-rv__footer">
            {onDownloadPgn && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={onDownloadPgn}>
                <Icon name="download" size={14} />
                <span>Unduh PGN</span>
              </button>
            )}
            <span className="cm-rv__credit">
              Analisis oleh{' '}
              <a href="https://github.com/nmrugg/stockfish.js" target="_blank" rel="noreferrer noopener">
                Stockfish 18
              </a>{' '}
              (GPLv3) di perangkatmu
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
