import { useEffect, useMemo, useRef, useState } from 'react';
import { sound } from '../../../shared/audio/sound';
import { copyOrShareRoom } from '../../../shared/utils/shareRoom';

const FEEDBACK_MS = 3500;

// Logika undangan room yang sama untuk semua lobby: undang satu teman, undang semua online, dan kirim
// link room ke grup atau chat pribadi. Server tetap menjadi pihak yang memeriksa aturan (kursi, teman,
// anggota grup); hook ini hanya menyiapkan daftar dan menampilkan hasilnya.
//
// Argumen:
//   social         objek dari useSocial (friends, groups, actions). Null bila pemain belum login.
//   game           nilai ?game= untuk link room: ludo | quiz | chess | snakes | echo
//   roomCode       kode room aktif
//   groupId        id grup bila room adalah Match Grup (null bila bukan)
//   myUserId       userId pemain sendiri (tidak pernah ditawari undangan)
//   memberUserIds  userId pemain yang sudah ada di room
//   seatsUsed, seatsMax  jumlah pemain dan kapasitas room
export function useRoomInvite({
  social,
  game,
  roomCode,
  myUserId = null,
  groupId = null,
  memberUserIds = [],
  seatsUsed = 0,
  seatsMax = 2
}) {
  const [groupMembers, setGroupMembers] = useState([]);
  const [inviteStatus, setInviteStatus] = useState({});
  const [inviteError, setInviteError] = useState('');
  const [invitingAll, setInvitingAll] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);
  const [feedback, setFeedback] = useState('');
  const feedbackTimer = useRef(null);

  const getGroupFn = social?.actions?.getGroup;
  const friends = useMemo(() => (Array.isArray(social?.friends) ? social.friends : []), [social?.friends]);

  useEffect(() => {
    return () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    };
  }, []);

  // Room grup: daftar kandidat diambil dari anggota grup, bukan dari daftar teman.
  useEffect(() => {
    if (!groupId || !getGroupFn) {
      setGroupMembers([]);
      return undefined;
    }
    let cancelled = false;
    getGroupFn(groupId)
      .then(group => {
        if (!cancelled && Array.isArray(group?.members)) setGroupMembers(group.members);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [groupId, getGroupFn]);

  const showFeedback = message => {
    setFeedback(message);
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setFeedback(''), FEEDBACK_MS);
  };

  const seatsLeft = Math.max(0, seatsMax - seatsUsed);
  const roomFull = seatsLeft === 0;

  // Kandidat: pemain yang belum ada di room dan bukan diri sendiri. Yang online ditampilkan lebih dulu.
  const invitable = useMemo(() => {
    const inRoom = new Set(memberUserIds.filter(Boolean));
    const pool = groupId ? groupMembers : friends;
    return pool
      .filter(u => u?.userId && u.userId !== myUserId && !inRoom.has(u.userId))
      .sort((a, b) => Number(!!b.online) - Number(!!a.online));
  }, [groupId, groupMembers, friends, memberUserIds, myUserId]);

  const inviteFriend = async userId => {
    if (!social?.actions?.inviteToRoom) return;
    sound.playClick();
    setInviteError('');
    setInviteStatus(prev => ({ ...prev, [userId]: 'sending' }));
    try {
      await social.actions.inviteToRoom(userId);
      setInviteStatus(prev => ({ ...prev, [userId]: 'sent' }));
      setTimeout(() => {
        setInviteStatus(prev => {
          const next = { ...prev };
          delete next[userId];
          return next;
        });
      }, 4000);
    } catch (err) {
      setInviteStatus(prev => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      setInviteError(err.message);
    }
  };

  // Tanpa teman online, link room disalin supaya bisa dibagikan sendiri.
  const inviteAllOnline = async () => {
    if (!social?.actions?.inviteAllToRoom) return;
    sound.playClick();
    setInviteError('');
    setInvitingAll(true);
    try {
      const res = await social.actions.inviteAllToRoom();
      if (res?.ok && res.invitedCount > 0) {
        showFeedback(`Undangan dikirim ke ${res.invitedCount} teman online!`);
        return;
      }
      if (!res?.ok && res?.error) {
        setInviteError(res.error);
        return;
      }
      const shared = await copyOrShareRoom({ game, roomCode });
      if (shared.status === 'copied') showFeedback('Tidak ada teman online — link undangan tersalin!');
    } catch (err) {
      setInviteError(err?.message || 'Gagal mengirim undangan.');
    } finally {
      setInvitingAll(false);
    }
  };

  // target berbentuk 'group:<id>' atau 'dm:<userId>' (nilai dari opsi pada daftar chatOptions).
  const chatOptions = useMemo(() => {
    const groupOptions = (Array.isArray(social?.groups) ? social.groups : []).map(g => ({
      value: `group:${g.id}`,
      label: `Grup · ${g.name}`
    }));
    const dmOptions = friends.map(f => ({ value: `dm:${f.userId}`, label: `Chat · ${f.name}` }));
    return [...groupOptions, ...dmOptions];
  }, [social?.groups, friends]);

  const sendLinkToChat = async target => {
    if (!social?.actions?.shareRoomToChat || !target) return false;
    const text = String(target);
    const sep = text.indexOf(':');
    const type = text.slice(0, sep);
    const id = text.slice(sep + 1);
    if (sep <= 0 || !id) return false;
    sound.playClick();
    setInviteError('');
    setSendingChat(true);
    try {
      await social.actions.shareRoomToChat({ type: type === 'group' ? 'group' : 'dm', id });
      showFeedback(type === 'group' ? 'Link room terkirim ke grup!' : 'Link room terkirim ke chat!');
      return true;
    } catch (err) {
      setInviteError(err?.message || 'Gagal mengirim link room.');
      return false;
    } finally {
      setSendingChat(false);
    }
  };

  return {
    invitable,
    roomFull,
    seatsLeft,
    inviteStatus,
    inviteError,
    invitingAll,
    sendingChat,
    feedback,
    chatOptions,
    inviteFriend,
    inviteAllOnline,
    sendLinkToChat
  };
}
