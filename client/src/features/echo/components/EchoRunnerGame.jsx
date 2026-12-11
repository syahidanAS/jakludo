import React, { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../../shared/audio/sound';

const PLAYER_R = 20;
const GRAVITY = 2500;
const JUMP_VY = -680;
const DOUBLE_JUMP_VY = -600;
const BASE_SPEED = 340;
const MAX_SPEED = 560;
const BEST_STORAGE_KEY = 'echo_runner_best';

const SPECIES_COLORS = {
  lumi: { body: '#EDE9FE', ear: '#A78BFA', belly: '#FFF8EF', glow: '#DDD6FE' },
  momo: { body: '#FFEAD5', ear: '#FDBA9A', belly: '#FFFDF9', glow: '#FED7AA' },
  pipi: { body: '#E0F2FE', ear: '#93C5FD', belly: '#FFF8EF', glow: '#BAE6FD' },
  nox: { body: '#D8B4FE', ear: '#6D28D9', belly: '#F3E8FF', glow: '#C4B5FD' },
  auri: { body: '#DCFCE7', ear: '#86C9A3', belly: '#FFF8EF', glow: '#BBF7D0' }
};

function readBestScore() {
  try {
    return Math.max(0, Number(localStorage.getItem(BEST_STORAGE_KEY) || 0) || 0);
  } catch {
    return 0;
  }
}

function saveBestScore(val) {
  try {
    localStorage.setItem(BEST_STORAGE_KEY, String(Math.max(0, Math.floor(val))));
  } catch {
    // Abaikan jika storage diblokir
  }
}

export default function EchoRunnerGame({
  companion,
  habitatId = 'cozy_garden',
  soundEnabled = true,
  playCooldownSec = 0,
  onClaimScore,
  onGameFinished,
  onClose
}) {
  const boxRef = useRef(null);
  const canvasRef = useRef(null);
  const rafRef = useRef(null);
  const rewardSubmittedRef = useRef(false);

  const viewRef = useRef({
    w: 640,
    h: 360,
    groundY: 288,
    playerX: 128,
    scaleX: 1,
    scaleY: 1,
    gardenSkyGrad: null,
    moonSkyGrad: null
  });

  const [phase, setPhase] = useState('ready'); // ready | playing | gameover
  const [musicOn, setMusicOn] = useState(() => Boolean(soundEnabled));
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(readBestScore);
  const [jumpsLeft, setJumpsLeft] = useState(2);
  const [claimResult, setClaimResult] = useState(null);
  const [claiming, setClaiming] = useState(false);

  const gameRef = useRef({
    phase: 'ready',
    y: 288 - PLAYER_R,
    vy: 0,
    jumpsRemaining: 2,
    speed: BASE_SPEED,
    distance: 0,
    score: 0,
    runTime: 0,
    spawnTimer: 0.42,
    obstacles: [],
    stars: [],
    particles: [],
    clouds: [
      { x: 110, y: 58, r: 28, s: 16 },
      { x: 310, y: 82, r: 22, s: 20 },
      { x: 520, y: 52, r: 30, s: 14 },
      { x: 700, y: 92, r: 24, s: 18 }
    ]
  });

  const emitParticles = (x, y, color, count = 7, spreadY = -90) => {
    const g = gameRef.current;
    for (let i = 0; i < count; i += 1) {
      g.particles.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 110 - 30,
        vy: spreadY * (0.4 + Math.random() * 0.7),
        r: 2.4 + Math.random() * 3,
        life: 0.48 + Math.random() * 0.2,
        maxLife: 0.65,
        color
      });
    }
  };

  const resetWorld = useCallback(() => {
    const g = gameRef.current;
    const v = viewRef.current;
    g.y = v.groundY - PLAYER_R;
    g.vy = 0;
    g.jumpsRemaining = 2;
    g.speed = BASE_SPEED;
    g.distance = 0;
    g.score = 0;
    g.runTime = 0;
    g.spawnTimer = 0.42;
    g.obstacles = [];
    g.stars = [];
    g.particles = [];
    setScore(0);
    setJumpsLeft(2);
    setClaimResult(null);
    rewardSubmittedRef.current = false;
  }, []);

  const triggerJump = useCallback(() => {
    const g = gameRef.current;
    const v = viewRef.current;
    if (g.phase === 'ready') {
      resetWorld();
      g.phase = 'playing';
      g.vy = JUMP_VY;
      g.jumpsRemaining = 1;
      setPhase('playing');
      setJumpsLeft(1);
      if (soundEnabled) sound.playHop?.() || sound.playClick?.();
      emitParticles(v.playerX, v.groundY, '#FFFDF9', 6, -70);
      return;
    }
    if (g.phase !== 'playing') return;

    const onGround = g.y >= v.groundY - PLAYER_R - 2;
    if (onGround) {
      g.vy = JUMP_VY;
      g.jumpsRemaining = 1;
      setJumpsLeft(1);
      if (soundEnabled) sound.playHop?.() || sound.playClick?.();
      emitParticles(v.playerX, v.groundY, '#FEF3C7', 7, -80);
    } else if (g.jumpsRemaining > 0) {
      g.vy = DOUBLE_JUMP_VY;
      g.jumpsRemaining = 0;
      setJumpsLeft(0);
      if (soundEnabled) sound.playHop?.() || sound.playClick?.();
      emitParticles(v.playerX - 4, g.y + 8, '#A78BFA', 9, 40);
    }
  }, [resetWorld, soundEnabled]);

  const startNewRun = useCallback(() => {
    resetWorld();
    const g = gameRef.current;
    g.phase = 'playing';
    setPhase('playing');
    if (soundEnabled) sound.playClick?.();
  }, [resetWorld, soundEnabled]);

  useEffect(() => {
    if (phase === 'playing' && musicOn) {
      sound.startEchoMiniGameBgm?.('runner');
    } else {
      sound.stopEchoMiniGameBgm?.();
    }
    return () => {
      sound.stopEchoMiniGameBgm?.();
    };
  }, [phase, musicOn]);

  const finishRun = useCallback(
    async finalScore => {
      if (rewardSubmittedRef.current) return;
      rewardSubmittedRef.current = true;
      setBestScore(prev => {
        const nextBest = Math.max(prev, finalScore);
        saveBestScore(nextBest);
        return nextBest;
      });
      onGameFinished?.('echo_runner');
      if (!onClaimScore || playCooldownSec > 0) return;

      setClaiming(true);
      try {
        const res = await onClaimScore(finalScore);
        if (res) {
          setClaimResult(res);
        }
      } finally {
        setClaiming(false);
      }
    },
    [onClaimScore, onGameFinished, playCooldownSec]
  );

  const finishRunRef = useRef(finishRun);
  const configRef = useRef({
    soundEnabled,
    speciesId: companion?.speciesId || 'lumi',
    evolutionStage: Number(companion?.evolutionStage || 1),
    habitatId
  });

  useEffect(() => {
    finishRunRef.current = finishRun;
    configRef.current = {
      soundEnabled,
      speciesId: companion?.speciesId || 'lumi',
      evolutionStage: Number(companion?.evolutionStage || 1),
      habitatId
    };
  }, [finishRun, soundEnabled, companion?.speciesId, companion?.evolutionStage, habitatId]);

  // Keyboard controls (Spasi / Panah Atas / W)
  useEffect(() => {
    const onKeyDown = e => {
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
        e.preventDefault();
        if (gameRef.current.phase === 'gameover') {
          startNewRun();
        } else {
          triggerJump();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [startNewRun, triggerJump]);

  // Main fullscreen resize + render & physics loop
  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const updateCanvasSize = () => {
      const rect = box.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));

      let wW;
      let wH;
      let groundY;
      if (rect.width >= rect.height) {
        wH = 340;
        wW = Math.max(460, Math.round(wH * (rect.width / rect.height)));
        groundY = Math.round(wH * 0.8);
      } else {
        wW = 420;
        wH = Math.max(520, Math.round(wW * (rect.height / rect.width)));
        groundY = Math.round(wH * 0.72);
      }

      const prevGroundY = viewRef.current.groundY;
      const playerX = Math.round(Math.min(130, wW * 0.22));

      const gardenSkyGrad = ctx.createLinearGradient(0, 0, 0, groundY);
      gardenSkyGrad.addColorStop(0, '#DBEAFE');
      gardenSkyGrad.addColorStop(0.65, '#FFF8EF');
      gardenSkyGrad.addColorStop(1, '#FEF3C7');

      const moonSkyGrad = ctx.createLinearGradient(0, 0, 0, groundY);
      moonSkyGrad.addColorStop(0, '#312E81');
      moonSkyGrad.addColorStop(1, '#4C1D95');

      viewRef.current = {
        w: wW,
        h: wH,
        groundY,
        playerX,
        scaleX: canvas.width / wW,
        scaleY: canvas.height / wH,
        gardenSkyGrad,
        moonSkyGrad
      };

      const g = gameRef.current;
      if (g.phase !== 'playing' || g.y >= prevGroundY - PLAYER_R - 4) {
        g.y = groundY - PLAYER_R;
      } else {
        g.y = Math.min(groundY - PLAYER_R, Math.max(PLAYER_R + 12, g.y + (groundY - prevGroundY)));
      }
    };

    updateCanvasSize();
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateCanvasSize);
      ro.observe(box);
    }
    window.addEventListener('resize', updateCanvasSize);

    let lastTime = performance.now();

    const spawnObstacle = (g, view) => {
      const types = g.score >= 8 ? ['rock', 'tall_mushroom', 'bush_pair', 'low_log'] : ['rock', 'tall_mushroom', 'bush_pair'];
      const kind = types[Math.floor(Math.random() * types.length)];
      let w = 32;
      let h = 38;
      let y = view.groundY - h;

      if (kind === 'tall_mushroom') {
        w = 34;
        h = 54;
        y = view.groundY - h;
      } else if (kind === 'bush_pair') {
        w = 52;
        h = 34;
        y = view.groundY - h;
      } else if (kind === 'low_log') {
        w = 38;
        h = 28;
        y = view.groundY - 94;
      }

      const obsX = view.w + 30;
      g.obstacles.push({ kind, x: obsX, y, w, h, passed: false });

      if (Math.random() < 0.72) {
        const starY = kind === 'low_log' ? view.groundY - 138 : y - 38;
        g.stars.push({
          x: obsX + w * 0.5,
          y: Math.max(58, starY),
          r: 9,
          collected: false
        });
      }
    };

    const drawScene = now => {
      const dt = Math.min(0.04, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const view = viewRef.current;
      const cfg = configRef.current;
      const isMoonlight = cfg.habitatId === 'moonlight_sanctuary';
      const pal = SPECIES_COLORS[cfg.speciesId] || SPECIES_COLORS.lumi;
      const hasWings = cfg.evolutionStage >= 3;

      const g = gameRef.current;
      const isPlaying = g.phase === 'playing';
      const activeSpeed = isPlaying ? g.speed : g.phase === 'ready' ? 75 : 0;

      g.runTime += dt;
      g.distance += activeSpeed * dt;

      // Update clouds across full dynamic width
      for (const c of g.clouds) {
        c.x -= (c.s + activeSpeed * 0.08) * dt;
        if (c.x < -70) c.x = view.w + 70;
      }

      // Physics during gameplay
      if (isPlaying) {
        g.speed = Math.min(MAX_SPEED, BASE_SPEED + g.score * 9);
        g.vy += GRAVITY * dt;
        g.y += g.vy * dt;

        if (g.y >= view.groundY - PLAYER_R) {
          if (g.vy > 220) {
            emitParticles(view.playerX, view.groundY, '#BBF7D0', 4, -55);
          }
          g.y = view.groundY - PLAYER_R;
          g.vy = 0;
          g.jumpsRemaining = 2;
          setJumpsLeft(prev => (prev === 2 ? prev : 2));
        }
        if (g.y < PLAYER_R + 14) {
          g.y = PLAYER_R + 14;
          if (g.vy < 0) g.vy = 0;
        }

        // Spawn obstacles
        g.spawnTimer -= dt;
        if (g.spawnTimer <= 0) {
          spawnObstacle(g, view);
          const minGap = Math.max(0.66, 1.08 - g.score * 0.012);
          g.spawnTimer = minGap + Math.random() * 0.36;
        }

        // Move obstacles & check score/collisions
        const hitPx = view.playerX;
        const hitPy = g.y;
        const hitR = PLAYER_R - 4;

        for (let i = g.obstacles.length - 1; i >= 0; i -= 1) {
          const ob = g.obstacles[i];
          ob.x -= g.speed * dt;

          if (!ob.passed && ob.x + ob.w < view.playerX - PLAYER_R) {
            ob.passed = true;
            g.score += 1;
            setScore(g.score);
            if (cfg.soundEnabled) sound.playClick?.();
          }

          // Forgiving AABB vs circle collision
          const rx = ob.x + 4;
          const ry = ob.y + 4;
          const rw = Math.max(8, ob.w - 8);
          const rh = Math.max(8, ob.h - 6);
          const nearX = Math.max(rx, Math.min(hitPx, rx + rw));
          const nearY = Math.max(ry, Math.min(hitPy, ry + rh));
          if (Math.hypot(hitPx - nearX, hitPy - nearY) < hitR) {
            g.phase = 'gameover';
            setPhase('gameover');
            if (cfg.soundEnabled) sound.playStep?.(0);
            emitParticles(view.playerX, g.y, '#FDA4AF', 12, -120);
            finishRunRef.current?.(g.score);
          }

          if (ob.x + ob.w < -60) g.obstacles.splice(i, 1);
        }

        // Collect golden stars
        for (let i = g.stars.length - 1; i >= 0; i -= 1) {
          const st = g.stars[i];
          st.x -= g.speed * dt;
          if (!st.collected && Math.hypot(view.playerX - st.x, g.y - st.y) < PLAYER_R + st.r + 4) {
            st.collected = true;
            g.score += 1;
            setScore(g.score);
            if (cfg.soundEnabled) sound.playHop?.() || sound.playClick?.();
            emitParticles(st.x, st.y, '#FDE047', 10, -85);
          }
          if (st.collected || st.x < -30) g.stars.splice(i, 1);
        }
      } else if (g.phase === 'ready') {
        g.y = view.groundY - PLAYER_R - Math.abs(Math.sin(g.runTime * 4)) * 6;
      }

      // Particles update
      for (let i = g.particles.length - 1; i >= 0; i -= 1) {
        const pt = g.particles[i];
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vy += 320 * dt;
        pt.life -= dt;
        if (pt.life <= 0) g.particles.splice(i, 1);
      }

      // Draw frame scaled cleanly across full viewport
      ctx.save();
      ctx.scale(view.scaleX, view.scaleY);

      // Sky gradient
      ctx.fillStyle = (isMoonlight ? view.moonSkyGrad : view.gardenSkyGrad) || '#FFF8EF';
      ctx.fillRect(0, 0, view.w, view.groundY);

      // Sun / Moon & clouds
      ctx.fillStyle = isMoonlight ? 'rgba(254, 243, 199, 0.92)' : 'rgba(253, 186, 154, 0.6)';
      ctx.beginPath();
      ctx.arc(view.w - 72, Math.min(82, view.groundY * 0.25), 26, 0, Math.PI * 2);
      ctx.fill();

      for (const c of g.clouds) {
        ctx.fillStyle = isMoonlight ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.78)';
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, c.r, c.r * 0.45, 0, 0, Math.PI * 2);
        ctx.ellipse(c.x + c.r * 0.55, c.y + 4, c.r * 0.72, c.r * 0.36, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Rolling distant hills
      const hillOffset = (g.distance * 0.25) % 180;
      ctx.fillStyle = isMoonlight ? 'rgba(63, 98, 18, 0.48)' : 'rgba(187, 247, 208, 0.72)';
      ctx.beginPath();
      ctx.moveTo(0, view.groundY);
      for (let x = -180; x <= view.w + 180; x += 180) {
        ctx.quadraticCurveTo(x + 90 - hillOffset, view.groundY - 52, x + 180 - hillOffset, view.groundY);
      }
      ctx.lineTo(view.w, view.groundY);
      ctx.closePath();
      ctx.fill();

      // Meadow ground filling to bottom edge
      ctx.fillStyle = isMoonlight ? '#1E293B' : '#86C9A3';
      ctx.fillRect(0, view.groundY, view.w, view.h - view.groundY);
      ctx.strokeStyle = '#292638';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(0, view.groundY);
      ctx.lineTo(view.w, view.groundY);
      ctx.stroke();

      // Scrolling grass tufts
      const grassOffset = g.distance % 48;
      ctx.strokeStyle = isMoonlight ? '#4ADE80' : '#15803D';
      ctx.lineWidth = 2;
      for (let gx = -grassOffset; gx < view.w + 48; gx += 48) {
        ctx.beginPath();
        ctx.moveTo(gx, view.groundY + 14);
        ctx.lineTo(gx - 3, view.groundY + 6);
        ctx.moveTo(gx + 6, view.groundY + 14);
        ctx.lineTo(gx + 9, view.groundY + 5);
        ctx.stroke();
      }

      // Draw collectible stars
      for (const st of g.stars) {
        const pulse = 1 + Math.sin(g.runTime * 7 + st.x * 0.04) * 0.14;
        ctx.save();
        ctx.translate(st.x, st.y);
        ctx.scale(pulse, pulse);
        ctx.fillStyle = '#FDE047';
        ctx.strokeStyle = '#292638';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -9);
        ctx.lineTo(2.7, -2.7);
        ctx.lineTo(9, 0);
        ctx.lineTo(2.7, 2.7);
        ctx.lineTo(0, 9);
        ctx.lineTo(-2.7, 2.7);
        ctx.lineTo(-9, 0);
        ctx.lineTo(-2.7, -2.7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Draw obstacles
      for (const ob of g.obstacles) {
        ctx.save();
        ctx.strokeStyle = '#292638';
        ctx.lineWidth = 2.1;
        if (ob.kind === 'tall_mushroom') {
          ctx.fillStyle = '#FFF8EF';
          ctx.fillRect(ob.x + ob.w * 0.3, ob.y + 20, ob.w * 0.4, ob.h - 20);
          ctx.strokeRect(ob.x + ob.w * 0.3, ob.y + 20, ob.w * 0.4, ob.h - 20);
          ctx.fillStyle = '#FB7185';
          ctx.beginPath();
          ctx.ellipse(ob.x + ob.w * 0.5, ob.y + 20, ob.w * 0.52, 16, 0, Math.PI, Math.PI * 2);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#FFFDF9';
          ctx.beginPath();
          ctx.arc(ob.x + ob.w * 0.35, ob.y + 12, 2.8, 0, Math.PI * 2);
          ctx.arc(ob.x + ob.w * 0.65, ob.y + 13, 2.3, 0, Math.PI * 2);
          ctx.fill();
        } else if (ob.kind === 'bush_pair') {
          ctx.fillStyle = '#4ADE80';
          ctx.beginPath();
          ctx.arc(ob.x + 15, ob.y + ob.h - 13, 15, Math.PI, 0);
          ctx.arc(ob.x + 36, ob.y + ob.h - 16, 17, Math.PI, 0);
          ctx.lineTo(ob.x + ob.w, ob.y + ob.h);
          ctx.lineTo(ob.x, ob.y + ob.h);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (ob.kind === 'low_log') {
          ctx.fillStyle = '#FDBA74';
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(ob.x, ob.y, ob.w, ob.h, 8);
          } else {
            ctx.rect(ob.x, ob.y, ob.w, ob.h);
          }
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(ob.x + ob.w * 0.5, ob.y + ob.h * 0.5, 4.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = '#CBD5E1';
          ctx.beginPath();
          ctx.moveTo(ob.x + 2, ob.y + ob.h);
          ctx.quadraticCurveTo(ob.x + ob.w * 0.5, ob.y - 6, ob.x + ob.w - 2, ob.y + ob.h);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }

      // Soft ground shadow under Echo
      const groundDist = Math.max(0, view.groundY - (g.y + PLAYER_R));
      const shScale = Math.max(0.4, 1 - groundDist / 150);
      ctx.fillStyle = 'rgba(41, 38, 56, 0.18)';
      ctx.beginPath();
      ctx.ellipse(view.playerX, view.groundY + 4, 16 * shScale, 4.5 * shScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Draw Echo character
      const tilt = isPlaying ? Math.max(-0.28, Math.min(0.28, g.vy / 1500)) : 0;
      ctx.save();
      ctx.translate(view.playerX, g.y);
      ctx.rotate(tilt);

      if (hasWings) {
        const wingY = Math.sin(g.runTime * 16) * 3.5;
        ctx.fillStyle = pal.glow;
        ctx.strokeStyle = '#292638';
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.ellipse(-18, -2 + wingY, 9.5, 5.5, -0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Ears
      ctx.fillStyle = pal.ear;
      ctx.strokeStyle = '#292638';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.ellipse(-10, -17, 5.5, 10, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(10, -17, 5.5, 10, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Main body
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.arc(0, 0, PLAYER_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Belly highlight
      ctx.fillStyle = pal.belly;
      ctx.beginPath();
      ctx.ellipse(2, 6, 12, 9, 0, 0, Math.PI * 2);
      ctx.fill();

      // Feet animation
      const stride = isPlaying && g.y >= view.groundY - PLAYER_R - 2 ? Math.sin(g.runTime * 20) * 4.5 : 0;
      ctx.fillStyle = pal.ear;
      ctx.beginPath();
      ctx.ellipse(-7 + stride, PLAYER_R - 1, 5, 3.4, 0, 0, Math.PI * 2);
      ctx.ellipse(8 - stride, PLAYER_R - 1, 5, 3.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Cheek & Eyes & Mouth
      ctx.fillStyle = '#FDA4AF';
      ctx.beginPath();
      ctx.ellipse(-7, 3.5, 3.8, 2.1, 0, 0, Math.PI * 2);
      ctx.ellipse(12.5, 3.5, 3.8, 2.1, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#292638';
      ctx.fillStyle = '#292638';
      ctx.lineWidth = 2.2;
      if (g.phase === 'gameover') {
        ctx.beginPath();
        ctx.moveTo(-2, -7);
        ctx.lineTo(3, -3.5);
        ctx.lineTo(-2, 0);
        ctx.moveTo(12, -7);
        ctx.lineTo(7, -3.5);
        ctx.lineTo(12, 0);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(0, -3.5, 2.9, 0, Math.PI * 2);
        ctx.arc(10.5, -3.5, 2.9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(-0.8, -4.7, 1.05, 0, Math.PI * 2);
        ctx.arc(9.7, -4.7, 1.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(5, 2.5, 3.8, 0.1, Math.PI - 0.1);
        ctx.stroke();
      }
      ctx.restore();

      // Draw particles
      for (const pt of g.particles) {
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      rafRef.current = requestAnimationFrame(drawScene);
    };

    rafRef.current = requestAnimationFrame(drawScene);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', updateCanvasSize);
    };
  }, []);

  const cooldownMinutes = Math.floor(playCooldownSec / 60);
  const cooldownSeconds = playCooldownSec % 60;
  const cooldownText = cooldownMinutes > 0 ? `${cooldownMinutes}m ${cooldownSeconds}d` : `${cooldownSeconds}d`;

  return (
    <div className="echo-runner-wrap">
      <div className="echo-runner-topbar">
        <div className="echo-runner-hud">
          <span>Skor: <strong>{score}</strong></span>
          <span>Rekor: <strong>{bestScore}</strong></span>
          <span>
            Lompat: {'●'.repeat(jumpsLeft)}{'○'.repeat(Math.max(0, 2 - jumpsLeft))}
          </span>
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
            aria-label={musicOn ? 'Matikan musik mini-game' : 'Nyalakan musik mini-game'}
            title={musicOn ? 'Matikan musik' : 'Nyalakan musik'}
          >
            {musicOn ? '🎵' : '🔇'}
          </button>
          {onClose && (
            <button
              type="button"
              className="echo-runner-exit-btn"
              onClick={onClose}
              aria-label="Keluar dari mini-game"
              title="Keluar (Esc)"
            >
              ✕ Keluar
            </button>
          )}
        </div>
      </div>

      <div ref={boxRef} className="echo-runner-canvas-box">
        <canvas
          ref={canvasRef}
          className="echo-runner-canvas"
          onPointerDown={e => {
            e.preventDefault();
            triggerJump();
          }}
        />

        {phase === 'playing' && (
          <div className="echo-runner-bottom-hint" aria-hidden="true">
            Ketuk layar atau tekan Spasi untuk melompat (2x)
          </div>
        )}

        {phase === 'ready' && (
          <div className="echo-runner-overlay">
            <div className="echo-runner-card">
              <h3>Lompat Taman bersama {companion?.name || 'Echo'}!</h3>
              <p className="echo-muted">
                Ketuk layar atau tekan Spasi untuk melompati rintangan di darat (bisa lompat 2x di udara!).
              </p>
              <button type="button" className="echo-btn echo-btn--primary echo-btn--lg" onClick={startNewRun}>
                Mulai Main!
              </button>
            </div>
          </div>
        )}

        {phase === 'gameover' && (
          <div className="echo-runner-overlay">
            <div className="echo-runner-card">
              <h3>Yeay! Skor: {score}</h3>
              <p className="echo-muted">Rekor Terbaik: {bestScore}</p>

              {claiming && <span className="echo-runner-reward-pill">Mencatat kebahagiaan Echo...</span>}
              {!claiming && claimResult && (
                <span className="echo-runner-reward-pill">
                  +{claimResult.happinessGained ?? 14} Kebahagiaan · +{claimResult.progress?.affectionGained ?? 9} Affection · +{claimResult.progress?.xpGained ?? 14} XP
                </span>
              )}
              {!claiming && !claimResult && playCooldownSec > 0 && (
                <span className="echo-runner-reward-pill is-muted">
                  Bonus XP &amp; kebahagiaan siap lagi dalam {cooldownText} (tetap bisa kejar rekor!)
                </span>
              )}

              <div className="echo-runner-actions">
                <button type="button" className="echo-btn echo-btn--primary" onClick={startNewRun}>
                  Main Lagi
                </button>
                {onClose && (
                  <button type="button" className="echo-btn echo-btn--ghost" onClick={onClose}>
                    Keluar
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
