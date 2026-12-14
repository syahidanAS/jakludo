import React, { useState } from 'react';
import { EchoItemArt } from './EchoArtwork';
import Modal from '../../../shared/components/Modal';

const SHOP_CATEGORIES = [
  { id: 'all', label: 'Semua' },
  { id: 'outfits', label: 'Outfits' },
  { id: 'accessories', label: 'Accessories' },
  { id: 'habitat_decorations', label: 'Habitat' },
  { id: 'memory_themes', label: 'Memory Themes' },
  { id: 'special_animations', label: 'Animations' },
  { id: 'premium_experiences', label: 'Experiences' }
];

export default function EchoShopView({
  shopItems = [],
  wallet = { coins: 0, diamonds: 0 },
  onPurchaseItem,
  onOpenPlayGoTopup,
  busy = false
}) {
  const [category, setCategory] = useState('all');
  const [confirmItem, setConfirmItem] = useState(null);

  const visibleItems = shopItems.filter(it => category === 'all' || it.category === category);

  const canAfford = it =>
    it.currency === 'diamonds'
      ? Number(wallet.diamonds || 0) >= Number(it.price || 0)
      : Number(wallet.coins || 0) >= Number(it.price || 0);

  return (
    <div className="echo-shop-wrap">
      <div className="echo-card echo-section-head">
        <div>
          <span className="echo-eyebrow">TOKO RESMI ECHO</span>
          <h2>Boutique Kenangan &amp; Dekorasi</h2>
          <p className="echo-muted">
            Menggunakan saldo Coins dan Diamonds PlayGo yang sama. Setiap transaksi diproses aman di server.
          </p>
        </div>
        {onOpenPlayGoTopup && (
          <button type="button" className="echo-btn echo-btn--secondary" onClick={onOpenPlayGoTopup}>
            Top-Up Diamonds PlayGo →
          </button>
        )}
      </div>

      <div className="echo-chip-row">
        {SHOP_CATEGORIES.map(c => (
          <button
            key={c.id}
            type="button"
            className={`echo-chip ${category === c.id ? 'is-active' : ''}`}
            onClick={() => setCategory(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="echo-shop-grid">
        {visibleItems.map(item => {
          const affordable = canAfford(item);
          return (
            <article key={item.id} className={`echo-card echo-shop-card ${item.isFeatured ? 'is-featured' : ''}`}>
              <div className="echo-shop-card__top">
                <EchoItemArt iconKey={item.previewKey} size={42} />
                <div className="echo-shop-card__badges">
                  <span className="echo-tag">{item.rarity}</span>
                  {item.owned && <span className="echo-tag is-owned">Dimiliki</span>}
                  {item.isConsumable && item.ownedQuantity > 0 && (
                    <span className="echo-tag is-owned">Stok: {item.ownedQuantity}</span>
                  )}
                </div>
              </div>

              <h3>{item.name}</h3>
              <p className="echo-muted">{item.description}</p>

              <div className="echo-shop-card__foot">
                <strong className={`echo-price ${item.currency === 'diamonds' ? 'is-diamonds' : 'is-coins'}`}>
                  {item.price} {item.currency === 'diamonds' ? 'Diamonds' : 'Coins'}
                </strong>
                <button
                  type="button"
                  className="echo-btn echo-btn--primary"
                  disabled={item.owned || busy}
                  onClick={() => setConfirmItem(item)}
                >
                  {item.owned ? 'Sudah Dimiliki' : affordable ? 'Beli' : 'Saldo Kurang'}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {confirmItem && (
        <Modal
          isOpen
          open
          onClose={() => !busy && setConfirmItem(null)}
          title={`Beli ${confirmItem.name}`}
          subtitle="Konfirmasi pembelian dari dompet PlayGo kamu."
        >
          <div className="echo-modal-body">
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <EchoItemArt iconKey={confirmItem.previewKey} size={52} />
              <div>
                <strong>{confirmItem.name}</strong>
                <p className="echo-muted">{confirmItem.description}</p>
              </div>
            </div>
            <div className="echo-confirm-facts">
              <div>
                <span>Harga</span>
                <strong>{confirmItem.price} {confirmItem.currency === 'diamonds' ? 'Diamonds' : 'Coins'}</strong>
              </div>
              <div>
                <span>Saldo Saat Ini</span>
                <strong>
                  {confirmItem.currency === 'diamonds'
                    ? `${wallet.diamonds || 0} Diamonds`
                    : `${wallet.coins || 0} Coins`}
                </strong>
              </div>
            </div>
            {!canAfford(confirmItem) && onOpenPlayGoTopup && (
              <div className="echo-alert echo-alert--warn">
                Saldo belum cukup. Kamu bisa Top-Up Diamonds lewat PlayGo Marketplace!
              </div>
            )}
            <div className="echo-modal-actions">
              <button type="button" className="echo-btn echo-btn--ghost" disabled={busy} onClick={() => setConfirmItem(null)}>
                Batal
              </button>
              {!canAfford(confirmItem) && confirmItem.currency === 'diamonds' && onOpenPlayGoTopup ? (
                <button
                  type="button"
                  className="echo-btn echo-btn--secondary"
                  onClick={() => {
                    setConfirmItem(null);
                    onOpenPlayGoTopup();
                  }}
                >
                  Buka Toko Diamonds PlayGo
                </button>
              ) : (
                <button
                  type="button"
                  className="echo-btn echo-btn--primary"
                  disabled={busy || !canAfford(confirmItem)}
                  onClick={async () => {
                    const ok = await onPurchaseItem(confirmItem.id);
                    if (ok) setConfirmItem(null);
                  }}
                >
                  {busy ? 'Memproses...' : 'Konfirmasi Beli'}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
