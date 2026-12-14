import { useEffect, useRef, useState } from 'react';
import Icon from '../../../../shared/components/Icon';
import { sound } from '../../../../shared/audio/sound';
import { UserAvatar, GroupAvatar } from './GroupAvatars';
import { ROLE_BADGE_CLASS, ROLE_LABELS } from '../../groupUtils';

export default function GroupMembersTab({ detail, currentUser, social, onDetailUpdated, onGroupLeftOrDeleted, onViewProfile }) {
  const [inviteUsername, setInviteUsername] = useState('');
  const [inviting, setInviting] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState(detail?.name || '');
  const [savingName, setSavingName] = useState(false);
  const [uploadingGroupAvatar, setUploadingGroupAvatar] = useState(false);
  const [busyUserId, setBusyUserId] = useState('');
  const [confirmAction, setConfirmAction] = useState(null); // 'leave' | 'delete' | null
  const [feedback, setFeedback] = useState(null);
  const groupAvatarInputRef = useRef(null);

  useEffect(() => {
    setNewName(detail?.name || '');
  }, [detail?.name]);

  if (!detail) {
    return (
      <p className="state-msg" role="status">
        <span className="spinner" aria-hidden="true" /> Memuat anggota grup...
      </p>
    );
  }

  const myRole = detail.role;
  const isOwner = myRole === 'owner';
  const isAdmin = myRole === 'admin';
  const canRename = isOwner || isAdmin;
  const members = detail.members || [];
  const pendingInvites = detail.pendingInvites || [];
  const friends = social.friends || [];
  const memberIds = new Set(members.map(m => m.userId));
  const pendingInviteeIds = new Set(pendingInvites.map(inv => inv.invitee?.userId).filter(Boolean));

  const handleQuickInviteFriend = async friend => {
    if (!friend?.username || busyUserId === friend.userId || inviting) return;
    sound.playClick();
    setBusyUserId(friend.userId);
    setFeedback(null);
    try {
      await social.actions.inviteToGroup(detail.id, friend.username);
      setFeedback({ type: 'success', text: `Undangan grup dikirim ke ${friend.name} (@${friend.username}).` });
      onDetailUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusyUserId('');
    }
  };

  const handleInvite = async e => {
    e.preventDefault();
    const clean = inviteUsername.trim().replace(/^@/, '');
    if (!clean || inviting) return;
    sound.playClick();
    setInviting(true);
    setFeedback(null);
    try {
      await social.actions.inviteToGroup(detail.id, clean);
      setInviteUsername('');
      setFeedback({ type: 'success', text: `Undangan grup dikirim ke @${clean}.` });
      onDetailUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setInviting(false);
    }
  };

  const handleRename = async e => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean || savingName) return;
    sound.playClick();
    setSavingName(true);
    setFeedback(null);
    try {
      const updated = await social.actions.renameGroup(detail.id, clean);
      setEditingName(false);
      setFeedback({ type: 'success', text: 'Nama grup berhasil diperbarui.' });
      onDetailUpdated(updated);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSavingName(false);
    }
  };

  const handleToggleAdmin = async member => {
    const nextRole = member.role === 'admin' ? 'member' : 'admin';
    sound.playClick();
    setBusyUserId(member.userId);
    setFeedback(null);
    try {
      const updated = await social.actions.setMemberRole(detail.id, member.userId, nextRole);
      setFeedback({
        type: 'success',
        text:
          nextRole === 'admin'
            ? `${member.name} diangkat menjadi Admin.`
            : `${member.name} diturunkan menjadi Member.`
      });
      onDetailUpdated(updated);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusyUserId('');
    }
  };

  const handleKick = async member => {
    sound.playClick();
    setBusyUserId(member.userId);
    setFeedback(null);
    try {
      await social.actions.removeMember(detail.id, member.userId);
      setFeedback({ type: 'success', text: `${member.name} dikeluarkan dari grup.` });
      onDetailUpdated();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusyUserId('');
    }
  };

  const handleLeaveGroup = async () => {
    if (!currentUser) return;
    sound.playClick();
    setBusyUserId(currentUser.id);
    setFeedback(null);
    try {
      await social.actions.removeMember(detail.id, currentUser.id);
      onGroupLeftOrDeleted('Kamu telah keluar dari grup.');
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
      setBusyUserId('');
    }
  };

  const handleDeleteGroup = async () => {
    sound.playClick();
    setBusyUserId('delete-group');
    setFeedback(null);
    try {
      await social.actions.deleteGroup(detail.id);
      onGroupLeftOrDeleted('Grup berhasil dihapus.');
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
      setBusyUserId('');
    }
  };

  const handleSelectGroupAvatar = async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploadingGroupAvatar) return;
    sound.playClick();
    setUploadingGroupAvatar(true);
    setFeedback(null);
    try {
      const updated = await social.actions.uploadGroupAvatar(detail.id, file);
      if (!updated) return;
      sound.playWin();
      setFeedback({
        type: 'success',
        text: 'Foto profil (ava) grup berhasil dikompres dan diperbarui!'
      });
      onDetailUpdated(updated);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setUploadingGroupAvatar(false);
    }
  };

  return (
    <div className="social-stack">
      {feedback && (
        <p
          className={`alert alert--${feedback.type === 'success' ? 'success' : 'error'}`}
          role={feedback.type === 'success' ? 'status' : 'alert'}
        >
          {feedback.text}
        </p>
      )}

      {canRename && (
        <section className="social-section">
          <div className="group-avatar-bar">
            <div className="group-avatar-bar__info">
              <GroupAvatar group={detail} className="social-avatar social-avatar--lg" size={48} />
              <div>
                <strong>Foto profil grup</strong>
                <p className="muted">Owner & Admin bisa mengganti foto ava grup (otomatis dikompres WebP)</p>
              </div>
            </div>
            <div>
              <input
                ref={groupAvatarInputRef}
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={handleSelectGroupAvatar}
                tabIndex={-1}
              />
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={uploadingGroupAvatar}
                onClick={() => groupAvatarInputRef.current?.click()}
              >
                <Icon name="camera" size={15} />
                <span>{uploadingGroupAvatar ? 'Mengunggah...' : 'Ganti foto ava grup'}</span>
              </button>
            </div>
          </div>

          {editingName ? (
            <form className="social-inline-form" onSubmit={handleRename}>
              <label htmlFor="rename-group-input" className="sr-only">
                Nama grup baru
              </label>
              <input
                id="rename-group-input"
                type="text"
                className="input"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                minLength={3}
                maxLength={40}
                disabled={savingName}
                placeholder="Nama grup (3–40 karakter)"
              />
              <button
                type="submit"
                className="btn btn--primary btn--sm"
                disabled={savingName || newName.trim().length < 3}
              >
                {savingName ? 'Menyimpan...' : 'Simpan'}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={savingName}
                onClick={() => {
                  setEditingName(false);
                  setNewName(detail.name);
                }}
              >
                Batal
              </button>
            </form>
          ) : (
            <div className="group-rename-bar">
              <div>
                <span className="muted">Nama grup: </span>
                <strong>{detail.name}</strong>
              </div>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setEditingName(true)}
              >
                Ganti nama
              </button>
            </div>
          )}
        </section>
      )}

      <section className="social-section" aria-labelledby="invite-friends-list-title">
        <div className="section-head">
          <h3 id="invite-friends-list-title" className="panel-section__title">
            Undang dari daftar teman
          </h3>
          <span className="badge">{friends.length}</span>
        </div>
        {friends.length === 0 ? (
          <p className="social-empty muted">
            Belum ada teman di daftar temanmu. Kamu tetap bisa mengundang memakai username di bawah.
          </p>
        ) : (
          <ul className="social-list">
            {friends.map(f => {
              const alreadyMember = memberIds.has(f.userId);
              const alreadyPending = pendingInviteeIds.has(f.userId);
              return (
                <li key={f.userId} className="social-row">
                  <div className="social-avatar-wrap">
                    <UserAvatar user={f} />
                    <span
                      className={`status-dot ${f.online ? 'status-dot--online' : 'status-dot--offline'}`}
                      title={f.online ? 'Online' : 'Offline'}
                      aria-hidden="true"
                    />
                  </div>
                  <div className="social-row__info">
                    <strong>
                      {onViewProfile ? (
                        <button
                          type="button"
                          className="user-link"
                          onClick={() => {
                            sound.playClick();
                            onViewProfile(f.userId);
                          }}
                        >
                          {f.name}
                        </button>
                      ) : (
                        f.name
                      )}
                    </strong>
                    <span className="muted">
                      @{f.username} · {f.online ? 'Online' : 'Offline'}
                    </span>
                  </div>
                  <div className="social-row__actions">
                    {alreadyMember ? (
                      <span className="badge">Sudah anggota</span>
                    ) : alreadyPending ? (
                      <span className="badge">Menunggu</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={busyUserId === f.userId || inviting}
                        onClick={() => handleQuickInviteFriend(f)}
                      >
                        <Icon name="user-plus" size={15} />
                        <span>{busyUserId === f.userId ? 'Mengundang...' : 'Undang'}</span>
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="social-section" aria-labelledby="invite-member-title">
        <h3 id="invite-member-title" className="panel-section__title">
          Undang via username lainnya
        </h3>
        <form className="social-inline-form" onSubmit={handleInvite}>
          <label htmlFor="group-invite-username" className="sr-only">
            Username pemain
          </label>
          <input
            id="group-invite-username"
            type="text"
            className="input"
            placeholder="Ketik @username pemain..."
            value={inviteUsername}
            onChange={e => setInviteUsername(e.target.value)}
            disabled={inviting}
            autoComplete="off"
            autoCapitalize="none"
          />
          <button
            type="submit"
            className="btn btn--primary"
            disabled={inviting || !inviteUsername.trim()}
          >
            {inviting ? 'Mengundang...' : 'Undang'}
          </button>
        </form>
      </section>

      {pendingInvites.length > 0 && (
        <section className="social-section" aria-labelledby="pending-group-invites-title">
          <div className="section-head">
            <h3 id="pending-group-invites-title" className="panel-section__title">
              Undangan tertunda
            </h3>
            <span className="badge">{pendingInvites.length}</span>
          </div>
          <ul className="social-list">
            {pendingInvites.map(inv => (
              <li key={inv.id} className="social-row">
                <UserAvatar user={inv.invitee} />
                <div className="social-row__info">
                  <strong>{inv.invitee?.name}</strong>
                  <span className="muted">
                    @{inv.invitee?.username} · Diundang oleh {inv.inviter?.name || 'anggota'}
                  </span>
                </div>
                <span className="badge">Menunggu</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="social-section" aria-labelledby="group-members-title">
        <div className="section-head">
          <h3 id="group-members-title" className="panel-section__title">
            Daftar anggota
          </h3>
          <span className="badge">{members.length}</span>
        </div>
        <ul className="social-list">
          {members.map(m => {
            const isMe = currentUser && m.userId === currentUser.id;
            const canKick =
              !isMe && (isOwner || (isAdmin && m.role === 'member'));
            const canChangeRole = isOwner && !isMe && m.role !== 'owner';

            return (
              <li key={m.userId} className="social-row">
                <div className="social-avatar-wrap">
                  <UserAvatar user={m} />
                  <span
                    className={`status-dot ${m.online ? 'status-dot--online' : 'status-dot--offline'}`}
                    title={m.online ? 'Online' : 'Offline'}
                    aria-hidden="true"
                  />
                </div>
                <div className="social-row__info">
                  <strong className="social-row__title">
                    {onViewProfile ? (
                      <button
                        type="button"
                        className="user-link"
                        onClick={() => {
                          sound.playClick();
                          onViewProfile(m.userId);
                        }}
                      >
                        {m.name}
                      </button>
                    ) : (
                      m.name
                    )}
                    {isMe && <span className="badge">Kamu</span>}
                    <span className={ROLE_BADGE_CLASS[m.role] || 'badge'}>
                      {ROLE_LABELS[m.role] || m.role}
                    </span>
                  </strong>
                  <span className="muted">
                    @{m.username} · {m.online ? 'Online' : 'Offline'} · Klik nama lihat profil
                  </span>
                </div>
                {(canChangeRole || canKick) && (
                  <div className="social-row__actions">
                    {canChangeRole && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        disabled={busyUserId === m.userId}
                        onClick={() => handleToggleAdmin(m)}
                      >
                        {m.role === 'admin' ? 'Turunkan Admin' : 'Jadikan Admin'}
                      </button>
                    )}
                    {canKick && (
                      <button
                        type="button"
                        className="btn btn--danger btn--sm"
                        disabled={busyUserId === m.userId}
                        onClick={() => handleKick(m)}
                      >
                        Keluarkan
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="social-section social-danger-zone">
        {isOwner ? (
          confirmAction === 'delete' ? (
            <div className="confirm-bar">
              <span>Yakin ingin menghapus grup ini secara permanen?</span>
              <div className="social-row__actions">
                <button
                  type="button"
                  className="btn btn--danger btn--sm"
                  disabled={busyUserId === 'delete-group'}
                  onClick={handleDeleteGroup}
                >
                  Ya, hapus grup
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setConfirmAction(null)}
                >
                  Batal
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn--danger btn--block"
              onClick={() => setConfirmAction('delete')}
            >
              Hapus grup
            </button>
          )
        ) : confirmAction === 'leave' ? (
          <div className="confirm-bar">
            <span>Yakin ingin keluar dari grup {detail.name}?</span>
            <div className="social-row__actions">
              <button
                type="button"
                className="btn btn--danger btn--sm"
                disabled={busyUserId === currentUser?.id}
                onClick={handleLeaveGroup}
              >
                Ya, keluar grup
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setConfirmAction(null)}
              >
                Batal
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn--danger btn--block"
            onClick={() => setConfirmAction('leave')}
          >
            Keluar grup
          </button>
        )}
      </section>
    </div>
  );
}