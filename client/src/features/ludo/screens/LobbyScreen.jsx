import React, { useEffect, useRef, useState } from 'react';
import Icon from '../../../shared/components/Icon';
import PlayerAvatar from '../../../shared/components/PlayerAvatar';
import { RoomInvitePanel } from '../../social';
import { copyOrShareRoom } from '../../../shared/utils/shareRoom';
import { sound } from '../../../shared/audio/sound';

async function copyTextSafe(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback ke execCommand
    }
  }
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

function PlayerSlot({ player, index, playerId, onViewProfile }) {
  if (!player) {
    return (
      <li className="slot slot--empty">
        <span className="avatar" aria-hidden="true">+</span>
        <span className="slot__text">
          <strong>Kursi {index + 1}</strong>
          <span className="muted">Menunggu pemain</span>
        </span>
      </li>
    );
  }
  const role = player.isBot ? 'Bot komputer' : player.username ? `@${player.username}` : 'Tamu';
  const canInspect = !player.isBot && !!player.userId && !!onViewProfile;
  return (
    <li className={`slot color-${player.color} ${player.connected === false && !player.isBot ? 'slot--offline' : ''}`}>
      <PlayerAvatar
        avatar={player.avatar}
        name={player.name}
        size={40}
        fallback={player.isBot ? <Icon name="bot" size={18} /> : player.name.slice(0, 1).toUpperCase()}
      />
      <span className="slot__text">
        <strong className="slot__name">
          {canInspect ? (
            <button
              type="button"
              className="user-link"
              onClick={() => {
                sound.playClick();
                onViewProfile(player.userId);
              }}
            >
              {player.name}
            </button>
          ) : (
            player.name
          )}
          {player.id === playerId && <span className="badge">Kamu</span>}
          {player.isHost && <span className="badge badge--brand">Host</span>}
          {player.isLudoKing && (
            <span className="badge badge--warning">
              <Icon name="crown" size={13} /> King
            </span>
          )}
          {player.equippedSkin && (
            <span className="badge badge--diamond" title={`Skin Bidak: ${player.equippedSkin.name}`}>
              <Icon name="diamond" size={12} /> {player.equippedSkin.name}
            </span>
          )}
        </strong>
        <span className="muted slot__role">{role}</span>
      </span>
      <span className={`slot__status ${player.connected === false && !player.isBot ? 'is-offline' : ''}`}>
        {player.connected === false && !player.isBot ? 'Terputus' : 'Siap'}
      </span>
    </li>
  );
}

