import React, { useMemo } from 'react';
import Modal from '../../../shared/components/Modal';
import Icon from '../../../shared/components/Icon';
import { sound } from '../../../shared/audio/sound';

function formatCampaignPeriod(startAt, endAt, timeZone = 'Asia/Jakarta') {
  if (!startAt || !endAt) return 'Event Mingguan PlayGo';
  try {
    const start = new Date(startAt);
    const end = new Date(endAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return 'Event Mingguan PlayGo';
    }
    const fmt = new Intl.DateTimeFormat('id-ID', {
      timeZone,
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
    const sp = fmt.formatToParts(start).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
    const ep = fmt.formatToParts(end).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
    const tzShort = timeZone === 'Asia/Jakarta' ? 'WIB' : timeZone === 'Asia/Makassar' ? 'WITA' : timeZone === 'Asia/Jayapura' ? 'WIT' : timeZone;
    if (sp.month === ep.month && sp.year === ep.year) {
      return `${sp.day} – ${ep.day} ${ep.month} ${ep.year} · ${tzShort}`;
    }
    return `${fmt.format(start)} – ${fmt.format(end)} · ${tzShort}`;
  } catch {
    return 'Event Mingguan PlayGo';
  }
}

function splitCampaignTitle(rawName) {
  const full = String(rawName || 'PlayGo Weekly Rewards').trim();
  const idx = full.indexOf('·');
  if (idx === -1) return { headline: full, edition: '' };
  return {
    headline: full.slice(0, idx).trim(),
    edition: full.slice(idx + 1).trim()
  };
}

export default function WeeklyRewardsPromoModal({
  isOpen,
  status,
  user,
  onClose,
  onOpenWeeklyRewards
}) {
  const camp = status?.campaign;
  const eventState = status?.eventState || 'active';
  const features = status?.features || {};
  const tz = camp?.timezone || 'Asia/Jakarta';

  const { headline, edition } = useMemo(
    () => splitCampaignTitle(camp?.name),
    [camp?.name]
  );

  const periodLabel = useMemo(
    () => formatCampaignPeriod(camp?.startAt, camp?.endAt, tz),
    [camp?.startAt, camp?.endAt, tz]
  );

  const featureTrack = useMemo(() => {
    const items = [];
    if (features.dailyRouletteEnabled !== false) {
      items.push({
        num: '01',
        img: '/rewards/daily-spin.svg',
        title: 'Daily Roulette',
        desc: 'Putar roda gratis setiap hari untuk kesempatan membawa pulang Coins & Diamonds.'
      });
    }
    if (features.weeklyStreakEnabled !== false) {
      items.push({
        num: items.length === 0 ? '01' : '02',
        img: '/rewards/streak-flame.svg',
        title: 'Login Streak 7 Hari',
        desc: 'Catat kehadiran beruntun sepanjang periode event dan klaim bonus mingguannya.'
      });
    }
    if (features.mysteryBoxEnabled !== false) {
      items.push({
        num: `0${items.length + 1}`,
        img: '/rewards/mystery-box.svg',
        title: 'Weekly Mystery Box',
        desc: 'Terbuka saat Streak Hari ke-7 tuntas — berisi Skin JakLudo, Coins & Diamonds.'
      });
    }
    return items;
  }, [features.dailyRouletteEnabled, features.weeklyStreakEnabled, features.mysteryBoxEnabled]);

  const primaryCtaLabel = useMemo(() => {
    if (eventState === 'upcoming') return 'Lihat Jadwal Event';
    if (status?.mysteryBoxState === 'available') return 'Buka Mystery Box Sekarang';
    if (status?.dailySpinState === 'available') return 'Putar Roulette Sekarang';
    return 'Buka Weekly Rewards';
  }, [eventState, status?.dailySpinState, status?.mysteryBoxState]);

  const statusPillText = useMemo(() => {
    if (eventState === 'upcoming') return 'Segera Dimulai';
    if (!user) return 'Terbuka untuk Semua Pemain PlayGo';
    if (status?.mysteryBoxState === 'available') return 'Mystery Box Siap Dibuka';
    if (status?.dailySpinState === 'available') return 'Daily Spin Hari Ini Siap';
    return `Progres Streak: ${status?.weeklyStreak?.completedCount || 0}/7 Hari`;
  }, [eventState, user, status?.mysteryBoxState, status?.dailySpinState, status?.weeklyStreak?.completedCount]);

  if (!isOpen || !status?.enabled || !camp) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        sound.playClick();
        onClose?.();
      }}
      title={null}
      size="md"
      className="wr-promo-dialog"
    >
      <div className="wr-promo" role="region" aria-label={`Pengumuman ${headline}`}>
        {/* Masthead Poster Tabletop PlayGo */}
        <header className="wr-promo__poster">
          <div className="wr-promo__topbar">
            <div className="wr-promo__tags">
              <span className={`wr-promo__stamp ${eventState === 'upcoming' ? 'is-upcoming' : ''}`}>
                {eventState === 'upcoming' ? 'SEGERA HADIR' : 'EVENT SPESIAL'}
              </span>
              <span className="wr-promo__period">{periodLabel}</span>
            </div>

            <button
              type="button"
              className="wr-promo__close"
              aria-label="Tutup pengumuman event"
              onClick={() => {
                sound.playClick();
                onClose?.();
              }}
            >
              <Icon name="close" size={18} />
            </button>
          </div>

          <div className="wr-promo__hero">
            <div className="wr-promo__copy">
              {edition && <span className="wr-promo__edition">{edition}</span>}
              <h2 className="wr-promo__title">{headline}</h2>
              <p className="wr-promo__desc">
                {camp.description || 'Putar Daily Roulette, tuntaskan Login Streak 7 hari, dan buka Weekly Mystery Box berhadiah spesial.'}
              </p>
              <div className="wr-promo__live-pill">
                <span className="wr-promo__live-dot" aria-hidden="true" />
                <span>{statusPillText}</span>
              </div>
            </div>

            <div className="wr-promo__collage" aria-hidden="true">
              <div className="wr-promo__sticker wr-promo__sticker--left">
                <img src="/rewards/daily-spin.svg" alt="" />
              </div>
              <div className="wr-promo__sticker wr-promo__sticker--center">
                <img src="/rewards/mystery-box.svg" alt="" />
              </div>
              <div className="wr-promo__sticker wr-promo__sticker--right">
                <img src="/rewards/coin-jackpot.svg" alt="" />
              </div>
              <div className="wr-promo__sticker wr-promo__sticker--mini">
                <img src="/rewards/diamond.svg" alt="" />
              </div>
            </div>
          </div>

          {camp.bannerUrl && (
            <div className="wr-promo__custom-banner">
              <img src={camp.bannerUrl} alt={headline} />
            </div>
          )}
        </header>

        {/* Isi Kampanye: Track Bernomor + Koleksi Hadiah */}
        <div className="wr-promo__body">
          {featureTrack.length > 0 && (
            <div className="wr-promo__track" aria-label="Rangkaian fitur event">
              {featureTrack.map(item => (
                <div key={item.num} className="wr-promo__step">
                  <span className="wr-promo__step-num">{item.num}</span>
                  <div className="wr-promo__step-art" aria-hidden="true">
                    <img src={item.img} alt="" />
                  </div>
                  <div className="wr-promo__step-copy">
                    <strong>{item.title}</strong>
                    <p>{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="wr-promo__prizes" aria-label="Kategori hadiah yang tersedia">
            <span className="wr-promo__prizes-label">Hadiah Menanti</span>
            <div className="wr-promo__prize-row">
              <span className="wr-promo__prize-pill">
                <img src="/rewards/coin-mega.svg" alt="" />
                <span>Jackpot Coins</span>
              </span>
              <span className="wr-promo__prize-pill">
                <img src="/rewards/diamond-bundle.svg" alt="" />
                <span>Diamonds</span>
              </span>
              <span className="wr-promo__prize-pill">
                <img src="/rewards/ludo-skin.svg" alt="" />
                <span>Skin JakLudo</span>
              </span>
            </div>
          </div>

          <footer className="wr-promo__footer">
            <button
              type="button"
              className="btn btn--primary btn--lg wr-promo__cta"
              onClick={() => {
                sound.playClick();
                onOpenWeeklyRewards?.();
              }}
            >
              {primaryCtaLabel}
            </button>
            <button
              type="button"
              className="btn btn--secondary wr-promo__dismiss"
              onClick={() => {
                sound.playClick();
                onClose?.();
              }}
            >
              Nanti Saja
            </button>
          </footer>
        </div>
      </div>
    </Modal>
  );
}
