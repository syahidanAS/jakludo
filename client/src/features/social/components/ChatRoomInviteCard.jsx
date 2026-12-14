import Icon from '../../../shared/components/Icon';
import { sound } from '../../../shared/audio/sound';
import { roomGameLabel } from '../../../shared/utils/roomGames';

// Kartu undangan room di dalam bubble chat. Pemain cukup menekan "Gabung" tanpa menyalin kode.
export default function ChatRoomInviteCard({ invite, onJoin }) {
  const label = roomGameLabel(invite.gameType);
  return (
    <div className="gmsg__invite">
      <div className="gmsg__invite-info">
        <span className="gmsg__invite-icon" aria-hidden="true">
          <Icon name={label.icon} size={22} />
        </span>
        <div className="gmsg__invite-text">
          <strong>{label.name}</strong>
          <span className="muted">
            Room <span className="code-text">{invite.code}</span>
          </span>
        </div>
      </div>
      <button
        type="button"
        className="btn btn--primary btn--sm gmsg__invite-btn"
        onClick={() => {
          sound.playClick();
          onJoin(invite.code, invite.gameType);
        }}
      >
        Gabung
      </button>
    </div>
  );
}
