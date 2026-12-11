import { useCallback, useEffect, useRef, useState } from 'react';
import { storage } from '../../../shared/utils/storage';
import { getJsonCached } from '../../../shared/utils/apiCache';
import { sound } from '../../../shared/audio/sound';
import { triggerConfetti } from '../../../shared/utils/confetti';

const SNAKES_ROOM_KEY = 'active_snakes_room';

const getSnakesRoomFromUrl = () => {
  if (typeof window === 'undefined') return '';
  const p = new URLSearchParams(window.location.search);
  const g = String(p.get('game') || '').toLowerCase();
  if (g === 'snakes' || g === 'snakes-and-ladders' || g === 'ular-tangga') {
    return String(p.get('room') || '').trim().toUpperCase();
  }
  return '';
};

export const DEFAULT_LADDERS = Object.freeze({
  4: 14,
  9: 31,
  20: 38,
  28: 84,
  40: 59,
  51: 67,
  63: 81,
  71: 91
});

export const DEFAULT_SNAKES = Object.freeze({
  17: 7,
  54: 34,
  62: 19,
  64: 60,
  87: 24,
  93: 73,
  95: 75,
  99: 78
});

export function useSnakesLadders({ socket, authToken, currentUser, onUpdateUser, onNeedLogin, active }) {
  const [room, setRoom] = useState(null);
  const [joinCode, setJoinCode] = useState(() => getSnakesRoomFromUrl());
  const [searching, setSearching] = useState(false);
  const [searchStartedAt, setSearchStartedAt] = useState(null);
  const [searchElapsedSec, setSearchElapsedSec] = useState(0);
  const [searchTimeoutSec, setSearchTimeoutSec] = useState(15);
  const [matchAnnouncement, setMatchAnnouncement] = useState(null); // { type: 'human' | 'bot', message, opponent }

  const [rolling, setRolling] = useState(false);
  const [diceValue, setDiceValue] = useState(null);
  const [animatingMove, setAnimatingMove] = useState(false);
  const [animatedPositions, setAnimatedPositions] = useState({});
  // Pemain yang sedang meluncur naik tangga / turun ular: { [playerId]: 'ladder' | 'snake' }
  const [slidingPlayers, setSlidingPlayers] = useState({});
  const [hopCounters, setHopCounters] = useState({});
  const [boardEffect, setBoardEffect] = useState(null); // { type: 'ladder' | 'snake' | 'overshoot' | 'three_sixes' | 'extra_turn', from, to, playerName }

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [matchResult, setMatchResult] = useState(null);

  // Statistik pemain, riwayat pertandingan, & leaderboard
  const [stats, setStats] = useState(null);
  const [history, setHistory] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [leaderboardMeta, setLeaderboardMeta] = useState({ total: 0, page: 1, limit: 20, totalPages: 1, myEntry: null });
  const [loadingMeta, setLoadingMeta] = useState(false);

  // Obrolan room & notifikasi chat (gaya JakLudo)
  const [chats, setChats] = useState([]);
  const [unreadChats, setUnreadChats] = useState(0);
  const [chatToast, setChatToast] = useState(null);
  const [chatOpen, setChatOpenState] = useState(false);

  const chatOpenRef = useRef(false);
  const chatToastTimerRef = useRef(null);
  const errorTimerRef = useRef(null);
  const noticeTimerRef = useRef(null);
  const effectTimerRef = useRef(null);
  const announcementTimerRef = useRef(null);
  const diceRollTimerRef = useRef(null);
  const animTimersRef = useRef([]);
  const animatingRef = useRef(false);
  const animEndTimeRef = useRef(0);
  const activeAnimTargetRef = useRef(null);
  const lastFinishedRoomRef = useRef('');
  const roomCodeRef = useRef('');
  const matchResultRef = useRef(null);
  roomCodeRef.current = room?.code || '';
  matchResultRef.current = matchResult;

  const clearDiceTimer = useCallback(() => {
    if (diceRollTimerRef.current) {
      clearTimeout(diceRollTimerRef.current);
      diceRollTimerRef.current = null;
    }
    setRolling(false);
  }, []);

  const clearAnimTimers = useCallback((snapPending = true) => {
    for (const t of animTimersRef.current) {
      clearTimeout(t);
    }
    animTimersRef.current = [];
    if (snapPending && activeAnimTargetRef.current) {
      const { playerId, to } = activeAnimTargetRef.current;
      if (playerId && Number.isFinite(to)) {
        setAnimatedPositions(prev => ({ ...prev, [playerId]: to }));
      }
    }
    activeAnimTargetRef.current = null;
    animatingRef.current = false;
    setAnimatingMove(false);
    setSlidingPlayers({});
  }, []);

  const showError = useCallback(msg => {
    if (!msg) return;
    setError(String(msg));
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => setError(''), 5000);
  }, []);

  const showNotice = useCallback((msg, duration = 4000) => {
    if (!msg) {
      setNotice('');
      return;
    }
    setNotice(String(msg));
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    if (duration > 0) {
      noticeTimerRef.current = setTimeout(() => setNotice(''), duration);
    }
  }, []);

  const showBoardEffect = useCallback((effect, duration = 2600) => {
    setBoardEffect(effect);
    if (effectTimerRef.current) clearTimeout(effectTimerRef.current);
    if (effect && duration > 0) {
      effectTimerRef.current = setTimeout(() => setBoardEffect(null), duration);
    }
  }, []);

  const dropStaleRoom = useCallback(
    reason => {
      clearAnimTimers();
      clearDiceTimer();
      storage.remove(SNAKES_ROOM_KEY);
      setRoom(null);
      setSearching(false);
      setSearchStartedAt(null);
      setMatchResult(null);
      setDiceValue(null);
      setAnimatedPositions({});
      setBoardEffect(null);
      setChats([]);
      setUnreadChats(0);
      setChatToast(null);
      setChatOpenState(false);
      chatOpenRef.current = false;
      if (reason) showError(reason);
    },
    [clearAnimTimers, clearDiceTimer, showError]
  );

  // fresh: lewati cache (dipakai setelah pertandingan selesai / keluar room, saat datanya berubah)
  const fetchSnakesMeta = useCallback(async (page = 1, { fresh = false } = {}) => {
    const token = authToken || storage.get('token');
    const maxAgeMs = fresh ? 0 : 5000;
    setLoadingMeta(true);
    try {
      const [lbRes, profRes] = await Promise.all([
        getJsonCached(`/api/games/snakes-and-ladders/leaderboard?page=${page}&limit=20`, { token, maxAgeMs }),
        token ? getJsonCached('/api/games/snakes-and-ladders/history?limit=15', { token, maxAgeMs }) : Promise.resolve(null)
      ]);
      if (lbRes?.success) {
        setLeaderboard(Array.isArray(lbRes.entries) ? lbRes.entries : []);
        setLeaderboardMeta({
          total: lbRes.total || 0,
          page: lbRes.page || 1,
          limit: lbRes.limit || 20,
          totalPages: lbRes.totalPages || 1,
          myEntry: lbRes.myEntry || null
        });
      }
      if (profRes?.success) {
        if (profRes.stats) setStats(profRes.stats);
        if (Array.isArray(profRes.history)) setHistory(profRes.history);
      }
    } finally {
      setLoadingMeta(false);
    }
  }, [authToken]);

  useEffect(() => {
    if (active) {
      fetchSnakesMeta(1);
    }
  }, [active, currentUser?.id, fetchSnakesMeta]);

  // Timer pencarian lawan (detik berjalan selama searching)
  useEffect(() => {
    if (!searching || !searchStartedAt) {
      setSearchElapsedSec(0);
      return undefined;
    }
    const update = () => {
      setSearchElapsedSec(Math.max(0, Math.floor((Date.now() - searchStartedAt) / 1000)));
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [searching, searchStartedAt]);

  // Aktifkan BGM khusus Ular Tangga secara otomatis saat permainan dimulai (status === 'playing')
  useEffect(() => {
    if (!active) {
      sound.setBgmTheme('ludo');
      return undefined;
    }
    sound.setBgmTheme('snakes');
    const isPlaying = room?.status === 'playing';
    sound.setInRoom(isPlaying);
    return () => {
      sound.setInRoom(false);
      sound.setBgmTheme('ludo');
    };
  }, [active, room?.status]);

  // Reconnect otomatis ke room Ular Tangga aktif saat socket tersambung kembali
  useEffect(() => {
    if (!socket) return undefined;
    const tryRejoin = () => {
      const savedCode = storage.get(SNAKES_ROOM_KEY);
      const token = authToken || storage.get('token');
      if (!savedCode || !token) return;
      socket.emit('snakes:room:join', { code: savedCode, token }, res => {
        if (res?.ok) return;
        if (roomCodeRef.current === savedCode) {
          dropStaleRoom('Room Ular Tangga sudah tidak tersedia.');
        } else {
          storage.remove(SNAKES_ROOM_KEY);
        }
      });
    };
    socket.on('connect', tryRejoin);
    if (socket.connected) tryRejoin();
    return () => socket.off('connect', tryRejoin);
  }, [socket, authToken, dropStaleRoom]);

  // Otomatis bergabung ke room jika membuka link undangan (?game=snakes&room=CODE)
  useEffect(() => {
    const urlCode = getSnakesRoomFromUrl();
    if (!urlCode || !socket || !active) return;
    const token = authToken || storage.get('token');
    if (!token) return;
    socket.emit('snakes:room:join', { code: urlCode, token }, res => {
      if (res?.ok) {
        if (typeof window !== 'undefined' && window.location.search.includes('room=')) {
          const params = new URLSearchParams(window.location.search);
          params.delete('room');
          const next = params.toString() ? `?${params.toString()}` : window.location.pathname;
          window.history.replaceState(window.history.state, '', next);
        }
      }
    });
  }, [active, socket, authToken]);

  // Listener Socket.IO untuk seluruh event Snakes and Ladders
  useEffect(() => {
    if (!socket) return undefined;

    const syncPositionsFromRoom = nextRoom => {
      if (!nextRoom?.players) return;
      if (animatingRef.current) return;
      const map = {};
      for (const p of nextRoom.players) {
        map[p.id] = Number(p.position) || 0;
      }
      setAnimatedPositions(map);
    };

    const onSearching = payload => {
      setSearching(true);
      setSearchStartedAt(payload?.queuedAt || Date.now());
      setSearchTimeoutSec(payload?.timeoutSeconds || 15);
      setMatchAnnouncement(null);
    };

    const onHumanFound = payload => {
      setSearching(false);
      setSearchStartedAt(null);
      sound.playJoinNotification?.();
      setMatchAnnouncement({
        type: 'human',
        message: payload?.message || 'Lawan ditemukan!',
        opponent: payload?.opponent || null
      });
      if (announcementTimerRef.current) clearTimeout(announcementTimerRef.current);
      announcementTimerRef.current = setTimeout(() => setMatchAnnouncement(null), 4000);
    };

    const onBotFallback = payload => {
      setSearching(false);
      setSearchStartedAt(null);
      sound.playJoinNotification?.();
      setMatchAnnouncement({
        type: 'human',
        message: 'Lawan ditemukan!',
        opponent: payload?.opponent || {
          player_type: 'bot',
          display_name: 'rizky_p',
          username: 'rizky_p',
          avatar: null
        }
      });
      if (announcementTimerRef.current) clearTimeout(announcementTimerRef.current);
      announcementTimerRef.current = setTimeout(() => setMatchAnnouncement(null), 4000);
    };

    const onCancelled = payload => {
      setSearching(false);
      setSearchStartedAt(null);
      if (payload?.reason === 'expired') {
        showNotice(payload?.message || 'Waktu pencarian lawan habis.');
      }
    };

    const onRoomCreated = payload => {
      if (payload?.roomCode) {
        storage.set(SNAKES_ROOM_KEY, payload.roomCode);
      }
    };

    const onGameStarted = payload => {
      clearAnimTimers(false);
      clearDiceTimer();
      setSearching(false);
      setSearchStartedAt(null);
      setMatchResult(null);
      setDiceValue(null);
      setBoardEffect(null);
      if (payload?.players) {
        const initMap = {};
        for (const p of payload.players) {
          initMap[p.id] = 0;
        }
        setAnimatedPositions(initMap);
      }
      sound.playClick?.();
    };

    const onTurnChanged = () => {
      // Giliran berpindah
    };

    const onDiceRolled = payload => {
      if (!payload) return;
      sound.playDiceRoll?.();
      setRolling(true);
      setDiceValue(payload.dice);
      if (diceRollTimerRef.current) clearTimeout(diceRollTimerRef.current);
      diceRollTimerRef.current = setTimeout(() => {
        setRolling(false);
        diceRollTimerRef.current = null;
      }, 220);
    };

    const onPlayerMoved = payload => {
      if (!payload) return;
      const { playerId, displayName, from, stepTo, to, moved, overshoot, threeSixesSkip, extraTurn, stepPath, ladder, snake } = payload;

      // Jalankan animasi langkah demi langkah setelah dadu mendarat (~280ms)
      // Jika ada animasi sebelumnya yang belum selesai, posisi akhirnya langsung disinkronkan agar tidak pernah nyangkut di tangga/ular
      clearAnimTimers(true);
      animatingRef.current = true;
      setAnimatingMove(true);
      activeAnimTargetRef.current = { playerId, to: Number(to) };

      const diceLandDelay = 280;

      if (threeSixesSkip) {
        animEndTimeRef.current = Date.now() + diceLandDelay + 350;
        const t = setTimeout(() => {
          setRolling(false);
          sound.playMonsterHurt?.() || sound.playClick?.();
          showBoardEffect({
            type: 'three_sixes',
            from,
            to: from,
            playerName: displayName
          }, 2600);
          animatingRef.current = false;
          setAnimatingMove(false);
        }, diceLandDelay);
        animTimersRef.current.push(t);
        return;
      }

      if (overshoot || !moved) {
        animEndTimeRef.current = Date.now() + diceLandDelay + 300;
        const t = setTimeout(() => {
          setRolling(false);
          showBoardEffect({
            type: 'overshoot',
            from,
            to: from,
            playerName: displayName
          }, 2200);
          animatingRef.current = false;
          setAnimatingMove(false);
        }, diceLandDelay);
        animTimersRef.current.push(t);
        return;
      }

      const steps = Array.isArray(stepPath) && stepPath.length > 0 ? stepPath : [stepTo];
      const stepInterval = 420;

      steps.forEach((sq, idx) => {
        const t = setTimeout(() => {
          if (idx === 0) setRolling(false);
          sound.playStep?.() || sound.playClick?.();
          setAnimatedPositions(prev => ({ ...prev, [playerId]: sq }));
          setHopCounters(prev => ({ ...prev, [playerId]: (prev[playerId] || 0) + 1 }));
        }, diceLandDelay + idx * stepInterval);
        animTimersRef.current.push(t);
      });

      const afterStepsDelay = diceLandDelay + steps.length * stepInterval + 80;

      const SLIDE_MS = 1000; // samakan dengan transisi .snk-token.is-sliding di snakes.css
      const markSliding = kind =>
        setSlidingPlayers(prev => {
          const next = { ...prev };
          if (kind) next[playerId] = kind;
          else delete next[playerId];
          return next;
        });

      if (ladder) {
        animEndTimeRef.current = Date.now() + afterStepsDelay + SLIDE_MS;
        const tLadder = setTimeout(() => {
          sound.playCheer?.() || sound.playWin?.();
          markSliding('ladder');
          setAnimatedPositions(prev => ({ ...prev, [playerId]: ladder.to }));
          setHopCounters(prev => ({ ...prev, [playerId]: (prev[playerId] || 0) + 1 }));
          showBoardEffect({
            type: 'ladder',
            from: ladder.from,
            to: ladder.to,
            playerName: displayName
          }, 2600);
        }, afterStepsDelay);
        const tDone = setTimeout(() => {
          markSliding(null);
          activeAnimTargetRef.current = null;
          animatingRef.current = false;
          setAnimatingMove(false);
        }, afterStepsDelay + SLIDE_MS);
        animTimersRef.current.push(tLadder, tDone);
      } else if (snake) {
        animEndTimeRef.current = Date.now() + afterStepsDelay + SLIDE_MS;
        const tSnake = setTimeout(() => {
          sound.playMonsterHurt?.() || sound.playClick?.();
          markSliding('snake');
          setAnimatedPositions(prev => ({ ...prev, [playerId]: snake.to }));
          setHopCounters(prev => ({ ...prev, [playerId]: (prev[playerId] || 0) + 1 }));
          showBoardEffect({
            type: 'snake',
            from: snake.from,
            to: snake.to,
            playerName: displayName
          }, 2600);
        }, afterStepsDelay);
        const tDone = setTimeout(() => {
          markSliding(null);
          activeAnimTargetRef.current = null;
          animatingRef.current = false;
          setAnimatingMove(false);
        }, afterStepsDelay + SLIDE_MS);
        animTimersRef.current.push(tSnake, tDone);
      } else {
        animEndTimeRef.current = Date.now() + afterStepsDelay;
        const tDone = setTimeout(() => {
          setAnimatedPositions(prev => ({ ...prev, [playerId]: to }));
          if (extraTurn) {
            showBoardEffect({
              type: 'extra_turn',
              from,
              to,
              playerName: displayName
            }, 1800);
          }
          activeAnimTargetRef.current = null;
          animatingRef.current = false;
          setAnimatingMove(false);
        }, afterStepsDelay);
        animTimersRef.current.push(tDone);
      }
    };

    const onPlayerWon = payload => {
      if (!payload) return;
      const winKey = `${payload.roomId}_${payload.finishedAt}`;
      if (lastFinishedRoomRef.current === winKey) return;
      lastFinishedRoomRef.current = winKey;

      const remainingAnimMs = Math.max(0, animEndTimeRef.current - Date.now());
      const finishDelay = animatingRef.current ? Math.max(300, remainingAnimMs + 220) : 250;
      const t = setTimeout(() => {
        setRolling(false);
        setMatchResult(payload);
        if (currentUser?.id && payload.winnerUserId === currentUser.id) {
          sound.playWin?.();
          triggerConfetti();
          if (payload.rewardCoins > 0) {
            onUpdateUser?.(prev =>
              prev ? { ...prev, points: (prev.points || 0) + Number(payload.rewardCoins) } : prev
            );
          }
        } else {
          sound.playMonsterDefeat?.() || sound.playClick?.();
        }
        fetchSnakesMeta(1, { fresh: true });
      }, finishDelay);
      animTimersRef.current.push(t);
    };

    const onGameFinished = payload => {
      if (payload && !matchResultRef.current) {
        onPlayerWon(payload);
      }
    };

    const onPlayerDisconnected = payload => {
      if (payload?.displayName) {
        showNotice(`${payload.displayName} terputus. Menunggu sambungan ulang...`, 5000);
      }
    };

    const onPlayerReconnected = payload => {
      if (payload?.displayName) {
        showNotice(`${payload.displayName} kembali terhubung!`, 3500);
      }
    };

    const onPlayerAfkOut = payload => {
      if (payload?.displayName) {
        showNotice(`${payload.displayName} tidak mengocok dadu 3 kali dan dinyatakan kalah.`, 5000);
      }
    };

    const onRoomState = nextRoom => {
      if (!nextRoom) return;
      setRoom(nextRoom);
      setSearching(false);
      setSearchStartedAt(null);
      if (nextRoom.code) {
        storage.set(SNAKES_ROOM_KEY, nextRoom.code);
      }
      if (Array.isArray(nextRoom.chats)) {
        setChats(nextRoom.chats);
      }
      if (nextRoom.lastRoll?.dice) {
        setDiceValue(nextRoom.lastRoll.dice);
      }
      syncPositionsFromRoom(nextRoom);
      if (nextRoom.status === 'finished' && nextRoom.winner) {
        setMatchResult(prev => prev || {
          roomId: nextRoom.id,
          roomCode: nextRoom.code,
          winnerPlayerId: nextRoom.winnerPlayerId,
          winnerUserId: nextRoom.winnerUserId,
          winner: nextRoom.winner,
          opponentType: nextRoom.opponentType,
          durationSeconds: nextRoom.durationSeconds,
          totalTurns: nextRoom.turnNumber,
          rewardCoins: nextRoom.rewardCoins || 0,
          reason: nextRoom.finishReason || 'reached_100',
          finishedAt: nextRoom.finishedAt
        });
      } else if (nextRoom.status !== 'finished') {
        setMatchResult(null);
      }
    };

    const onRoomClosed = payload => {
      if (payload?.roomCode && roomCodeRef.current && payload.roomCode !== roomCodeRef.current) return;
      dropStaleRoom(payload?.reason || 'Room Ular Tangga ditutup.');
    };

    const onChatMessage = msg => {
      if (!msg) return;
      setChats(prev => [...prev.slice(-49), msg]);
      const isFromMe = currentUser && String(msg.senderId) === String(currentUser.id);
      if (!isFromMe) {
        sound.playChatNotification?.();
      }
      if (!chatOpenRef.current && !isFromMe) {
        setUnreadChats(n => n + 1);
        setChatToast(msg);
        if (chatToastTimerRef.current) clearTimeout(chatToastTimerRef.current);
        chatToastTimerRef.current = setTimeout(() => setChatToast(null), 4000);
      }
    };

    const onLeaderboardUpdate = data => {
      if (data && Array.isArray(data.entries)) {
        setLeaderboard(data.entries);
      }
    };

    socket.on('matchmaking.searching', onSearching);
    socket.on('matchmaking.human_found', onHumanFound);
    socket.on('matchmaking.bot_fallback', onBotFallback);
    socket.on('matchmaking.cancelled', onCancelled);
    socket.on('game.room_created', onRoomCreated);
    socket.on('game.started', onGameStarted);
    socket.on('game.turn_changed', onTurnChanged);
    socket.on('game.dice_rolled', onDiceRolled);
    socket.on('game.player_moved', onPlayerMoved);
    socket.on('game.player_won', onPlayerWon);
    socket.on('game.finished', onGameFinished);
    socket.on('game.player_disconnected', onPlayerDisconnected);
    socket.on('game.player_reconnected', onPlayerReconnected);
    socket.on('game.player_afk_out', onPlayerAfkOut);
    socket.on('snakes:room:state', onRoomState);
    socket.on('snakes:room:closed', onRoomClosed);
    socket.on('snakes:chat_message', onChatMessage);
    socket.on('snakes:leaderboard:update', onLeaderboardUpdate);

    return () => {
      socket.off('matchmaking.searching', onSearching);
      socket.off('matchmaking.human_found', onHumanFound);
      socket.off('matchmaking.bot_fallback', onBotFallback);
      socket.off('matchmaking.cancelled', onCancelled);
      socket.off('game.room_created', onRoomCreated);
      socket.off('game.started', onGameStarted);
      socket.off('game.turn_changed', onTurnChanged);
      socket.off('game.dice_rolled', onDiceRolled);
      socket.off('game.player_moved', onPlayerMoved);
      socket.off('game.player_won', onPlayerWon);
      socket.off('game.finished', onGameFinished);
      socket.off('game.player_disconnected', onPlayerDisconnected);
      socket.off('game.player_reconnected', onPlayerReconnected);
      socket.off('game.player_afk_out', onPlayerAfkOut);
      socket.off('snakes:room:state', onRoomState);
      socket.off('snakes:room:closed', onRoomClosed);
      socket.off('snakes:chat_message', onChatMessage);
      socket.off('snakes:leaderboard:update', onLeaderboardUpdate);
    };
  }, [socket, currentUser, clearAnimTimers, clearDiceTimer, dropStaleRoom, fetchSnakesMeta, onUpdateUser, showBoardEffect, showNotice]);

  // ==========================================
  // ACTIONS
  // ==========================================

  const requireAuthToken = useCallback(() => {
    const token = authToken || storage.get('token');
    if (!token || !currentUser) {
      onNeedLogin?.();
      return null;
    }
    return token;
  }, [authToken, currentUser, onNeedLogin]);

  const startQuickMatch = useCallback(() => {
    const token = requireAuthToken();
    if (!token || !socket) return;
    sound.unlockFromGesture?.();
    sound.playClick?.();
    sound.setInRoom(true);
    setError('');
    setMatchResult(null);
    socket.emit('snakes:matchmaking:join', { token }, res => {
      if (!res?.ok) {
        if (res?.code === 'ALREADY_IN_GAME' && res?.room) {
          setRoom(res.room);
          if (res.room.code) storage.set(SNAKES_ROOM_KEY, res.room.code);
          return;
        }
        setSearching(false);
        showError(res?.error || 'Gagal memulai pencarian lawan.');
        return;
      }
      if (res.matched && res.room) {
        setSearching(false);
        setRoom(res.room);
        if (res.room.code) storage.set(SNAKES_ROOM_KEY, res.room.code);
      } else {
        setSearching(true);
        setSearchStartedAt(res.queuedAt || Date.now());
        setSearchTimeoutSec(res.timeoutSeconds || 15);
      }
    });
  }, [requireAuthToken, socket, showError]);

  const cancelMatchmaking = useCallback(() => {
    const token = authToken || storage.get('token');
    sound.playClick?.();
    setSearching(false);
    setSearchStartedAt(null);
    if (!socket || !token) return;
    socket.emit('snakes:matchmaking:cancel', { token });
  }, [authToken, socket]);

  const createPrivateRoom = useCallback(
    (options = {}) => {
      const token = requireAuthToken();
      if (!token || !socket) return Promise.resolve({ ok: false });
      sound.playClick?.();
      setError('');
      return new Promise(resolve => {
        socket.emit('snakes:room:create', { ...options, token }, res => {
          if (!res?.ok) {
            showError(res?.error || 'Gagal membuat Private Room.');
            resolve(res || { ok: false });
            return;
          }
          if (res.room) {
            setRoom(res.room);
            storage.set(SNAKES_ROOM_KEY, res.room.code);
          }
          resolve(res);
        });
      });
    },
    [requireAuthToken, socket, showError]
  );

  const joinRoomByCode = useCallback(
    customCode => {
      const token = requireAuthToken();
      if (!token || !socket) return;
      const targetCode = String(customCode || joinCode || '').trim().toUpperCase();
      if (!targetCode) {
        showError('Masukkan kode room 5 karakter.');
        return;
      }
      sound.playClick?.();
      setError('');
      socket.emit('snakes:room:join', { code: targetCode, token }, res => {
        if (!res?.ok) {
          showError(res?.error || 'Gagal bergabung ke room.');
          return;
        }
        if (res.room) {
          setRoom(res.room);
          storage.set(SNAKES_ROOM_KEY, res.room.code);
          setJoinCode('');
        }
      });
    },
    [requireAuthToken, socket, joinCode, showError]
  );

  const startPrivateRoom = useCallback(() => {
    const token = requireAuthToken();
    if (!token || !socket || !room?.code) return;
    sound.playClick?.();
    socket.emit('snakes:room:start', { code: room.code, token }, res => {
      if (!res?.ok) {
        showError(res?.error || 'Gagal memulai permainan.');
      }
    });
  }, [requireAuthToken, socket, room?.code, showError]);

  const rollDice = useCallback(() => {
    const token = requireAuthToken();
    if (!token || !socket || !room?.code) return;
    if (rolling || animatingMove || !room.isMyTurn || room.status !== 'playing') return;

    sound.unlockFromGesture?.();
    setRolling(true);
    if (diceRollTimerRef.current) clearTimeout(diceRollTimerRef.current);
    diceRollTimerRef.current = setTimeout(() => {
      setRolling(false);
      diceRollTimerRef.current = null;
    }, 900);

    socket.emit('snakes:roll', { roomId: room.id, roomCode: room.code, token }, res => {
      if (!res?.ok) {
        clearDiceTimer();
        showError(res?.error || 'Gagal melempar dadu.');
      }
    });
  }, [requireAuthToken, socket, room, rolling, animatingMove, clearDiceTimer, showError]);

  const requestRematch = useCallback(() => {
    const token = requireAuthToken();
    if (!token || !socket || !room?.code) return;
    sound.playClick?.();
    socket.emit('snakes:rematch', { roomId: room.id, roomCode: room.code, token }, res => {
      if (!res?.ok) {
        showError(res?.error || 'Gagal meminta tanding ulang.');
      } else if (!res.restarted) {
        showNotice('Permintaan Main Lagi dikirim. Menunggu lawan...', 4000);
      }
    });
  }, [requireAuthToken, socket, room, showError, showNotice]);

  const leaveRoom = useCallback(() => {
    const token = authToken || storage.get('token');
    const code = room?.code || storage.get(SNAKES_ROOM_KEY);
    clearAnimTimers();
    clearDiceTimer();
    storage.remove(SNAKES_ROOM_KEY);
    setRoom(null);
    setMatchResult(null);
    setDiceValue(null);
    setAnimatedPositions({});
    setBoardEffect(null);
    setChats([]);
    setUnreadChats(0);
    setChatToast(null);
    setChatOpenState(false);
    chatOpenRef.current = false;
    if (socket && code) {
      socket.emit('snakes:room:leave', { code, token });
    }
    fetchSnakesMeta(1, { fresh: true });
  }, [authToken, room?.code, socket, clearAnimTimers, clearDiceTimer, fetchSnakesMeta]);

  const setChatOpen = useCallback(open => {
    const val = Boolean(open);
    chatOpenRef.current = val;
    setChatOpenState(val);
    if (val) {
      setUnreadChats(0);
      setChatToast(null);
    }
  }, []);

  const dismissChatToast = useCallback(() => {
    setChatToast(null);
  }, []);

  const sendChat = useCallback(
    (text, replyToId = null) => {
      const token = authToken || storage.get('token');
      if (!socket || !room?.code || !token) return;
      const clean = String(text || '').trim();
      if (!clean) return;
      socket.emit('snakes:chat', { code: room.code, text: clean, replyToId, token }, res => {
        if (res && !res.ok && res.error) showError(res.error);
      });
    },
    [authToken, socket, room?.code, showError]
  );

  const sendReaction = useCallback(
    emoji => {
      const token = authToken || storage.get('token');
      if (!socket || !room?.code || !token) return;
      sound.playClick?.();
      socket.emit('snakes:reaction', { code: room.code, emoji, token });
    },
    [authToken, socket, room?.code]
  );

  return {
    room,
    joinCode,
    searching,
    searchElapsedSec,
    searchTimeoutSec,
    matchAnnouncement,
    rolling,
    diceValue,
    animatingMove,
    animatedPositions,
    hopCounters,
    slidingPlayers,
    boardEffect,
    error,
    notice,
    matchResult,
    stats,
    history,
    leaderboard,
    leaderboardMeta,
    loadingMeta,
    chats,
    unreadChats,
    chatToast,
    chatOpen,
    actions: {
      setJoinCode,
      startQuickMatch,
      cancelMatchmaking,
      createPrivateRoom,
      joinRoomByCode,
      startPrivateRoom,
      rollDice,
      requestRematch,
      leaveRoom,
      fetchSnakesMeta,
      sendChat,
      sendReaction,
      setChatOpen,
      dismissChatToast
    }
  };
}

