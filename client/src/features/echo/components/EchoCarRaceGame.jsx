import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EchoCreatureSvg } from './EchoArtwork';
import { sound } from '../../../shared/audio/sound';
import { RoomInvitePanel } from '../../social';
import { copyOrShareRoom } from '../../../shared/utils/shareRoom';

const SPECIES_COLORS = {
  lumi: { ear: '#A78BFA', head: '#EDE9FE' },
  momo: { ear: '#FDBA9A', head: '#FFEAD5' },
  pipi: { ear: '#93C5FD', head: '#E0F2FE' },
  nox: { ear: '#6D28D9', head: '#D8B4FE' },
  auri: { ear: '#86C9A3', head: '#DCFCE7' }
};

// Konstanta kemudi analog (harus sama dengan server/modules/echo/raceEngine.js)
const MIN_X = -0.24;
const MAX_X = 2.24;
const STEER_ACCEL = 11.8;
const MAX_VX = 2.55;
const GRIP_DAMP = 10.5;

const clampNum = (v, min, max) => Math.max(min, Math.min(max, v));

function drawRoundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawWheel(ctx, x, y, angle) {
  ctx.save();
  ctx.translate(x + 2.5, y + 6.5);
  ctx.rotate(angle);
  drawRoundRect(ctx, -2.5, -6.5, 5, 13, 2);
  ctx.fill();
  ctx.restore();
}

function drawTopDownCar(ctx, cx, cy, player, isMe, pulse) {
  const carW = 36;
  const carH = 60;
  const bodyColor = player.color || (isMe ? '#8B5CF6' : '#F97316');
  const accentColor = isMe ? '#DDD6FE' : '#FED7AA';
  const sp = SPECIES_COLORS[player.speciesId] || SPECIES_COLORS.lumi;
  const yaw = Number(player.yaw || 0);
  const wheelAngle = clampNum(yaw * 1.45, -0.48, 0.48);

  ctx.save();
  ctx.translate(cx, cy);

  if (player.hitTimer > 0) {
    const shake = Math.sin(pulse * 55) * 3.5;
    ctx.translate(shake, 0);
  }

  // Bodi mobil berotasi mengikuti arah belok (yaw)
  ctx.rotate(yaw);

  // Bayangan mobil
  ctx.fillStyle = 'rgba(20, 18, 34, 0.28)';
  drawRoundRect(ctx, -carW / 2 + 2 - yaw * 6, -carH / 2 + 5, carW, carH, 12);
  ctx.fill();

  // Api knalpot saat Turbo / Nitro
  if (player.nitroTimer > 0 || player.boostTimer > 0) {
    const flameLen = (player.nitroTimer > 0 ? 28 : 18) + Math.sin(pulse * 32) * 5;
    const grad = ctx.createLinearGradient(0, carH / 2 - 4, 0, carH / 2 + flameLen);
    grad.addColorStop(0, player.nitroTimer > 0 ? '#38BDF8' : '#FDE047');
    grad.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-9, carH / 2 - 2);
    ctx.lineTo(-4, carH / 2 + flameLen);
    ctx.lineTo(0, carH / 2 + flameLen * 0.65);
    ctx.lineTo(5, carH / 2 + flameLen);
    ctx.lineTo(9, carH / 2 - 2);
    ctx.closePath();
    ctx.fill();
  }

  // Ban: roda depan ikut berbelok, roda belakang lurus
  ctx.fillStyle = '#1E1B2E';
  drawWheel(ctx, -carW / 2 - 3, -carH / 2 + 8, wheelAngle);
  drawWheel(ctx, carW / 2 - 2, -carH / 2 + 8, wheelAngle);
  drawWheel(ctx, -carW / 2 - 3, carH / 2 - 21, 0);
  drawWheel(ctx, carW / 2 - 2, carH / 2 - 21, 0);

  // Bodi utama mobil
  ctx.fillStyle = player.hitTimer > 0 && Math.floor(pulse * 20) % 2 === 0 ? '#FCA5A5' : bodyColor;
  ctx.strokeStyle = '#292638';
  ctx.lineWidth = 2.4;
  drawRoundRect(ctx, -carW / 2, -carH / 2, carW, carH, 12);
  ctx.fill();
  ctx.stroke();

  // Garis balap tengah
  ctx.fillStyle = accentColor;
  ctx.fillRect(-3.5, -carH / 2 + 2, 7, carH - 4);

  // Kaca depan + kap kokpit
  ctx.fillStyle = '#E0F2FE';
  ctx.strokeStyle = '#292638';
  ctx.lineWidth = 1.6;
  drawRoundRect(ctx, -carW / 2 + 5, -14, carW - 10, 26, 7);
  ctx.fill();
  ctx.stroke();

  // Lampu depan
  ctx.fillStyle = '#FEF08A';
  ctx.fillRect(-carW / 2 + 5, -carH / 2 + 2, 7, 4);
  ctx.fillRect(carW / 2 - 12, -carH / 2 + 2, 7, 4);

  // Kepala & telinga Echo di kokpit ikut condong ke arah belokan
  ctx.save();
  ctx.translate(-yaw * 6, 0);
  ctx.rotate(yaw * 0.5);
  ctx.fillStyle = sp.ear;
  ctx.strokeStyle = '#292638';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(-6, -5, 3.2, 5.5, -0.35, 0, Math.PI * 2);
  ctx.ellipse(6, -5, 3.2, 5.5, 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = sp.head;
  ctx.beginPath();
  ctx.arc(0, 1, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.restore();

  // Label nama di atas mobil
  ctx.save();
  ctx.font = '700 11px system-ui, -apple-system, sans-serif';
  const label = isMe ? `${player.petName || 'Kamu'} (Kamu)` : player.name || 'Lawan';
  const textW = ctx.measureText(label).width;
  ctx.fillStyle = isMe ? 'rgba(109, 40, 217, 0.88)' : 'rgba(41, 38, 56, 0.82)';
  drawRoundRect(ctx, cx - textW / 2 - 7, cy - carH / 2 - 22, textW + 14, 17, 8);
  ctx.fill();
  ctx.fillStyle = '#FFFDF9';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy - carH / 2 - 13.5);
  ctx.restore();
}

