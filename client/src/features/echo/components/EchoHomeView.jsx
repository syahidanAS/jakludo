import React, { useEffect, useRef, useState } from 'react';
import { EchoCreatureSvg, EchoFoodItemSvg, EchoHabitatScene, EchoItemArt } from './EchoArtwork';
import EchoRunnerGame from './EchoRunnerGame';
import EchoCarRaceGame from './EchoCarRaceGame';
import Modal from '../../../shared/components/Modal';
import { sound } from '../../../shared/audio/sound';

const MOOD_LABELS = {
  happy: 'Ceria',
  curious: 'Penasaran',
  sleepy: 'Mengantuk',
  excited: 'Bersemangat',
  calm: 'Tenang',
  surprised: 'Terkejut',
  sad: 'Lapar / Sedih'
};

const DEFAULT_CARE_ITEMS = [
  { id: 'meat', type: 'food', name: 'Daging', label: 'Daging Panggang', hungerRestore: 35, thirstRestore: 0 },
  { id: 'rice', type: 'food', name: 'Nasi', label: 'Nasi Hangat', hungerRestore: 28, thirstRestore: 0 },
  { id: 'veggie', type: 'food', name: 'Sayur', label: 'Sayur Segar', hungerRestore: 22, thirstRestore: 6 },
  { id: 'water', type: 'drink', name: 'Minum', label: 'Air Segar', hungerRestore: 0, thirstRestore: 38 }
];

const DEFAULT_EVOLUTION_STAGES = [
  { stage: 1, key: 'baby', name: 'Bayi Echo', title: 'Wujud Awal Mungil', minMonths: 0, minDays: 0, baseScale: 0.84, rewardCoins: 0, rewardXp: 0, description: 'Echo mungil yang baru saja mengenal hangatnya dunia bersamamu.' },
  { stage: 2, key: 'sprout', name: 'Tunas Kecil', title: 'Bulan ke-1 · Bertumbuh', minMonths: 1, minDays: 30, baseScale: 0.94, rewardCoins: 100, rewardXp: 40, description: 'Tubuhnya mulai membesar dengan tanda cahaya tunas kecil yang berpendar di dahi.' },
  { stage: 3, key: 'youth', name: 'Remaja Cahaya', title: 'Bulan ke-2 · Bersayap', minMonths: 2, minDays: 60, baseScale: 1.04, rewardCoins: 160, rewardXp: 65, description: 'Sepasang sayap peri lembut dan permata dada mulai mekar saat memasuki bulan kedua.' },
  { stage: 4, key: 'adult', name: 'Penjaga Dewasa', title: 'Bulan ke-3 · Mekar Penuh', minMonths: 3, minDays: 90, baseScale: 1.13, rewardCoins: 240, rewardXp: 100, description: 'Tumbuh dewasa dengan sayap bercahaya berlapis, pita ekor lembut, dan aura hangat.' },
  { stage: 5, key: 'mythic', name: 'Echo Legendaris', title: 'Bulan ke-6+ · Wujud Puncak', minMonths: 6, minDays: 180, baseScale: 1.22, rewardCoins: 400, rewardXp: 160, description: 'Wujud evolusi tertinggi bermahkota cahaya bintang dan orbit kilau kenangan abadi.' }
];

