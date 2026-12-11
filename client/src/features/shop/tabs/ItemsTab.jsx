import Icon from '../../../shared/components/Icon';
import LegacyShopItemCard from '../components/LegacyShopItemCard';
import { activeRoomGameLabel } from '../utils';

export default function ItemsTab({
  activeRoomGame,
  legacyCategory,
  setLegacyCategory,
  catalogItems,
  ludoItems,
  quizItems,
  chessItems,
  legacyGroups,
  points,
  ownedItems,
  currentUser,
  buyingLegacyId,
  buyLegacyItem
}) {
  return (
    <section className="shop-section" aria-label="Item Game">
      {activeRoomGame ? (
        <div className="card shop-context-banner" role="status">
          <Icon
            name={
              activeRoomGame === 'quiz'
                ? 'swords'
                : activeRoomGame === 'chess'
                ? 'chess'
                : activeRoomGame === 'snakes'
                ? 'snakes'
                : 'dice'
            }
            size={18}
          />
          <span>
            Room <strong>{activeRoomGameLabel(activeRoomGame)}</strong> aktif — hanya menampilkan item untuk{' '}
            <strong>{activeRoomGameLabel(activeRoomGame)}</strong>.
          </span>
        </div>
      ) : (
        <div className="shop-toolbar card">
          <div className="shop-filter-row" role="group" aria-label="Filter game">
            {[
              { id: 'all', label: `Semua (${catalogItems.length})` },
              { id: 'ludo', label: `JakLudo (${ludoItems.length})` },
              { id: 'quiz', label: `Monster Quiz (${quizItems.length})` },
              { id: 'chess', label: `Chess Master (${chessItems.length})` }
            ].map(f => (
              <button
                key={f.id}
                type="button"
                className={`shop-chip ${legacyCategory === f.id ? 'is-active' : ''}`}
                onClick={() => setLegacyCategory(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {legacyGroups.length === 0 ? (
        <div className="card shop-empty">
          <p className="muted">Belum ada item khusus untuk permainan ini saat ini.</p>
        </div>
      ) : (
        legacyGroups.map(group => (
        <section key={group.key} className="card shop-group-card">
          <div className="shop-group-card__head">
            <div>
              <h2 className="shop__group-title">
                <Icon name={group.icon} size={18} />
                <span>{group.name}</span>
              </h2>
              <p className="muted shop-group-card__desc">{group.desc}</p>
            </div>
            <span className="badge badge--brand">Coins</span>
          </div>
          <ul className="shop-item-grid">
            {group.items.map(item => (
              <LegacyShopItemCard
                key={item.id}
                item={item}
                points={points}
                ownedCount={ownedItems[item.id] || 0}
                currentUser={currentUser}
                buyingId={buyingLegacyId}
                onBuy={buyLegacyItem}
              />
            ))}
          </ul>
        </section>
      ))
      )}
    </section>
  );
}