export default function EchoCarRaceGame({
  socket,
  authToken,
  currentUser,
  companion,
  habitatId = 'cozy_garden',
  soundEnabled = true,
  social,
  pendingRaceCode = '',
  onClearPendingRaceCode,
  playCooldownSec = 0,
  onClaimScore,
  onGameFinished,
  onClose
}) {
  const boxRef = useRef(null);
  const canvasRef = useRef(null);
  const rafRef = useRef(null);
  const rewardSubmittedRef = useRef(false);
  const feedbackNotifiedRef = useRef(false);
  const dragRef = useRef({ active: false, pointerId: null });
  const lastDragEmitRef = useRef(0);
  const heldKeysRef = useRef({ left: false, right: false });
  const inputRef = useRef({ mode: 'target', steer: 0, targetX: null });
  const lastCountdownBeepRef = useRef(null);
  const [pressedDir, setPressedDir] = useState(0);

  const [room, setRoom] = useState(null);
  const [musicOn, setMusicOn] = useState(() => Boolean(soundEnabled));
  const [joinCode, setJoinCode] = useState('');
  const [searchingQuick, setSearchingQuick] = useState(false);
  const [raceError, setRaceError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [shareStatus, setShareStatus] = useState('');
  const [countdownNum, setCountdownNum] = useState(3);
  const [hudStats, setHudStats] = useState({
    rank: 1,
    dist: 0,
    oppDist: 0,
    speed: 0,
    nitro: 25,
    stars: 0,
    trackLength: 2000
  });
  const [claiming, setClaiming] = useState(false);
  const [claimResult, setClaimResult] = useState(null);

  const myUserId = currentUser?.id || '';
  const petName = companion?.name || 'Echo';
  const speciesId = companion?.speciesId || 'lumi';

  const viewRef = useRef({
    w: 640,
    h: 520,
    roadLeft: 130,
    roadW: 380,
    laneW: 126.6,
    playerScreenY: 390
  });

  // State fisika terinterpolasi di sisi klien agar gerakan mulus 60fps antar tick server 30Hz
  const simRef = useRef({
    room: null,
    myUserId: '',
    soundEnabled: true,
    habitatId: 'cozy_garden',
    serverTime: 0,
    players: new Map(), // userId -> { x, dist, targetX, targetDist, speed, nitro, hitTimer, boostTimer, nitroTimer, stars, color, name, petName, speciesId, collected: Set }
    scrollPhase: 0,
    camShiftX: 0,
    particles: [],
    skids: []
  });

  simRef.current.myUserId = myUserId;
  simRef.current.soundEnabled = soundEnabled;
  simRef.current.habitatId = habitatId;

  const applyServerSnapshot = useCallback(nextRoom => {
    setRoom(nextRoom);
    simRef.current.room = nextRoom;
    if (!nextRoom) {
      simRef.current.players.clear();
      return;
    }

    const nextIds = new Set((nextRoom.players || []).map(p => p.userId));
    for (const key of simRef.current.players.keys()) {
      if (!nextIds.has(key)) simRef.current.players.delete(key);
    }

    for (const p of nextRoom.players || []) {
      const existing = simRef.current.players.get(p.userId);
      if (!existing || nextRoom.phase === 'countdown' || nextRoom.phase === 'lobby') {
        simRef.current.players.set(p.userId, {
          ...p,
          vx: p.vx || 0,
          yaw: p.yaw || 0,
          targetX: p.x,
          targetVx: p.vx || 0,
          targetYaw: p.yaw || 0,
          targetDist: p.dist,
          collected: new Set(p.collected || [])
        });
        if (p.userId === simRef.current.myUserId) {
          inputRef.current = { mode: 'target', steer: 0, targetX: p.x };
        }
      } else {
        existing.targetX = p.x;
        existing.targetVx = p.vx || 0;
        existing.targetYaw = p.yaw || 0;
        existing.targetDist = p.dist;
        existing.speed = p.speed;
        existing.nitro = p.nitro;
        existing.hitTimer = p.hitTimer;
        existing.boostTimer = p.boostTimer;
        existing.nitroTimer = p.nitroTimer;
        existing.stars = p.stars;
        existing.finishedAt = p.finishedAt;
        existing.color = p.color;
        existing.name = p.name;
        existing.petName = p.petName;
        existing.speciesId = p.speciesId;
        if (Array.isArray(p.collected)) {
          existing.collected = new Set(p.collected);
        }
      }
    }

    if (nextRoom.phase === 'countdown') {
      rewardSubmittedRef.current = false;
      setClaimResult(null);
      setClaiming(false);
    }
  }, []);

  // Listener Socket.IO untuk state, tick 30Hz, dan selesai balapan
  useEffect(() => {
    if (!socket) return undefined;

    const onState = nextRoom => {
      setSearchingQuick(false);
      setRaceError('');
      applyServerSnapshot(nextRoom);
    };

    const onTick = payload => {
      if (!payload || !Array.isArray(payload.players)) return;
      simRef.current.serverTime = payload.t || 0;
      for (const tp of payload.players) {
        const cur = simRef.current.players.get(tp.userId);
        if (cur) {
          cur.targetX = tp.x;
          cur.targetVx = tp.vx || 0;
          cur.targetYaw = tp.yaw || 0;
          cur.targetDist = tp.dist;
          cur.speed = tp.speed;
          cur.nitro = tp.nitro;
          cur.hitTimer = tp.hitTimer;
          cur.boostTimer = tp.boostTimer;
          cur.nitroTimer = tp.nitroTimer;
          cur.stars = tp.stars;
          cur.finishedAt = tp.finishedAt;
          if (Array.isArray(tp.collected)) {
            cur.collected = new Set(tp.collected);
          }
        }
      }
    };

    const onFinished = payload => {
      if (!payload) return;
      setRoom(prev => {
        if (!prev || prev.code !== payload.code) return prev;
        const updated = {
          ...prev,
          phase: 'finished',
          winnerId: payload.winnerId,
          finishReason: payload.reason,
          rankings: payload.rankings || prev.rankings
        };
        simRef.current.room = updated;
        return updated;
      });
    };

    const onRaceError = msg => {
      if (msg) setRaceError(String(msg));
    };

    socket.on('echo:race:state', onState);
    socket.on('echo:race:tick', onTick);
    socket.on('echo:race:finished', onFinished);
    socket.on('echo:race:error', onRaceError);

    return () => {
      socket.off('echo:race:state', onState);
      socket.off('echo:race:tick', onTick);
      socket.off('echo:race:finished', onFinished);
      socket.off('echo:race:error', onRaceError);
    };
  }, [socket, applyServerSnapshot]);

  // Keluar room bersih saat modal ditutup/unmount
  useEffect(() => {
    return () => {
      if (socket?.connected) {
        socket.emit('echo:race:cancel_match', {});
        socket.emit('echo:race:leave', {});
      }
    };
  }, [socket]);

  // Otomatis gabung bila membuka ECHO dari notifikasi undangan teman
  useEffect(() => {
    const clean = String(pendingRaceCode || '').trim().toUpperCase();
    if (!clean || !socket?.connected || !authToken) return;
    socket.emit(
      'echo:race:join',
      { code: clean, token: authToken, speciesId, petName },
      res => {
        if (res?.ok && res.room) {
          applyServerSnapshot(res.room);
          setRaceError('');
        } else if (res?.error) {
          setRaceError(res.error);
        }
        onClearPendingRaceCode?.();
      }
    );
  }, [pendingRaceCode, socket, authToken, speciesId, petName, applyServerSnapshot, onClearPendingRaceCode]);

  // Putar musik balap energik saat countdown & balapan berlangsung
  useEffect(() => {
    if ((room?.phase === 'countdown' || room?.phase === 'racing') && musicOn) {
      sound.startEchoMiniGameBgm?.('race');
    } else {
      sound.stopEchoMiniGameBgm?.();
    }
    return () => {
      sound.stopEchoMiniGameBgm?.();
    };
  }, [room?.phase, musicOn]);

  // Timer countdown 3-2-1-GO!
  useEffect(() => {
    if (room?.phase !== 'countdown' || !room.countdownEndsAt) return undefined;
    lastCountdownBeepRef.current = null;
    const tick = () => {
      const msLeft = Math.max(0, room.countdownEndsAt - Date.now());
      const sec = Math.ceil(msLeft / 900);
      setCountdownNum(sec > 0 ? sec : 0);
      if (soundEnabled && lastCountdownBeepRef.current !== sec) {
        lastCountdownBeepRef.current = sec;
        sound.playStep?.(0);
      }
    };
    tick();
    const id = setInterval(tick, 120);
    return () => clearInterval(id);
  }, [room?.phase, room?.countdownEndsAt, soundEnabled]);

  // Beri tahu parent sekali saat balapan selesai (untuk modal rating/saran 1x)
  useEffect(() => {
    if (room?.phase === 'lobby' || room?.phase === 'countdown') {
      feedbackNotifiedRef.current = false;
      return;
    }
    if (room?.phase === 'finished' && !feedbackNotifiedRef.current) {
      feedbackNotifiedRef.current = true;
      onGameFinished?.('echo_car_race');
    }
  }, [room?.phase, onGameFinished]);

  // Auto-submit skor kebahagiaan ECHO saat balapan selesai
  useEffect(() => {
    if (room?.phase !== 'finished' || rewardSubmittedRef.current || !onClaimScore) return;
    rewardSubmittedRef.current = true;
    const mySim = simRef.current.players.get(myUserId);
    const isWin = room.winnerId === myUserId;
    const stars = Number(mySim?.stars || 0);
    const raceScore = (isWin ? 30 : 18) + stars * 2;
    if (soundEnabled) {
      if (isWin) sound.playWin?.() || sound.playRewardVictoryFanfare?.();
      else sound.playHop?.();
    }
    setClaiming(true);
    Promise.resolve(onClaimScore(raceScore))
      .then(res => {
        if (res?.companion) {
          setClaimResult({
            happinessGained: res.progress?.happinessGained ?? 0,
            xpGained: res.progress?.xpGained ?? 0
          });
        }
      })
      .finally(() => setClaiming(false));
  }, [room?.phase, room?.winnerId, myUserId, onClaimScore, soundEnabled]);

  // ResizeObserver agar kanvas selalu tajam 1:1 sesuai ukuran layar (desktop & HP)
  useEffect(() => {
    if (!room || room.phase === 'lobby') return undefined;
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return undefined;

    const updateCanvasSize = () => {
      const rect = box.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(360, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const roadW = Math.min(410, Math.max(220, w * 0.68));
      const roadLeft = (w - roadW) / 2;
      viewRef.current = {
        w,
        h,
        roadLeft,
        roadW,
        laneW: roadW / 3,
        playerScreenY: Math.round(h * 0.72)
      };
    };

    updateCanvasSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateCanvasSize);
      ro.observe(box);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateCanvasSize);
    return () => window.removeEventListener('resize', updateCanvasSize);
  }, [room?.phase]);

  // Loop render 60fps fullscreen canvas (menggunakan ref agar tidak ter-reset antar tick)
  useEffect(() => {
    if (!room || room.phase === 'lobby') return undefined;
    let lastTs = performance.now();
    let hudSyncAcc = 0;

    const frame = now => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
      lastTs = now;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const curRoom = simRef.current.room;
      const v = viewRef.current;

      if (canvas && ctx && curRoom) {
        const playersArr = Array.from(simRef.current.players.values());
        const me = playersArr.find(p => p.userId === simRef.current.myUserId) || playersArr[0];
        const opp = playersArr.find(p => p.userId !== me?.userId) || null;

        // Prediksi lokal tanpa jeda untuk mobil sendiri + interpolasi halus mobil lawan
        const input = inputRef.current;
        for (const p of playersArr) {
          const isMine = p.userId === simRef.current.myUserId;
          if (isMine && curRoom.phase === 'racing' && p.finishedAt == null) {
            let vx = p.vx || 0;
            if (input.mode === 'target' && input.targetX != null) {
              const err = input.targetX - p.x;
              const desiredVx = clampNum(err * 6.8, -MAX_VX, MAX_VX);
              vx += (desiredVx - vx) * Math.min(1, 13 * dt);
            } else if (Math.abs(input.steer) > 0.02) {
              vx = clampNum(vx + input.steer * STEER_ACCEL * dt, -MAX_VX, MAX_VX);
            } else {
              vx *= Math.exp(-GRIP_DAMP * dt);
              if (Math.abs(vx) < 0.02) vx = 0;
            }
            p.vx = vx;
            p.x += vx * dt;
            // Rekonsiliasi lembut ke posisi otoritatif server
            p.x += (p.targetX - p.x) * Math.min(1, 2.5 * dt);
            if (p.x < MIN_X) {
              p.x = MIN_X;
              p.vx = Math.max(0, -p.vx * 0.25);
            } else if (p.x > MAX_X) {
              p.x = MAX_X;
              p.vx = Math.min(0, -p.vx * 0.25);
            }
            const targetYaw = clampNum(p.vx * 0.145, -0.36, 0.36);
            p.yaw = (p.yaw || 0) + (targetYaw - (p.yaw || 0)) * Math.min(1, 14 * dt);
          } else {
            p.x += (p.targetX - p.x) * Math.min(1, 12 * dt);
            p.vx = (p.vx || 0) + ((p.targetVx || 0) - (p.vx || 0)) * Math.min(1, 12 * dt);
            p.yaw = (p.yaw || 0) + ((p.targetYaw || 0) - (p.yaw || 0)) * Math.min(1, 12 * dt);
          }
          const deadReckon = curRoom.phase === 'racing' && p.finishedAt == null ? (p.speed || 0) * dt * 0.55 : 0;
          const goalDist = p.targetDist + deadReckon;
          p.dist += (goalDist - p.dist) * Math.min(1, 12 * dt);
        }

        const camDist = me ? me.dist : 0;
        const pxPerMeter = 5.4;
        const isMoon = simRef.current.habitatId === 'moonlight_sanctuary';

        // 1. Bahu jalan kiri & kanan
        ctx.fillStyle = isMoon ? '#1E1B4B' : '#86C9A3';
        ctx.fillRect(0, 0, v.w, v.h);

        // Kamera ikut bergeser lembut ke arah mobil saat bermanuver
        const camGoal = me ? -(me.x - 1) * 10 : 0;
        simRef.current.camShiftX += (camGoal - simRef.current.camShiftX) * Math.min(1, 4 * dt);
        ctx.save();
        ctx.translate(simRef.current.camShiftX, 0);

        // Dekorasi pohon / lentera di sisi jalan
        const decorStep = 48; // meter
        const firstDecor = Math.floor((camDist - 40) / decorStep) * decorStep;
        for (let md = firstDecor; md < camDist + 160; md += decorStep) {
          const sy = v.playerScreenY - (md - camDist) * pxPerMeter;
          if (sy < -40 || sy > v.h + 40) continue;
          const leftDecorX = Math.max(22, v.roadLeft * 0.45);
          const rightDecorX = Math.min(v.w - 22, v.roadLeft + v.roadW + (v.w - v.roadLeft - v.roadW) * 0.55);

          for (const dx of [leftDecorX, rightDecorX]) {
            if (v.roadLeft < 34) continue;
            ctx.fillStyle = isMoon ? '#312E81' : '#22C55E';
            ctx.beginPath();
            ctx.arc(dx, sy, 14, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = isMoon ? '#FDE047' : '#86EFAC';
            ctx.beginPath();
            ctx.arc(dx - 3, sy - 3, 5, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // 2. Aspal jalan 3 jalur
        ctx.fillStyle = isMoon ? '#312E59' : '#3F3D56';
        ctx.fillRect(v.roadLeft, 0, v.roadW, v.h);

        // Trotoar merah-putih bergulir di kiri & kanan jalan
        const curbStep = 12; // meter
        const firstCurb = Math.floor((camDist - 40) / curbStep) * curbStep;
        for (let md = firstCurb; md < camDist + 160; md += curbStep) {
          const y1 = v.playerScreenY - (md - camDist) * pxPerMeter;
          const hSeg = curbStep * pxPerMeter + 1;
          const isRed = Math.abs(Math.round(md / curbStep)) % 2 === 0;
          ctx.fillStyle = isRed ? '#FB7185' : '#FFFDF9';
          ctx.fillRect(v.roadLeft - 8, y1 - hSeg, 8, hSeg);
          ctx.fillRect(v.roadLeft + v.roadW, y1 - hSeg, 8, hSeg);
        }

        // Garis putus-putus antar jalur
        ctx.fillStyle = 'rgba(255, 253, 249, 0.55)';
        const dashStep = 18;
        const firstDash = Math.floor((camDist - 40) / dashStep) * dashStep;
        for (let md = firstDash; md < camDist + 160; md += dashStep) {
          const sy = v.playerScreenY - (md - camDist) * pxPerMeter;
          for (const laneIdx of [1, 2]) {
            const lx = v.roadLeft + laneIdx * v.laneW - 2.5;
            ctx.fillRect(lx, sy - 24, 5, 28);
          }
        }

        // 3. Garis Start (0m) & Garis Finish (trackLength)
        const trackLen = curRoom.trackLength || 2000;
        for (const markerDist of [0, trackLen]) {
          const my = v.playerScreenY - (markerDist - camDist) * pxPerMeter;
          if (my < -30 || my > v.h + 30) continue;
          const sq = 16;
          const cols = Math.ceil(v.roadW / sq);
          for (let r = 0; r < 2; r += 1) {
            for (let c = 0; c < cols; c += 1) {
              ctx.fillStyle = (r + c) % 2 === 0 ? '#FFFDF9' : '#1E1B2E';
              ctx.fillRect(v.roadLeft + c * sq, my - (r + 1) * sq, Math.min(sq, v.roadLeft + v.roadW - (v.roadLeft + c * sq)), sq);
            }
          }
          if (markerDist === trackLen) {
            ctx.font = '800 13px system-ui, sans-serif';
            ctx.fillStyle = '#FDE047';
            ctx.textAlign = 'center';
            ctx.fillText('🏁 FINISH 🏁', v.roadLeft + v.roadW / 2, my - 38);
          }
        }

        // 4. Rintangan, Turbo Pad, & Bintang di lintasan
        const myCollected = me?.collected || new Set();
        const pulse = now / 1000;
        for (const item of curRoom.track || []) {
          if (myCollected.has(item.id) && item.kind !== 'obstacle') continue;
          const sy = v.playerScreenY - (item.dist - camDist) * pxPerMeter;
          if (sy < -60 || sy > v.h + 60) continue;
          const ix = v.roadLeft + (item.lane + 0.5) * v.laneW;

          if (item.kind === 'boost') {
            ctx.save();
            ctx.translate(ix, sy);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
            ctx.strokeStyle = '#FFFDF9';
            ctx.lineWidth = 2;
            drawRoundRect(ctx, -20, -14, 40, 28, 7);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#FEF08A';
            ctx.font = '800 15px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('⚡', 0, 1);
            ctx.restore();
          } else if (item.kind === 'star') {
            ctx.save();
            ctx.translate(ix, sy);
            const scale = 1 + Math.sin(pulse * 7 + item.dist) * 0.12;
            ctx.scale(scale, scale);
            ctx.fillStyle = '#FDE047';
            ctx.strokeStyle = '#292638';
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let s = 0; s < 5; s += 1) {
              const a1 = (s * 2 * Math.PI) / 5 - Math.PI / 2;
              const a2 = a1 + Math.PI / 5;
              const rx1 = Math.cos(a1) * 14;
              const ry1 = Math.sin(a1) * 14;
              const rx2 = Math.cos(a2) * 6.5;
              const ry2 = Math.sin(a2) * 6.5;
              if (s === 0) ctx.moveTo(rx1, ry1);
              else ctx.lineTo(rx1, ry1);
              ctx.lineTo(rx2, ry2);
            }
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          } else {
            // Obstacle: traffic car, cone, atau rock
            ctx.save();
            ctx.translate(ix, sy);
            if (item.variant === 'cone') {
              ctx.fillStyle = '#F97316';
              ctx.strokeStyle = '#292638';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(0, -14);
              ctx.lineTo(13, 12);
              ctx.lineTo(-13, 12);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = '#FFFDF9';
              ctx.fillRect(-6, 1, 12, 4);
            } else if (item.variant === 'rock') {
              ctx.fillStyle = '#94A3B8';
              ctx.strokeStyle = '#292638';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.ellipse(0, 0, 16, 12, 0.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            } else {
              // Mobil traffic biru/abu penghalang
              ctx.fillStyle = '#EF4444';
              ctx.strokeStyle = '#292638';
              ctx.lineWidth = 2;
              drawRoundRect(ctx, -16, -24, 32, 48, 9);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = '#E0F2FE';
              drawRoundRect(ctx, -11, -11, 22, 18, 5);
              ctx.fill();
            }
            ctx.restore();
          }
        }

        // Bekas ban & asap drift saat bermanuver tajam
        const sim = simRef.current;
        if (curRoom.phase === 'racing') {
          for (const p of playersArr) {
            if (Math.abs(p.vx || 0) > 1.05 && (p.speed || 0) > 25 && p.finishedAt == null) {
              const carX = v.roadLeft + (p.x + 0.5) * v.laneW;
              const rearDist = p.dist - 22 / pxPerMeter;
              sim.skids.push({ x: carX - 15, dist: rearDist, life: 1.1 });
              sim.skids.push({ x: carX + 15, dist: rearDist, life: 1.1 });
              if (Math.random() < 0.55) {
                sim.particles.push({
                  x: carX + (Math.random() - 0.5) * 30,
                  dist: rearDist - Math.random() * 2,
                  r: 5 + Math.random() * 4,
                  life: 0.7,
                  maxLife: 0.7
                });
              }
            }
          }
        }
        if (sim.skids.length > 220) sim.skids.splice(0, sim.skids.length - 220);
        if (sim.particles.length > 120) sim.particles.splice(0, sim.particles.length - 120);

        for (let i = sim.skids.length - 1; i >= 0; i -= 1) {
          const s = sim.skids[i];
          s.life -= dt;
          if (s.life <= 0) {
            sim.skids.splice(i, 1);
            continue;
          }
          const sy = v.playerScreenY - (s.dist - camDist) * pxPerMeter;
          if (sy < -20 || sy > v.h + 20) continue;
          ctx.fillStyle = `rgba(20, 18, 34, ${Math.min(0.32, s.life * 0.3)})`;
          ctx.fillRect(s.x - 2, sy - 5, 4, 10);
        }

        for (let i = sim.particles.length - 1; i >= 0; i -= 1) {
          const pt = sim.particles[i];
          pt.life -= dt;
          if (pt.life <= 0) {
            sim.particles.splice(i, 1);
            continue;
          }
          pt.r += 22 * dt;
          const sy = v.playerScreenY - (pt.dist - camDist) * pxPerMeter;
          ctx.fillStyle = `rgba(241, 245, 249, ${(pt.life / pt.maxLife) * 0.45})`;
          ctx.beginPath();
          ctx.arc(pt.x, sy, pt.r, 0, Math.PI * 2);
          ctx.fill();
        }

        // 5. Gambar mobil lawan terlebih dahulu (jika terlihat di layar), lalu mobil pemain di atas
        if (opp) {
          const oppY = v.playerScreenY - (opp.dist - camDist) * pxPerMeter;
          const oppX = v.roadLeft + (opp.x + 0.5) * v.laneW;
          if (oppY >= -80 && oppY <= v.h + 80) {
            drawTopDownCar(ctx, oppX, oppY, opp, false, pulse);
          } else {
            // Indikator jarak lawan di tepi atas/bawah layar
            const ahead = opp.dist > camDist;
            const deltaM = Math.round(Math.abs(opp.dist - camDist));
            const tagY = ahead ? 64 : v.h - 24;
            ctx.save();
            ctx.font = '700 11px system-ui, sans-serif';
            const msg = `${ahead ? '▲' : '▼'} ${opp.name} ${ahead ? '+' : '-'}${deltaM}m`;
            const tw = ctx.measureText(msg).width;
            ctx.fillStyle = 'rgba(249, 115, 22, 0.92)';
            drawRoundRect(ctx, oppX - tw / 2 - 9, tagY - 11, tw + 18, 22, 10);
            ctx.fill();
            ctx.fillStyle = '#FFFDF9';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(msg, oppX, tagY);
            ctx.restore();
          }
        }

        if (me) {
          const meX = v.roadLeft + (me.x + 0.5) * v.laneW;
          drawTopDownCar(ctx, meX, v.playerScreenY, me, true, pulse);
        }

        ctx.restore();

        // Garis kecepatan di tepi layar saat Turbo / Nitro
        if (me && (me.nitroTimer > 0 || me.boostTimer > 0)) {
          ctx.strokeStyle = me.nitroTimer > 0 ? 'rgba(186, 230, 253, 0.55)' : 'rgba(254, 240, 138, 0.45)';
          ctx.lineWidth = 2;
          for (let i = 0; i < 10; i += 1) {
            const side = i % 2 === 0 ? 0 : 1;
            const lx = side === 0 ? 10 + (i * 7) % 40 : v.w - 10 - (i * 7) % 40;
            const ly = ((pulse * 900 + i * 97) % (v.h + 120)) - 60;
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.lineTo(lx, ly + 46);
            ctx.stroke();
          }
        }

        // Sinkronisasi HUD React secara ringan (~12fps)
        hudSyncAcc += dt;
        if (hudSyncAcc >= 0.08 && me) {
          hudSyncAcc = 0;
          const rank = !opp || me.dist >= opp.dist ? 1 : 2;
          setHudStats({
            rank,
            dist: Math.round(me.dist),
            oppDist: Math.round(opp?.dist || 0),
            speed: Math.round((me.speed || 0) * 2.1),
            nitro: Math.round(me.nitro || 0),
            stars: me.stars || 0,
            trackLength: trackLen
          });
        }
      }

      rafRef.current = requestAnimationFrame(frame);
    };

    rafRef.current = requestAnimationFrame(frame);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [room?.code, room?.phase]);

  // Kemudi analog (tahan tombol/keyboard): mobil berbelok halus dengan momentum & grip ban
  const setAnalogSteer = useCallback(
    value => {
      const v = clampNum(Number(value) || 0, -1, 1);
      inputRef.current = { mode: 'analog', steer: v, targetX: null };
      const curRoom = simRef.current.room;
      if (!socket?.connected || curRoom?.phase !== 'racing') return;
      socket.emit('echo:race:input', { code: curRoom.code, steer: v });
    },
    [socket]
  );

  // Kemudi langsung ke posisi jari/kursor (drag di layar)
  const setDragTargetX = useCallback(
    (targetX, force = false) => {
      const tx = clampNum(targetX, MIN_X, MAX_X);
      inputRef.current = { mode: 'target', steer: 0, targetX: tx };
      const curRoom = simRef.current.room;
      if (!socket?.connected || curRoom?.phase !== 'racing') return;
      const now = performance.now();
      if (!force && now - lastDragEmitRef.current < 35) return;
      lastDragEmitRef.current = now;
      socket.emit('echo:race:input', { code: curRoom.code, targetX: Number(tx.toFixed(3)) });
    },
    [socket]
  );

  const clientXToTargetX = clientX => {
    const box = boxRef.current;
    if (!box) return null;
    const rect = box.getBoundingClientRect();
    const v = viewRef.current;
    const localX = clientX - rect.left - simRef.current.camShiftX;
    return (localX - v.roadLeft) / v.laneW - 0.5;
  };

  const sendNitro = useCallback(() => {
    if (!socket?.connected || room?.phase !== 'racing') return;
    const curSim = simRef.current.players.get(myUserId);
    if (!curSim || curSim.nitro < 100) return;
    if (soundEnabled) sound.playHop?.();
    socket.emit('echo:race:input', { code: room.code, nitro: true });
  }, [socket, room?.phase, room?.code, myUserId, soundEnabled]);

  // Kontrol keyboard: tahan kiri/kanan untuk berbelok halus, lepas untuk meluruskan
  useEffect(() => {
    if (room?.phase !== 'racing') return undefined;
    const held = heldKeysRef.current;
    const applyHeld = () => {
      const steer = (held.right ? 1 : 0) - (held.left ? 1 : 0);
      setAnalogSteer(steer);
    };
    const onKeyDown = e => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        if (!held.left) {
          held.left = true;
          applyHeld();
        }
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        if (!held.right) {
          held.right = true;
          applyHeld();
        }
      } else if (e.code === 'Space' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        if (!e.repeat) sendNitro();
      }
    };
    const onKeyUp = e => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        held.left = false;
        applyHeld();
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        held.right = false;
        applyHeld();
      }
    };
    const onBlur = () => {
      if (held.left || held.right) {
        held.left = false;
        held.right = false;
        applyHeld();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      held.left = false;
      held.right = false;
    };
  }, [room?.phase, setAnalogSteer, sendNitro]);

  const handleCreateRoom = (vsBot = false) => {
    if (!socket?.connected) {
      setRaceError('Koneksi ke server belum tersambung. Coba sebentar ya.');
      return;
    }
    if (soundEnabled) sound.playClick();
    setRaceError('');
    socket.emit(
      'echo:race:create',
      { token: authToken, speciesId, petName, vsBot },
      res => {
        if (res?.ok && res.room) applyServerSnapshot(res.room);
        else setRaceError(res?.error || 'Gagal membuat room balapan.');
      }
    );
  };

  const handleJoinRoom = e => {
    if (e) e.preventDefault();
    const clean = joinCode.trim().toUpperCase();
    if (!clean) {
      setRaceError('Masukkan kode room 6 karakter terlebih dahulu.');
      return;
    }
    if (!socket?.connected) {
      setRaceError('Koneksi ke server belum tersambung.');
      return;
    }
    if (soundEnabled) sound.playClick();
    setRaceError('');
    socket.emit(
      'echo:race:join',
      { code: clean, token: authToken, speciesId, petName },
      res => {
        if (res?.ok && res.room) applyServerSnapshot(res.room);
        else setRaceError(res?.error || 'Gagal bergabung ke room.');
      }
    );
  };

  const handleQuickMatch = () => {
    if (!socket?.connected) {
      setRaceError('Koneksi ke server belum tersambung.');
      return;
    }
    if (soundEnabled) sound.playClick();
    setRaceError('');
    setSearchingQuick(true);
    socket.emit('echo:race:quick_match', { token: authToken, speciesId, petName }, res => {
      if (res?.matched && res.room) {
        setSearchingQuick(false);
        applyServerSnapshot(res.room);
      } else if (!res?.ok) {
        setSearchingQuick(false);
        setRaceError(res?.error || 'Gagal mencari lawan.');
      }
    });
  };

  const handleCancelQuickMatch = () => {
    setSearchingQuick(false);
    socket?.emit('echo:race:cancel_match', {});
  };

  const handleStartRace = (withBot = false) => {
    if (!socket?.connected || !room) return;
    if (soundEnabled) sound.playClick();
    socket.emit('echo:race:start', { code: room.code, withBot }, res => {
      if (!res?.ok && res?.error) setRaceError(res.error);
    });
  };

  const handleLeaveRoom = () => {
    if (soundEnabled) sound.playClick();
    socket?.emit('echo:race:leave', { code: room?.code });
    setRoom(null);
    simRef.current.room = null;
    simRef.current.players.clear();
  };

  const handleCopyCode = async () => {
    if (!room?.code) return;
    try {
      await navigator.clipboard?.writeText(room.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Abaikan jika clipboard tidak tersedia
    }
  };

  // Link room ke clipboard atau menu bagikan HP; status singkat ditampilkan di tombol.
  const handleShareRoom = async () => {
    if (!room?.code) return;
    if (soundEnabled) sound.playClick();
    const res = await copyOrShareRoom({ game: 'echo', roomCode: room.code });
    if (res.status === 'copied') setShareStatus('Link tersalin!');
    else if (res.status === 'shared') setShareStatus('Link dibagikan!');
    else return;
    setTimeout(() => setShareStatus(''), 2500);
  };

  const handleCloseScreen = () => {
    if (soundEnabled) sound.playClick();
    if (socket?.connected) {
      socket.emit('echo:race:cancel_match', {});
      socket.emit('echo:race:leave', { code: room?.code });
    }
    onClose?.();
  };

  const isHost = room && room.hostUserId === myUserId;
  const playersList = room?.players || [];
  const p1 = playersList[0] || null;
  const p2 = playersList[1] || null;
  const mySimPlayer = playersList.find(p => p.userId === myUserId);

  if (!room || room.phase === 'lobby') {
    return (
      <div className="echo-race-wrap">
        <div className="echo-race-lobby">
          <div className="echo-race-lobby__head">
            <div>
              <span className="echo-eyebrow">MINI-GAME MULTIPLAYER 2 PEMAIN</span>
              <h2>🏎️ Balap Mobil Echo</h2>
            </div>
            <button type="button" className="echo-btn echo-btn--ghost echo-btn--sm" onClick={handleCloseScreen}>
              ✕ Tutup
            </button>
          </div>

          {raceError && <div className="echo-banner echo-banner--error">{raceError}</div>}

          {!room ? (
            <div className="echo-race-card">
              <div className="echo-race-preview-row">
                <EchoCreatureSvg speciesId={speciesId} mood="excited" size={74} />
                <div>
                  <strong>Adu cepat 2.000m bersama teman PlayGo!</strong>
                  <p className="echo-muted" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
                    Hindari mobil &amp; kerucut, kumpulkan Bintang ★ &amp; Turbo ⚡, lalu nyalakan Nitro!
                  </p>
                </div>
              </div>

              {searchingQuick ? (
                <div className="echo-race-searching">
                  <span className="spinner" aria-hidden="true" />
                  <span>Mencari pemain PlayGo lain yang siap balapan...</span>
                  <button type="button" className="echo-btn echo-btn--secondary echo-btn--sm" onClick={handleCancelQuickMatch}>
                    Batal
                  </button>
                </div>
              ) : (
                <>
                  <div className="echo-race-mode-grid">
                    <button type="button" className="echo-btn echo-btn--primary" onClick={() => handleCreateRoom(false)}>
                      🤝 Buat Room (Undang Teman)
                    </button>
                    <button type="button" className="echo-btn echo-btn--secondary" onClick={handleQuickMatch}>
                      ⚡ Cari Lawan Cepat
                    </button>
                    <button type="button" className="echo-btn echo-btn--ghost" onClick={() => handleCreateRoom(true)}>
                      🤖 Balap vs Bot
                    </button>
                  </div>

                  <form className="echo-race-join-form" onSubmit={handleJoinRoom}>
                    <input
                      type="text"
                      maxLength={8}
                      value={joinCode}
                      onChange={e => setJoinCode(e.target.value.toUpperCase())}
                      placeholder="Masukkan Kode Room (mis. AB12CD)"
                      className="echo-input"
                      aria-label="Kode room balap mobil"
                    />
                    <button type="submit" className="echo-btn echo-btn--primary">
                      Gabung
                    </button>
                  </form>
                </>
              )}
            </div>
          ) : (
            <div className="echo-race-card">
              <div className="echo-race-code-box">
                <div>
                  <span className="echo-muted" style={{ fontSize: '0.78rem' }}>Kode Room Balapan</span>
                  <strong className="echo-race-code">{room.code}</strong>
                </div>
                <div className="echo-race-code-box__actions">
                  <button type="button" className="echo-btn echo-btn--secondary echo-btn--sm" onClick={handleCopyCode}>
                    {copiedCode ? 'Tersalin ✓' : 'Salin Kode'}
                  </button>
                  <button type="button" className="echo-btn echo-btn--secondary echo-btn--sm" onClick={handleShareRoom}>
                    {shareStatus || 'Bagikan Link'}
                  </button>
                </div>
              </div>

              <div className="echo-race-slots">
                <div className="echo-race-slot is-filled">
                  <EchoCreatureSvg speciesId={p1?.speciesId || 'lumi'} mood="happy" size={58} animated={false} />
                  <div>
                    <strong>{p1?.name}</strong>
                    <span>Pembalap 1 · {p1?.petName}</span>
                  </div>
                </div>
                <div className={`echo-race-slot ${p2 ? 'is-filled' : 'is-waiting'}`}>
                  {p2 ? (
                    <>
                      <EchoCreatureSvg speciesId={p2.speciesId || 'pipi'} mood="excited" size={58} animated={false} />
                      <div>
                        <strong>{p2.name}</strong>
                        <span>Pembalap 2 · {p2.petName}</span>
                      </div>
                    </>
                  ) : (
                    <div>
                      <strong>Menunggu Teman...</strong>
                      <span>Bagikan kode atau undang teman online di bawah</span>
                    </div>
                  )}
                </div>
              </div>

              {!p2 && social && (
                <div className="echo-race-friends">
                  <strong>Undang Teman PlayGo Online</strong>
                  <RoomInvitePanel
                    social={social}
                    game="echo"
                    roomCode={room.code}
                    myUserId={myUserId || null}
                    memberUserIds={playersList.map(p => p.userId)}
                    seatsUsed={playersList.length}
                    seatsMax={2}
                  />
                </div>
              )}

              <div className="echo-race-lobby__actions">
                {isHost ? (
                  <>
                    <button
                      type="button"
                      className="echo-btn echo-btn--primary"
                      disabled={!p2}
                      onClick={() => handleStartRace(false)}
                    >
                      🚦 Mulai Balapan!
                    </button>
                    {!p2 && (
                      <button type="button" className="echo-btn echo-btn--secondary" onClick={() => handleStartRace(true)}>
                        🤖 Mulai vs Bot
                      </button>
                    )}
                  </>
                ) : (
                  <span className="echo-muted">Menunggu {p1?.name || 'host'} memulai balapan...</span>
                )}
                <button type="button" className="echo-btn echo-btn--ghost" onClick={handleLeaveRoom}>
                  Keluar Room
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const trackLen = hudStats.trackLength || 2000;
  const myPct = Math.min(100, Math.round((hudStats.dist / trackLen) * 100));
  const oppPct = Math.min(100, Math.round((hudStats.oppDist / trackLen) * 100));
  const isWinner = room.winnerId === myUserId;

  return (
    <div className="echo-race-wrap">
      <div className="echo-race-topbar">
        <div className="echo-race-hud">
          <span>Posisi: <strong>#{hudStats.rank}</strong></span>
          <span>Jarak: <strong>{hudStats.dist}m / {trackLen}m</strong></span>
          <span className="echo-hide-mobile">Kecepatan: <strong>{hudStats.speed} km/j</strong></span>
          <span>★ <strong>{hudStats.stars}</strong></span>
        </div>

        <div className="echo-race-progress" aria-label="Progres balapan">
          <div className="echo-race-progress__track">
            <span className="echo-race-progress__dot is-opp" style={{ left: `${oppPct}%` }} title="Lawan" />
            <span className="echo-race-progress__dot is-me" style={{ left: `${myPct}%` }} title="Kamu" />
          </div>
          <span style={{ fontSize: '0.78rem' }}>🏁</span>
        </div>

        <div className="echo-runner-top-actions">
          <button
            type="button"
            className={`echo-runner-exit-btn echo-music-toggle-btn ${musicOn ? 'is-on' : ''}`}
            onClick={e => {
              e.stopPropagation();
              sound.unlockFromGesture?.();
              setMusicOn(v => !v);
            }}
            aria-label={musicOn ? 'Matikan musik balapan' : 'Nyalakan musik balapan'}
            title={musicOn ? 'Matikan musik' : 'Nyalakan musik'}
          >
            {musicOn ? '🎵' : '🔇'}
          </button>
          <button type="button" className="echo-runner-exit-btn" onClick={handleCloseScreen}>
            ✕ Keluar
          </button>
        </div>
      </div>

      <div
        ref={boxRef}
        className="echo-race-canvas-box"
        onPointerDown={e => {
          if (simRef.current.room?.phase !== 'racing') return;
          const tx = clientXToTargetX(e.clientX);
          if (tx == null) return;
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            // Abaikan jika pointer capture ditolak browser
          }
          dragRef.current = { active: true, pointerId: e.pointerId };
          setDragTargetX(tx, true);
        }}
        onPointerMove={e => {
          if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return;
          const tx = clientXToTargetX(e.clientX);
          if (tx != null) setDragTargetX(tx);
        }}
        onPointerUp={e => {
          if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return;
          dragRef.current = { active: false, pointerId: null };
          const tx = clientXToTargetX(e.clientX);
          if (tx != null) setDragTargetX(tx, true);
        }}
        onPointerCancel={() => {
          dragRef.current = { active: false, pointerId: null };
        }}
      >
        <canvas ref={canvasRef} className="echo-race-canvas" />

        {room.phase === 'countdown' && (
          <div className="echo-race-countdown" aria-live="assertive">
            <span>{countdownNum > 0 ? countdownNum : 'GO!'}</span>
          </div>
        )}

        {room.phase === 'racing' && (
          <div className="echo-race-controls">
            {[-1, 0, 1].map(slot => {
              if (slot === 0) {
                return (
                  <button
                    key="nitro"
                    type="button"
                    className={`echo-race-ctrl-btn is-nitro ${hudStats.nitro >= 100 ? 'is-ready' : ''}`}
                    disabled={hudStats.nitro < 100}
                    onPointerDown={e => e.stopPropagation()}
                    onClick={sendNitro}
                    aria-label="Aktifkan Nitro"
                  >
                    <span className="echo-race-nitro-bar" style={{ width: `${Math.min(100, hudStats.nitro)}%` }} />
                    <span className="echo-race-nitro-text">⚡ {hudStats.nitro >= 100 ? 'NITRO SIAP!' : `${hudStats.nitro}%`}</span>
                  </button>
                );
              }
              const release = () => {
                setPressedDir(prev => (prev === slot ? 0 : prev));
                setAnalogSteer(0);
              };
              return (
                <button
                  key={slot}
                  type="button"
                  className={`echo-race-ctrl-btn ${pressedDir === slot ? 'is-pressed' : ''}`}
                  onPointerDown={e => {
                    e.stopPropagation();
                    e.preventDefault();
                    try {
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                    } catch {
                      // Abaikan jika pointer capture ditolak browser
                    }
                    setPressedDir(slot);
                    setAnalogSteer(slot);
                  }}
                  onPointerUp={e => {
                    e.stopPropagation();
                    release();
                  }}
                  onPointerCancel={release}
                  onLostPointerCapture={release}
                  onContextMenu={e => e.preventDefault()}
                  aria-label={slot < 0 ? 'Tahan untuk belok kiri' : 'Tahan untuk belok kanan'}
                >
                  {slot < 0 ? '◀ Kiri' : 'Kanan ▶'}
                </button>
              );
            })}
          </div>
        )}

        {room.phase === 'finished' && (
          <div className="echo-runner-overlay">
            <div className="echo-runner-card">
              <h3>{isWinner ? '🏆 Juara 1 Balap Mobil!' : '🥈 Finis di Posisi #2!'}</h3>
              {room.finishReason === 'opponent_left' && (
                <p className="echo-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
                  Lawan keluar dari arena balapan — kamu dinyatakan menang!
                </p>
              )}

              <div className="echo-race-rankings">
                {(room.rankings || []).map(rk => (
                  <div key={rk.userId} className={`echo-race-rank-row ${rk.userId === myUserId ? 'is-me' : ''}`}>
                    <span>
                      <strong>#{rk.rank}</strong> {rk.name} <small>({rk.petName})</small>
                    </span>
                    <span>
                      {rk.finishedAt != null ? `${(rk.finishedAt / 1000).toFixed(2)} dtk` : `${Math.round(rk.dist)}m`} · ★{rk.stars}
                    </span>
                  </div>
                ))}
              </div>

              {claiming ? (
                <span className="echo-runner-reward-pill">Menyimpan hadiah kebahagiaan {petName}...</span>
              ) : claimResult ? (
                <span className="echo-runner-reward-pill">
                  +{claimResult.happinessGained} Bahagia · +{claimResult.xpGained} XP untuk {petName}!
                </span>
              ) : playCooldownSec > 0 ? (
                <span className="echo-runner-reward-pill is-muted">
                  Skor tercatat! Hadiah XP &amp; Bahagia berikutnya tersedia dalam {playCooldownSec}d.
                </span>
              ) : null}

              <div className="echo-runner-actions">
                <button
                  type="button"
                  className="echo-btn echo-btn--primary"
                  disabled={mySimPlayer?.rematchReady}
                  onClick={() => {
                    if (soundEnabled) sound.playClick();
                    socket?.emit('echo:race:rematch', { code: room.code });
                  }}
                >
                  {mySimPlayer?.rematchReady ? 'Menunggu Lawan...' : '🏎️ Balap Lagi'}
                </button>
                <button type="button" className="echo-btn echo-btn--ghost" onClick={handleCloseScreen}>
                  Kembali ke Ruangan
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
