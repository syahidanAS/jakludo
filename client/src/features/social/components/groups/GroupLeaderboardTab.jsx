import { useCallback, useEffect, useState } from 'react';
import Icon from '../../../../shared/components/Icon';
import { sound } from '../../../../shared/audio/sound';
import { UserAvatar } from './GroupAvatars';
import { MEDAL_ICONS } from '../../groupUtils';

export default function GroupLeaderboardTab({ groupId, currentUser, social, onCreateGroupMatch, onViewProfile }) {
  const [state, setState] = useState({ status: 'loading', list: [] });

  const loadLeaderboard = useCallback(async () => {
    setState(s => ({ ...s, status: 'loading' }));
    try {
      const list = await social.actions.getGroupLeaderboard(groupId);
      setState({ status: 'ready', list });
    } catch {
      setState(s => ({ ...s, status: 'error' }));
    }
  }, [groupId, social.actions]);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  useEffect(() => {
    return social.subscribeGroupEvents((event, payload) => {
      if (event === 'leaderboard:update' || (event === 'group:leaderboard' && payload?.groupId === groupId)) {
        loadLeaderboard();
      }
    });
  }, [groupId, social, loadLeaderboard]);

  const { status, list } = state;

  return (
    <div className="social-stack">
      <p className="muted">
        Peringkat anggota grup ini mengikuti <strong>skor global</strong> pemain (hasil Match Grup juga masuk ke peringkat global).
      </p>

      {status === 'loading' && list.length === 0 && (
        <p className="state-msg" role="status">
          <span className="spinner" aria-hidden="true" /> Memuat peringkat grup...
        </p>
      )}

      {status === 'error' && (
        <div className="state-msg" role="alert">
          <p>Peringkat grup gagal dimuat.</p>
          <button type="button" className="btn btn--secondary" onClick={loadLeaderboard}>
            Coba lagi
          </button>
        </div>
      )}

      {status === 'ready' && list.length === 0 && (
        <div className="state-msg">
          <p>Belum ada pertandingan grup yang selesai. Mulai match grup pertama sekarang!</p>
          <button type="button" className="btn btn--primary" onClick={onCreateGroupMatch}>
            <Icon name="dice" size={18} />
            <span>Buat match grup</span>
          </button>
        </div>
      )}

      {list.length > 0 && (
        <ol className="lb-list">
          {list.map(p => {
            const isMe = currentUser && p.userId === currentUser.id;
            return (
              <li
                key={p.userId}
                className={`lb-row ${isMe ? 'is-me' : ''} ${p.rank <= 3 ? 'is-top' : ''} ${
                  onViewProfile ? 'lb-row--clickable' : ''
                }`}
                onClick={
                  onViewProfile
                    ? () => {
                        sound.playClick();
                        onViewProfile(p.userId);
                      }
                    : undefined
                }
              >
                <span className="lb-row__rank">
                  {MEDAL_ICONS[p.rank] ? <Icon name={MEDAL_ICONS[p.rank]} size={22} /> : `#${p.rank}`}
                </span>
                <UserAvatar user={p} className="lb-avatar" />
                <span className="lb-row__who">
                  <strong>
                    {p.name} {isMe && <span className="badge">Kamu</span>}
                  </strong>
                  <span className="muted">
                    @{p.username} · {p.matchesPlayed} main · menang {p.winRate}% · Klik lihat profil
                  </span>
                </span>
                <span className="lb-row__stats">
                  <strong>{p.wins}</strong> <span className="muted">menang</span>
                  <span className="lb-row__points">{p.points} poin</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}