import { Suspense, lazy } from 'react';
import Icon from '../../../shared/components/Icon';
import Modal from '../../../shared/components/Modal';
import PlayerAvatar from '../../../shared/components/PlayerAvatar';
import ChatPanel from '../../../shared/game-ui/ChatPanel';
import ChessBoard from '../components/chess/ChessBoard';
import ChessResultModal from '../components/chess/ChessResultModal';
import { sound } from '../../../shared/audio/sound';
import { CHESS_QUICK_CHATS, REACTIONS, formatChessClock, formatResultReason } from '../utils';

// Layar review (engine Stockfish + klasifikasi langkah) baru dimuat saat dibuka
const ChessGameReview = lazy(() => import('../components/chess/ChessGameReview'));

// Layar pertandingan Chess Master: papan, jam, notasi, dan hasil saat room sedang main atau selesai.
// Dipanggil sebagai function biasa dari ChessMasterScreen (bukan <Komponen />) supaya tree React sama seperti
// sebelum dipecah dan state anak (mis. draft chat) tidak ter-reset saat pindah layar. Jangan pakai hook di sini.
export default function ChessMatchScreen({
  room,
  match,
  moves,
  movePairs,
  reviewStats,
  myColor,
  myUserId,
  boardOrientation,
  displayedFen,
  displayedLastMove,
  viewingPly,
  setViewingPly,
  confirmResign,
  setConfirmResign,
  mobileMovesOpen,
  setMobileMovesOpen,
  showResultModal,
  setShowResultModal,
  reviewStartPly,
  setReviewStartPly,
  setManualFlip,
  error,
  notice,
  matchResult,
  whiteTimeMs,
  blackTimeMs,
  currentUser,
  myRating,
  chats,
  unreadChats,
  chatOpen,
  hint,
  hintLoading,
  actions,
  onOpenAudio,
  onOpenShop
}) {
  const topPlayer = boardOrientation === 'w' ? match?.blackPlayer : match?.whitePlayer;
  const bottomPlayer = boardOrientation === 'w' ? match?.whitePlayer : match?.blackPlayer;
  const topColor = boardOrientation === 'w' ? 'b' : 'w';
  const bottomColor = boardOrientation === 'w' ? 'w' : 'b';
  const topClockMs = topColor === 'w' ? whiteTimeMs : blackTimeMs;
  const bottomClockMs = bottomColor === 'w' ? whiteTimeMs : blackTimeMs;
  const isLiveBoard = viewingPly === null || viewingPly >= moves.length;

  const isMyTurn = room.phase === 'playing' && match.turn === myColor;
  const pendingDrawOffer = match.drawOffer;
  const hasIncomingDrawOffer = pendingDrawOffer && pendingDrawOffer.byUserId !== myUserId;
  const hasOutgoingDrawOffer = pendingDrawOffer && pendingDrawOffer.byUserId === myUserId;
  const rematchRequestedByMe = (room.rematchRequests || []).includes(myUserId);
  const rematchRequestedByOpponent = (room.rematchRequests || []).some(id => id !== myUserId);

  const endSummary = matchResult || match.completedPayload || null;
  const resultCode = endSummary?.result || match.result || '';
  const resultReasonCode = endSummary?.resultReason || match.resultReason || '';
  const winnerId = endSummary?.winnerId || match.winnerId || null;
  const isDraw = Boolean(
    room.phase === 'completed' && (!winnerId || resultCode === '1/2-1/2' || resultReasonCode === 'draw')
  );
  const winnerSide =
    resultCode === '1-0'
      ? 'w'
      : resultCode === '0-1'
      ? 'b'
      : winnerId && match.whitePlayer?.userId === winnerId
      ? 'w'
      : winnerId && match.blackPlayer?.userId === winnerId
      ? 'b'
      : null;
  const winnerPlayer =
    winnerSide === 'w'
      ? match.whitePlayer
      : winnerSide === 'b'
      ? match.blackPlayer
      : null;
  const loserPlayer =
    winnerSide === 'w'
      ? match.blackPlayer
      : winnerSide === 'b'
      ? match.whitePlayer
      : null;
  const iWon = Boolean(
    (winnerId && winnerId === myUserId) || (winnerSide && winnerSide === myColor && !isDraw)
  );
  const whiteDelta = endSummary?.whiteRatingChange ?? match.whiteRatingChange ?? 0;
  const blackDelta = endSummary?.blackRatingChange ?? match.blackRatingChange ?? 0;
  const myDelta = myColor === 'w' ? whiteDelta : blackDelta;

  const startGameReview = (startFromPly = 0) => {
    sound.playClick();
    setShowResultModal(false);
    setReviewStartPly(startFromPly);
  };

  return (
    <div className="cm-screen cm-screen--match">
      {/* Topbar Match */}
      <header className="cm-topbar">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => {
            if (room.phase === 'playing') {
              setConfirmResign(true);
            } else {
              actions.leaveRoom();
            }
          }}
        >
          <Icon name="arrow-left" size={16} />
          <span>{room.phase === 'playing' ? 'Keluar / Menyerah' : 'Ke Lobby Catur'}</span>
        </button>

        <div className="cm-topbar__brand">
          <Icon name="chess" size={18} />
          <strong>Chess Master</strong>
          <span className="cm-tc-pill">{match.timeControl}</span>
        </div>

        <div className="cm-topbar__right">
          <span className={`cm-conn-dot ${room.players?.every(p => p.connected) ? 'is-online' : 'is-warn'}`}>
            <span className="cm-conn-dot__label">
              {room.players?.every(p => p.connected) ? 'Terhubung' : 'Reconnecting'}
            </span>
          </span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenAudio} aria-label="Pengaturan Suara">
            <Icon name="volume-on" size={16} />
          </button>
        </div>
      </header>

      {error && <div className="cm-toast cm-toast--error">{error}</div>}
      {notice && <div className="cm-toast cm-toast--notice">{notice}</div>}

      {/* Tawaran Remis (Draw Offer) Masuk */}
      {room.phase === 'playing' && hasIncomingDrawOffer && (
        <div className="cm-draw-banner">
          <span>🤝 Lawan menawarkan Remis (Draw). Terima?</span>
          <div className="cm-draw-banner__actions">
            <button type="button" className="btn btn--primary btn--sm" onClick={actions.acceptDraw}>
              Terima
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={actions.declineDraw}>
              Tolak
            </button>
          </div>
        </div>
      )}

      <div className="cm-match-layout">
        {/* Kolom Papan Utama */}
        <div className="cm-board-column">
          {/* Bar Lawan (Atas Papan) */}
          <div className={`cm-player-bar ${room.phase === 'playing' && match.turn === topColor ? 'is-active-turn' : ''}`}>
            <div className="cm-player-bar__info">
              <PlayerAvatar player={topPlayer || { name: 'Lawan', avatar: '♟️' }} size={38} />
              <div className="cm-player-bar__meta">
                <div className="cm-player-bar__name-row">
                  <strong className="cm-player-bar__name">{topPlayer?.name || 'Lawan'}</strong>
                  <span className="cm-player-bar__rating">({topPlayer?.rating || 1200})</span>
                  <span className={`cm-color-badge cm-color-badge--${topColor}`}>
                    {topColor === 'w' ? 'Putih' : 'Hitam'}
                  </span>
                </div>
                <div className="cm-player-bar__sub">
                  {!topPlayer?.connected ? (
                    <span className="cm-status-tag cm-status-tag--danger">Terputus — Menunggu Reconnect</span>
                  ) : room.phase === 'playing' && match.turn === topColor ? (
                    <span className="cm-status-tag cm-status-tag--turn">Sedang Melangkah...</span>
                  ) : (
                    <span className="cm-status-tag">Menunggu</span>
                  )}
                </div>
              </div>
            </div>

            <div
              className={[
                'cm-clock',
                room.phase === 'playing' && match.turn === topColor ? 'cm-clock--active' : '',
                topClockMs < 30000 ? 'cm-clock--low' : ''
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <Icon name="clock" size={15} />
              <span>{formatChessClock(topClockMs)}</span>
            </div>
          </div>

          {/* Peringatan jika sedang melihat langkah masa lalu */}
          {!isLiveBoard && (
            <div className="cm-history-preview-bar">
              <span>Melihat langkah ke-{viewingPly} dari {moves.length}</span>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => setViewingPly(null)}>
                Kembali ke Posisi Live
              </button>
            </div>
          )}

          {/* Papan Catur 8x8 */}
          <div className="cm-board-stage">
            <ChessBoard
              fen={displayedFen}
              orientation={boardOrientation}
              myColor={myColor}
              interactive={room.phase === 'playing' && isLiveBoard}
              lastMove={displayedLastMove}
              hintMove={room.phase === 'playing' && isLiveBoard ? hint : null}
              onMove={actions.submitMove}
            />
          </div>

          {/* Bar Pemain Saat Ini (Bawah Papan) */}
          <div className={`cm-player-bar ${room.phase === 'playing' && match.turn === bottomColor ? 'is-active-turn' : ''}`}>
            <div className="cm-player-bar__info">
              <PlayerAvatar player={bottomPlayer || currentUser || { name: 'Kamu', avatar: '♟️' }} size={38} />
              <div className="cm-player-bar__meta">
                <div className="cm-player-bar__name-row">
                  <strong className="cm-player-bar__name">
                    {bottomPlayer?.name || currentUser?.name || 'Kamu'}
                  </strong>
                  <span className="cm-player-bar__rating">({bottomPlayer?.rating || myRating})</span>
                  <span className={`cm-color-badge cm-color-badge--${bottomColor}`}>
                    {bottomColor === 'w' ? 'Putih' : 'Hitam'}
                  </span>
                </div>
                <div className="cm-player-bar__sub">
                  {room.phase === 'playing' ? (
                    isMyTurn ? (
                      <span className="cm-status-tag cm-status-tag--turn">
                        {match.inCheck ? '⚠️ RAJA SKAK! Giliranmu!' : 'Giliranmu Melangkah'}
                      </span>
                    ) : (
                      <span className="cm-status-tag">Menunggu langkah lawan...</span>
                    )
                  ) : (
                    <span className="cm-status-tag">Pertandingan Selesai</span>
                  )}
                </div>
              </div>
            </div>

            <div
              className={[
                'cm-clock',
                room.phase === 'playing' && match.turn === bottomColor ? 'cm-clock--active' : '',
                bottomClockMs < 30000 ? 'cm-clock--low' : ''
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <Icon name="clock" size={15} />
              <span>{formatChessClock(bottomClockMs)}</span>
            </div>
          </div>

          {/* Ajakan review: analisis Stockfish untuk setiap langkah setelah permainan selesai */}
          {room.phase === 'completed' && moves.length > 0 && (
            <div className="cm-review-panel cm-review-cta" role="region" aria-label="Review Permainan Catur">
              <div className="cm-review-cta__text">
                <span className="cm-review-badge">🔍 REVIEW PERMAINAN</span>
                <p>Lihat penilaian setiap langkah: brilian, terbaik, kurang tepat, sampai blunder, lengkap dengan akurasi kedua pemain.</p>
              </div>
              <div className="cm-review-cta__actions">
                <button type="button" className="btn btn--primary btn--sm" onClick={() => startGameReview(0)}>
                  Mulai Review
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    sound.playClick();
                    setShowResultModal(true);
                  }}
                >
                  🏆 Lihat Pemenang
                </button>
              </div>
            </div>
          )}

          {/* Bar Tombol Aksi Mobile & Desktop Cepat */}
          <div className="cm-action-strip">
            <button
              type="button"
              className="btn btn--ghost btn--sm cm-mobile-moves-btn"
              onClick={() => setMobileMovesOpen(true)}
            >
              <span>📜 Notasi ({moves.length})</span>
            </button>

            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                sound.playClick();
                setManualFlip(f => !f);
              }}
              title="Putar Papan"
            >
              <Icon name="rotate" size={15} />
              <span>Putar Papan</span>
            </button>

            {room.phase === 'completed' && (
              <>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => startGameReview(0)}
                >
                  <span>🔍 Review dari Awal</span>
                </button>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => {
                    sound.playClick();
                    setShowResultModal(true);
                  }}
                >
                  <span>🏆 Hasil &amp; Pemenang</span>
                </button>
              </>
            )}

            {room.phase === 'playing' && (
              <>
                {/* Item Hint Langkah: stok dari inventaris akun; stok habis -> buka toko */}
                {(() => {
                  const hintStock = Number(currentUser?.inventory?.chessHint || 0);
                  return (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm cm-hint-btn"
                      disabled={hintLoading || (hintStock > 0 && !isMyTurn)}
                      title={hintStock > 0 ? 'Rekomendasi langkah terbaik untuk posisi saat ini' : 'Beli Hint Langkah di Toko'}
                      onClick={hintStock > 0 ? actions.useHint : onOpenShop}
                    >
                      <span>💡 {hintLoading ? 'Menganalisis...' : `Hint (${hintStock})`}</span>
                    </button>
                  );
                })()}
                {hint && isLiveBoard && (
                  <span className="cm-hint-label" role="status">
                    Saran: <strong>{hint.san}</strong>
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={Boolean(hasOutgoingDrawOffer)}
                  onClick={actions.offerDraw}
                >
                  <span>🤝 {hasOutgoingDrawOffer ? 'Remis Diajukan' : 'Tawarkan Remis'}</span>
                </button>

                {!confirmResign ? (
                  <button
                    type="button"
                    className="btn btn--danger btn--sm"
                    onClick={() => setConfirmResign(true)}
                  >
                    <Icon name="flag" size={15} />
                    <span>Menyerah</span>
                  </button>
                ) : (
                  <div className="cm-resign-confirm">
                    <span>Yakin menyerah?</span>
                    <button
                      type="button"
                      className="btn btn--danger btn--sm"
                      onClick={() => {
                        setConfirmResign(false);
                        actions.resign();
                      }}
                    >
                      Ya, Menyerah
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setConfirmResign(false)}
                    >
                      Batal
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Bar Reaksi Emoticon & Tombol Obrolan (seperti JakLudo) */}
          <div className="turn-panel__toolbar" style={{ width: '100%' }}>
            <div className="reaction-row" role="group" aria-label="Kirim reaksi">
              {REACTIONS.map(emoji => (
                <button
                  key={emoji}
                  type="button"
                  className="icon-btn icon-btn--plain"
                  aria-label={`Kirim reaksi ${emoji}`}
                  onClick={() => actions.sendReaction(emoji)}
                >
                  <span aria-hidden="true">{emoji}</span>
                </button>
              ))}
            </div>
            <div className="turn-panel__tools">
              <button
                type="button"
                className="icon-btn"
                aria-label={`Buka obrolan${unreadChats ? `, ${unreadChats} pesan baru` : ''}`}
                onClick={() => {
                  sound.playClick();
                  actions.setChatOpen(true);
                }}
              >
                <span aria-hidden="true">💬</span>
                {unreadChats > 0 && <span className="count-badge" aria-hidden="true">{unreadChats}</span>}
              </button>
            </div>
          </div>
        </div>

        {/* Panel Kanan (Desktop): Notasi SAN, Navigasi Langkah, Hasil Pertandingan, & Obrolan */}
        <aside className="cm-side-panel">
          <div className="cm-side-card">
            <div className="cm-side-card__head">
              <div>
                <strong>Notasi Langkah (SAN)</strong>
                <span className="cm-side-card__sub">{moves.length} ply</span>
              </div>
              {room.phase === 'completed' && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => actions.downloadPgn(match.id)}
                >
                  <Icon name="download" size={14} />
                  <span>PGN</span>
                </button>
              )}
            </div>

            {/* Navigasi Riwayat Langkah */}
            <div className="cm-ply-nav">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={moves.length === 0 || viewingPly === 0}
                onClick={() => setViewingPly(0)}
                title="Posisi Awal"
              >
                |&lt;
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={moves.length === 0 || viewingPly === 0}
                onClick={() =>
                  setViewingPly(prev => Math.max(0, (prev === null ? moves.length : prev) - 1))
                }
                title="Langkah Sebelumnya"
              >
                &lt;
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={isLiveBoard}
                onClick={() =>
                  setViewingPly(prev => {
                    if (prev === null) return null;
                    return prev + 1 >= moves.length ? null : prev + 1;
                  })
                }
                title="Langkah Berikutnya"
              >
                &gt;
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={isLiveBoard}
                onClick={() => setViewingPly(null)}
                title="Posisi Terbaru"
              >
                &gt;|
              </button>
            </div>

            <div className="cm-moves-list">
              {movePairs.length === 0 ? (
                <p className="cm-moves-empty">Belum ada langkah. Putih melangkah lebih dulu.</p>
              ) : (
                movePairs.map(pair => (
                  <div key={pair.moveNumber} className="cm-move-row">
                    <span className="cm-move-num">{pair.moveNumber}.</span>
                    <button
                      type="button"
                      className={`cm-move-san ${
                        (viewingPly ?? moves.length) === pair.white?.ply ? 'is-active' : ''
                      }`}
                      onClick={() => setViewingPly(pair.white?.ply)}
                    >
                      {pair.white?.san || ''}
                    </button>
                    {pair.black ? (
                      <button
                        type="button"
                        className={`cm-move-san ${
                          (viewingPly ?? moves.length) === pair.black?.ply ? 'is-active' : ''
                        }`}
                        onClick={() => setViewingPly(pair.black?.ply)}
                      >
                        {pair.black.san}
                      </button>
                    ) : (
                      <span className="cm-move-san cm-move-san--placeholder">...</span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Kartu Hasil Pertandingan & Rematch */}
          {room.phase === 'completed' && (
            <div className={`cm-result-card ${iWon ? 'is-win' : isDraw ? 'is-draw' : 'is-loss'}`}>
              <div className="cm-result-card__badge">
                {iWon ? '🏆 KEMENANGAN!' : isDraw ? '🤝 REMIS (DRAW)' : '⚔️ PERTANDINGAN SELESAI'}
              </div>
              <h3 className="cm-result-card__title">
                {winnerPlayer
                  ? `Pemenang: ${winnerPlayer.name} (${winnerSide === 'w' ? 'Putih' : 'Hitam'})`
                  : 'Pertandingan Berakhir Remis'}
              </h3>
              <p className="cm-result-card__sub">
                {resultCode} · {formatResultReason(resultReasonCode)}
              </p>

              <div className="cm-result-card__elo">
                <div>
                  <span>Perubahan Rating Elo</span>
                  <strong className={myDelta > 0 ? 'is-pos' : myDelta < 0 ? 'is-neg' : ''}>
                    {myDelta > 0 ? `+${myDelta}` : myDelta ?? 0} Elo
                  </strong>
                </div>
                {iWon && endSummary?.rewardCoins > 0 && (
                  <div className="cm-result-card__coins">
                    <Icon name="coin" size={16} />
                    <span>+{endSummary.rewardCoins} Coins</span>
                  </div>
                )}
              </div>

              <div className="cm-result-card__actions">
                <button
                  type="button"
                  className="btn btn--secondary btn--block"
                  onClick={() => startGameReview(0)}
                >
                  🔍 Review Permainan ({moves.length} Langkah)
                </button>
                <button
                  type="button"
                  className="btn btn--primary btn--block"
                  onClick={actions.requestRematch}
                >
                  {rematchRequestedByMe
                    ? 'Menunggu Lawan Menerima Rematch...'
                    : rematchRequestedByOpponent
                    ? '⚡ Terima Tantangan Rematch!'
                    : '🔄 Tantang Rematch'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--block"
                  onClick={() => actions.downloadPgn(match.id)}
                >
                  <Icon name="download" size={16} />
                  <span>Unduh Notasi PGN</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--block"
                  onClick={actions.leaveRoom}
                >
                  Kembali ke Lobby Chess Master
                </button>
              </div>
            </div>
          )}

          {/* Panel Obrolan Desktop (seperti JakLudo) */}
          <div className="cm-side-card show-desktop">
            <div className="cm-side-card__head">
              <strong>💬 Obrolan Room</strong>
            </div>
            <ChatPanel
              chats={chats}
              playerId={myUserId}
              onSend={actions.sendChat}
              quickChats={CHESS_QUICK_CHATS}
            />
          </div>
        </aside>
      </div>

        {room.phase === 'completed' && showResultModal && (
          <ChessResultModal
            match={match}
            myUserId={myUserId}
            iWon={iWon}
            isDraw={isDraw}
            winnerSide={winnerSide}
            winnerPlayer={winnerPlayer}
            resultCode={resultCode}
            resultReasonCode={resultReasonCode}
            endSummary={endSummary}
            whiteDelta={whiteDelta}
            blackDelta={blackDelta}
            reviewStats={reviewStats}
            rematchRequestedByMe={rematchRequestedByMe}
            rematchRequestedByOpponent={rematchRequestedByOpponent}
            onClose={() => setShowResultModal(false)}
            onReview={() => startGameReview(0)}
            onRequestRematch={actions.requestRematch}
            onDownloadPgn={() => actions.downloadPgn(match.id)}
            onLeave={actions.leaveRoom}
          />
        )}

      <Modal
        isOpen={Boolean(chatOpen)}
        onClose={() => actions.setChatOpen(false)}
        variant="sheet"
        title="Obrolan room"
        icon="💬"
      >
        <ChatPanel
          chats={chats}
          playerId={myUserId}
          onSend={actions.sendChat}
          quickChats={CHESS_QUICK_CHATS}
        />
      </Modal>

      {/* Review pertandingan yang baru selesai */}
      {reviewStartPly !== null && room.phase === 'completed' && (
        <Suspense fallback={null}>
          <ChessGameReview
            key={`match-${match.id}`}
            match={match}
            orientation={boardOrientation}
            initialPly={reviewStartPly}
            subtitle={`${match.result} · ${formatResultReason(match.resultReason)}`}
            onClose={() => setReviewStartPly(null)}
            onDownloadPgn={() => actions.downloadPgn(match.id)}
          />
        </Suspense>
      )}

      {/* Drawer Riwayat Langkah untuk Mobile */}
      {mobileMovesOpen && (
        <div className="modal-backdrop" onClick={() => setMobileMovesOpen(false)}>
          <div className="modal-sheet cm-mobile-moves-sheet" onClick={e => e.stopPropagation()}>
            <div className="cm-side-card__head">
              <strong>Riwayat Langkah ({moves.length} ply)</strong>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMobileMovesOpen(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="cm-moves-list">
              {movePairs.length === 0 ? (
                <p className="cm-moves-empty">Belum ada langkah.</p>
              ) : (
                movePairs.map(pair => (
                  <div key={pair.moveNumber} className="cm-move-row">
                    <span className="cm-move-num">{pair.moveNumber}.</span>
                    <button
                      type="button"
                      className="cm-move-san"
                      onClick={() => {
                        setViewingPly(pair.white?.ply);
                        setMobileMovesOpen(false);
                      }}
                    >
                      {pair.white?.san || ''}
                    </button>
                    <button
                      type="button"
                      className="cm-move-san"
                      onClick={() => {
                        if (pair.black) {
                          setViewingPly(pair.black.ply);
                          setMobileMovesOpen(false);
                        }
                      }}
                    >
                      {pair.black?.san || ''}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}