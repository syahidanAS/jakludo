import React, { useState } from 'react';
import { EchoHabitatScene, EchoItemArt } from './EchoArtwork';

const SLOT_DEFS = [
  { key: 'outfitId', fieldTarget: 'companion', subSlot: 'outfit', label: 'Pakaian Echo' },
  { key: 'accessoryId', fieldTarget: 'companion', subSlot: 'accessory', label: 'Aksesori Echo' },
  { key: 'animationId', fieldTarget: 'companion', subSlot: 'animation', label: 'Animasi Spesial' },
  { key: 'furnitureItemId', fieldTarget: 'habitat', subSlot: 'furniture', label: 'Furnitur Taman' },
  { key: 'plantItemId', fieldTarget: 'habitat', subSlot: 'plant', label: 'Tanaman & Bunga' },
  { key: 'decorationItemId', fieldTarget: 'habitat', subSlot: 'decoration', label: 'Dekorasi Habitat' },
  { key: 'lightingItemId', fieldTarget: 'habitat', subSlot: 'lighting', label: 'Pencahayaan' },
  { key: 'weatherItemId', fieldTarget: 'habitat', subSlot: 'weather', label: 'Efek Cuaca' },
  { key: 'memoryThemeId', fieldTarget: 'habitat', subSlot: 'memory_theme', label: 'Tema Buku Memori' },
  { key: 'memoryFrameId', fieldTarget: 'habitat', subSlot: 'memory_frame', label: 'Bingkai Memori' }
];

export default function EchoCustomizeView({
  companion,
  habitatData,
  inventoryData,
  onSaveCustomization,
  onCraftRecipe,
  onGoShop,
  busy = false
}) {
  const [subTab, setSubTab] = useState('habitat');
  const customization = habitatData?.customization || {};
  const habitats = habitatData?.habitats || [];
  const ownedCosmetics = habitatData?.ownedCosmetics || [];
  const items = inventoryData?.items || [];
  const recipes = inventoryData?.recipes || [];

  const getActiveValue = slot => {
    if (slot.key === 'outfitId') return companion?.equippedOutfitId || '';
    if (slot.key === 'accessoryId') return companion?.equippedAccessoryId || '';
    if (slot.key === 'animationId') return companion?.equippedAnimationId || '';
    return customization[slot.key] || '';
  };

  return (
    <div className="echo-customize-wrap">
      <div className="echo-subtab-bar">
        <button
          type="button"
          className={`echo-chip ${subTab === 'habitat' ? 'is-active' : ''}`}
          onClick={() => setSubTab('habitat')}
        >
          Kustomisasi Habitat &amp; Echo
        </button>
        <button
          type="button"
          className={`echo-chip ${subTab === 'crafting' ? 'is-active' : ''}`}
          onClick={() => setSubTab('crafting')}
        >
          Workshop Crafting &amp; Tas Material
        </button>
      </div>

      {subTab === 'habitat' ? (
        <div className="echo-customize-grid">
          <div className="echo-card">
            <h3>Pratinjau Habitat</h3>
            <EchoHabitatScene
              habitatId={customization.habitatId || 'cozy_garden'}
              customizations={customization}
              companion={companion}
              mood="happy"
            />
          </div>

          <div className="echo-card echo-slots-card">
            <div className="echo-card__head">
              <h3>Atur Penampilan &amp; Taman</h3>
              <button type="button" className="echo-link-btn" onClick={onGoShop}>
                Cari Item di Toko →
              </button>
            </div>

            <div className="echo-slots-list">
              <label className="echo-slot-row">
                <span>Latar Habitat</span>
                <select
                  className="echo-select"
                  disabled={busy}
                  value={customization.habitatId || 'cozy_garden'}
                  onChange={e => onSaveCustomization({ habitatId: e.target.value })}
                >
                  {habitats.map(h => (
                    <option key={h.id} value={h.id} disabled={!h.unlocked}>
                      {h.name}{!h.unlocked ? ' (Buka di Toko)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              {SLOT_DEFS.map(slot => {
                const choices = ownedCosmetics.filter(c => c.subSlot === slot.subSlot);
                return (
                  <label key={slot.key} className="echo-slot-row">
                    <span>{slot.label}</span>
                    <select
                      className="echo-select"
                      disabled={busy}
                      value={getActiveValue(slot)}
                      onChange={e => onSaveCustomization({ [slot.key]: e.target.value || null })}
                    >
                      <option value="">Default / Tidak Dipakai</option>
                      {choices.map(ch => (
                        <option key={ch.id} value={ch.id}>{ch.name}</option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="echo-crafting-grid">
          <section className="echo-card">
            <h3>Tas Material &amp; Hadiah</h3>
            <div className="echo-inv-grid">
              {items.map(it => (
                <div key={it.id} className={`echo-inv-tile ${it.quantity > 0 ? 'has-qty' : ''}`}>
                  <EchoItemArt iconKey={it.iconKey} size={34} />
                  <strong>{it.name}</strong>
                  <span className="echo-pill">Stok: {it.quantity}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="echo-card">
            <h3>Meja Crafting</h3>
            <p className="echo-muted">Padukan material eksplorasi menjadi dekorasi habitat atau hadiah istimewa.</p>
            <div className="echo-recipes-list">
              {recipes.map(rec => (
                <article key={rec.id} className="echo-recipe-card">
                  <div className="echo-recipe-card__head">
                    <strong>{rec.name}</strong>
                    <span className="echo-tag">{rec.resultType === 'cosmetic' ? 'Dekorasi Habitat' : 'Item Hadiah'}</span>
                  </div>
                  <p className="echo-muted">{rec.description}</p>
                  <div className="echo-ingredients-row">
                    {rec.ingredients.map(ing => (
                      <span key={ing.itemId} className={`echo-ing-chip ${ing.satisfied ? 'is-ok' : 'is-missing'}`}>
                        {ing.name}: {ing.owned}/{ing.required}
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="echo-btn echo-btn--primary"
                    disabled={!rec.canCraft || busy}
                    onClick={() => onCraftRecipe(rec.id)}
                  >
                    {busy ? 'Merangkai...' : rec.canCraft ? 'Craft Sekarang' : 'Material Belum Cukup'}
                  </button>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
