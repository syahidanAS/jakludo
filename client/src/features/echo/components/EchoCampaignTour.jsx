import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import Icon from '../../../shared/components/Icon';
import { EchoCreatureSvg } from './EchoArtwork';
import { isNotificationPromptResolved, NOTIF_PROMPT_RESOLVED_EVENT } from '../../../shared/utils/notifications';
import { sound } from '../../../shared/audio/sound';
import { storage } from '../../../shared/utils/storage';

export const ECHO_CAMPAIGN_KEY = 'echo_campaign_tour_v1_done';
export const ECHO_CAMPAIGN_DONE_EVENT = 'playgo:echo-campaign-done';

export function isEchoCampaignDone() {
  return storage.get(ECHO_CAMPAIGN_KEY) === '1';
}

const ECHO_CAMPAIGN_STEPS = [
  {
    key: 'discover',
    selector: '[data-tour="echo-card"]',
    icon: 'heart',
    badge: 'Game Baru PlayGo!',
    title: 'Perkenalkan ECHO: Your little friend!',
    description:
      'Temui companion virtual mungilmu! Kamu bisa mengadopsi Echo, memberi makan & minum, mengusap perutnya sampai tertawa geli, dan merawatnya tumbuh besar bulan demi bulan.'
  },
  {
    key: 'minigames',
    selector: '[data-tour="echo-card"]',
    icon: 'trophy',
    badge: 'Mini-Game Seru',
    title: 'Main Lompat Taman & Balap Mobil 2 Pemain!',
    description:
      'Ajak Echomu bermain Lompat Taman atau tantang teman PlayGo lain di arena Balap Mobil 2 Pemain secara realtime untuk menambah Kebahagiaan & XP!'
  },
  {
    key: 'play_cta',
    selector: '[data-tour="echo-play-btn"]',
    icon: 'heart',
    badge: 'Mulai Petualangan',
    title: 'Siap Bertemu Teman Kecilmu?',
    description:
      'Ketuk tombol di bawah ini untuk langsung membuka game ECHO pertamamu di PlayGo dan kumpulkan Memory Album bersama!'
  }
];

function computeCardPosition(rect) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardWidth = Math.min(370, vw - 24);
  const pad = 12;

  if (!rect) {
    return {
      width: `${cardWidth}px`,
      top: `${Math.max(pad, Math.round(vh / 2 - 135))}px`,
      left: `${Math.round((vw - cardWidth) / 2)}px`
    };
  }

  const centerX = rect.left + rect.width / 2;
  const left = Math.max(pad, Math.min(vw - cardWidth - pad, Math.round(centerX - cardWidth / 2)));

  const spaceAbove = rect.top;
  const spaceBelow = vh - rect.bottom;
  const estimatedHeight = 265;
  if (spaceAbove >= estimatedHeight + pad || spaceAbove > spaceBelow) {
    const top = Math.max(pad, Math.round(rect.top - estimatedHeight - 14));
    return { width: `${cardWidth}px`, top: `${top}px`, left: `${left}px` };
  }
  const top = Math.min(vh - estimatedHeight - pad, Math.max(pad, Math.round(rect.bottom + 14)));
  return { width: `${cardWidth}px`, top: `${top}px`, left: `${left}px` };
}

