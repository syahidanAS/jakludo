import React, { useState } from 'react';
import { EchoCreatureSvg } from './EchoArtwork';
import { sound } from '../../../shared/audio/sound';

export default function EchoOnboarding({ starterSpecies = [], onComplete, busy = false, error = '' }) {
  const [step, setStep] = useState(1);
  const [selectedSpeciesId, setSelectedSpeciesId] = useState(starterSpecies[0]?.id || 'lumi');
  const [companionName, setCompanionName] = useState('Lumi');
  const [localError, setLocalError] = useState('');

  const activeSpecies = starterSpecies.find(s => s.id === selectedSpeciesId) || starterSpecies[0] || { id: 'lumi', name: 'Lumi' };

  const handleChooseSpecies = sp => {
    sound.playClick();
    setSelectedSpeciesId(sp.id);
    if (!companionName || companionName === 'Lumi' || companionName === 'Momo') {
      setCompanionName(sp.name);
    }
  };

  const handleSubmit = async e => {
    e.preventDefault();
    const clean = companionName.trim();
    if (clean.length < 2 || clean.length > 24) {
      setLocalError('Berikan nama manis sepanjang 2–24 karakter untuk Echomu.');
      return;
    }
    setLocalError('');
    sound.playClick();
    await onComplete({ speciesId: selectedSpeciesId, companionName: clean });
  };

  return (
    <div className="echo-onboarding-wrap">
      <div className="echo-onboarding-card">
        <div className="echo-onboarding-badge">ECHO · Your little friend</div>

        {step === 1 && (
          <div className="echo-onboarding-step">
            <div className="echo-onboarding-art">
              <EchoCreatureSvg speciesId="lumi" mood="curious" size={146} />
            </div>
            <h1>Selamat datang di Dunia Echoes</h1>
            <p className="echo-lead">
              Di sudut tenang PlayGo, berdiam makhluk-makhluk kecil yang lahir dari gema kenangan hangat.
              Echomu tidak menuntutmu untuk bertahan hidup—ia hanya ingin menjelajah dunia dan menyimpan cerita bersamamu.
            </p>
            <div className="echo-philosophy-pill">
              “Your Echo doesn&apos;t need you to survive. Your Echo wants to experience the world with you.”
            </div>
            <button
              type="button"
              className="echo-btn echo-btn--primary echo-btn--lg"
              onClick={() => {
                sound.playClick();
                setStep(2);
              }}
            >
              Temui Sahabat Pertamamu →
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="echo-onboarding-step">
            <h2>Pilih Echo yang Menemanimu</h2>
            <p className="echo-muted">Setiap spesies memiliki kepribadian dan dialog uniknya sendiri.</p>

            <div className="echo-starter-grid">
              {starterSpecies.map(sp => {
                const selected = sp.id === selectedSpeciesId;
                return (
                  <button
                    key={sp.id}
                    type="button"
                    className={`echo-starter-card ${selected ? 'is-selected' : ''}`}
                    onClick={() => handleChooseSpecies(sp)}
                  >
                    <EchoCreatureSvg speciesId={sp.id} mood={selected ? 'happy' : 'curious'} size={104} />
                    <strong>{sp.name}</strong>
                    <span className="echo-tag">{sp.personality}</span>
                    <p>{sp.description}</p>
                  </button>
                );
              })}
            </div>

            <div className="echo-onboarding-actions">
              <button type="button" className="echo-btn echo-btn--ghost" onClick={() => setStep(1)}>
                ← Kembali
              </button>
              <button
                type="button"
                className="echo-btn echo-btn--primary"
                onClick={() => {
                  sound.playClick();
                  setStep(3);
                }}
              >
                Lanjutkan bersama {activeSpecies.name} →
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <form className="echo-onboarding-step" onSubmit={handleSubmit}>
            <div className="echo-onboarding-art">
              <EchoCreatureSvg speciesId={selectedSpeciesId} mood="excited" size={142} />
            </div>
            <h2>Beri Nama untuk {activeSpecies.name}</h2>
            <p className="echo-muted">
              Sapaan pertama kalian akan diabadikan ke dalam <strong>Memory Album</strong> sebagai halaman pertamamu.
            </p>

            <label className="echo-field">
              <span>Nama Panggilan Echo</span>
              <input
                type="text"
                className="echo-input"
                value={companionName}
                onChange={e => setCompanionName(e.target.value)}
                maxLength={24}
                placeholder="Contoh: Lumi, Sora, Mochi"
                required
              />
            </label>

            {(localError || error) && <p className="echo-alert echo-alert--error">{localError || error}</p>}

            <div className="echo-onboarding-actions">
              <button type="button" className="echo-btn echo-btn--ghost" disabled={busy} onClick={() => setStep(2)}>
                ← Ganti Echo
              </button>
              <button type="submit" className="echo-btn echo-btn--primary echo-btn--lg" disabled={busy}>
                {busy ? 'Menyiapkan Taman...' : `Mulai Petualangan bersama ${companionName || activeSpecies.name}`}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
