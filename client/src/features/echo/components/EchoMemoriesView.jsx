import React, { useState } from 'react';
import { EchoMemoryArt } from './EchoArtwork';
import Modal from '../../../shared/components/Modal';

const CATEGORIES = ['all', 'Adventure', 'Friendship', 'Discovery', 'Milestone', 'Seasonal'];

export default function EchoMemoriesView({
  memories = [],
  unlockedCount = 0,
  totalCount = 0,
  completionPct = 0,
  customization = {},
  onToggleFavorite,
  onSelectDetail
}) {
  const [category, setCategory] = useState('all');
  const [sortOrder, setSortOrder] = useState('newest');
  const [selectedMemory, setSelectedMemory] = useState(null);

  const hasLavenderTheme = customization?.memoryThemeId === 'theme_lavender_diary';
  const hasGoldenFrame = customization?.memoryFrameId === 'theme_golden_frame';

  const filtered = memories
    .filter(m => category === 'all' || m.category === category)
    .sort((a, b) => {
      if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
      if (!a.unlocked && !b.unlocked) return 0;
      return sortOrder === 'oldest'
        ? String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
        : String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

  const handleOpenMemory = async mem => {
    if (!mem.unlocked) return;
    const detail = onSelectDetail ? await onSelectDetail(mem.id) : mem;
    setSelectedMemory(detail || mem);
  };

  return (
    <div className={`echo-scrapbook ${hasLavenderTheme ? 'is-lavender-theme' : ''}`}>
      <div className="echo-scrapbook-header echo-card">
        <div>
          <span className="echo-eyebrow">MEMORY ALBUM</span>
          <h2>Buku Harian Kenangan</h2>
          <p className="echo-muted">
            Setiap kenangan tercipta dari momen nyata bersamamu dan Echomu—tidak akan pernah hilang.
          </p>
        </div>
        <div className="echo-album-progress">
          <strong>{unlockedCount} / {totalCount} Terkumpul</strong>
          <div className="echo-progress">
            <div className="echo-progress__fill is-xp" style={{ width: `${completionPct}%` }} />
          </div>
        </div>
      </div>

      <div className="echo-filter-bar">
        <div className="echo-chip-row">
          {CATEGORIES.map(cat => (
            <button
              key={cat}
              type="button"
              className={`echo-chip ${category === cat ? 'is-active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat === 'all' ? 'Semua' : cat}
            </button>
          ))}
        </div>
        <select
          className="echo-select"
          value={sortOrder}
          onChange={e => setSortOrder(e.target.value)}
          aria-label="Urutkan memori"
        >
          <option value="newest">Terbaru dulu</option>
          <option value="oldest">Terlama dulu</option>
        </select>
      </div>

      <div className="echo-memories-grid">
        {filtered.map(mem => (
          <article
            key={mem.id}
            className={`echo-memory-card ${mem.unlocked ? 'is-unlocked' : 'is-locked'} ${hasGoldenFrame ? 'has-gold-frame' : ''}`}
          >
            <div className="echo-memory-card__tape" aria-hidden="true" />
            <button
              type="button"
              className="echo-memory-card__tap"
              disabled={!mem.unlocked}
              onClick={() => handleOpenMemory(mem)}
            >
              {mem.customImageUrl && mem.unlocked ? (
                <img src={mem.customImageUrl} alt={mem.title} className="echo-mem-art" />
              ) : (
                <EchoMemoryArt artKey={mem.artKey} category={mem.category} unlocked={mem.unlocked} />
              )}
              <div className="echo-memory-card__meta">
                <span className="echo-tag">{mem.category}</span>
                <span className="echo-tag is-rarity">{mem.rarity}</span>
              </div>
              <h3>{mem.unlocked ? mem.title : 'Kenangan Terkunci'}</h3>
              <p className="echo-muted">{mem.description}</p>
              <div className="echo-memory-card__foot">
                <span>
                  {mem.unlocked
                    ? new Date(mem.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
                    : 'Alami momen terkait untuk membuka'}
                </span>
                {mem.unlocked && <span>{mem.isFavorite ? '★ Favorit' : 'Buka Catatan'}</span>}
              </div>
            </button>
          </article>
        ))}
      </div>

      {selectedMemory && (
        <Modal
          isOpen
          open
          onClose={() => setSelectedMemory(null)}
          title={selectedMemory.title}
          subtitle={`${selectedMemory.category} · ${selectedMemory.rarity}${selectedMemory.locationName ? ` · ${selectedMemory.locationName}` : ''}`}
        >
          <div className={`echo-diary-page ${hasGoldenFrame ? 'has-gold-frame' : ''}`}>
            <EchoMemoryArt artKey={selectedMemory.artKey} category={selectedMemory.category} unlocked />
            <p className="echo-diary-entry">{selectedMemory.description}</p>
            <div className="echo-diary-meta">
              <span>Diabadikan pada {new Date(selectedMemory.createdAt).toLocaleString('id-ID')}</span>
              {selectedMemory.speciesName && <span>Bersama: {selectedMemory.speciesName}</span>}
            </div>
            <div className="echo-modal-actions">
              <button
                type="button"
                className="echo-btn echo-btn--secondary"
                onClick={async () => {
                  const updated = await onToggleFavorite(selectedMemory.id);
                  if (updated) setSelectedMemory({ ...selectedMemory, isFavorite: updated.isFavorite });
                }}
              >
                {selectedMemory.isFavorite ? '★ Hapus dari Favorit' : '☆ Tandai Favorit'}
              </button>
              <button type="button" className="echo-btn echo-btn--primary" onClick={() => setSelectedMemory(null)}>
                Tutup Buku Harian
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