export default function EchoCampaignTour({ enabled, isLoggedIn = false, onTryEcho }) {
  const [done, setDone] = useState(isEchoCampaignDone);
  const [notifResolved, setNotifResolved] = useState(isNotificationPromptResolved);
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [spotRect, setSpotRect] = useState(null);

  useEffect(() => {
    if (done) return undefined;
    const sync = () => setNotifResolved(isNotificationPromptResolved());
    sync();
    window.addEventListener('focus', sync);
    window.addEventListener(NOTIF_PROMPT_RESOLVED_EVENT, sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener(NOTIF_PROMPT_RESOLVED_EVENT, sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [done]);

  const canShow = !done && enabled && notifResolved;

  useEffect(() => {
    if (!canShow) {
      setActive(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      if (!isEchoCampaignDone()) {
        setActive(true);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [canShow]);

  const step = ECHO_CAMPAIGN_STEPS[stepIndex] || ECHO_CAMPAIGN_STEPS[0];

  const updateSpotlight = useCallback(() => {
    if (!active || !step) return;
    const el = document.querySelector(step.selector);
    if (!el) {
      setSpotRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setSpotRect({
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
      bottom: r.bottom,
      right: r.right
    });
  }, [active, step]);

  useLayoutEffect(() => {
    if (!active || !step) return undefined;
    const el = document.querySelector(step.selector);
    if (el && typeof el.scrollIntoView === 'function') {
      const r = el.getBoundingClientRect();
      if (r.top < 16 || r.bottom > window.innerHeight - 16) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    }
    const raf = requestAnimationFrame(updateSpotlight);
    const timer = setTimeout(updateSpotlight, 300);
    window.addEventListener('resize', updateSpotlight);
    window.addEventListener('scroll', updateSpotlight, true);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      window.removeEventListener('resize', updateSpotlight);
      window.removeEventListener('scroll', updateSpotlight, true);
    };
  }, [active, step, updateSpotlight]);

  const markDone = useCallback(() => {
    storage.set(ECHO_CAMPAIGN_KEY, '1');
    setDone(true);
    setActive(false);
    window.dispatchEvent(new Event(ECHO_CAMPAIGN_DONE_EVENT));
  }, []);

  const skipCampaign = () => {
    sound.playClick();
    markDone();
  };

  const nextStep = () => {
    sound.playClick();
    if (stepIndex >= ECHO_CAMPAIGN_STEPS.length - 1) {
      markDone();
      onTryEcho?.();
    } else {
      setStepIndex(i => i + 1);
    }
  };

  const prevStep = () => {
    sound.playClick();
    setStepIndex(i => Math.max(0, i - 1));
  };

  if (!active || done) return null;

  const pad = 8;
  const spotlightStyle = spotRect
    ? {
        top: `${Math.max(4, spotRect.top - pad)}px`,
        left: `${Math.max(4, spotRect.left - pad)}px`,
        width: `${spotRect.width + pad * 2}px`,
        height: `${spotRect.height + pad * 2}px`
      }
    : null;

  const cardStyle = computeCardPosition(spotRect);
  const isLastStep = stepIndex === ECHO_CAMPAIGN_STEPS.length - 1;

  return (
    <div
      className="tour-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="echo-campaign-title"
      aria-describedby="echo-campaign-desc"
    >
      {spotlightStyle ? (
        <div className="tour-spotlight" style={spotlightStyle} aria-hidden="true" />
      ) : (
        <div className="tour-backdrop" aria-hidden="true" />
      )}

      <div className="tour-card card card--focus" style={cardStyle}>
        <div className="tour-card__head">
          <span className="badge badge--brand">
            <Icon name={step.icon} size={14} /> {step.badge} · {stepIndex + 1}/{ECHO_CAMPAIGN_STEPS.length}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm tour-card__skip"
            onClick={skipCampaign}
          >
            Lewati
          </button>
        </div>

        <div className="echo-tour-hero">
          <EchoCreatureSvg speciesId="lumi" mood={isLastStep ? 'happy' : 'excited'} size={52} />
          <div>
            <h3 id="echo-campaign-title" className="tour-card__title" style={{ margin: 0 }}>
              {step.title}
            </h3>
          </div>
        </div>

        <p id="echo-campaign-desc" className="tour-card__desc muted">
          {step.description}
        </p>

        <div className="tour-card__footer">
          <div className="tour-dots" aria-hidden="true">
            {ECHO_CAMPAIGN_STEPS.map((s, idx) => (
              <span
                key={s.key}
                className={`tour-dot ${idx === stepIndex ? 'is-active' : ''}`}
              />
            ))}
          </div>
          <div className="tour-card__actions">
            {stepIndex > 0 && (
              <button type="button" className="btn btn--secondary btn--sm" onClick={prevStep}>
                Kembali
              </button>
            )}
            <button type="button" className="btn btn--primary btn--sm" onClick={nextStep}>
              {isLastStep ? (isLoggedIn ? 'Coba ECHO Sekarang!' : 'Masuk & Main ECHO!') : 'Lanjut'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
