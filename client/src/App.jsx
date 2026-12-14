import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import AppHeader from './shared/components/AppHeader';
import MobileBottomNav from './shared/components/MobileBottomNav';
import GameHeader from './features/ludo/components/game/GameHeader';
import Toasts from './shared/components/Toasts';
import { ReconnectBar } from './shared/components/NetworkStatus';
import EmailReminderBanner from './shared/components/EmailReminderBanner';
import InstallGuide from './shared/components/InstallGuide';
import FloatingInstallButton from './shared/components/FloatingInstallButton';
import NotificationPrompt from './shared/components/NotificationPrompt';
import EchoCampaignTour from './features/echo/components/EchoCampaignTour';
import SocialOnboardingTour from './features/social/components/SocialOnboardingTour';
import AvatarCropModal from './shared/components/AvatarCropModal';
import Modal from './shared/components/Modal';
import Icon from './shared/components/Icon';
import WeeklyRewardsPromoModal from './features/weekly-rewards/components/WeeklyRewardsPromoModal';
import HomeScreen from './features/hub/screens/HomeScreen';
import LobbyScreen from './features/ludo/screens/LobbyScreen';
import GameScreen from './features/ludo/screens/GameScreen';
import AudioSettingsModal from './features/settings/AudioSettingsModal';
import PlayerProfileModal from './features/social/components/PlayerProfileModal';
import ReferralPromptModal from './features/auth/components/ReferralPromptModal';
import FeedbackModal from './features/feedback/components/FeedbackModal';
import { storage } from './shared/utils/storage';
import { useAuth } from './shared/hooks/useAuth';
import { useGameRoom } from './features/ludo/hooks/useGameRoom';
import { useSocial } from './features/social/hooks/useSocial';
import { useMonsterQuiz } from './features/quiz/hooks/useMonsterQuiz';
import { useChessMaster } from './features/chess/hooks/useChessMaster';
import { useSnakesLadders } from './features/snakes/hooks/useSnakesLadders';
import { useActiveRooms } from './shared/hooks/useActiveRooms';
import { useNetworkStatus } from './shared/hooks/useNetworkStatus';
import { useTheme } from './shared/hooks/useTheme';
import { usePwaInstall } from './shared/hooks/usePwaInstall';
import { useItemCatalog } from './features/shop/items';
import { sound } from './shared/audio/sound';
import { applySeo, gameModeUrl, getInitialGameModeFromUrl } from './seo';
import { runBackHandler } from './backHandlers';
import { createNavigateTo, attachHistorySync } from './app/navigation';
import { preloadDialogs } from './app/lazyScreens';
import AppScreens from './app/AppScreens';
import GlobalModals from './app/GlobalModals';
import VerifyEmailModal from './app/VerifyEmailModal';



// Kode room Balap Mobil Echo dari link (?game=echo&room=KODE). Dipakai sebagai kode pending lobby race.
function echoRoomFromUrl() {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const game = String(params.get('game') || '').toLowerCase();
  return game === 'echo' || game === 'echo-companion' ? String(params.get('room') || '').trim().toUpperCase() : '';
}

