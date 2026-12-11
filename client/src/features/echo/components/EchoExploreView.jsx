import React, { useEffect, useState } from 'react';
import { EchoItemArt, EchoLocationArt } from './EchoArtwork';
import Modal from '../../../shared/components/Modal';

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds || 0)));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const rm = mins % 60;
    return `${hrs}j ${rm}m`;
  }
  return rem > 0 && mins === 0 ? `${rem} detik` : `${mins} menit`;
}

function formatCountdown(endsAtIso) {
  if (!endsAtIso) return '00:00';
  const rem = Math.max(0, Math.ceil((new Date(endsAtIso).getTime() - Date.now()) / 1000));
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function EchoExploreView({
  companion,
  locations = [],
  activeExploration = null,
  recentExplorations = [],
  coinsBalance = 0,
  onStartExploration,
  onClaimExploration,
  claimResultModal = null,
  onCloseClaimModal,
  busy = false
}) {
  const [selectedLoc, setSelectedLoc] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!activeExploration) return undefined;
    const id = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(id);
  }, [activeExploration?.id]);

  const remSec = activeExploration?.endsAt
    ? Math.max(0, Math.ceil((new Date(activeExploration.endsAt).getTime() - Date.now()) / 1000))
    : 0;
  void tick;

  return (
    <div className="echo-explore-wrap">
      {activeExploration && (
        <section className="echo-card echo-active-exp-banner">
          <div className="echo-active-exp-banner__left">
            <EchoLocationArt themeKey={activeExploration.location?.themeKey || 'forest'} />
            <div>
              <span className="echo-eyebrow">EKSPLORASI BERLANGSUNG</span>
              <h3>{companion?.name} sedang di {activeExploration.location?.name}</h3>
              <p className="echo-muted">
                {remSec <= 0
                  ? 'Perjalanan telah selesai! Klaim material dan kenangan barumu.'
                  : `Timer server tersisa: ${formatCountdown(activeExploration.endsAt)}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            className={`echo-btn ${remSec <= 0 ? 'echo-btn--success' : 'echo-btn--secondary'}`}
            disabled={remSec > 0 || busy}
            onClick={() => onClaimExploration(activeExploration.id)}
          >
            {remSec <= 0 ? (busy ? 'Mengklaim...' : 'Klaim Hadiah') : 'Menjelajah...'}
          </button>
        </section>
      )}

      <div className="echo-section-head">
        <div>
          <h2>Jelajahi Dunia ECHO</h2>
          <p className="echo-muted">
            Pilih destinasi bersama {companion?.name} untuk menemukan material langka, teman Echo baru, dan Memory Moments.
          </p>
        </div>
      </div>

      <div className="echo-locations-grid">
        {locations.map(loc => {
          const canAfford = coinsBalance >= Number(loc.costCoins || 0);
          return (
            <article key={loc.id} className={`echo-card echo-location-card ${!loc.unlocked ? 'is-locked' : ''}`}>
              <EchoLocationArt themeKey={loc.themeKey} />
              <div className="echo-location-card__body">
                <div className="echo-location-card__head">
                  <h3>{loc.name}</h3>
                  <span className="echo-pill">{formatDuration(loc.durationSeconds)}</span>
                </div>
                <p className="echo-muted">{loc.description}</p>
                <div className="echo-location-meta">
                  <span>Biaya: <strong>{loc.costCoins} Coins</strong></span>
                  <span>Hadiah: <strong>{loc.rewardCoinsMin}–{loc.rewardCoinsMax} Coins</strong></span>
                </div>
                {loc.discoverableSpecies && (
                  <div className="echo-discovery-chip">
                    Berpeluang menemui: <strong>{loc.discoverableSpecies.name}</strong> ({loc.discoverableSpecies.rarity})
                  </div>
                )}
                <button
                  type="button"
                  className="echo-btn echo-btn--primary echo-btn--block"
                  disabled={!loc.unlocked || Boolean(activeExploration) || busy}
                  onClick={() => setSelectedLoc(loc)}
                >
                  {!loc.unlocked
                    ? `Butuh Lv.${loc.minLevel} & Affection ${loc.minAffection}`
                    : activeExploration
                    ? 'Ekspedisi Sedang Berjalan'
                    : canAfford
                    ? `Jelajahi (${loc.costCoins} Coins)`
                    : `Coins Kurang (${loc.costCoins})`}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {recentExplorations.length > 0 && (
        <section className="echo-card" style={{ marginTop: 18 }}>
          <h3>Riwayat Perjalanan Terakhir</h3>
          <ul className="echo-simple-list">
            {recentExplorations.slice(0, 5).map(ex => (
              <li key={ex.id}>
                <span>
                  <strong>{ex.location?.name || ex.locationId}</strong> · +{ex.rewardsGranted?.coinsAwarded || 0} Coins
                </span>
                <span className="echo-muted">{new Date(ex.claimedAt || ex.createdAt).toLocaleDateString('id-ID')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Modal Konfirmasi Eksplorasi */}
      {selectedLoc && (
        <Modal
          isOpen
          open
          onClose={() => !busy && setSelectedLoc(null)}
          title={`Jelajahi ${selectedLoc.name}`}
          subtitle="Waktu dihitung aman oleh server — kamu bebas meninggalkan halaman ini sementara."
        >
          <div className="echo-modal-body">
            <EchoLocationArt themeKey={selectedLoc.themeKey} />
            <p>{selectedLoc.description}</p>
            <div className="echo-confirm-facts">
              <div><span>Biaya Ekspedisi</span><strong>{selectedLoc.costCoins} Coins</strong></div>
              <div><span>Durasi</span><strong>{formatDuration(selectedLoc.durationSeconds)}</strong></div>
              <div><span>Hadiah XP / Affection</span><strong>+{selectedLoc.rewardXp} XP / +{selectedLoc.rewardAffection} Aff</strong></div>
            </div>
            <div className="echo-modal-actions">
              <button type="button" className="echo-btn echo-btn--ghost" onClick={() => setSelectedLoc(null)} disabled={busy}>
                Batal
              </button>
              <button
                type="button"
                className="echo-btn echo-btn--primary"
                disabled={busy || coinsBalance < selectedLoc.costCoins}
                onClick={async () => {
                  const ok = await onStartExploration(selectedLoc.id);
                  if (ok) setSelectedLoc(null);
                }}
              >
                {busy ? 'Memulai...' : `Berangkat (${selectedLoc.costCoins} Coins)`}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Hasil Klaim Eksplorasi */}
      {claimResultModal && (
        <Modal isOpen open onClose={onCloseClaimModal} title="Perjalanan Selesai!" subtitle={`${companion?.name} pulang membawa kenangan hangat.`}>
          <div className="echo-claim-reveal">
            <div className="echo-claim-stats">
              <div className="echo-claim-badge">+{claimResultModal.coinsAwarded || 0} Coins</div>
              <div className="echo-claim-badge">+{claimResultModal.xpGained || 0} XP</div>
              <div className="echo-claim-badge">+{claimResultModal.affectionGained || 0} Affection</div>
            </div>

            {(claimResultModal.itemsAwarded || []).length > 0 && (
              <div className="echo-claim-items">
                <h4>Material Ditemukan:</h4>
                <div className="echo-claim-items__grid">
                  {claimResultModal.itemsAwarded.map(it => (
                    <div key={it.itemId} className="echo-claim-item-chip">
                      <EchoItemArt iconKey={it.itemId} size={28} />
                      <span>{it.name} ×{it.quantity}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {claimResultModal.discoveredSpecies && (
              <div className="echo-alert echo-alert--success">
                Teman Echo baru bergabung ke Koleksimu: <strong>{claimResultModal.discoveredSpecies.name}</strong>!
              </div>
            )}

            {(claimResultModal.unlockedMemories || []).length > 0 && (
              <div className="echo-alert echo-alert--brand">
                Memory Moment terbuka: <strong>{claimResultModal.unlockedMemories.map(m => m.title).join(', ')}</strong>!
              </div>
            )}

            <div className="echo-modal-actions">
              <button type="button" className="echo-btn echo-btn--primary" onClick={onCloseClaimModal}>
                Simpan Kenangan
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
