import Icon from '../../../shared/components/Icon';
import Modal from '../../../shared/components/Modal';
import PlayerAvatar from '../../../shared/components/PlayerAvatar';
import ChatPanel from '../../../shared/game-ui/ChatPanel';
import { RoomInvitePanel } from '../../social';
import { CHESS_TIME_CONTROLS } from '../hooks/useChessMaster';
import { sound } from '../../../shared/audio/sound';
import { CHESS_QUICK_CHATS, REACTIONS } from '../utils';

// Lobby room privat Chess Master (sebelum pertandingan dimulai).
// Dipanggil sebagai function biasa dari ChessMasterScreen (bukan <Komponen />) supaya tree React sama seperti
// sebelum dipecah dan state anak (mis. draft chat) tidak ter-reset saat pindah layar. Jangan pakai hook di sini.
export default function ChessRoomLobbyScreen({
  room,
  error,
  notice,
  currentUser,
  social,
  myRating,
  myUserId,
  shareFeedback,
  copied,
  handleShareRoom,
  handleCopyCode,
  onOpenAudio,
  actions,
  unreadChats,
  chats,
  chatOpen
}) {
  const isHost = room.hostUserId === myUserId;
  const mePlayer = room.players?.find(p => p.userId === myUserId);
  const opponentPlayer = room.players?.find(p => p.userId !== myUserId);

  return (
    <div className="cm-screen cm-screen--room-lobby">
      <header className="cm-topbar">
        <button type="button" className="btn btn--ghost btn--sm" onClick={actions.leaveRoom}>
          <Icon name="arrow-left" size={16} />
          <span>Tinggalkan Room</span>
        </button>
        <div className="cm-topbar__brand">
          <Icon name="chess" size={18} />
          <strong>Private Room · Chess Master</strong>
        </div>
        <div className="cm-topbar__right">
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenAudio}>
            <Icon name="volume-on" size={16} />
          </button>
        </div>
      </header>

      {error && <div className="cm-toast cm-toast--error">{error}</div>}
      {notice && <div className="cm-toast cm-toast--notice">{notice}</div>}

      <div className="cm-private-lobby">
        <div className="cm-room-code-box">
          <span className="cm-room-code-box__label">Kode Private Room</span>
          <strong className="cm-room-code-box__code">{room.code}</strong>
          <p className="cm-room-code-box__hint">
            Bagikan link atau kode ini kepada temanmu untuk berduel catur secara langsung.
          </p>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap', marginTop: '8px' }}>
            <button type="button" className="btn btn--primary btn--sm" onClick={handleShareRoom}>
              {shareFeedback ? `✓ ${shareFeedback}` : '🔗 Bagikan Link Room'}
            </button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={handleCopyCode}>
              {copied ? '✓ Kode Tersalin!' : '📋 Salin Kode'}
            </button>
          </div>
        </div>

        {social && (
          <div className="cm-room-config-card">
            <h3>Undang Teman</h3>
            <RoomInvitePanel
              social={social}
              game="chess"
              roomCode={room.code}
              myUserId={currentUser?.id || null}
              groupId={room.groupId || null}
              memberUserIds={(room.players || []).map(p => p.userId)}
              seatsUsed={room.players?.length || 0}
              seatsMax={2}
            />
          </div>
        )}

        {/* Pengaturan Room (Host) */}
        <div className="cm-room-config-card">
          <h3>Pengaturan Pertandingan</h3>
          <div className="cm-config-group">
            <label>Time Control</label>
            <div className="cm-tc-grid">
              {CHESS_TIME_CONTROLS.map(tc => (
                <button
                  key={tc.id}
                  type="button"
                  disabled={!isHost}
                  className={`cm-tc-btn ${room.timeControl === tc.id ? 'is-selected' : ''}`}
                  onClick={() => actions.updateRoomConfig({ timeControl: tc.id })}
                >
                  <strong>{tc.label}</strong>
                  <span>{tc.category.toUpperCase()}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="cm-config-group">
            <label>Pilihan Bidak Host</label>
            <div className="cm-side-picker">
              {[
                { id: 'random', label: '🎲 Acak' },
                { id: 'w', label: '♔ Putih' },
                { id: 'b', label: '♚ Hitam' }
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!isHost}
                  className={`cm-side-btn ${room.preferredSide === opt.id ? 'is-selected' : ''}`}
                  onClick={() => actions.updateRoomConfig({ preferredSide: opt.id })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Slot Kedua Pemain */}
        <div className="cm-lobby-slots">
          <div className={`cm-lobby-slot ${mePlayer?.ready ? 'is-ready' : ''}`}>
            <PlayerAvatar player={mePlayer || currentUser || { name: 'Kamu' }} size={48} />
            <div className="cm-lobby-slot__info">
              <strong>{mePlayer?.name || currentUser?.name} (Kamu)</strong>
              <span>Rating Elo: {mePlayer?.rating || myRating}</span>
            </div>
            <span className={`badge ${mePlayer?.ready ? 'badge--success' : 'badge--muted'}`}>
              {mePlayer?.ready ? '✓ Siap' : 'Belum Siap'}
            </span>
          </div>

          <div className="cm-lobby-vs">VS</div>

          <div className={`cm-lobby-slot ${opponentPlayer?.ready ? 'is-ready' : ''}`}>
            {opponentPlayer ? (
              <>
                <PlayerAvatar player={opponentPlayer} size={48} />
                <div className="cm-lobby-slot__info">
                  <strong>{opponentPlayer.name}</strong>
                  <span>Rating Elo: {opponentPlayer.rating || 1200}</span>
                </div>
                <span className={`badge ${opponentPlayer.ready ? 'badge--success' : 'badge--muted'}`}>
                  {opponentPlayer.ready ? '✓ Siap' : 'Belum Siap'}
                </span>
              </>
            ) : (
              <div className="cm-lobby-slot__empty">
                <span>Menunggu pemain kedua bergabung dengan kode <strong>{room.code}</strong>...</span>
                <button type="button" className="btn btn--secondary btn--xs" style={{ marginTop: '8px' }} onClick={handleShareRoom}>
                  🔗 {shareFeedback ? `✓ ${shareFeedback}` : 'Bagikan Link Room'}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="cm-private-lobby__footer">
          <div className="turn-panel__toolbar" style={{ width: '100%', marginBottom: '0.6rem' }}>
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

          <button
            type="button"
            className={`btn btn--lg btn--block ${mePlayer?.ready ? 'btn--ghost' : 'btn--primary'}`}
            onClick={() => actions.toggleReady(!mePlayer?.ready)}
          >
            {mePlayer?.ready ? 'Batal Siap' : '✓ Siap Bermain!'}
          </button>
          <p className="cm-private-lobby__note">
            Pertandingan otomatis dimulai segera setelah kedua pemain menekan tombol Siap.
          </p>
        </div>
      </div>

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
    </div>
  );
}