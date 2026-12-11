import React, { useState } from 'react';
import { EchoCreatureSvg } from './EchoArtwork';
import Modal from '../../../shared/components/Modal';

export default function EchoCollectionView({ species = [], discoveredCount = 0, totalCount = 0 }) {
  const [inspected, setInspected] = useState(null);

  return (
    <div className="echo-collection-wrap">
      <div className="echo-card echo-section-head">
        <div>
          <span className="echo-eyebrow">ENSIKLOPEDIA ECHO</span>
          <h2>Koleksi Spesies ({discoveredCount} / {totalCount})</h2>
          <p className="echo-muted">
            Temukan spesies Echo baru melalui eksplorasi dan pencapaian. Companion utamamu akan selalu tetap setia menemanimu.
          </p>
        </div>
      </div>

      <div className="echo-collection-grid">
        {species.map(sp => (
          <button
            key={sp.id}
            type="button"
            className={`echo-card echo-species-card ${sp.discovered ? 'is-discovered' : 'is-undiscovered'}`}
            onClick={() => setInspected(sp)}
          >
            <div className={`echo-species-art ${!sp.discovered ? 'is-silhouette' : ''}`}>
              <EchoCreatureSvg speciesId={sp.id} customImageUrl={sp.customImageUrl} mood="curious" size={112} />
            </div>
            <div className="echo-species-tags">
              <span className="echo-tag">{sp.rarity}</span>
              <span className="echo-tag">{sp.element}</span>
              {sp.isPrimary && <span className="echo-tag is-primary">Sahabat Utama</span>}
            </div>
            <h3>{sp.discovered ? sp.name : '???'}</h3>
            <p className="echo-muted">
              {sp.discovered ? sp.title : sp.discoveryHint}
            </p>
          </button>
        ))}
      </div>

      {inspected && (
        <Modal
          isOpen
          open
          onClose={() => setInspected(null)}
          title={inspected.discovered ? inspected.name : 'Spesies Belum Ditemukan'}
          subtitle={`${inspected.rarity} · Elemen ${inspected.element}`}
        >
          <div className="echo-modal-body" style={{ textAlign: 'center' }}>
            <div className={!inspected.discovered ? 'is-silhouette' : ''}>
              <EchoCreatureSvg speciesId={inspected.id} customImageUrl={inspected.customImageUrl} mood="happy" size={140} />
            </div>
            {inspected.discovered ? (
              <>
                <p><strong>Kepribadian:</strong> {inspected.personality}</p>
                <p>{inspected.description}</p>
                <p className="echo-muted">{inspected.lore}</p>
              </>
            ) : (
              <p className="echo-muted"><strong>Petunjuk Penemuan:</strong> {inspected.discoveryHint}</p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
