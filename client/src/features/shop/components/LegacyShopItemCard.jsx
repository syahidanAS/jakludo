import Icon from '../../../shared/components/Icon';

export default function LegacyShopItemCard({ item, points, ownedCount, currentUser, buyingId, onBuy }) {
  const canAfford = points >= item.price;
  const isBusy = buyingId === item.id;
  const monthlyLimit = Number(currentUser?.itemPurchaseLimit || 0);
  const boughtThisMonth = Number(currentUser?.itemPurchasesThisMonth?.[item.id] || 0);
  const remainingThisMonth = monthlyLimit ? Math.max(0, monthlyLimit - boughtThisMonth) : null;
  const limitReached = remainingThisMonth === 0;
  const disabled = !currentUser || !canAfford || isBusy || limitReached;

  return (
    <li className={`shop-item-card shop-item-card--${item.game || 'ludo'}`}>
      <div className="shop-item-card__head">
        <span className="shop-item__icon" aria-hidden="true">{item.icon || '🎁'}</span>
        <div className="shop-item-card__titles">
          <strong>{item.name}</strong>
          <div className="shop-item-card__badges">
            {item.badge && (
              <span className="badge" style={{ '--badge-color': item.badgeColor || 'var(--brand)' }}>
                {item.badge}
              </span>
            )}
            {currentUser && ownedCount > 0 && (
              <span className="badge badge--success">Stok: {ownedCount}</span>
            )}
          </div>
        </div>
      </div>

      <p className="shop-item-card__desc">{item.description}</p>

      {currentUser && remainingThisMonth !== null && (
        <p className={`shop-item__quota ${limitReached ? 'is-empty' : ''}`}>
          {limitReached
            ? `Batas bulan ini habis (${monthlyLimit}/${monthlyLimit})`
            : `Kuota bulan ini: ${remainingThisMonth}/${monthlyLimit}`}
        </p>
      )}

      <div className="shop-item-card__foot">
        <span className="shop-item__price">
          <Icon name="coin" size={16} /> <strong>{item.price}</strong> Coins
        </span>
        <button
          type="button"
          className={`btn btn--sm ${canAfford && currentUser && !limitReached ? 'btn--primary' : 'btn--secondary'}`}
          disabled={disabled}
          onClick={() => onBuy(item)}
        >
          {isBusy
            ? 'Membeli...'
            : !currentUser
            ? 'Login'
            : limitReached
            ? 'Batas Habis'
            : !canAfford
            ? 'Coins Kurang'
            : 'Beli'}
        </button>
      </div>
    </li>
  );
}