export default function LobbyScreen({
  room,
  me,
  playerId,
  currentUser,
  error,
  actions,
  social,
  onOpenFriends,
  onOpenShop,
  onViewProfile
}) {
  const [copyState, setCopyState] = useState('');
  const [selectedTarget, setSelectedTarget] = useState(null);
  const [matchmakingBusy, setMatchmakingBusy] = useState(false);
  const [matchmakingError, setMatchmakingError] = useState('');
  const [recruitTab, setRecruitTab] = useState(() => (social ? 'friends' : 'random'));
  const [rulesOpen, setRulesOpen] = useState(false);
  const [remainingSec, setRemainingSec] = useState(() =>
    room.matchmaking?.remainingMs ? Math.ceil(room.matchmaking.remainingMs / 1000) : 0
  );

  const feedbackTimer = useRef(null);

  const safeZones = room.settings?.safeZones !== false;
  const blackHole = !!room.settings?.blackHole;
  const blackHoleMode = room.settings?.blackHoleMode === 'random' ? 'random' : 'static';
  const count = room.players.length;
  const isHost = !!me?.isHost;
  const isSearching = !!room.matchmaking?.active;
  const canHostMatchmaking = isHost && !room.group;
  const hasRecruitSection = Boolean(social || canHostMatchmaking);

  // Target pemain untuk pencarian acak (selalu valid 2–4 dan >= jumlah pemain saat ini)
  const minTarget = Math.max(2, Math.min(4, count));
  const randomTarget = selectedTarget && selectedTarget >= count ? selectedTarget : minTarget;
  const activeTarget =
    room.matchmaking?.targetPlayers ||
    (recruitTab === 'random' && selectedTarget && selectedTarget >= count ? selectedTarget : 4);
  const slotIndices = Array.from({ length: activeTarget }, (_, i) => i);

  const showStatusFeedback = msg => {
    setCopyState(msg);
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setCopyState(''), 2400);
  };

  useEffect(() => {
    return () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    };
  }, []);

  useEffect(() => {
    if (isSearching && canHostMatchmaking) {
      setRecruitTab('random');
    } else if (!social && canHostMatchmaking) {
      setRecruitTab('random');
    }
  }, [isSearching, canHostMatchmaking, social]);

  useEffect(() => {
    if (!room.matchmaking?.active) {
      setRemainingSec(0);
      return undefined;
    }
    const initial = Math.max(0, Math.ceil((room.matchmaking.remainingMs || 0) / 1000));
    setRemainingSec(initial);
    const id = setInterval(() => {
      setRemainingSec(s => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [room.matchmaking?.active, room.matchmaking?.targetPlayers, room.matchmaking?.remainingMs]);

  // Badge jumlah teman online pada tab Undang Teman. Daftar dan undangan ada di RoomInvitePanel.
  const playerUserIds = new Set(room.players.map(p => p.userId).filter(Boolean));
  const onlineInvitableCount = room.group
    ? 0
    : (social?.friends || []).filter(
        u => u?.online && u.userId && u.userId !== currentUser?.id && !playerUserIds.has(u.userId)
      ).length;

  const onCopyCode = async () => {
    sound.playClick();
    const ok = await copyTextSafe(room.code);
    showStatusFeedback(ok ? `Kode ${room.code} tersalin!` : `Salin kode: ${room.code}`);
  };

  const onShare = async () => {
    sound.playClick();
    try {
      const { status: result } = await copyOrShareRoom({ game: 'ludo', roomCode: room.code });
      if (result === 'copied') {
        showStatusFeedback('Link undangan tersalin!');
      } else if (result === 'shared') {
        showStatusFeedback('Undangan dibagikan!');
      }
    } catch {
      showStatusFeedback('Gagal menyalin. Salin link dari bilah alamat browser.');
    }
  };

  const onFindRandom = async () => {
    if (!randomTarget || matchmakingBusy || !actions.findRandomPlayers) return;
    sound.playClick();
    setMatchmakingError('');
    setMatchmakingBusy(true);
    try {
      const res = await actions.findRandomPlayers(randomTarget);
      if (!res?.ok) {
        setMatchmakingError(res?.error || 'Gagal mencari pemain acak.');
      }
    } catch (err) {
      setMatchmakingError(err?.message || 'Gagal mencari pemain acak.');
    } finally {
      setMatchmakingBusy(false);
    }
  };

  const statusHeadline = isSearching
    ? `Mencari ${room.matchmaking.targetPlayers} pemain...`
    : count >= 2
    ? 'Siap dimulai'
    : 'Menunggu pemain lain';

  const activeSkinName = currentUser?.equippedLudoSkin?.name || me?.equippedSkin?.name || 'Standar PlayGo';
  const blackHoleSummary = blackHole ? (blackHoleMode === 'random' ? 'Acak' : 'Tetap') : 'Nonaktif';

  return (
    <main className="lobby" id="main">
      {/* Header navigasi ruang tunggu yang ringkas */}
      <header className="lobby-topbar">
        <button type="button" className="btn btn--ghost btn--sm lobby-topbar__leave" onClick={actions.leaveRoom}>
          <Icon name="logout" size={16} />
          <span>Keluar</span>
        </button>
        <div className="lobby-topbar__title">
          <h1>{room.group ? room.group.name : 'Ruang Tunggu JakLudo'}</h1>
          <p className="muted">{statusHeadline}</p>
        </div>
        <span className="badge badge--brand lobby-topbar__count">
          {count}/{activeTarget} Pemain
        </span>
      </header>

      {/* Kartu kode room ringkas & status matchmaking */}
      <section className="lobby-codebar card card--focus" aria-label="Bagikan kode room">
        {room.group && (
          <div className="lobby-codebar__group">
            <span className="badge badge--brand lobby__group-badge">
              <Icon name="trophy" size={14} /> Match Grup: {room.group.name} · Khusus anggota grup
            </span>
          </div>
        )}
        <div className="lobby-codebar__row">
          <div className="lobby-codebar__id">
            <span className="lobby-codebar__label muted">Kode Room</span>
            <button
              type="button"
              className="lobby-codebar__code code-text"
              onClick={onCopyCode}
              aria-label={`Salin kode room ${room.code.split('').join(' ')}`}
              title="Klik untuk salin kode room"
            >
              <span>{room.code}</span>
              <span className="lobby-codebar__tap-hint">Salin</span>
            </button>
          </div>
          <div className="lobby-codebar__actions">
            <button type="button" className="btn btn--secondary btn--sm" onClick={onCopyCode}>
              Salin Kode
            </button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={onShare}>
              Bagikan Link
            </button>
          </div>
        </div>
        {copyState && (
          <p className="lobby-codebar__status" role="status">
            {copyState}
          </p>
        )}
        {isSearching && (
          <div className="lobby__searching" role="status">
            <div className="lobby__searching-status">
              <span className="spinner" aria-hidden="true" />
              <div>
                <strong>Mencari pemain acak...</strong>
                <span className="muted">
                  {count}/{room.matchmaking.targetPlayers} pemain siap
                  {remainingSec > 0 ? ` · ${remainingSec} dtk` : ''}
                </span>
              </div>
            </div>
            {isHost && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => {
                  sound.playClick();
                  actions.cancelRandomMatch?.();
                }}
              >
                Batalkan
              </button>
            )}
          </div>
        )}
      </section>

      <div className="lobby-grid">
        <div className="lobby-main">
          {/* Daftar pemain */}
          <section className="lobby-players card" aria-labelledby="players-title">
            <div className="section-head lobby-players__head">
              <div className="lobby-players__heading">
                <h2 id="players-title">Pemain</h2>
                <span className="badge">{count}/{activeTarget}</span>
              </div>
              {onOpenShop && (
                <button
                  type="button"
                  className="lobby-skin-pill"
                  onClick={() => {
                    sound.playClick();
                    onOpenShop();
                  }}
                  title="Ubah skin bidak Ludo"
                >
                  <Icon name="diamond" size={14} />
                  <span>Skin: <strong>{activeSkinName}</strong></span>
                  <span className="lobby-skin-pill__action">Ubah</span>
                </button>
              )}
            </div>
            <ul className="slots">
              {slotIndices.map(i => (
                <PlayerSlot
                  key={i}
                  index={i}
                  player={room.players[i]}
                  playerId={playerId}
                  onViewProfile={onViewProfile}
                />
              ))}
            </ul>
          </section>

          {/* Aturan room (ringkas / bisa dibuka) */}
          <section className="lobby-rules card" aria-labelledby="settings-title">
            <button
              type="button"
              className="lobby-rules__toggle"
              aria-expanded={rulesOpen}
              aria-controls="lobby-rules-panel"
              onClick={() => {
                sound.playClick();
                setRulesOpen(v => !v);
              }}
            >
              <div className="lobby-rules__summary">
                <h2 id="settings-title">Aturan Room</h2>
                <div className="lobby-rules__pills">
                  <span className={`badge ${safeZones ? 'badge--success' : ''}`}>
                    Zona Aman: {safeZones ? 'Aktif' : 'Nonaktif'}
                  </span>
                  <span className={`badge ${blackHole ? 'badge--warning' : ''}`}>
                    Black Hole: {blackHoleSummary}
                  </span>
                </div>
              </div>
              <span className="lobby-rules__action">
                <span>{isHost ? (rulesOpen ? 'Tutup' : 'Ubah') : rulesOpen ? 'Tutup' : 'Detail'}</span>
                <span className={`lobby-rules__chevron ${rulesOpen ? 'is-open' : ''}`} aria-hidden="true">▾</span>
              </span>
            </button>

            {rulesOpen && (
              <div id="lobby-rules-panel" className="lobby-rules__panel">
                <div className="setting">
                  <div>
                    <strong>Zona aman</strong>
                    <p className="muted">
                      {safeZones ? 'Bidak di petak bintang tidak bisa dimakan.' : 'Semua petak bisa dimakan (hardcore).'}
                    </p>
                  </div>
                  {isHost ? (
                    <button
                      type="button"
                      className="switch"
                      role="switch"
                      aria-checked={safeZones}
                      aria-label="Zona aman"
                      disabled={isSearching}
                      onClick={actions.toggleSafeZones}
                    >
                      <span className="switch__thumb" />
                    </button>
                  ) : (
                    <span className={`badge ${safeZones ? 'badge--success' : ''}`}>{safeZones ? 'Aktif' : 'Nonaktif'}</span>
                  )}
                </div>

                <div className="setting">
                  <div>
                    <strong>
                      Black Hole <Icon name="vortex" size={16} />
                    </strong>
                    <p className="muted">
                      {blackHole ? 'Bidak yang mendarat di lubang hitam kembali ke markas.' : 'Lubang hitam tidak dipakai.'}
                    </p>
                  </div>
                  {isHost ? (
                    <button
                      type="button"
                      className="switch"
                      role="switch"
                      aria-checked={blackHole}
                      aria-label="Black Hole"
                      disabled={isSearching}
                      onClick={actions.toggleBlackHole}
                    >
                      <span className="switch__thumb" />
                    </button>
                  ) : (
                    <span className={`badge ${blackHole ? 'badge--warning' : ''}`}>{blackHole ? 'Aktif' : 'Nonaktif'}</span>
                  )}
                </div>

                {blackHole && (
                  <fieldset className="setting setting--sub" disabled={!isHost || isSearching}>
                    <legend className="setting__legend">Lokasi Black Hole</legend>
                    <div className="segmented" role="radiogroup" aria-label="Lokasi Black Hole">
                      {[
                        { value: 'static', label: 'Tetap' },
                        { value: 'random', label: 'Acak' }
                      ].map(opt => (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={blackHoleMode === opt.value}
                          className="segmented__option"
                          onClick={() => isHost && !isSearching && blackHoleMode !== opt.value && actions.setBlackHoleMode(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <p className="muted setting__hint">
                      {blackHoleMode === 'random'
                        ? 'Acak: setiap satu putaran, tiap lubang pindah ke petak kosong lain di garisnya.'
                        : 'Tetap: empat lubang di petak yang sama sepanjang permainan.'}
                    </p>
                  </fieldset>
                )}

                <p className="setting__note muted">
                  Kotak start hanya aman bagi warnanya sendiri. Bidak warna lain yang singgah di sana bisa dimakan.
                </p>
              </div>
            )}
          </section>
        </div>

        <div className="lobby-side">
          {/* Aksi utama room */}
          <section className="lobby-cta card" aria-label="Aksi permainan">
            {error && <p className="alert alert--error" role="alert">{error}</p>}
            {isHost ? (
              <>
                <button
                  type="button"
                  className="btn btn--primary btn--lg btn--block"
                  disabled={count < 2 || isSearching}
                  onClick={actions.startGame}
                >
                  Mulai Permainan
                </button>
                <p className="muted lobby__hint">
                  {isSearching
                    ? 'Pencarian lawan acak aktif. Permainan otomatis siap saat kursi penuh.'
                    : count < 2
                    ? 'Butuh minimal 2 pemain. Undang teman atau cari lawan acak di bawah.'
                    : 'Semua siap! Klik Mulai Permainan kapan saja.'}
                </p>
              </>
            ) : (
              <p className="lobby__waiting" role="status">
                {isSearching ? 'Host sedang mencarikan pemain acak...' : 'Menunggu host memulai permainan...'}
              </p>
            )}
          </section>

          {/* Ajak bermain: gabungan Undang Teman & Lawan Acak */}
          {hasRecruitSection && (
            <section className="lobby-recruit card" aria-labelledby="recruit-title">
              {canHostMatchmaking && social ? (
                <div className="lobby-tabs" role="tablist" aria-label="Cara mencari pemain">
                  <button
                    type="button"
                    role="tab"
                    id="tab-friends"
                    aria-selected={recruitTab === 'friends'}
                    className={`lobby-tabs__btn ${recruitTab === 'friends' ? 'is-active' : ''}`}
                    onClick={() => {
                      sound.playClick();
                      setRecruitTab('friends');
                    }}
                  >
                    <span>Undang Teman</span>
                    {onlineInvitableCount > 0 && (
                      <span className="badge badge--success">{onlineInvitableCount}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    id="tab-random"
                    aria-selected={recruitTab === 'random'}
                    className={`lobby-tabs__btn ${recruitTab === 'random' ? 'is-active' : ''}`}
                    onClick={() => {
                      sound.playClick();
                      setRecruitTab('random');
                    }}
                  >
                    <span>Lawan Acak</span>
                  </button>
                </div>
              ) : (
                <div className="section-head">
                  <h2 id="recruit-title">
                    {room.group ? `Undang Anggota (${room.group.name})` : social ? 'Undang Teman' : 'Cari Lawan Acak'}
                  </h2>
                </div>
              )}

              {social && (!canHostMatchmaking || recruitTab === 'friends') && (
                <div
                  className="lobby-recruit__panel"
                  role={canHostMatchmaking ? 'tabpanel' : undefined}
                  aria-labelledby={canHostMatchmaking ? 'tab-friends' : undefined}
                >
                  <RoomInvitePanel
                    social={social}
                    game="ludo"
                    roomCode={room.code}
                    myUserId={currentUser?.id || null}
                    groupId={room.group?.id || null}
                    groupName={room.group?.name || ''}
                    memberUserIds={room.players.map(p => p.userId)}
                    seatsUsed={count}
                    seatsMax={4}
                    onOpenFriends={onOpenFriends}
                    onViewProfile={onViewProfile}
                  />
                </div>
              )}

              {canHostMatchmaking && (!social || recruitTab === 'random') && (
                <div
                  className="lobby-recruit__panel"
                  role={social ? 'tabpanel' : undefined}
                  aria-labelledby={social ? 'tab-random' : undefined}
                >
                  {!isSearching ? (
                    <div className="lobby__matchmaking-controls">
                      <p className="muted lobby__matchmaking-desc">
                        Pilih total pemain lalu biarkan sistem mencarikan lawan main secara otomatis.
                      </p>

                      <div className="lobby__matchmaking-label">
                        <span>Total pemain</span>
                        <div className="segmented segmented--3" role="radiogroup" aria-label="Pilih jumlah pemain">
                          {[2, 3, 4].map(n => (
                            <button
                              key={n}
                              type="button"
                              role="radio"
                              aria-checked={randomTarget === n}
                              disabled={n < count}
                              className="segmented__option"
                              onClick={() => {
                                sound.playClick();
                                setMatchmakingError('');
                                setSelectedTarget(n);
                              }}
                            >
                              {n} Pemain
                            </button>
                          ))}
                        </div>
                      </div>

                      {matchmakingError && (
                        <p className="alert alert--error" role="alert">{matchmakingError}</p>
                      )}

                      <button
                        type="button"
                        className={`btn ${count < 2 ? 'btn--primary' : 'btn--secondary'} btn--block`}
                        disabled={matchmakingBusy || count >= 4}
                        onClick={onFindRandom}
                      >
                        {matchmakingBusy
                          ? 'Mencari lawan...'
                          : count === randomTarget
                          ? `Mulai dengan ${randomTarget} Pemain`
                          : `Cari Lawan Acak (${randomTarget} Pemain)`}
                      </button>
                    </div>
                  ) : (
                    <div className="lobby__matchmaking-controls">
                      <p className="muted lobby__matchmaking-desc">
                        Sedang mencarikan {room.matchmaking.targetPlayers - count} pemain lagi untuk room ini.
                      </p>
                      <button
                        type="button"
                        className="btn btn--secondary btn--block"
                        onClick={() => {
                          sound.playClick();
                          actions.cancelRandomMatch?.();
                        }}
                      >
                        Batalkan pencarian
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