export default function App() {
  const [modal, setModal] = useState(null); // 'auth' | 'shop' | 'audio' | 'leaderboard' | 'friends' | 'groups' | null
  const [gameMode, setGameMode] = useState(getInitialGameModeFromUrl); // 'hub' | 'ludo' | 'quiz'
  const [profileUserId, setProfileUserId] = useState('');
  const [profileEditEmail, setProfileEditEmail] = useState(false);
  const [emailAlertDismissed, setEmailAlertDismissed] = useState(false);
  const [initialChatFriendId, setInitialChatFriendId] = useState('');
  const [cropRequest, setCropRequest] = useState(null);
  const [showReferralPrompt, setShowReferralPrompt] = useState(false);
  const [verifyEmailModal, setVerifyEmailModal] = useState(null);
  const [wrSummary, setWrSummary] = useState(null);
  const [showWeeklyPromo, setShowWeeklyPromo] = useState(false);
  const [weeklyRewardsRevision, setWeeklyRewardsRevision] = useState(0);
  const [shopFocus, setShopFocus] = useState(null);
  const [pendingEchoRaceCode, setPendingEchoRaceCode] = useState(echoRoomFromUrl);
  const [feedbackModalState, setFeedbackModalState] = useState(null);
  const feedbackPromptSeenRef = useRef(false);
  const feedbackPromptTimerRef = useRef(null);
  const [audio, setAudio] = useState(sound.getState());
  const [sheet, setSheet] = useState(null); // bottom sheet di layar permainan: 'chat' | 'scores'
  const [leaveRequest, setLeaveRequest] = useState(0); // Back saat bermain Ludo membuka konfirmasi keluar
  const [isMobileView, setIsMobileView] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false
  );
  // Riwayat navigasi: pindah game dan membuka halaman/dialog menambah entri history, jadi tombol Back
  // (browser/HP) kembali ke layar sebelumnya, bukan keluar dari situs. Tiap entri menyimpan entri
  // sebelumnya (back) supaya tombol "kembali" di aplikasi memakai history.back() bila tujuannya sama.
  const navCur = useRef({ mode: gameMode, modal: null });
  const expectingPop = useRef(false);
  const roomRef = useRef({});
  useEffect(() => {
    navCur.current = { mode: gameMode, modal };
  }, [gameMode, modal]);

  const navigateTo = useCallback(createNavigateTo({ navCur, roomRef, expectingPop, setGameMode, setModal }), []);

  const auth = useAuth();
  useEffect(() => {
    setEmailAlertDismissed(false);
  }, [auth.currentUser?.id]);
  const requestAvatarCrop = useCallback(({ file, title, subtitle }) => {
    if (!file || !String(file.type || '').startsWith('image/')) {
      return Promise.reject(new Error('Pilih file gambar yang valid.'));
    }
    return new Promise(resolve => {
      setCropRequest({ file, title, subtitle, resolve });
    });
  }, []);
  const game = useGameRoom({
    authToken: auth.authToken,
    currentUser: auth.currentUser,
    onUpdateUser: auth.setCurrentUser,
    onNeedLogin: () => navigateTo({ modal: 'auth' })
  });
  const quiz = useMonsterQuiz({
    socket: game.socket,
    authToken: auth.authToken,
    currentUser: auth.currentUser,
    onUpdateUser: auth.setCurrentUser,
    onNeedLogin: () => navigateTo({ modal: 'auth' }),
    active: gameMode === 'quiz'
  });
  const chess = useChessMaster({
    socket: game.socket,
    authToken: auth.authToken,
    currentUser: auth.currentUser,
    onUpdateUser: auth.setCurrentUser,
    onNeedLogin: () => navigateTo({ modal: 'auth' }),
    active: gameMode === 'chess'
  });
  const snakes = useSnakesLadders({
    socket: game.socket,
    authToken: auth.authToken,
    currentUser: auth.currentUser,
    onUpdateUser: auth.setCurrentUser,
    onNeedLogin: () => navigateTo({ modal: 'auth' }),
    active: gameMode === 'snakes'
  });
  const social = useSocial({
    socket: game.socket,
    authToken: auth.authToken,
    currentUser: auth.currentUser,
    onUpdateUser: auth.setCurrentUser,
    onCropAvatar: requestAvatarCrop
  });
  const network = useNetworkStatus(game.socket);
  const theme = useTheme();
  const pwa = usePwaInstall({ onBeforePrompt: () => sound.playClick() });
  const activeRooms = useActiveRooms({
    enabled: game.screen === 'home' && (gameMode === 'hub' || gameMode === 'ludo'),
    authToken: auth.authToken
  });
  const itemCatalog = useItemCatalog();

  useEffect(() => sound.subscribe(state => setAudio({ ...state })), []);
  useEffect(preloadDialogs, []);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = e => setIsMobileView(e.matches);
    setIsMobileView(mq.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);
  useEffect(() => {
    if (quiz.room?.code && game.screen === 'home') {
      setGameMode('quiz');
      if (window.history.state?.playgo) window.history.replaceState({ ...window.history.state, mode: 'quiz' }, '');
    }
  }, [quiz.room?.code, game.screen]);
  useEffect(() => {
    if (chess.room?.code && game.screen === 'home') {
      setGameMode('chess');
      if (window.history.state?.playgo) window.history.replaceState({ ...window.history.state, mode: 'chess' }, '');
    }
  }, [chess.room?.code, game.screen]);
  useEffect(() => {
    if (snakes.room?.code && game.screen === 'home') {
      setGameMode('snakes');
      if (window.history.state?.playgo) window.history.replaceState({ ...window.history.state, mode: 'snakes' }, '');
    }
  }, [snakes.room?.code, game.screen]);
  useEffect(() => {
    const activeMode = game.screen === 'room' ? 'ludo' : gameMode;
    const activeCode = game.room?.code || quiz.room?.code || chess.room?.code || snakes.room?.code || null;
    applySeo({ gameMode: activeMode, modal, roomCode: activeCode });
  }, [gameMode, game.screen, game.room?.code, quiz.room?.code, chess.room?.code, snakes.room?.code, modal]);

  // Tangkap ?ref=... dari link referral
  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const refParam = params.get('ref');
        if (refParam && /^\d{6}$/.test(refParam.trim())) {
          storage.set('pending_referral', refParam.trim());
        }
      }
    } catch {}
  }, []);

  // Tangkap ?feedback=1 dari link email broadcast rating & masukan PlayGo
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('feedback') !== '1') return;
      params.delete('feedback');
      const qs = params.toString();
      const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
      try {
        window.history.replaceState(window.history.state, '', cleanUrl);
      } catch {}
      setFeedbackModalState({ defaultGameType: 'general', source: 'home_button' });
    } catch {}
  }, []);

  // Tangkap ?verify_email=<token> dari tautan verifikasi email akun manual
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const params = new URLSearchParams(window.location.search);
    const verifyToken = params.get('verify_email');
    if (!verifyToken) return undefined;

    params.delete('verify_email');
    const qs = params.toString();
    const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
    try {
      window.history.replaceState(window.history.state, '', cleanUrl);
    } catch {}

    let active = true;
    setVerifyEmailModal({
      status: 'loading',
      message: 'Memverifikasi tautan email akun PlayGo kamu...',
      email: '',
      maskedEmail: '',
      resendLoading: false,
      resendNotice: ''
    });

    fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: verifyToken })
    })
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.ok && data?.success && data.user && data.token) {
          auth.loginSuccess(data.user, data.token);
          setVerifyEmailModal({
            status: 'success',
            message: data.message || 'Email berhasil diverifikasi! Akun PlayGo kamu kini sudah aktif.',
            email: data.user.email || '',
            maskedEmail: data.user.email || '',
            resendLoading: false,
            resendNotice: ''
          });
        } else {
          setVerifyEmailModal({
            status: 'error',
            message: data?.error || 'Tautan verifikasi email tidak valid atau sudah kedaluwarsa.',
            email: data?.email || '',
            maskedEmail: data?.maskedEmail || data?.email || '',
            resendLoading: false,
            resendNotice: ''
          });
        }
      })
      .catch(() => {
        if (!active) return;
        setVerifyEmailModal({
          status: 'error',
          message: 'Gagal terhubung ke server untuk memverifikasi email. Silakan coba lagi.',
          email: '',
          maskedEmail: '',
          resendLoading: false,
          resendNotice: ''
        });
      });

    return () => {
      active = false;
    };
  }, []);

  const handleResendFromVerifyModal = useCallback(async () => {
    if (!verifyEmailModal?.email || verifyEmailModal.resendLoading) return;
    setVerifyEmailModal(prev => (prev ? { ...prev, resendLoading: true, resendNotice: '' } : null));
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: verifyEmailModal.email })
      });
      const data = await res.json().catch(() => ({}));
      setVerifyEmailModal(prev =>
        prev
          ? {
              ...prev,
              resendLoading: false,
              resendNotice: data?.message || data?.error || 'Permintaan kirim ulang verifikasi diproses.'
            }
          : null
      );
    } catch {
      setVerifyEmailModal(prev =>
        prev
          ? {
              ...prev,
              resendLoading: false,
              resendNotice: 'Gagal menghubungi server. Silakan coba lagi.'
            }
          : null
      );
    }
  }, [verifyEmailModal]);

  // Munculkan popup referral saat user pertama kali login dan masuk ke platform
  useEffect(() => {
    if (auth.currentUser && !auth.checking && !auth.currentUser.referredBy && !verifyEmailModal) {
      const seenKey = `ref_prompt_seen_${auth.currentUser.id}`;
      if (!storage.get(seenKey)) {
        setShowReferralPrompt(true);
      }
    }
  }, [auth.currentUser, auth.checking, verifyEmailModal]);

  // Ambil status kampanye Weekly Rewards untuk Hub banner & pop up promo kunjungan pertama
  useEffect(() => {
    let active = true;
    const headers = auth.authToken ? { Authorization: `Bearer ${auth.authToken}` } : {};
    fetch('/api/weekly-rewards/status', { headers })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!active || !data?.success) return;
        setWrSummary(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [auth.authToken, auth.currentUser?.id, weeklyRewardsRevision]);

  const markWeeklyPromoSeen = useCallback(campaignId => {
    const cid = campaignId || wrSummary?.campaign?.id;
    if (cid) {
      storage.set(`wr_promo_seen_${cid}`, '1');
    }
  }, [wrSummary?.campaign?.id]);

  // Tampilkan pop up pengumuman campaign Weekly Rewards 1x saat user pertama kali membuka platform
  useEffect(() => {
    const cid = wrSummary?.campaign?.id;
    if (!wrSummary?.enabled || !cid || !['active', 'upcoming'].includes(wrSummary?.eventState)) {
      return undefined;
    }
    if (storage.get(`wr_promo_seen_${cid}`) === '1') {
      return undefined;
    }
    const inAnyRoom =
      game.screen === 'room' || Boolean(quiz.room) || Boolean(chess.room) || Boolean(snakes.room);
    if (
      inAnyRoom ||
      modal ||
      verifyEmailModal ||
      showReferralPrompt ||
      profileUserId ||
      cropRequest ||
      pwa.installGuide
    ) {
      return undefined;
    }
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('verify_email') || params.get('room')) return undefined;
    }

    const timer = setTimeout(() => {
      setShowWeeklyPromo(true);
    }, 450);
    return () => clearTimeout(timer);
  }, [
    wrSummary,
    game.screen,
    quiz.room,
    chess.room,
    snakes.room,
    modal,
    verifyEmailModal,
    showReferralPrompt,
    profileUserId,
    cropRequest,
    pwa.installGuide
  ]);

  const dismissWeeklyPromo = useCallback(() => {
    markWeeklyPromoSeen();
    setShowWeeklyPromo(false);
  }, [markWeeklyPromoSeen]);

  const openWeeklyRewardsFromPromo = useCallback(() => {
    markWeeklyPromoSeen();
    setShowWeeklyPromo(false);
    navigateTo({ modal: 'weekly-rewards' });
  }, [markWeeklyPromoSeen, navigateTo]);

  const handleCloseReferralPrompt = useCallback(() => {
    if (auth.currentUser?.id) {
      storage.set(`ref_prompt_seen_${auth.currentUser.id}`, '1');
    }
    setShowReferralPrompt(false);
  }, [auth.currentUser?.id]);

  const handleReferralClaimSuccess = useCallback(updatedUser => {
    if (updatedUser) {
      auth.setCurrentUser(updatedUser);
      storage.set(`ref_prompt_seen_${updatedUser.id}`, '1');
    }
    storage.remove('pending_referral');
  }, [auth]);

  useEffect(
    () => attachHistorySync({ navCur, roomRef, expectingPop, setGameMode, setModal, setInitialChatFriendId, setLeaveRequest }),
    []
  );

  // Status chat terbuka dipakai untuk menghitung pesan belum dibaca
  const changeSheet = name => {
    setSheet(name);
    game.actions.setChatOpen(name === 'chat');
  };

  const open = name => () => {
    if (name === 'friends') setInitialChatFriendId('');
    if (name === 'shop') setShopFocus(null);
    navigateTo({ modal: name });
  };
  const openShopWithFocus = useCallback((focus = null) => {
    sound.playClick();
    setShopFocus(focus);
    navigateTo({ modal: 'shop' });
  }, [navigateTo]);
  const close = () => {
    setInitialChatFriendId('');
    setShopFocus(null);
    navigateTo({ modal: null });
  };
  const openProfile = userId => {
    if (!userId) return;
    setProfileEditEmail(false);
    setProfileUserId(String(userId));
  };
  const openProfileForEmail = () => {
    if (!auth.currentUser?.id) return;
    setProfileEditEmail(true);
    setProfileUserId(String(auth.currentUser.id));
  };
  const openChatWithFriend = friendId => {
    setProfileUserId('');
    setInitialChatFriendId(String(friendId || ''));
    navigateTo({ modal: 'friends' });
  };
  const openAudio = () => {
    sound.init();
    sound.playClick();
    navigateTo({ modal: 'audio' });
  };

  const inGame = game.screen === 'room' && game.room?.started;
  const inLobby = game.screen === 'room' && game.room && !game.room.started;
  const isMobileFeaturePage =
    isMobileView && !inGame && (modal === 'friends' || modal === 'groups');
  const quizRoom = quiz.room;
  const chessRoom = chess.room;
  const snakesRoom = snakes.room;
  const activeRoomGame =
    game.screen === 'room' && game.room
      ? 'ludo'
      : quizRoom
      ? 'quiz'
      : chessRoom
      ? 'chess'
      : snakesRoom
      ? 'snakes'
      : null;
  const inActiveLudoMatch = Boolean(inGame && !game.room?.winner && !game.me?.isOut);
  roomRef.current = {
    inRoom: game.screen === 'room',
    inGame,
    inLobby: game.screen === 'room' && !inGame,
    inQuizRoom: !!quizRoom,
    inQuizBattle: !!quizRoom && quizRoom.phase !== 'lobby' && quizRoom.phase !== 'finished',
    inChessRoom: !!chessRoom,
    inChessBattle: !!chessRoom && chessRoom.phase === 'playing',
    inSnakesRoom: !!snakesRoom,
    inSnakesBattle: !!snakesRoom && snakesRoom.status === 'playing',
    currentUrl: window.location.pathname + window.location.search,
    profileOpen: !!profileUserId,
    closeProfile: () => {
      setProfileUserId('');
      setProfileEditEmail(false);
    },
    leaveLudo: game.actions.leaveRoom,
    leaveQuiz: quiz.actions.leaveRoom,
    leaveChess: chess.actions.leaveRoom,
    leaveSnakes: snakes.actions.leaveRoom
  };

  const ludoFinished = game.screen === 'room' && Boolean(game.room?.winner);
  const quizFinished = Boolean(quiz.matchResult);
  const chessFinished = Boolean(chess.matchResult);
  const snakesFinished = Boolean(snakes.matchResult);

  useEffect(() => {
    if (feedbackPromptTimerRef.current) {
      clearTimeout(feedbackPromptTimerRef.current);
      feedbackPromptTimerRef.current = null;
    }
    const uid = auth.currentUser?.id || '';
    const seenKey = `playgo_feedback_prompt_seen_v1_${uid || 'guest'}`;
    let localSeen = false;
    try {
      localSeen = Boolean(storage.get(seenKey));
    } catch {}
    feedbackPromptSeenRef.current = localSeen;
    if (!uid || !auth.authToken || localSeen) return undefined;

    let active = true;
    fetch('/api/feedback/status', {
      headers: { Authorization: `Bearer ${auth.authToken}` }
    })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!active || !data?.success || !data.hasSubmitted) return;
        feedbackPromptSeenRef.current = true;
        try {
          storage.set(seenKey, '1');
        } catch {}
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [auth.currentUser?.id, auth.authToken]);

  useEffect(
    () => () => {
      if (feedbackPromptTimerRef.current) {
        clearTimeout(feedbackPromptTimerRef.current);
        feedbackPromptTimerRef.current = null;
      }
    },
    []
  );

  const triggerPostGameFeedbackOnce = useCallback(
    finishedGameType => {
      if (feedbackPromptSeenRef.current) return;
      const uid = auth.currentUser?.id || '';
      const seenKey = `playgo_feedback_prompt_seen_v1_${uid || 'guest'}`;
      try {
        if (storage.get(seenKey)) {
          feedbackPromptSeenRef.current = true;
          return;
        }
        storage.set(seenKey, '1');
      } catch {}
      feedbackPromptSeenRef.current = true;

      if (feedbackPromptTimerRef.current) {
        clearTimeout(feedbackPromptTimerRef.current);
      }
      feedbackPromptTimerRef.current = setTimeout(() => {
        feedbackPromptTimerRef.current = null;
        setFeedbackModalState(prev =>
          prev || { defaultGameType: finishedGameType || 'general', source: 'post_game_modal' }
        );
      }, 1500);
    },
    [auth.currentUser?.id]
  );

  useEffect(() => {
    if (ludoFinished) triggerPostGameFeedbackOnce('ludo');
  }, [ludoFinished, triggerPostGameFeedbackOnce]);
  useEffect(() => {
    if (quizFinished) triggerPostGameFeedbackOnce('quiz');
  }, [quizFinished, triggerPostGameFeedbackOnce]);
  useEffect(() => {
    if (chessFinished) triggerPostGameFeedbackOnce('chess');
  }, [chessFinished, triggerPostGameFeedbackOnce]);
  useEffect(() => {
    if (snakesFinished) triggerPostGameFeedbackOnce('snakes');
  }, [snakesFinished, triggerPostGameFeedbackOnce]);

  const inActiveMatch =
    inGame ||
    roomRef.current.inQuizBattle ||
    roomRef.current.inChessBattle ||
    roomRef.current.inSnakesBattle;

  // Masuk ke room dari undangan (toast atau kartu link di chat). Dipakai juga oleh FriendsModal dan GroupsScreen.
  const joinRoomFromInvite = (targetCode, inviteGameType) => {
    if (inviteGameType === 'quiz') {
      navigateTo({ mode: 'quiz' });
      quiz.actions.joinRoomByCode(targetCode);
    } else if (inviteGameType === 'chess') {
      navigateTo({ mode: 'chess' });
      chess.actions.joinRoomByCode(targetCode);
    } else if (inviteGameType === 'snakes') {
      navigateTo({ mode: 'snakes' });
      snakes.actions.joinRoomByCode(targetCode);
    } else if (inviteGameType === 'echo_race') {
      setPendingEchoRaceCode(targetCode);
      navigateTo({ mode: 'echo' });
    } else {
      navigateTo({ mode: 'ludo' });
      game.actions.joinRoom(targetCode);
    }
  };

  const showBottomNav =
    !inGame &&
    !(gameMode === 'echo' && !modal) &&
    !(gameMode === 'quiz' && quiz.room && quiz.room.phase !== 'lobby') &&
    !(gameMode === 'chess' && chess.room && chess.room.phase !== 'lobby') &&
    !(gameMode === 'snakes' && snakes.room && snakes.room.status === 'playing');

  return (
    <div className={`app ${inGame ? 'app--game' : ''} ${showBottomNav ? 'app--bottom-nav' : ''}`}>
      <a className="skip-link" href="#main">Langsung ke konten</a>
      <ReconnectBar {...network} />

      {inGame && modal !== 'shop' ? (
        <GameHeader
          room={game.room}
          isOut={!!game.me?.isOut}
          audio={audio}
          network={network}
          onOpenShop={open('shop')}
          theme={theme}
          onOpenAudio={openAudio}
          onLeave={game.actions.leaveRoom}
          leaveRequest={leaveRequest}
        />
      ) : (
        <AppHeader
          user={auth.currentUser}
          audio={audio}
          network={network}
          friendBadgeCount={social.friendBadgeCount}
          groupBadgeCount={social.groupBadgeCount}
          onGoHome={
            isMobileFeaturePage || modal === 'shop'
              ? () => {
                  sound.playClick();
                  close();
                }
              : game.screen === 'home' && !quiz.room
              ? () => {
                  sound.playClick();
                  navigateTo({ mode: 'hub' });
                }
              : undefined
          }
          onOpenFriends={open('friends')}
          onOpenGroups={open('groups')}
          onOpenShop={open('shop')}
          theme={theme}
          onOpenAudio={openAudio}
          onOpenAuth={open('auth')}
          onOpenLeaderboard={open('leaderboard')}
          onViewProfile={openProfile}
          onUploadAvatar={social.actions.uploadAvatar}
          onLogout={auth.logout}
        />
      )}

      <EmailReminderBanner
        user={auth.checking ? null : auth.currentUser}
        hidden={inActiveMatch || emailAlertDismissed}
        onOpenEditEmail={openProfileForEmail}
        onDismiss={() => setEmailAlertDismissed(true)}
      />

      <Toasts
        error={inGame ? game.error : ''}
        memberNotice={game.memberNotice}
        roomInvite={social.roomInvite}
        chatToast={game.chatToast || quiz.chatToast || chess.chatToast || snakes.chatToast}
        reactions={game.reactions}
        onAcceptRoomInvite={(targetCode, inviteGameType) => {
          social.actions.dismissRoomInvite();
          joinRoomFromInvite(targetCode, inviteGameType);
        }}
        onDismissRoomInvite={social.actions.dismissRoomInvite}
        onOpenChat={() => {
          if (game.chatToast) {
            game.actions.dismissChatToast();
            if (inGame) changeSheet('chat');
          } else if (quiz.chatToast) {
            quiz.actions.dismissChatToast();
            quiz.actions.setChatOpen(true);
          } else if (chess.chatToast) {
            chess.actions.dismissChatToast();
            chess.actions.setChatOpen(true);
          } else if (snakes.chatToast) {
            snakes.actions.dismissChatToast();
            snakes.actions.setChatOpen(true);
          }
        }}
        onDismissChat={() => {
          game.actions.dismissChatToast();
          quiz.actions.dismissChatToast?.();
          chess.actions.dismissChatToast?.();
          snakes.actions.dismissChatToast?.();
        }}
      />

      <AppScreens
        modal={modal}
        isMobileFeaturePage={isMobileFeaturePage}
        inGame={inGame}
        inLobby={inLobby}
        game={game}
        itemCatalog={itemCatalog}
        sheet={sheet}
        changeSheet={changeSheet}
        open={open}
        close={close}
        gameMode={gameMode}
        shopFocus={shopFocus}
        activeRoomGame={activeRoomGame}
        inActiveLudoMatch={inActiveLudoMatch}
        initialChatFriendId={initialChatFriendId}
        openProfile={openProfile}
        auth={auth}
        social={social}
        navigateTo={navigateTo}
        quiz={quiz}
        chess={chess}
        snakes={snakes}
        openAudio={openAudio}
        openShopWithFocus={openShopWithFocus}
        pendingEchoRaceCode={pendingEchoRaceCode}
        setPendingEchoRaceCode={setPendingEchoRaceCode}
        triggerPostGameFeedbackOnce={triggerPostGameFeedbackOnce}
        wrSummary={wrSummary}
        weeklyRewardsRevision={weeklyRewardsRevision}
        activeRooms={activeRooms}
        pwa={pwa}
        markWeeklyPromoSeen={markWeeklyPromoSeen}
        setShowWeeklyPromo={setShowWeeklyPromo}
        setFeedbackModalState={setFeedbackModalState}
        joinRoomFromInvite={joinRoomFromInvite}
      />

      {!inGame && !isMobileFeaturePage && !(gameMode === 'echo' && !modal) && (
        <footer className="app-footer">
          <span>© 2026 PlayGo</span>
          <span>Platform game multiplayer realtime bareng teman</span>
        </footer>
      )}

      {showBottomNav && (
        <MobileBottomNav
          activeModal={modal}
          friendBadgeCount={social.friendBadgeCount}
          groupBadgeCount={social.groupBadgeCount}
          onSelectHome={() => {
            setInitialChatFriendId('');
            navigateTo(game.screen === 'home' && !quiz.room ? { mode: 'hub' } : { modal: null });
          }}
          onOpenFriends={open('friends')}
          onOpenGroups={open('groups')}
          onOpenShop={open('shop')}
        />
      )}

      <GlobalModals
        modal={modal}
        isMobileFeaturePage={isMobileFeaturePage}
        close={close}
        open={open}
        auth={auth}
        gameMode={gameMode}
        game={game}
        quiz={quiz}
        snakes={snakes}
        social={social}
        navigateTo={navigateTo}
        openProfile={openProfile}
        initialChatFriendId={initialChatFriendId}
        setShowReferralPrompt={setShowReferralPrompt}
        setWeeklyRewardsRevision={setWeeklyRewardsRevision}
        joinRoomFromInvite={joinRoomFromInvite}
      />
      <PlayerProfileModal
        userId={profileUserId}
        isOpen={!!profileUserId}
        initialEditEmail={profileEditEmail}
        onClose={() => {
          setProfileUserId('');
          setProfileEditEmail(false);
        }}
        currentUser={auth.currentUser}
        social={social}
        onUpdateProfile={auth.updateProfile}
        onOpenChatWithFriend={openChatWithFriend}
        onOpenAuth={open('auth')}
      />
      <AudioSettingsModal isOpen={modal === 'audio'} onClose={close} />
      <FloatingInstallButton
        visible={
          game.screen === 'home' &&
          !quiz.room &&
          !chess.room &&
          !snakes.room &&
          (gameMode === 'hub' || gameMode === 'ludo') &&
          !modal &&
          !showWeeklyPromo &&
          !verifyEmailModal &&
          !profileUserId &&
          !cropRequest &&
          !pwa.installGuide
        }
        isInstalled={pwa.isInstalled}
        onInstall={pwa.install}
      />
      <InstallGuide platform={pwa.installGuide} onClose={pwa.closeInstallGuide} />
      <NotificationPrompt
        enabled={
          game.screen === 'home' &&
          !modal &&
          !showWeeklyPromo &&
          !verifyEmailModal &&
          !profileUserId &&
          !cropRequest &&
          !pwa.installGuide
        }
      />
      <EchoCampaignTour
        enabled={
          game.screen === 'home' &&
          gameMode === 'hub' &&
          !modal &&
          !showWeeklyPromo &&
          !verifyEmailModal &&
          !profileUserId &&
          !cropRequest &&
          !pwa.installGuide
        }
        isLoggedIn={Boolean(auth.currentUser)}
        onTryEcho={() => {
          sound.playClick();
          if (auth.currentUser) navigateTo({ mode: 'echo' });
          else navigateTo({ modal: 'auth' });
        }}
      />
      <SocialOnboardingTour
        enabled={
          game.screen === 'home' &&
          !modal &&
          !showWeeklyPromo &&
          !verifyEmailModal &&
          !profileUserId &&
          !cropRequest &&
          !pwa.installGuide
        }
      />
      <WeeklyRewardsPromoModal
        isOpen={showWeeklyPromo && !modal && !verifyEmailModal}
        status={wrSummary}
        user={auth.currentUser}
        onClose={dismissWeeklyPromo}
        onOpenWeeklyRewards={openWeeklyRewardsFromPromo}
      />
      <AvatarCropModal
        file={cropRequest?.file || null}
        title={cropRequest?.title}
        subtitle={cropRequest?.subtitle}
        onCancel={() => {
          const req = cropRequest;
          setCropRequest(null);
          req?.resolve(null);
        }}
        onConfirm={croppedFile => {
          const req = cropRequest;
          setCropRequest(null);
          req?.resolve(croppedFile);
        }}
      />
      <ReferralPromptModal
        isOpen={showReferralPrompt && !!auth.currentUser && !auth.currentUser.referredBy}
        onClose={handleCloseReferralPrompt}
        authToken={auth.authToken}
        onSuccess={handleReferralClaimSuccess}
      />
      <FeedbackModal
        isOpen={Boolean(feedbackModalState)}
        onClose={() => setFeedbackModalState(null)}
        user={auth.currentUser}
        authToken={auth.authToken}
        defaultGameType={feedbackModalState?.defaultGameType || 'general'}
        source={feedbackModalState?.source || 'home_button'}
        onSubmitted={() => {
          feedbackPromptSeenRef.current = true;
          try {
            const uid = auth.currentUser?.id || '';
            storage.set(`playgo_feedback_prompt_seen_v1_${uid || 'guest'}`, '1');
          } catch {}
        }}
      />
      <VerifyEmailModal
        verifyEmailModal={verifyEmailModal}
        onClose={() => setVerifyEmailModal(null)}
        onResend={handleResendFromVerifyModal}
        onOpenAuthPage={() => navigateTo({ modal: 'auth' })}
      />
    </div>
  );
}