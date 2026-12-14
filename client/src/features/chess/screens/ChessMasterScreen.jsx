import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import Icon from '../../../shared/components/Icon';
import PlayerAvatar from '../../../shared/components/PlayerAvatar';
import { CHESS_TIME_CONTROLS } from '../hooks/useChessMaster';
import { sound } from '../../../shared/audio/sound';
import { copyOrShareRoom } from '../../../shared/utils/shareRoom';
import chessMasterLogo from '../../../assets/chess-master-logo.webp';
import ChessMatchScreen from './ChessMatchScreen';
import ChessRoomLobbyScreen from './ChessRoomLobbyScreen';
import { ChessHistoryPane, ChessLeaderboardPane } from '../components/chess/ChessHubPanes';
import { INITIAL_FEN, computeMatchReviewStats, formatResultReason, groupMovePairs } from '../utils';

// Layar review (engine Stockfish + klasifikasi langkah) baru dimuat saat dibuka
const ChessGameReview = lazy(() => import('../components/chess/ChessGameReview'));

// Hub Chess Master: memilih layar yang ditampilkan (pertandingan, lobby room, atau lobby utama).
// Semua state dan efek tetap di sini dan diteruskan ke layar lewat props.
export default function ChessMasterScreen({
  chess,
  currentUser,
  social,
  onBackToMenu,
  onOpenAuth,
  onOpenShop,
  onOpenAudio,
  onViewProfile
}) {
  const [hubTab, setHubTab] = useState('leaderboard'); // 'leaderboard' | 'history'
  const [showAllTimeControls, setShowAllTimeControls] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [manualFlip, setManualFlip] = useState(false);
  const [viewingPly, setViewingPly] = useState(null); // null = live
  const [mobileMovesOpen, setMobileMovesOpen] = useState(false);
  const [showResultModal, setShowResultModal] = useState(false);
  const [reviewStartPly, setReviewStartPly] = useState(null); // null = layar review tertutup

  const {
    room,
    joinCode,
    setJoinCode,
    timeControl,
    setTimeControl,
    preferredSide,
    setPreferredSide,
    searching,
    error,
    notice,
    matchResult,
    whiteTimeMs,
    blackTimeMs,
    profile,
    recentMatches,
    leaderboard,
    leaderboardMeta,
    replayMatch,
    chats = [],
    unreadChats = 0,
    chatOpen = false,
    hint = null,
    hintLoading = false,
    actions
  } = chess;

  // Reset ply history view ke live ketika ada langkah baru
  useEffect(() => {
    setViewingPly(null);
    setConfirmResign(false);
  }, [room?.match?.moveVersion, room?.phase]);

  // Saat permainan selesai, otomatis tutup gameplay dengan Modal Pemenang
  useEffect(() => {
    if (room?.phase === 'completed') {
      setShowResultModal(true);
    } else {
      setShowResultModal(false);
    }
    setReviewStartPly(null);
  }, [room?.phase, room?.match?.id]);

  const [shareFeedback, setShareFeedback] = useState('');

  const handleCopyCode = () => {
    if (!room?.code) return;
    navigator.clipboard?.writeText(room.code);
    setCopied(true);
    sound.playClick();
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShareRoom = async () => {
    if (!room?.code) return;
    sound.playClick();
    const res = await copyOrShareRoom({ game: 'chess', roomCode: room.code });
    if (res.status === 'copied') {
      setShareFeedback('Link room tersalin!');
      setTimeout(() => setShareFeedback(''), 2500);
    } else if (res.status === 'shared') {
      setShareFeedback('Link dibagikan!');
      setTimeout(() => setShareFeedback(''), 2500);
    }
  };

  // Identifikasi posisi pemain di dalam match
  const match = room?.match || null;
  const myUserId = currentUser?.id;
  const myColor = useMemo(() => {
    if (!match || !myUserId) return 'w';
    if (match.whitePlayer?.userId === myUserId) return 'w';
    if (match.blackPlayer?.userId === myUserId) return 'b';
    return 'w';
  }, [match, myUserId]);

  const boardOrientation = useMemo(() => {
    const base = myColor === 'b' ? 'b' : 'w';
    if (!manualFlip) return base;
    return base === 'w' ? 'b' : 'w';
  }, [myColor, manualFlip]);

  const moves = match?.moves || [];
  const movePairs = useMemo(() => groupMovePairs(moves), [moves]);
  const reviewStats = useMemo(() => computeMatchReviewStats(moves), [moves]);

  // FEN yang ditampilkan di papan (bisa live atau saat menavigasi langkah sebelumnya)
  const displayedFen = useMemo(() => {
    if (!match) return INITIAL_FEN;
    if (viewingPly === null || viewingPly >= moves.length) {
      return match.fen || INITIAL_FEN;
    }
    if (viewingPly <= 0) return INITIAL_FEN;
    return moves[viewingPly - 1]?.fenAfter || match.fen || INITIAL_FEN;
  }, [match, moves, viewingPly]);

  const displayedLastMove = useMemo(() => {
    if (!match) return null;
    if (viewingPly === null || viewingPly >= moves.length) {
      return match.lastMove || null;
    }
    if (viewingPly <= 0) return null;
    const mv = moves[viewingPly - 1];
    return mv ? { from: mv.from, to: mv.to, san: mv.san, color: mv.color } : null;
  }, [match, moves, viewingPly]);

  const myRating = profile?.rating ?? 1200;
  const myHighest = profile?.highestRating ?? 1200;
  const myTotalGames = profile?.totalGames ?? 0;
  const myWins = profile?.wins ?? 0;
  const myLosses = profile?.losses ?? 0;
  const myDraws = profile?.draws ?? 0;
  const myWinRate = profile?.winRate ?? 0;
  const myStreak = profile?.currentStreak ?? 0;

  if (room && (room.phase === 'playing' || room.phase === 'completed') && match) {
    return (
      ChessMatchScreen({
        room: room,
        match: match,
        moves: moves,
        movePairs: movePairs,
        reviewStats: reviewStats,
        myColor: myColor,
        myUserId: myUserId,
        boardOrientation: boardOrientation,
        displayedFen: displayedFen,
        displayedLastMove: displayedLastMove,
        viewingPly: viewingPly,
        setViewingPly: setViewingPly,
        confirmResign: confirmResign,
        setConfirmResign: setConfirmResign,
        mobileMovesOpen: mobileMovesOpen,
        setMobileMovesOpen: setMobileMovesOpen,
        showResultModal: showResultModal,
        setShowResultModal: setShowResultModal,
        reviewStartPly: reviewStartPly,
        setReviewStartPly: setReviewStartPly,
        setManualFlip: setManualFlip,
        error: error,
        notice: notice,
        matchResult: matchResult,
        whiteTimeMs: whiteTimeMs,
        blackTimeMs: blackTimeMs,
        currentUser: currentUser,
        myRating: myRating,
        chats: chats,
        unreadChats: unreadChats,
        chatOpen: chatOpen,
        hint: hint,
        hintLoading: hintLoading,
        actions: actions,
        onOpenAudio: onOpenAudio,
        onOpenShop: onOpenShop
      })
    );
  }

  if (room && room.phase === 'lobby') {
    return (
      ChessRoomLobbyScreen({
        room: room,
        error: error,
        notice: notice,
        currentUser: currentUser,
        social: social,
        myRating: myRating,
        myUserId: myUserId,
        shareFeedback: shareFeedback,
        copied: copied,
        handleShareRoom: handleShareRoom,
        handleCopyCode: handleCopyCode,
        onOpenAudio: onOpenAudio,
        actions: actions,
        unreadChats: unreadChats,
        chats: chats,
        chatOpen: chatOpen
      })
    );
  }

  const visibleTimeControls = showAllTimeControls
    ? CHESS_TIME_CONTROLS
    : CHESS_TIME_CONTROLS.filter(tc => tc.featured);

  return (
    <div className="cm-screen cm-screen--lobby">
      {/* Topbar Lobby */}
      <header className="cm-topbar">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBackToMenu}>
          <Icon name="arrow-left" size={16} />
          <span>PlayGo Hub</span>
        </button>

        <div className="cm-topbar__brand">
          <Icon name="chess" size={18} />
          <strong>Chess Master</strong>
        </div>

        <div className="cm-topbar__right">
          {currentUser ? (
            <button type="button" className="cm-coins-pill" onClick={onOpenShop} title="Top Up Coins">
              <Icon name="coin" size={15} />
              <strong>{(currentUser.points || 0).toLocaleString('id-ID')}</strong>
              <span>Coins</span>
            </button>
          ) : (
            <button type="button" className="btn btn--primary btn--sm" onClick={() => onOpenAuth?.('login')}>
              Masuk
            </button>
          )}
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenAudio} aria-label="Suara">
            <Icon name="volume-on" size={16} />
          </button>
        </div>
      </header>

      {error && <div className="cm-toast cm-toast--error">{error}</div>}
      {notice && <div className="cm-toast cm-toast--notice">{notice}</div>}

      <div className="cm-lobby-container">
        {/* Hero Banner + Player Profile Summary */}
        <section className="cm-hero-card">
          <div className="cm-hero-card__art">
            <img src={chessMasterLogo} alt="Chess Master PlayGo" className="cm-hero-card__img" />
            <span className="cm-hero-card__tag">Strategy / Board Game</span>
          </div>

          <div className="cm-hero-card__body">
            <div className="cm-hero-card__heading">
              <h1>Chess Master</h1>
              <p className="cm-hero-card__tagline">Master the Board. Rule the Game.</p>
              <p className="cm-hero-card__desc">
                Challenge your friends in classic online chess. Sistem rating Elo resmi, validasi server penuh,
                dan hadiah <strong>+15 Coins</strong> setiap menang!
              </p>
            </div>

            {/* Statistik Pemain Saat Ini */}
            <div className="cm-profile-strip">
              <div className="cm-profile-strip__user">
                <PlayerAvatar
                  player={currentUser || { name: 'Tamu', avatar: '♟️' }}
                  size={44}
                  onClick={() => currentUser && onViewProfile?.(currentUser.id)}
                />
                <div>
                  <strong>{currentUser?.name || 'Pemain Tamu'}</strong>
                  <span>Puncak Rating: {myHighest} Elo</span>
                </div>
              </div>

              <div className="cm-profile-metrics">
                <div className="cm-metric">
                  <span>Rating Elo</span>
                  <strong className="cm-metric--elo">{myRating}</strong>
                </div>
                <div className="cm-metric">
                  <span>Total Match</span>
                  <strong>{myTotalGames}</strong>
                </div>
                <div className="cm-metric">
                  <span>M / K / S</span>
                  <strong>
                    {myWins} / {myLosses} / {myDraws}
                  </strong>
                </div>
                <div className="cm-metric">
                  <span>Win Rate</span>
                  <strong>{myWinRate}%</strong>
                </div>
                <div className="cm-metric">
                  <span>Streak</span>
                  <strong>🔥 {myStreak}</strong>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Grid Mode Permainan: Quick Match & Private Room */}
        <section className="cm-modes-grid">
          {/* Card 1: Quick Match + Time Control */}
          <div className="cm-mode-card cm-mode-card--primary">
            <div className="cm-mode-card__head">
              <div>
                <span className="cm-mode-badge">ONLINE MULTIPLAYER</span>
                <h2>Quick Match</h2>
                <p>Cari lawan seimbang secara otomatis berdasarkan rating Elo.</p>
              </div>
            </div>

            <div className="cm-tc-section">
              <div className="cm-tc-section__top">
                <span>Pilih Time Control</span>
                <button
                  type="button"
                  className="cm-link-btn"
                  onClick={() => setShowAllTimeControls(v => !v)}
                >
                  {showAllTimeControls ? 'Tampilkan Utama (5+0 & 10+0)' : 'Semua Mode Waktu (Bullet/Blitz/Rapid)'}
                </button>
              </div>

              <div className="cm-tc-grid">
                {visibleTimeControls.map(tc => (
                  <button
                    key={tc.id}
                    type="button"
                    disabled={searching}
                    className={`cm-tc-btn ${timeControl === tc.id ? 'is-selected' : ''}`}
                    onClick={() => {
                      sound.playClick();
                      setTimeControl(tc.id);
                    }}
                  >
                    <strong>{tc.label}</strong>
                    <span>{tc.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {searching ? (
              <div className="cm-searching-box">
                <div className="cm-spinner" />
                <div>
                  <strong>Mencari lawan ({timeControl})...</strong>
                  <span>Menyesuaikan pemain dengan rating di sekitar {myRating} Elo</span>
                </div>
                <button type="button" className="btn btn--danger btn--sm" onClick={actions.cancelMatchmaking}>
                  Batal
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn--primary btn--lg btn--block cm-play-now-btn"
                onClick={() => actions.startMatchmaking(timeControl)}
              >
                <Icon name="chess" size={20} />
                <span>Play Now ({timeControl})</span>
              </button>
            )}
          </div>

          {/* Card 2: Private Room (Create & Join) */}
          <div className="cm-mode-card">
            <div className="cm-mode-card__head">
              <div>
                <span className="cm-mode-badge cm-mode-badge--alt">DUEL TEMAN</span>
                <h2>Private Room</h2>
                <p>Buat room dengan kode unik atau bergabung ke room temanmu.</p>
              </div>
            </div>

            <div className="cm-side-picker-wrap">
              <span className="cm-field-label">Preferensi Warna Bidak</span>
              <div className="cm-side-picker">
                {[
                  { id: 'random', label: '🎲 Acak' },
                  { id: 'w', label: '♔ Putih' },
                  { id: 'b', label: '♚ Hitam' }
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`cm-side-btn ${preferredSide === opt.id ? 'is-selected' : ''}`}
                    onClick={() => {
                      sound.playClick();
                      setPreferredSide(opt.id);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              className="btn btn--secondary btn--block"
              onClick={() => actions.createRoom({ timeControl, preferredSide })}
            >
              + Create Private Room
            </button>

            <div className="cm-divider">
              <span>ATAU MASUKKAN KODE</span>
            </div>

            <form
              className="cm-join-form"
              onSubmit={e => {
                e.preventDefault();
                actions.joinRoomByCode();
              }}
            >
              <input
                type="text"
                className="input cm-join-input"
                placeholder="KODE ROOM (mis. A7K9Q)"
                maxLength={8}
                value={joinCode}
                onChange={e => setJoinCode(e.target.value.toUpperCase())}
              />
              <button type="submit" className="btn btn--primary">
                Join Room
              </button>
            </form>
          </div>
        </section>

        {/* Section Bawah: Chess Leaderboard & Riwayat Pertandingan */}
        <section className="cm-hub-card">
          <div className="cm-hub-tabs">
            <button
              type="button"
              className={`cm-hub-tab ${hubTab === 'leaderboard' ? 'is-active' : ''}`}
              onClick={() => setHubTab('leaderboard')}
            >
              <Icon name="trophy" size={16} />
              <span>Leaderboard Rating Elo</span>
            </button>
            <button
              type="button"
              className={`cm-hub-tab ${hubTab === 'history' ? 'is-active' : ''}`}
              onClick={() => setHubTab('history')}
            >
              <Icon name="clock" size={16} />
              <span>Riwayat Pertandingan ({recentMatches.length})</span>
            </button>
          </div>

          {hubTab === 'leaderboard' ? (
            <ChessLeaderboardPane
              leaderboard={leaderboard}
              leaderboardMeta={leaderboardMeta}
              myUserId={myUserId}
              onViewProfile={onViewProfile}
              actions={actions}
            />
          ) : (
            <ChessHistoryPane
              currentUser={currentUser}
              myUserId={myUserId}
              recentMatches={recentMatches}
              actions={actions}
            />
          )}
        </section>
      </div>

      {/* Review pertandingan dari riwayat */}
      {replayMatch && (
        <Suspense fallback={null}>
          <ChessGameReview
            key={`history-${replayMatch.id}`}
            match={replayMatch}
            orientation={replayMatch.myColor === 'b' ? 'b' : 'w'}
            subtitle={`${replayMatch.result} · ${formatResultReason(replayMatch.resultReason)}`}
            onClose={actions.closeReplay}
            onDownloadPgn={() => actions.downloadPgn(replayMatch.id)}
          />
        </Suspense>
      )}
    </div>
  );
}