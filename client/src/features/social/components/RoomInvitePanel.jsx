import React, { useState } from 'react';
import Icon from '../../../shared/components/Icon';
import { sound } from '../../../shared/audio/sound';
import { useRoomInvite } from '../hooks/useRoomInvite';
import { isAvatarUrl } from './media';

// Panel undangan room yang dipakai semua lobby (Ludo, Chess Master, Monster Quiz, Ular Tangga, Echo race).
// Tampilan mengikuti lobi Ludo: daftar teman/anggota grup dengan tombol Undang, tombol Undang Semua Online,
// dan kirim link room ke grup atau chat pribadi. Panel tidak dirender bila pemain belum login (social null).
export default function RoomInvitePanel({
  social,
  game,
  roomCode,
  myUserId = null,
  groupId = null,
  groupName = '',
  memberUserIds = [],
  seatsUsed = 0,
  seatsMax = 2,
  onOpenFriends,
  onViewProfile
}) {
  const invite = useRoomInvite({
    social,
    game,
    roomCode,
    myUserId,
    groupId,
    memberUserIds,
    seatsUsed,
    seatsMax
  });
  const [chatTarget, setChatTarget] = useState('');

  if (!social) return null;

  const {
    invitable,
    roomFull,
    inviteStatus,
    inviteError,
    invitingAll,
    sendingChat,
    feedback,
    chatOptions,
    inviteFriend,
    inviteAllOnline,
    sendLinkToChat
  } = invite;
  const selectId = `room-invite-chat-${game}`;

  const submitChat = async event => {
    event.preventDefault();
    if (await sendLinkToChat(chatTarget)) setChatTarget('');
  };

  return (
    <div className="room-invite" aria-label={groupId ? `Undang anggota ${groupName}` : 'Undang teman'}>
      <div className="lobby-recruit__toolbar">
        <button type="button" className="btn btn--secondary btn--sm" disabled={invitingAll || roomFull} onClick={inviteAllOnline}>
          <Icon name="user-plus" size={16} />
          <span>{invitingAll ? 'Mengundang...' : 'Undang Semua Online'}</span>
        </button>
        {!groupId && onOpenFriends && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenFriends}>
            <Icon name="friends" size={16} />
            <span>Kelola Teman</span>
          </button>
        )}
      </div>

      {feedback && (
        <p className="room-invite__status" role="status">
          {feedback}
        </p>
      )}

      {inviteError && (
        <p className="alert alert--error" role="alert">
          {inviteError}
        </p>
      )}

      {roomFull && <p className="muted room-invite__hint">Room sudah penuh, undangan tidak bisa dikirim.</p>}

      {invitable.length === 0 ? (
        <p className="social-empty muted">
          {groupId
            ? 'Semua anggota grup sudah berada di room ini atau belum ada anggota lain.'
            : 'Belum ada teman untuk diundang. Tambah teman di menu Teman atau bagikan kode room.'}
        </p>
      ) : (
        <ul className="social-list lobby-friend-list">
          {invitable.map(u => {
            const state = inviteStatus[u.userId];
            return (
              <li key={u.userId} className="social-row">
                <div className="social-avatar-wrap">
                  {isAvatarUrl(u.avatar) ? (
                    <img src={u.avatar} alt="" width="38" height="38" className="social-avatar" />
                  ) : (
                    <span className="social-avatar" aria-hidden="true">
                      {u.name?.slice(0, 1).toUpperCase() || <Icon name="pawn" size={16} />}
                    </span>
                  )}
                  <span className={`status-dot ${u.online ? 'status-dot--online' : 'status-dot--offline'}`} aria-hidden="true" />
                </div>
                <div className="social-row__info">
                  <strong>
                    {onViewProfile ? (
                      <button
                        type="button"
                        className="user-link"
                        onClick={() => {
                          sound.playClick();
                          onViewProfile(u.userId);
                        }}
                      >
                        {u.name}
                      </button>
                    ) : (
                      u.name
                    )}
                  </strong>
                  <span className="muted">
                    @{u.username} ·{' '}
                    <span className={u.online ? 'text-online' : ''}>{u.online ? 'Online' : 'Offline'}</span>
                  </span>
                </div>
                <div className="social-row__actions">
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    disabled={!!state || roomFull}
                    onClick={() => inviteFriend(u.userId)}
                  >
                    {state === 'sending' ? 'Mengirim...' : state === 'sent' ? 'Terkirim ✓' : 'Undang'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {chatOptions.length > 0 && (
        <form className="room-invite__chat" onSubmit={submitChat}>
          <label className="room-invite__chat-label" htmlFor={selectId}>
            Kirim link room ke grup atau chat pribadi
          </label>
          <div className="room-invite__chat-row">
            <select id={selectId} className="room-invite__select" value={chatTarget} onChange={e => setChatTarget(e.target.value)}>
              <option value="">Pilih tujuan</option>
              {chatOptions.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <button type="submit" className="btn btn--secondary btn--sm" disabled={!chatTarget || sendingChat}>
              {sendingChat ? 'Mengirim...' : 'Kirim Link'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
