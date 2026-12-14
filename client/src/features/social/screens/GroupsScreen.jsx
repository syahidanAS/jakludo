import { useCallback, useEffect, useState } from 'react';
import Modal from '../../../shared/components/Modal';
import Icon from '../../../shared/components/Icon';
import { sound } from '../../../shared/audio/sound';
import { useBackHandler } from '../../../backHandlers';
import { GroupAvatar } from '../components/groups/GroupAvatars';
import { ROLE_BADGE_CLASS, ROLE_LABELS, previewLastMessage } from '../groupUtils';
import GroupChatTab from '../components/groups/GroupChatTab';
import GroupMembersTab from '../components/groups/GroupMembersTab';
import GroupLeaderboardTab from '../components/groups/GroupLeaderboardTab';
import GroupMatchGamePicker from '../components/groups/GroupMatchGamePicker';

// -------------------- Komponen Utama Grup --------------------

export default function GroupsScreen({
  isOpen,
  onClose,
  asPage = false,
  currentUser,
  social,
  gameActions,
  quizActions,
  snakesActions,
  onSelectGameMode,
  onJoinRoom,
  onViewProfile,
  onOpenAuth
}) {
  const [activeGroupId, setActiveGroupId] = useState(null);
  const [groupDetail, setGroupDetail] = useState(null);
  const [activeTab, setActiveTab] = useState('chat'); // 'chat' | 'members' | 'leaderboard'
  const [newGroupName, setNewGroupName] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyInviteId, setBusyInviteId] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [showMatchGamePicker, setShowMatchGamePicker] = useState(false);

  const { groups, groupInvites, groupsLoading, actions } = social;

  const loadDetail = useCallback(
    async id => {
      if (!id) return;
      try {
        const d = await actions.getGroup(id);
        setGroupDetail(d);
      } catch (err) {
        setFeedback({ type: 'error', text: err.message });
      }
    },
    [actions]
  );

  useEffect(() => {
    if (isOpen && currentUser && activeGroupId) {
      loadDetail(activeGroupId);
    }
  }, [isOpen, currentUser, activeGroupId, loadDetail]);

  // Dengarkan perubahan grup atau penghapusan grup saat sedang dibuka
  useEffect(() => {
    return social.subscribeGroupEvents((event, payload) => {
      if (event === 'group:updated' && payload?.groupId === activeGroupId) {
        loadDetail(activeGroupId);
      }
      if (event === 'group:removed' && payload?.groupId === activeGroupId) {
        setActiveGroupId(null);
        setGroupDetail(null);
        setFeedback({ type: 'error', text: 'Grup telah dihapus atau kamu dikeluarkan dari grup.' });
      }
    });
  }, [activeGroupId, social, loadDetail]);

  const openGroup = groupId => {
    sound.playClick();
    setFeedback(null);
    setActiveGroupId(groupId);
    setActiveTab('chat');
    setGroupDetail(null);
    loadDetail(groupId);
  };

  const backToList = notice => {
    sound.playClick();
    setActiveGroupId(null);
    setGroupDetail(null);
    setFeedback(typeof notice === 'string' && notice ? { type: 'success', text: notice } : null);
  };
  useBackHandler(isOpen && !!activeGroupId, () => backToList());

  const handleCreateGroup = async e => {
    e.preventDefault();
    const clean = newGroupName.trim();
    if (clean.length < 3 || creating) return;
    sound.playClick();
    setCreating(true);
    setFeedback(null);
    try {
      const created = await actions.createGroup(clean);
      setNewGroupName('');
      sound.playWin();
      setActiveGroupId(created.id);
      setGroupDetail(created);
      setActiveTab('chat');
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setCreating(false);
    }
  };

  const handleAcceptInvite = async inv => {
    sound.playClick();
    setBusyInviteId(inv.id);
    setFeedback(null);
    try {
      const joined = await actions.acceptGroupInvite(inv.id);
      sound.playJoinNotification();
      if (joined?.id) {
        setActiveGroupId(joined.id);
        setGroupDetail(joined);
        setActiveTab('chat');
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusyInviteId('');
    }
  };

  const handleDeclineInvite = async inv => {
    sound.playClick();
    setBusyInviteId(inv.id);
    setFeedback(null);
    try {
      await actions.declineGroupInvite(inv.id);
      setFeedback({ type: 'success', text: `Undangan grup ${inv.group?.name || ''} ditolak.` });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusyInviteId('');
    }
  };

  const handleCreateGroupMatch = () => {
    if (!activeGroupId) return;
    sound.playClick();
    setShowMatchGamePicker(true);
  };

  const handleConfirmCreateGroupMatch = selectedGame => {
    if (!activeGroupId) return;
    setShowMatchGamePicker(false);
    if (selectedGame === 'quiz') {
      onSelectGameMode?.('quiz');
      quizActions?.createRoom?.(activeGroupId);
    } else if (selectedGame === 'snakes') {
      onSelectGameMode?.('snakes');
      snakesActions?.createPrivateRoom?.({ groupId: activeGroupId, maxPlayers: 4 });
    } else {
      onSelectGameMode?.('ludo');
      gameActions.createRoom(activeGroupId);
    }
    onClose();
  };

  // Dipakai tombol "Gabung match" dan kartu undangan room di chat. onJoinRoom mendukung semua game undangan.
  const handleJoinMatch = (matchCode, matchGameType = 'ludo') => {
    if (!matchCode) return;
    if (onJoinRoom) {
      onJoinRoom(matchCode, matchGameType);
    } else if (matchGameType === 'quiz') {
      onSelectGameMode?.('quiz');
      quizActions?.joinRoomByCode?.(matchCode);
    } else if (matchGameType === 'snakes') {
      onSelectGameMode?.('snakes');
      snakesActions?.joinRoomByCode?.(matchCode);
    } else {
      onSelectGameMode?.('ludo');
      gameActions.joinRoom(matchCode);
    }
    onClose();
  };

  const activeSummary = groups.find(g => g.id === activeGroupId);
  const currentGroupName = groupDetail?.name || activeSummary?.name || 'Detail Grup';
  const currentGroupRole = groupDetail?.role || activeSummary?.role || 'member';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      asPage={asPage}
      size="lg"
      className={
        activeGroupId
          ? `groups-modal--detail ${activeTab === 'chat' ? 'groups-modal--chat' : ''}`
          : ''
      }
      icon="💬"
      title={activeGroupId ? currentGroupName : 'Grup & Chat'}
      subtitle={
        !currentUser
          ? 'Masuk akun untuk membuat grup, ngobrol, dan main Match Grup.'
          : activeGroupId
          ? `Peranmu: ${ROLE_LABELS[currentGroupRole] || currentGroupRole} · ${
              groupDetail?.members?.length ?? activeSummary?.memberCount ?? 1
            } anggota`
          : `${groups.length} grup diikuti · Buat grup untuk ngobrol & tanding khusus anggota`
      }
    >
      {!currentUser ? (
        <div className="state-msg">
          <p>Masuk atau daftar akun PlayGo dulu untuk bergabung ke grup dan chat bersama teman.</p>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              sound.playClick();
              onClose();
              onOpenAuth?.();
            }}
          >
            Masuk atau daftar
          </button>
        </div>
      ) : activeGroupId ? (
        <div className="group-detail">
          <div className="group-detail__bar">
            <div className="group-detail__bar-left">
              <button type="button" className="btn btn--secondary btn--sm group-detail__back" aria-label="Semua grup" onClick={() => backToList()}>
                <Icon name="arrow-left" size={16} />
                <span className="group-detail__back-label">Semua grup</span>
              </button>
              <div className="group-detail__identity">
                <GroupAvatar group={groupDetail || activeSummary} size={36} />
                <div>
                  <strong>{currentGroupName}</strong>
                  <span className="muted">
                    {groupDetail?.members?.length ?? activeSummary?.memberCount ?? 1} anggota
                  </span>
                </div>
              </div>
            </div>
            <button type="button" className="btn btn--primary btn--sm" onClick={handleCreateGroupMatch}>
              <Icon name="dice" size={16} />
              <span className="group-detail__match-label">Buat match grup</span>
              <span className="group-detail__match-label--short">Match</span>
            </button>
          </div>

          {showMatchGamePicker && (
            <GroupMatchGamePicker
              groupName={currentGroupName}
              onCancel={() => setShowMatchGamePicker(false)}
              onSelect={handleConfirmCreateGroupMatch}
            />
          )}

          <div className="tabs tabs--three" role="tablist" aria-label="Menu grup">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chat'}
              className="tabs__tab"
              onClick={() => {
                sound.playClick();
                setActiveTab('chat');
              }}
            >
              <Icon name="chat" size={16} />
              <span>Chat</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'members'}
              className="tabs__tab"
              onClick={() => {
                sound.playClick();
                setActiveTab('members');
              }}
            >
              <Icon name="friends" size={16} />
              <span>Anggota</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'leaderboard'}
              className="tabs__tab"
              onClick={() => {
                sound.playClick();
                setActiveTab('leaderboard');
              }}
            >
              <Icon name="trophy" size={16} />
              <span>Peringkat</span>
            </button>
          </div>

          {activeTab === 'chat' && (
            <GroupChatTab
              groupId={activeGroupId}
              currentUser={currentUser}
              social={social}
              onJoinMatch={handleJoinMatch}
              onViewProfile={onViewProfile}
            />
          )}

          {activeTab === 'members' && (
            <GroupMembersTab
              detail={groupDetail}
              currentUser={currentUser}
              social={social}
              onDetailUpdated={updated => {
                if (updated && updated.id) setGroupDetail(updated);
                else loadDetail(activeGroupId);
              }}
              onGroupLeftOrDeleted={msg => backToList(msg)}
              onViewProfile={onViewProfile}
            />
          )}

          {activeTab === 'leaderboard' && (
            <GroupLeaderboardTab
              groupId={activeGroupId}
              currentUser={currentUser}
              social={social}
              onCreateGroupMatch={handleCreateGroupMatch}
              onViewProfile={onViewProfile}
            />
          )}
        </div>
      ) : (
        <div className="social-stack">
          <form className="social-inline-form" onSubmit={handleCreateGroup}>
            <label htmlFor="create-group-name" className="sr-only">
              Nama grup baru
            </label>
            <input
              id="create-group-name"
              type="text"
              className="input"
              placeholder="Nama grup baru (3–40 karakter)..."
              minLength={3}
              maxLength={40}
              value={newGroupName}
              onChange={e => setNewGroupName(e.target.value)}
              disabled={creating}
            />
            <button
              type="submit"
              className="btn btn--primary"
              disabled={creating || newGroupName.trim().length < 3}
            >
              {creating ? 'Membuat...' : 'Buat grup'}
            </button>
          </form>

          {feedback && (
            <p
              className={`alert alert--${feedback.type === 'success' ? 'success' : 'error'}`}
              role={feedback.type === 'success' ? 'status' : 'alert'}
            >
              {feedback.text}
            </p>
          )}

          {groupInvites.length > 0 && (
            <section className="social-section" aria-labelledby="group-invites-title">
              <div className="section-head">
                <h3 id="group-invites-title" className="panel-section__title">
                  Undangan grup masuk
                </h3>
                <span className="badge badge--brand">{groupInvites.length}</span>
              </div>
              <ul className="social-list">
                {groupInvites.map(inv => (
                  <li key={inv.id} className="social-row">
                    <GroupAvatar group={inv.group} fallbackIcon="chat" />
                    <div className="social-row__info">
                      <strong>{inv.group?.name || 'Grup'}</strong>
                      <span className="muted">
                        {inv.group?.memberCount || 1} anggota · Diundang oleh{' '}
                        {inv.inviter?.name || `@${inv.inviter?.username}`}
                      </span>
                    </div>
                    <div className="social-row__actions">
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={busyInviteId === inv.id}
                        onClick={() => handleAcceptInvite(inv)}
                      >
                        Terima
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled={busyInviteId === inv.id}
                        onClick={() => handleDeclineInvite(inv)}
                      >
                        Tolak
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="social-section" aria-labelledby="my-groups-title">
            <div className="section-head">
              <h3 id="my-groups-title" className="panel-section__title">
                Grup kamu
              </h3>
              <span className="badge">{groups.length}</span>
            </div>

            {groupsLoading && groups.length === 0 ? (
              <p className="state-msg" role="status">
                <span className="spinner" aria-hidden="true" /> Memuat daftar grup...
              </p>
            ) : groups.length === 0 ? (
              <p className="social-empty muted">
                Kamu belum bergabung di grup mana pun. Buat grup baru di atas dan undang temanmu!
              </p>
            ) : (
              <ul className="social-list">
                {groups.map(g => (
                  <li key={g.id}>
                    <button
                      type="button"
                      className="group-card card"
                      onClick={() => openGroup(g.id)}
                    >
                      <GroupAvatar group={g} />
                      <span className="group-card__info">
                        <span className="group-card__head">
                          <strong>{g.name}</strong>
                          <span className={ROLE_BADGE_CLASS[g.role] || 'badge'}>
                            {ROLE_LABELS[g.role] || g.role}
                          </span>
                          <span className="muted group-card__count">
                            {g.memberCount} anggota
                          </span>
                        </span>
                        <span className="group-card__preview muted">
                          {previewLastMessage(g.lastMessage)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}