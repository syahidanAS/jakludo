import Icon from '../../../../shared/components/Icon';
import PlayerAvatar from '../../../../shared/components/PlayerAvatar';
import { sound } from '../../../../shared/audio/sound';
import { formatResultReason } from '../../utils';

// Modal hasil pertandingan Chess Master: muncul otomatis saat permainan selesai.
export default function ChessResultModal({
  match,
  myUserId,
  iWon,
  isDraw,
  winnerSide,
  winnerPlayer,
  resultCode,
  resultReasonCode,
  endSummary,
  whiteDelta,
  blackDelta,
  reviewStats,
  rematchRequestedByMe,
  rematchRequestedByOpponent,
  onClose,
  onReview,
  onRequestRematch,
  onDownloadPgn,
  onLeave
}) {
  return (
    <div
      className="modal-backdrop cm-gameover-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cm-gameover-title"
    >
      <div
        className={`modal-sheet cm-gameover-modal ${
          iWon ? 'is-win' : isDraw ? 'is-draw' : 'is-loss'
        }`}
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          className="cm-gameover-close"
          aria-label="Tutup hasil pertandingan"
          onClick={onClose}
        >
          <Icon name="close" size={18} />
        </button>

        <div className="cm-gameover-hero">
          <div className="cm-gameover-emblem" aria-hidden="true">
            {isDraw ? '🤝' : iWon ? '🏆' : '👑'}
          </div>
          <span className="cm-gameover-kicker">
            {isDraw
              ? 'PERTANDINGAN REMIS (DRAW)'
              : iWon
              ? 'SELAMAT! KAMU MENANG!'
              : 'PERTANDINGAN SELESAI'}
          </span>
          <h2 id="cm-gameover-title" className="cm-gameover-title">
            {isDraw
              ? 'Tidak Ada Pemenang (Remis)'
              : `Pemenang: ${winnerPlayer?.name || 'Pemain'}`}
          </h2>
          <p className="cm-gameover-reason">
            {resultCode ? `${resultCode} · ` : ''}
            {formatResultReason(resultReasonCode)}
          </p>
        </div>

        {/* Kartu Highlight Pemenang */}
        {!isDraw && winnerPlayer && (
          <div className="cm-winner-spotlight">
            <div className="cm-winner-spotlight__avatar-wrap">
              <PlayerAvatar player={winnerPlayer} size={56} />
              <span className="cm-winner-crown" aria-hidden="true">👑</span>
            </div>
            <div className="cm-winner-spotlight__info">
              <span className="cm-winner-spotlight__label">PEMENANG PERTANDINGAN</span>
              <strong className="cm-winner-spotlight__name">
                {winnerPlayer.name}
                {winnerPlayer.userId === myUserId ? ' (Kamu)' : ''}
              </strong>
              <div className="cm-winner-spotlight__tags">
                <span className={`cm-color-badge cm-color-badge--${winnerSide}`}>
                  Bidak {winnerSide === 'w' ? 'Putih ♔' : 'Hitam ♚'}
                </span>
                <span className="cm-winner-spotlight__elo">
                  Rating {winnerSide === 'w'
                    ? endSummary?.whiteRatingAfter || winnerPlayer.rating || 1200
                    : endSummary?.blackRatingAfter || winnerPlayer.rating || 1200}{' '}
                  Elo
                </span>
              </div>
            </div>
            {iWon && endSummary?.rewardCoins > 0 && (
              <div className="cm-winner-spotlight__reward">
                <Icon name="coin" size={18} />
                <span>+{endSummary.rewardCoins} Coins</span>
              </div>
            )}
          </div>
        )}

        {/* Perbandingan Kedua Pemain (Putih vs Hitam) */}
        <div className="cm-gameover-versus">
          <div className={`cm-gameover-player ${winnerSide === 'w' ? 'is-winner' : ''}`}>
            <PlayerAvatar player={match.whitePlayer || { name: 'Putih' }} size={40} />
            <div className="cm-gameover-player__meta">
              <strong>
                {match.whitePlayer?.name || 'Putih'}
                {winnerSide === 'w' && ' 🏆'}
              </strong>
              <span>
                ♔ Putih · {endSummary?.whiteRatingAfter || match.whitePlayer?.rating || 1200} Elo{' '}
                <em className={whiteDelta > 0 ? 'is-pos' : whiteDelta < 0 ? 'is-neg' : ''}>
                  ({whiteDelta > 0 ? `+${whiteDelta}` : whiteDelta})
                </em>
              </span>
            </div>
          </div>

          <span className="cm-gameover-vs-badge">VS</span>

          <div className={`cm-gameover-player ${winnerSide === 'b' ? 'is-winner' : ''}`}>
            <PlayerAvatar player={match.blackPlayer || { name: 'Hitam' }} size={40} />
            <div className="cm-gameover-player__meta">
              <strong>
                {match.blackPlayer?.name || 'Hitam'}
                {winnerSide === 'b' && ' 🏆'}
              </strong>
              <span>
                ♚ Hitam · {endSummary?.blackRatingAfter || match.blackPlayer?.rating || 1200} Elo{' '}
                <em className={blackDelta > 0 ? 'is-pos' : blackDelta < 0 ? 'is-neg' : ''}>
                  ({blackDelta > 0 ? `+${blackDelta}` : blackDelta})
                </em>
              </span>
            </div>
          </div>
        </div>

        {/* Ringkasan Statistik Pertandingan untuk Review */}
        <div className="cm-gameover-stats">
          <div className="cm-gameover-stat">
            <span>Total Langkah</span>
            <strong>{reviewStats.totalTurns} langkah ({reviewStats.totalPlies} ply)</strong>
          </div>
          <div className="cm-gameover-stat">
            <span>Makan Bidak (P/H)</span>
            <strong>{reviewStats.whiteCaptures} / {reviewStats.blackCaptures}</strong>
          </div>
          <div className="cm-gameover-stat">
            <span>Serangan Skak</span>
            <strong>{reviewStats.whiteChecks + reviewStats.blackChecks}x</strong>
          </div>
          <div className="cm-gameover-stat">
            <span>Mode Waktu</span>
            <strong>{match.timeControl}</strong>
          </div>
        </div>

        {/* Tombol Aksi Utama: Review Permainan, Rematch, PGN, & Lobby */}
        <div className="cm-gameover-actions">
          <button
            type="button"
            className="btn btn--secondary btn--block cm-btn-review"
            onClick={onReview}
          >
            🔍 Review &amp; Analisis Langkah
          </button>

          <button
            type="button"
            className="btn btn--primary btn--block"
            onClick={() => {
              sound.playClick();
              onRequestRematch();
            }}
          >
            {rematchRequestedByMe
              ? '⏳ Menunggu Lawan...'
              : rematchRequestedByOpponent
              ? '⚡ Terima Tantangan Rematch!'
              : '🔄 Main Lagi (Rematch)'}
          </button>

          <div className="cm-gameover-actions__row">
            <button
              type="button"
              className="btn btn--ghost btn--block"
              onClick={onDownloadPgn}
            >
              <Icon name="download" size={16} />
              <span>Unduh PGN</span>
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--block"
              onClick={onLeave}
            >
              🏠 Ke Lobby Catur
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}