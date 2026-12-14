import Modal from '../../../shared/components/Modal';
import Icon from '../../../shared/components/Icon';
import { sound } from '../../../shared/audio/sound';
import { LudoSkinPreview, getSkinAbilityInfo } from '../../ludo';

export default function SkinsTab({
  skinEquipLocked,
  activeSkinObj,
  equippedSkinId,
  skinActionId,
  handleEquipSkin,
  skins,
  skinFilter,
  setSkinFilter,
  skinQuery,
  setSkinQuery,
  visibleSkins,
  currentUser,
  diamonds,
  inspectedSkinId,
  setInspectedSkinId,
  confirmSkin,
  setConfirmSkin,
  executeBuySkin,
  switchToTopup,
  onOpenAuth
}) {
  return (
    <section className="shop-section" aria-label="Toko Skin Bidak JakLudo">
      {skinEquipLocked && (
        <div className="alert alert--warning shop-skin-lock-alert" role="status">
          <Icon name="lock" size={16} />
          <span>
            Pergantian skin bidak dikunci selama pertandingan <strong>JakLudo</strong> berlangsung. Kamu tetap bisa
            membeli skin dan memasangnya setelah permainan selesai.
          </span>
        </div>
      )}

      <div className="shop-active-skin card">
        <div className="shop-active-skin__left">
          <LudoSkinPreview skin={activeSkinObj} size={36} teamColor="blue" />
          <div>
            <span className="muted shop-active-skin__label">Skin Aktif di JakLudo</span>
            <strong className="shop-active-skin__name">{activeSkinObj?.name || 'Standar PlayGo'}</strong>
          </div>
        </div>
        {equippedSkinId && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={skinActionId === 'default' || skinEquipLocked}
            title={skinEquipLocked ? 'Tidak bisa melepas skin saat pertandingan JakLudo berlangsung' : undefined}
            onClick={() => handleEquipSkin(null)}
          >
            {skinEquipLocked ? 'Terkunci' : 'Lepas Skin'}
          </button>
        )}
      </div>

      <div className="shop-toolbar card">
        <div className="shop-filter-row" role="group" aria-label="Filter skin">
          {[
            { id: 'all', label: `Semua (${skins.length})` },
            { id: 'owned', label: `Dimiliki (${skins.filter(s => s.owned).length})` },
            { id: 'Common', label: 'Common' },
            { id: 'Rare', label: 'Rare' },
            { id: 'Epic', label: 'Epic' },
            { id: 'Legendary', label: 'Legendary' }
          ].map(f => (
            <button
              key={f.id}
              type="button"
              className={`shop-chip ${skinFilter === f.id ? 'is-active' : ''}`}
              onClick={() => setSkinFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <input
          type="search"
          className="input shop-search"
          placeholder="Cari skin..."
          value={skinQuery}
          onChange={e => setSkinQuery(e.target.value)}
          aria-label="Cari skin bidak Ludo"
        />
      </div>

      {visibleSkins.length === 0 ? (
        <div className="card shop-empty">
          <p className="muted">Tidak ada skin yang cocok dengan pencarian ini.</p>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => {
              setSkinFilter('all');
              setSkinQuery('');
            }}
          >
            Tampilkan Semua Skin
          </button>
        </div>
      ) : (
        <ul className="shop-skin-grid">
          {visibleSkins.map(skin => {
            const isBusy = skinActionId === skin.id;
            const canAfford = diamonds >= Number(skin.priceDiamonds);
            const skill = getSkinAbilityInfo(skin);
            const isHighlighted = inspectedSkinId === skin.id;
            return (
              <li
                key={skin.id}
                className={`shop-skin-card ${skin.equipped ? 'is-equipped' : ''} ${skin.owned ? 'is-owned' : ''} ${isHighlighted ? 'is-inspected' : ''}`}
                style={{ '--skin-accent': skin.accentColor || '#38bdf8' }}
              >
                <button
                  type="button"
                  className="shop-skin-card__preview-btn"
                  onClick={() => {
                    sound.playClick();
                    setInspectedSkinId(skin.id);
                    setConfirmSkin(skin);
                  }}
                  aria-label={`Lihat detail ${skin.name}`}
                >
                  <div className="shop-skin-card__top">
                    <span className={`rarity-badge rarity-badge--${String(skin.rarity).toLowerCase()}`}>
                      {skin.rarity}
                    </span>
                    {skin.equipped ? (
                      <span className="badge badge--success">✓ Dipakai</span>
                    ) : skin.owned && skin.isTemporary && skin.expiresAt ? (
                      <span className="badge badge--warning">
                        Trial s/d {new Date(skin.expiresAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })}
                      </span>
                    ) : skin.owned ? (
                      <span className="badge badge--diamond">Dimiliki</span>
                    ) : null}
                  </div>

                  <div className="shop-skin-card__medallion">
                    <LudoSkinPreview skin={skin} size={62} teamColor="blue" />
                  </div>

                  <div className="shop-skin-card__body">
                    <h3 className="shop-skin-card__title">{skin.name}</h3>
                    <span className={`shop-skin-card__skill-pill is-${skill.tone}`}>
                      <span aria-hidden="true">{skill.icon}</span>
                      <span>{skill.hasSkill ? skill.label : 'Klasik'}</span>
                    </span>
                  </div>
                </button>

                <div className="shop-skin-card__foot">
                  <span className="shop-skin-card__price">
                    <Icon name="diamond" size={14} /> <strong>{skin.priceDiamonds}</strong>
                  </span>

                  {skin.owned ? (
                    skin.equipped ? (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        disabled={isBusy || skinEquipLocked}
                        title={skinEquipLocked ? 'Skin terkunci selama pertandingan berlangsung' : undefined}
                        onClick={() => handleEquipSkin(null)}
                      >
                        {isBusy ? '...' : skinEquipLocked ? 'Terkunci' : 'Lepas'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={isBusy || skinEquipLocked}
                        title={skinEquipLocked ? 'Skin terkunci selama pertandingan berlangsung' : undefined}
                        onClick={() => handleEquipSkin(skin.id)}
                      >
                        {isBusy ? '...' : skinEquipLocked ? 'Terkunci' : 'Pasang'}
                      </button>
                    )
                  ) : !currentUser ? (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => onOpenAuth?.()}
                    >
                      Login
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`btn btn--sm ${canAfford ? 'btn--primary' : 'btn--secondary'}`}
                      disabled={isBusy}
                      onClick={() => {
                        sound.playClick();
                        setConfirmSkin(skin);
                      }}
                    >
                      Beli
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Modal Detail & Pembelian Skin */}
      <Modal
        isOpen={!!confirmSkin}
        onClose={() => !skinActionId && setConfirmSkin(null)}
        size="sm"
        title={confirmSkin?.name || 'Detail Skin'}
        subtitle={confirmSkin ? `Skin Bidak JakLudo · ${confirmSkin.rarity}` : ''}
        footer={
          confirmSkin && (
            <>
              <button
                type="button"
                className="btn btn--secondary"
                disabled={!!skinActionId}
                onClick={() => setConfirmSkin(null)}
              >
                Tutup
              </button>
              {confirmSkin.owned ? (
                confirmSkin.equipped ? (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={skinActionId === confirmSkin.id || skinEquipLocked}
                    onClick={() => handleEquipSkin(null)}
                  >
                    {skinEquipLocked ? 'Terkunci Saat Main' : 'Lepas Skin'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={skinActionId === confirmSkin.id || skinEquipLocked}
                    onClick={() => handleEquipSkin(confirmSkin.id)}
                  >
                    {skinActionId === confirmSkin.id
                      ? 'Memasang...'
                      : skinEquipLocked
                      ? 'Terkunci Saat Main'
                      : 'Pasang ke JakLudo'}
                  </button>
                )
              ) : !currentUser ? (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    setConfirmSkin(null);
                    onOpenAuth?.();
                  }}
                >
                  Masuk untuk Beli
                </button>
              ) : diamonds >= Number(confirmSkin.priceDiamonds) ? (
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={skinActionId === confirmSkin.id}
                  onClick={() => executeBuySkin(confirmSkin)}
                >
                  {skinActionId === confirmSkin.id
                    ? 'Memproses...'
                    : `Beli (${confirmSkin.priceDiamonds} 💎)`}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    setConfirmSkin(null);
                    switchToTopup('diamonds');
                  }}
                >
                  Isi Diamonds
                </button>
              )}
            </>
          )
        }
      >
        {confirmSkin && (
          <div className="skin-confirm-box">
            <div className="skin-confirm-preview">
              <LudoSkinPreview skin={confirmSkin} size={58} teamColor="red" />
              <LudoSkinPreview skin={confirmSkin} size={58} teamColor="blue" />
              <LudoSkinPreview skin={confirmSkin} size={58} teamColor="green" />
              <LudoSkinPreview skin={confirmSkin} size={58} teamColor="yellow" />
            </div>
            <div className="skin-confirm-details">
              <p className="muted shop-skin-modal-desc">{confirmSkin.description}</p>
              {(() => {
                const skill = getSkinAbilityInfo(confirmSkin);
                return (
                  <div className={`mp-skin-skill-box mp-skin-skill-box--${skill.tone}`}>
                    <div className="mp-skin-skill-box__head">
                      <span aria-hidden="true">{skill.icon}</span>
                      <span>{skill.hasSkill ? `Skill: ${skill.label}` : skill.label}</span>
                    </div>
                    <p className="mp-skin-skill-box__detail">{skill.detail}</p>
                  </div>
                );
              })()}
              {!confirmSkin.owned && (
                <div className="skin-confirm-math">
                  <div><span>Harga Skin</span><strong>{confirmSkin.priceDiamonds} 💎</strong></div>
                  <div><span>Saldo Kamu</span><strong>{diamonds} 💎</strong></div>
                  <div>
                    <span>{diamonds >= confirmSkin.priceDiamonds ? 'Sisa Saldo' : 'Kurang'}</span>
                    <strong>
                      {diamonds >= confirmSkin.priceDiamonds
                        ? `${diamonds - confirmSkin.priceDiamonds} 💎`
                        : `${confirmSkin.priceDiamonds - diamonds} 💎`}
                    </strong>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