function formatCooldown(sec) {
  const s = Math.max(0, Math.ceil(Number(sec || 0)));
  if (s <= 0) return '';
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}d` : `${rem}d`;
}

export default function EchoHomeView({
  companion,
  customization,
  activeExploration,
  inventoryItems = [],
  careItems = DEFAULT_CARE_ITEMS,
  evolutionStages = DEFAULT_EVOLUTION_STAGES,
  giftCoinsCost = 100,
  rewards,
  soundEnabled = true,
  socket = null,
  authToken = '',
  currentUser = null,
  social,
  pendingRaceCode = '',
  onClearPendingRaceCode,
  onInteract,
  onCare,
  onEvolve,
  onGiveGift,
  onGoExplore,
  onClaimExploration,
  onClaimReward,
  onGameFinished,
  busyAction = ''
}) {
  const [speechBubble, setSpeechBubble] = useState(
    `Halo! Aku siap menciptakan kenangan baru bersamamu hari ini.`
  );
  const [isReacting, setIsReacting] = useState(false);
  const [isTalking, setIsTalking] = useState(true);
  const [feedingItem, setFeedingItem] = useState(null);
  const [feedingSeq, setFeedingSeq] = useState(0);
  const [isEvolving, setIsEvolving] = useState(false);
  const reactTimerRef = useRef(null);
  const talkTimerRef = useRef(null);
  const feedTimerRef = useRef(null);
  const evolveTimerRef = useRef(null);
  const [cooldownTick, setCooldownTick] = useState(0);
  const [showGiftModal, setShowGiftModal] = useState(false);
  const [showRewardsModal, setShowRewardsModal] = useState(false);
  const [showEvolutionModal, setShowEvolutionModal] = useState(false);
  const [showMiniGamesModal, setShowMiniGamesModal] = useState(false);
  const [showRunnerModal, setShowRunnerModal] = useState(false);
  const [showRaceModal, setShowRaceModal] = useState(false);
  const [isExpandedRoom, setIsExpandedRoom] = useState(false);

  useEffect(() => {
    if (pendingRaceCode) {
      setShowMiniGamesModal(false);
      setShowRaceModal(true);
    }
  }, [pendingRaceCode]);

  useEffect(() => {
    const id = setInterval(() => setCooldownTick(t => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!isExpandedRoom && !showRunnerModal && !showRaceModal) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = e => {
      if (e.key === 'Escape') {
        if (showRaceModal) {
          setShowRaceModal(false);
        } else if (showRunnerModal) {
          setShowRunnerModal(false);
        } else {
          setIsExpandedRoom(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isExpandedRoom, showRunnerModal, showRaceModal]);

  useEffect(() => {
    talkTimerRef.current = setTimeout(() => setIsTalking(false), 1800);
    return () => {
      if (reactTimerRef.current) clearTimeout(reactTimerRef.current);
      if (talkTimerRef.current) clearTimeout(talkTimerRef.current);
      if (feedTimerRef.current) clearTimeout(feedTimerRef.current);
      if (evolveTimerRef.current) clearTimeout(evolveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!companion || isReacting || feedingItem) return;
    const name = companion.name || 'Echo';
    if (companion.isHungry && companion.isThirsty) {
      setSpeechBubble(`Perut ${name} lapar dan haus sekali... Boleh minta makan & minum?`);
    } else if (companion.isHungry) {
      setSpeechBubble(`Perut ${name} keroncongan... Boleh minta makan daging, nasi, atau sayur?`);
    } else if (companion.isThirsty) {
      setSpeechBubble(`Tenggorokan ${name} kering... Boleh minta minum air segar?`);
    }
  }, [companion?.isHungry, companion?.isThirsty, companion?.name, isReacting, feedingItem]);

  const cooldowns = companion?.cooldowns || {};
  const giftableItems = (inventoryItems || []).filter(it => it.isGiftable && Number(it.quantity || 0) > 0);
  const claimableRewardsCount =
    (rewards?.daily || []).filter(r => r.eligible).length +
    (rewards?.weekly || []).filter(r => r.eligible).length;

  const triggerSpeechAndReaction = (text, durationMs = 1900) => {
    if (text) setSpeechBubble(text);
    setIsReacting(true);
    setIsTalking(true);
    if (reactTimerRef.current) clearTimeout(reactTimerRef.current);
    if (talkTimerRef.current) clearTimeout(talkTimerRef.current);
    reactTimerRef.current = setTimeout(() => setIsReacting(false), 1100);
    talkTimerRef.current = setTimeout(() => setIsTalking(false), durationMs);
  };

  const triggerTap = async () => {
    if (soundEnabled) sound.playClick();
    if (onInteract && Number(cooldowns.talk || 0) <= 0) {
      const res = await onInteract('talk');
      if (res?.dialogue) {
        triggerSpeechAndReaction(res.dialogue, 2000);
        return;
      }
    }
    const lines = [
      `${companion?.name || 'Echo'} menoleh gembira ke arahmu!`,
      `"Hari ini terasa hangat, ya?"`,
      `${companion?.name || 'Echo'} berputar kecil dengan mata berbinar.`
    ];
    triggerSpeechAndReaction(lines[Math.floor(Math.random() * lines.length)], 1750);
  };

  const handleTickleEcho = () => {
    const name = companion?.name || 'Echo';
    const tickleLines = [
      `Hihihi! Geli tauu! Jangan usap perutku terus~`,
      `Kyaaa~ hihi, perut ${name} kegelian banget!`,
      `Aduh geli hihihi! ${name} jadi ketawa terus nih!`,
      `Hihi~ itu titik paling geli di perut ${name}!`
    ];
    triggerSpeechAndReaction(tickleLines[Math.floor(Math.random() * tickleLines.length)], 1650);
  };

  const handleBallToss = () => {
    const name = companion?.name || 'Echo';
    const ballLines = [
      `Wahh, bolanya memantul ke sana!`,
      `Hihi, ${name} senang melihat bolanya melompat-lompat!`,
      `Asyik! Lempar bolanya lagi dong!`,
      `${name} mengikuti arah bola dengan mata berbinar!`
    ];
    triggerSpeechAndReaction(ballLines[Math.floor(Math.random() * ballLines.length)], 1600);
  };

  const handleCareClick = async item => {
    if (!onCare || !item) return;
    if (soundEnabled) sound.playClick();
    setFeedingItem(item.id);
    setFeedingSeq(s => s + 1);
    setSpeechBubble(
      item.type === 'drink'
        ? 'Gluk gluk~ segarnya air minum!'
        : 'Aaa~ nyam nyam, kelihatannya enak!'
    );
    if (feedTimerRef.current) clearTimeout(feedTimerRef.current);
    feedTimerRef.current = setTimeout(() => setFeedingItem(null), 2600);

    const res = await onCare(item.id);
    if (res?.dialogue) {
      triggerSpeechAndReaction(res.dialogue, 2400);
    }
  };

  const handleEvolveClick = async () => {
    if (!onEvolve) return;
    if (soundEnabled) sound.playClick();
    setIsEvolving(true);
    if (evolveTimerRef.current) clearTimeout(evolveTimerRef.current);
    evolveTimerRef.current = setTimeout(() => setIsEvolving(false), 1800);

    const res = await onEvolve();
    if (res?.dialogue) {
      triggerSpeechAndReaction(res.dialogue, 2600);
      setShowEvolutionModal(false);
    }
  };

  const handleRunnerClaimScore = async runnerScore => {
    if (!onInteract) return null;
    const res = await onInteract('play', runnerScore);
    if (res?.dialogue) {
      triggerSpeechAndReaction(res.dialogue, 2200);
    }
    return res;
  };

  const expRemainingSec = activeExploration?.endsAt
    ? Math.max(0, Math.ceil((new Date(activeExploration.endsAt).getTime() - Date.now()) / 1000))
    : 0;
  const moodLabel =
    companion?.isHungry && companion?.isThirsty
      ? 'Lapar & Haus'
      : companion?.isHungry
      ? 'Lapar · Sedih'
      : companion?.isThirsty
      ? 'Haus · Lemas'
      : MOOD_LABELS[companion?.mood] || companion?.mood;
  const displayCareItems = Array.isArray(careItems) && careItems.length > 0 ? careItems : DEFAULT_CARE_ITEMS;
  const displayEvoStages = Array.isArray(evolutionStages) && evolutionStages.length > 0 ? evolutionStages : DEFAULT_EVOLUTION_STAGES;
  const hungerPct = Math.max(0, Math.min(100, Number(companion?.hunger ?? 100)));
  const thirstPct = Math.max(0, Math.min(100, Number(companion?.thirst ?? 100)));
  const happinessPct = Math.max(0, Math.min(100, Number(companion?.happiness ?? 75)));
  const currentEvoStage = Number(companion?.evolutionStage || 1);
  const currentEvoName = companion?.evolution?.name || displayEvoStages[0].name;
  const ageDays = Number(companion?.ageDays || 0);
  const ageMonths = Number(companion?.ageMonths || 0);
  void cooldownTick;

  const roomTopHud = (
    <div className="echo-scene-hud-bar">
      <div className="echo-hud-identity">
        <span className="echo-eyebrow echo-hide-mobile">{companion?.species?.name} · {companion?.species?.personality}</span>
        <div className="echo-hud-title-row">
          <h2 className="echo-companion-name">{companion?.name}</h2>
          <button
            type="button"
            className="echo-evo-chip"
            onClick={() => {
              if (soundEnabled) sound.playClick();
              setShowEvolutionModal(true);
            }}
            title="Lihat jurnal pertumbuhan & evolusi bulanan"
            aria-label="Lihat jurnal pertumbuhan dan evolusi bulanan"
          >
            <span className="echo-hide-mobile">Tahap {currentEvoStage}: <strong>{currentEvoName}</strong> · Usia {ageDays} hr (Bulan {ageMonths})</span>
            <span className="echo-hide-mobile">Evolusi ▸</span>
            <span className="echo-show-mobile">T{currentEvoStage} · {ageDays}h ▸</span>
          </button>
        </div>
      </div>

      <div className="echo-hud-actions">
        <div className={`echo-mood-pill ${companion?.mood === 'sad' ? 'is-sad' : ''}`}>
          <span><span className="echo-hide-mobile">Mood: </span><strong>{moodLabel}</strong></span>
        </div>
        <button
          type="button"
          className="echo-hud-btn is-play"
          onClick={() => {
            if (soundEnabled) sound.playClick();
            setShowMiniGamesModal(true);
          }}
          title={`Pilih mini-game bersama ${companion?.name || 'Echo'}`}
          aria-label={`Pilih mini-game bersama ${companion?.name || 'Echo'}`}
        >
          🎮<span className="echo-hide-mobile"> Mini-Game</span>
        </button>
        <button
          type="button"
          className="echo-hud-btn"
          disabled={busyAction === 'gift'}
          onClick={() => {
            if (soundEnabled) sound.playClick();
            setShowGiftModal(true);
          }}
          title={`Beri hadiah ke ${companion?.name || 'Echo'}`}
          aria-label={`Beri hadiah ke ${companion?.name || 'Echo'}`}
        >
          🎁<span className="echo-hide-mobile"> Kado</span>
        </button>
        <button
          type="button"
          className={`echo-hud-btn ${isExpandedRoom ? 'is-active' : ''}`}
          onClick={() => {
            if (soundEnabled) sound.playClick();
            setIsExpandedRoom(v => !v);
          }}
          title={isExpandedRoom ? 'Keluar dari layar penuh (Esc)' : 'Perbesar ruangan ke layar penuh'}
          aria-label={isExpandedRoom ? 'Keluar dari layar penuh' : 'Perbesar ruangan ke layar penuh'}
        >
          {isExpandedRoom ? '✕' : '⛶'}<span className="echo-hide-mobile">{isExpandedRoom ? ' Keluar' : ' Layar Penuh'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="echo-home-fullscreen">
      {/* Ruangan PET Fullscreen Responsif */}
      <section
        className={`echo-room-hero ${isExpandedRoom ? 'is-expanded' : ''}`}
        aria-label={`Ruangan ${companion?.name || 'Echo'}`}
      >
        <EchoHabitatScene
          habitatId={customization?.habitatId || 'cozy_garden'}
          customizations={customization}
          companion={companion}
          mood={companion?.mood || 'curious'}
          isReacting={isReacting}
          isTalking={isTalking}
          isEvolving={isEvolving}
          feedingItem={feedingItem}
          feedingSeq={feedingSeq}
          speechBubble={speechBubble}
          topOverlay={roomTopHud}
          isFullscreenRoom
          enableToyBall
          soundEnabled={soundEnabled}
          onBallToss={handleBallToss}
          onTickleEcho={handleTickleEcho}
          onTapEcho={triggerTap}
        />

        {/* Tray Makan & Minum Menempel di Bawah Ruangan */}
        <div className="echo-care-tray is-room-dock" aria-label="Beri Makan dan Minum Echo">
          <div className={`echo-care-tray__head ${companion?.isHungry || companion?.isThirsty ? 'is-urgent' : ''}`}>
            <strong>Makan &amp; Minum {companion?.name}</strong>
            <span className="echo-muted">
              {companion?.isHungry || companion?.isThirsty
                ? 'Sedang sedih karena lapar/haus — suapi sekarang!'
                : 'Daging, Nasi, Sayur & Air Segar'}
            </span>
          </div>
          <div className="echo-care-grid">
            {displayCareItems.map(item => {
              const cdSec = item.type === 'drink' ? cooldowns.drink : cooldowns.feed;
              const isBusy = busyAction === `care_${item.id}`;
              const restoreHint =
                item.type === 'drink'
                  ? `+${item.thirstRestore} Segar`
                  : item.thirstRestore > 0
                  ? `+${item.hungerRestore} Kenyang · +${item.thirstRestore} Air`
                  : `+${item.hungerRestore} Kenyang`;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="echo-care-btn"
                  disabled={isBusy || cdSec > 0}
                  onClick={() => handleCareClick(item)}
                  title={`Beri ${item.label} ke ${companion?.name || 'Echo'}`}
                >
                  <EchoFoodItemSvg itemId={item.id} size={30} />
                  <div className="echo-care-btn__meta">
                    <strong>{item.name}</strong>
                    <span className={cdSec > 0 ? '' : 'echo-hide-mobile'}>
                      {cdSec > 0 ? formatCooldown(cdSec) : restoreHint}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <div className="echo-home-below">
        {companion?.canEvolve && companion?.nextEvolution && (
          <div className="echo-evo-banner" role="status">
            <div>
              <strong>{companion?.name} Siap Berevolusi menjadi {companion.nextEvolution.name}!</strong>
              <span>Tubuhnya siap tumbuh lebih besar (+{companion.nextEvolution.rewardCoins} Coins &amp; +{companion.nextEvolution.rewardXp} XP)</span>
            </div>
            <button
              type="button"
              className="echo-btn echo-btn--primary"
              disabled={busyAction === 'evolve'}
              onClick={handleEvolveClick}
            >
              {busyAction === 'evolve' ? 'Berevolusi...' : 'Evolusikan Sekarang!'}
            </button>
          </div>
        )}

        {/* Bar Progres Status Companion */}
        <section className="echo-card echo-stats-card" aria-label="Status Echo">
          <div className="echo-stats-row">
            <div className="echo-stat-box">
              <div className="echo-stat-label">
                <span>Level {companion?.level || 1}</span>
                <span>{companion?.xp || 0} / {companion?.xpToNextLevel || 60} XP</span>
              </div>
              <div className="echo-progress">
                <div className="echo-progress__fill is-xp" style={{ width: `${companion?.xpProgressPct || 0}%` }} />
              </div>
            </div>

            <div className="echo-stat-box">
              <div className="echo-stat-label">
                <span>{companion?.milestone?.label || 'Stranger'}</span>
                <span>Affection {companion?.affection || 0}</span>
              </div>
              <div className="echo-progress">
                <div className="echo-progress__fill is-affection" style={{ width: `${companion?.affectionProgressPct || 0}%` }} />
              </div>
            </div>

            <div className="echo-stat-box">
              <div className="echo-stat-label">
                <span>Energi</span>
                <span>{companion?.energy ?? 100} / {companion?.maxEnergy ?? 100}</span>
              </div>
              <div className="echo-progress">
                <div className="echo-progress__fill is-energy" style={{ width: `${Math.min(100, companion?.energy ?? 100)}%` }} />
              </div>
            </div>

            <div className={`echo-stat-box ${companion?.isHungry ? 'is-low' : ''}`}>
              <div className="echo-stat-label">
                <span>Kenyang {companion?.isHungry ? '(Lapar!)' : ''}</span>
                <span>{hungerPct}%</span>
              </div>
              <div className="echo-progress">
                <div
                  className={`echo-progress__fill ${companion?.isHungry ? 'is-low' : 'is-hunger'}`}
                  style={{ width: `${hungerPct}%` }}
                />
              </div>
            </div>

            <div className={`echo-stat-box ${companion?.isThirsty ? 'is-low' : ''}`}>
              <div className="echo-stat-label">
                <span>Minum {companion?.isThirsty ? '(Haus!)' : ''}</span>
                <span>{thirstPct}%</span>
              </div>
              <div className="echo-progress">
                <div
                  className={`echo-progress__fill ${companion?.isThirsty ? 'is-low' : 'is-thirst'}`}
                  style={{ width: `${thirstPct}%` }}
                />
              </div>
            </div>

            <div className="echo-stat-box">
              <div className="echo-stat-label">
                <span>Kebahagiaan</span>
                <span>{happinessPct}%</span>
              </div>
              <div className="echo-progress">
                <div className="echo-progress__fill is-happiness" style={{ width: `${happinessPct}%` }} />
              </div>
            </div>

            <div className="echo-stat-box">
              <div className="echo-stat-label">
                <span>Pertumbuhan ({currentEvoName})</span>
                <span>
                  {companion?.canEvolve
                    ? 'Siap Evolusi!'
                    : companion?.nextEvolution
                    ? `Sisa ${companion.daysUntilNextEvolution} hr`
                    : 'Tahap Puncak'}
                </span>
              </div>
              <div className="echo-progress">
                <div className="echo-progress__fill is-evo" style={{ width: `${companion?.evolutionProgressPct || 0}%` }} />
              </div>
            </div>
          </div>
        </section>

        {/* Utilitas: Eksplorasi & Hadiah Harian/Mingguan */}
        <div className="echo-home-utilities">
          <section className="echo-card" aria-label="Status Eksplorasi">
            <div className="echo-card__head">
              <h3>Ekspedisi Saat Ini</h3>
              <button type="button" className="echo-link-btn" onClick={onGoExplore}>
                Lihat Semua →
              </button>
            </div>
            {activeExploration ? (
              <div className="echo-exp-mini">
                <div>
                  <strong>{activeExploration.location?.name || activeExploration.locationId}</strong>
                  <p className="echo-muted">
                    {expRemainingSec <= 0
                      ? 'Ekspedisi selesai! Siap mengambil kenangan & material.'
                      : `Sisa waktu: ${formatCooldown(expRemainingSec)}`}
                  </p>
                </div>
                {expRemainingSec <= 0 ? (
                  <button
                    type="button"
                    className="echo-btn echo-btn--success"
                    disabled={busyAction === 'claim_exp'}
                    onClick={() => onClaimExploration(activeExploration.id)}
                  >
                    {busyAction === 'claim_exp' ? 'Membuka...' : 'Klaim Hadiah'}
                  </button>
                ) : (
                  <button type="button" className="echo-btn echo-btn--secondary" onClick={onGoExplore}>
                    Pantau
                  </button>
                )}
              </div>
            ) : (
              <div className="echo-exp-mini">
                <p className="echo-muted">Belum ada ekspedisi berjalan. Ajak {companion?.name} menjelajahi tempat baru!</p>
                <button type="button" className="echo-btn echo-btn--primary" onClick={onGoExplore}>
                  Mulai Explore
                </button>
              </div>
            )}
          </section>

          <section className="echo-card echo-rewards-teaser" aria-label="Hadiah Harian dan Mingguan">
            <div>
              <h3>Hadiah Harian &amp; Mingguan</h3>
              <p className="echo-muted">
                {claimableRewardsCount > 0
                  ? `${claimableRewardsCount} hadiah siap diklaim sekarang.`
                  : 'Semua hadiah periode ini sudah diklaim.'}
              </p>
            </div>
            <button
              type="button"
              className="echo-btn echo-btn--primary"
              onClick={() => {
                if (soundEnabled) sound.playClick();
                setShowRewardsModal(true);
              }}
            >
              {claimableRewardsCount > 0 ? `Buka (${claimableRewardsCount})` : 'Lihat Jadwal'}
            </button>
          </section>
        </div>
      </div>

      {/* Modal Give Gift */}
      {showGiftModal && (
        <Modal isOpen open onClose={() => setShowGiftModal(false)} title={`Beri Hadiah ke ${companion?.name}`} subtitle="Pilih hadiah dari inventarismu atau kirim Warm Ribbon Gift.">
          <div className="echo-gift-list">
            <div className="echo-gift-row">
              <EchoItemArt iconKey="basic_gift_box" size={38} />
              <div className="echo-gift-row__info">
                <strong>Warm Ribbon Gift ({giftCoinsCost} Coins)</strong>
                <p className="echo-muted">Menggunakan Coins PlayGo · +18 Affection, +16 XP</p>
              </div>
              <button
                type="button"
                className="echo-btn echo-btn--primary"
                disabled={busyAction === 'gift'}
                onClick={async () => {
                  const res = await onGiveGift({ useCoinsGift: true });
                  if (res) {
                    triggerSpeechAndReaction(res.dialogue || `${companion?.name} tersenyum gembira!`, 2200);
                    setShowGiftModal(false);
                  }
                }}
              >
                Kirim ({giftCoinsCost} Coins)
              </button>
            </div>

            {giftableItems.length === 0 ? (
              <p className="echo-muted">Belum ada item hadiah tambahan di tas. Dapatkan lewat eksplorasi atau crafting!</p>
            ) : (
              giftableItems.map(it => (
                <div key={it.id} className="echo-gift-row">
                  <EchoItemArt iconKey={it.iconKey} size={38} />
                  <div className="echo-gift-row__info">
                    <strong>{it.name} (Stok: {it.quantity})</strong>
                    <p className="echo-muted">+{it.affectionBonus} Affection, +{it.xpBonus} XP</p>
                  </div>
                  <button
                    type="button"
                    className="echo-btn echo-btn--secondary"
                    disabled={busyAction === 'gift'}
                    onClick={async () => {
                      const res = await onGiveGift({ itemId: it.id });
                      if (res) {
                        triggerSpeechAndReaction(res.dialogue || `${companion?.name} menyukai hadiahmu!`, 2200);
                        setShowGiftModal(false);
                      }
                    }}
                  >
                    Berikan
                  </button>
                </div>
              ))
            )}
          </div>
        </Modal>
      )}

      {/* Modal Daily & Weekly Rewards */}
      {showRewardsModal && (
        <Modal isOpen open onClose={() => setShowRewardsModal(false)} title="Hadiah Harian & Mingguan ECHO" subtitle="Waktu server WIB (Asia/Jakarta). Setiap periode hanya bisa diklaim sekali.">
          <div className="echo-rewards-modal">
            <h4>Hadiah Harian ({rewards?.weekKey || 'Pekan Ini'})</h4>
            <div className="echo-reward-list">
              {(rewards?.daily || []).map(r => (
                <div key={r.id} className={`echo-reward-row ${r.claimed ? 'is-claimed' : r.eligible ? 'is-ready' : ''}`}>
                  <div>
                    <strong>{r.title}</strong>
                    <p className="echo-muted">{r.description} · {r.quantity} {r.rewardType.toUpperCase()}</p>
                  </div>
                  <button
                    type="button"
                    className={`echo-btn ${r.eligible ? 'echo-btn--primary' : 'echo-btn--ghost'}`}
                    disabled={!r.eligible || busyAction === r.id}
                    onClick={() => onClaimReward(r.id)}
                  >
                    {r.claimed ? 'Sudah Diklaim' : r.eligible ? 'Klaim' : 'Terkunci'}
                  </button>
                </div>
              ))}
            </div>

            <h4 style={{ marginTop: 18 }}>Hadiah Mingguan</h4>
            <div className="echo-reward-list">
              {(rewards?.weekly || []).map(r => (
                <div key={r.id} className={`echo-reward-row ${r.claimed ? 'is-claimed' : r.eligible ? 'is-ready' : ''}`}>
                  <div>
                    <strong>{r.title}</strong>
                    <p className="echo-muted">{r.description} · {r.quantity} {r.rewardType.toUpperCase()}</p>
                  </div>
                  <button
                    type="button"
                    className={`echo-btn ${r.eligible ? 'echo-btn--primary' : 'echo-btn--ghost'}`}
                    disabled={!r.eligible || busyAction === r.id}
                    onClick={() => onClaimReward(r.id)}
                  >
                    {r.claimed ? 'Sudah Diklaim' : 'Klaim'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Jurnal Pertumbuhan & Evolusi Bulanan */}
      {showEvolutionModal && (
        <Modal
          isOpen
          open
          onClose={() => setShowEvolutionModal(false)}
          title={`Pertumbuhan & Evolusi ${companion?.name || 'Echo'}`}
          subtitle="Tubuh Echo tumbuh lebih besar seiring bertambahnya usia bulan demi bulan."
        >
          <div className="echo-evo-modal-head">
            <div>
              <strong>Usia: {ageDays} hari (Bulan ke-{ageMonths})</strong>
              <p className="echo-muted" style={{ margin: '2px 0 0' }}>
                Wujud saat ini: Tahap {currentEvoStage} · {currentEvoName} (Skala {Math.round(Number(companion?.growthScale || 0.84) * 100)}%)
              </p>
            </div>
            {companion?.canEvolve && companion?.nextEvolution && (
              <button
                type="button"
                className="echo-btn echo-btn--primary"
                disabled={busyAction === 'evolve'}
                onClick={handleEvolveClick}
              >
                {busyAction === 'evolve' ? 'Berevolusi...' : 'Evolusikan Sekarang!'}
              </button>
            )}
          </div>

          <div className="echo-evo-modal-grid">
            {displayEvoStages.map(st => {
              const isCurrent = st.stage === currentEvoStage;
              const isUnlocked = st.stage < currentEvoStage;
              const isReady = st.stage === currentEvoStage + 1 && companion?.canEvolve;
              const isLocked = st.stage > currentEvoStage && !isReady;
              const statusLabel = isCurrent
                ? 'Wujud Aktif'
                : isUnlocked
                ? 'Terbuka'
                : isReady
                ? 'Siap Evolusi!'
                : `Bulan ke-${st.minMonths} (${st.minDays} hr)`;

              return (
                <div
                  key={st.stage}
                  className={`echo-evo-stage-card ${isCurrent ? 'is-current' : isUnlocked ? 'is-unlocked' : isLocked ? 'is-locked' : ''}`}
                >
                  <div className="echo-evo-stage-art">
                    <EchoCreatureSvg
                      speciesId={companion?.speciesId || 'lumi'}
                      customImageUrl={companion?.species?.customImageUrl}
                      evolutionStage={st.stage}
                      mood="happy"
                      size={Math.round(96 * Number(st.baseScale || 1))}
                      animated={st.stage <= currentEvoStage}
                    />
                  </div>
                  <span className="echo-evo-stage-badge">{statusLabel}</span>
                  <strong>Tahap {st.stage}: {st.name}</strong>
                  <p className="echo-muted" style={{ margin: 0, fontSize: '0.78rem' }}>{st.description}</p>
                  {st.rewardCoins > 0 && (
                    <span className="echo-muted" style={{ fontSize: '0.74rem' }}>
                      Hadiah: +{st.rewardCoins} Coins · +{st.rewardXp} XP
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </Modal>
      )}

      {/* Modal Pilih Mini-Game */}
      {showMiniGamesModal && (
        <Modal
          isOpen
          open
          onClose={() => setShowMiniGamesModal(false)}
          title={`Pilih Mini-Game ${companion?.name || 'Echo'}`}
          subtitle="Mainkan mini-game untuk menambah Kebahagiaan, Affection, dan XP PET!"
        >
          <div className="echo-minigame-grid">
            <article className="echo-minigame-card">
              <div className="echo-minigame-card__top">
                <span className="echo-minigame-card__icon" aria-hidden="true">🏃</span>
                <span className="echo-minigame-badge">Solo · Arcade</span>
              </div>
              <strong>Lompat Taman Echo</strong>
              <p className="echo-muted">
                Lompati rintangan di darat &amp; kumpulkan bintang cahaya bersama Echo.
              </p>
              <button
                type="button"
                className="echo-btn echo-btn--primary echo-btn--block"
                onClick={() => {
                  if (soundEnabled) sound.playClick();
                  setShowMiniGamesModal(false);
                  setShowRunnerModal(true);
                }}
              >
                Mainkan
              </button>
            </article>

            <article className="echo-minigame-card">
              <div className="echo-minigame-card__top">
                <span className="echo-minigame-card__icon" aria-hidden="true">🏎️</span>
                <span className="echo-minigame-badge is-multi">2 Pemain · Multiplayer</span>
              </div>
              <strong>Balap Mobil Echo</strong>
              <p className="echo-muted">
                Adu cepat 2.000m bersama teman PlayGo online, Quick Match, atau Bot Turbo!
              </p>
              <button
                type="button"
                className="echo-btn echo-btn--primary echo-btn--block"
                onClick={() => {
                  if (soundEnabled) sound.playClick();
                  setShowMiniGamesModal(false);
                  setShowRaceModal(true);
                }}
              >
                Mainkan
              </button>
            </article>
          </div>
        </Modal>
      )}

      {/* Mini-Game Lompat Taman Echo Fullscreen */}
      {showRunnerModal && (
        <div
          className="echo-runner-fullscreen"
          role="dialog"
          aria-modal="true"
          aria-label={`Lompat Taman bersama ${companion?.name || 'Echo'}`}
        >
          <EchoRunnerGame
            companion={companion}
            habitatId={customization?.habitatId || 'cozy_garden'}
            soundEnabled={soundEnabled}
            playCooldownSec={Number(cooldowns.play || 0)}
            onClaimScore={handleRunnerClaimScore}
            onGameFinished={onGameFinished}
            onClose={() => setShowRunnerModal(false)}
          />
        </div>
      )}

      {/* Mini-Game Balap Mobil Multiplayer 2 Pemain Fullscreen */}
      {showRaceModal && (
        <div
          className="echo-race-fullscreen"
          role="dialog"
          aria-modal="true"
          aria-label="Balap Mobil Multiplayer 2 Pemain ECHO"
        >
          <EchoCarRaceGame
            socket={socket}
            authToken={authToken}
            currentUser={currentUser}
            companion={companion}
            habitatId={customization?.habitatId || 'cozy_garden'}
            soundEnabled={soundEnabled}
            social={social}
            pendingRaceCode={pendingRaceCode}
            onClearPendingRaceCode={onClearPendingRaceCode}
            playCooldownSec={Number(cooldowns.play || 0)}
            onClaimScore={handleRunnerClaimScore}
            onGameFinished={onGameFinished}
            onClose={() => setShowRaceModal(false)}
          />
        </div>
      )}
    </div>
  );
}
