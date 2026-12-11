import { useEffect, useState } from 'react';
import Modal from '../../../shared/components/Modal';
import Icon from '../../../shared/components/Icon';
import { sound } from '../../../shared/audio/sound';
import { formatIdr, methodCategoryLabel } from '../utils';
import DuitkuPaymentPanel from './DuitkuPaymentPanel';

export default function UnifiedTopupSection({
  mode,
  packages,
  selectedPkg,
  onSelectPkg,
  methods,
  selectedMethodCode,
  onSelectMethod,
  selectedMethodObj,
  activePayment,
  verifyingPayment,
  checkingOrderId,
  copiedField,
  onCopy,
  onCheckStatus,
  onCancelOrder,
  onBackPayment,
  onOpenSnap,
  currentUser,
  onOpenAuth,
  submitting,
  onSubmitTopup
}) {
  const isCoins = mode === 'coins';
  const [checkoutPkg, setCheckoutPkg] = useState(null);
  const [activeMethod, setActiveMethod] = useState(selectedMethodCode || 'snap');
  const [methodCategoryFilter, setMethodCategoryFilter] = useState('all');
  const [localSubmitting, setLocalSubmitting] = useState(false);

  useEffect(() => {
    const list = methods || [];
    if (list.length === 0) return;
    if (selectedMethodCode && list.some(m => m.code === selectedMethodCode)) {
      setActiveMethod(selectedMethodCode);
    } else if (!list.some(m => m.code === activeMethod)) {
      setActiveMethod(list[0].code);
    }
  }, [selectedMethodCode, methods, activeMethod]);

  const handleOpenCheckout = pkg => {
    if (!currentUser) {
      onOpenAuth?.();
      return;
    }
    sound.playClick();
    onSelectPkg?.(pkg.id);
    setCheckoutPkg(pkg);
  };

  const handleConfirmCheckout = async () => {
    if (!checkoutPkg || localSubmitting) return;
    setLocalSubmitting(true);
    try {
      onSelectMethod?.(activeMethod);
      const ok = await onSubmitTopup(checkoutPkg, activeMethod);
      if (ok) {
        setCheckoutPkg(null);
      }
    } catch {} finally {
      setLocalSubmitting(false);
    }
  };

  const availableCategories = [
    { id: 'all', label: 'Semua' },
    ...(['qris', 'va', 'ewallet']
      .filter(catId => (methods || []).some(m => m.category === catId))
      .map(catId => ({
        id: catId,
        label: catId === 'qris' ? 'QRIS' : catId === 'va' ? 'Virtual Account' : 'E-Wallet'
      })))
  ];

  const activeMethodObj = (methods || []).find(m => m.code === activeMethod) || selectedMethodObj || null;
  const checkoutPriceLabel = checkoutPkg
    ? isCoins
      ? checkoutPkg.formattedPrice || formatIdr(checkoutPkg.price)
      : formatIdr(checkoutPkg.priceIdr)
    : '';

  return (
    <div className="shop-topup-body">
      {activePayment?.mode === mode ? (
        <DuitkuPaymentPanel
          payment={activePayment}
          verifying={verifyingPayment && checkingOrderId === activePayment.orderId}
          cancelling={checkingOrderId === activePayment.orderId && !verifyingPayment}
          copiedField={copiedField}
          onCopy={onCopy}
          onCheckStatus={() => onCheckStatus(activePayment.orderId, false)}
          onCancelOrder={() => onCancelOrder(activePayment.orderId)}
          onBack={onBackPayment}
          onOpenSnap={onOpenSnap}
        />
      ) : packages.length === 0 ? (
        <div className="card shop-empty">
          <p className="muted">Paket top-up belum tersedia saat ini.</p>
        </div>
      ) : (
        <div className="shop-pkg-grid" role="list" aria-label={isCoins ? 'Pilihan paket Coins' : 'Pilihan paket Diamonds'}>
          {packages.map(pkg => {
            const totalD = Number(pkg.diamonds || 0) + Number(pkg.bonusDiamonds || 0);
            const isBusy = (submitting && selectedPkg?.id === pkg.id) || (localSubmitting && checkoutPkg?.id === pkg.id);
            return (
              <div key={pkg.id} className="shop-pkg-card card" role="listitem">
                <div className="shop-pkg-card__top">
                  <span
                    className={`shop-pkg-card__icon ${isCoins ? 'is-coins' : 'is-diamonds'}`}
                    aria-hidden="true"
                  >
                    <Icon name={isCoins ? (pkg.icon === 'crown' ? 'crown' : 'coin') : 'diamond'} size={20} />
                  </span>
                  {pkg.badge && <span className="badge badge--popular">{pkg.badge}</span>}
                </div>

                <div className="shop-pkg-card__info">
                  <strong className="shop-pkg-card__qty">
                    {isCoins ? pkg.name : `${totalD} Diamonds`}
                  </strong>
                  <span className="muted shop-pkg-card__sub">
                    {isCoins
                      ? pkg.description
                      : pkg.bonusDiamonds > 0
                      ? `${pkg.diamonds} + ${pkg.bonusDiamonds} Bonus`
                      : pkg.name}
                  </span>
                </div>

                <div className="shop-pkg-card__foot">
                  <strong className="shop-pkg-card__price">
                    {isCoins ? (pkg.formattedPrice || formatIdr(pkg.price)) : formatIdr(pkg.priceIdr)}
                  </strong>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm btn--block"
                    disabled={isBusy}
                    onClick={() => handleOpenCheckout(pkg)}
                  >
                    {isBusy ? 'Memproses...' : !currentUser ? 'Login' : 'Pilih Paket'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {checkoutPkg && (
        <Modal
          isOpen={Boolean(checkoutPkg)}
          open={Boolean(checkoutPkg)}
          onClose={() => !localSubmitting && setCheckoutPkg(null)}
          title="Pilih Metode Pembayaran"
          subtitle="Pembayaran diproses aman dan otomatis masuk ke akunmu."
          size="md"
          footer={
            <>
              <button
                type="button"
                className="btn btn--secondary"
                disabled={localSubmitting}
                onClick={() => setCheckoutPkg(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn btn--primary"
                disabled={localSubmitting}
                onClick={handleConfirmCheckout}
              >
                {localSubmitting ? 'Memproses...' : `Bayar ${checkoutPriceLabel}`}
              </button>
            </>
          }
        >
          <div className="shop-checkout-modal">
            <div className="shop-checkout-summary">
              <div>
                <strong>{checkoutPkg.name}</strong>
                <div className="muted shop-checkout-summary__desc">
                  {isCoins
                    ? checkoutPkg.description
                    : `${checkoutPkg.diamonds} Diamonds${checkoutPkg.bonusDiamonds > 0 ? ` (+${checkoutPkg.bonusDiamonds} Bonus)` : ''}`}
                </div>
              </div>
              <strong className="shop-checkout-summary__price">{checkoutPriceLabel}</strong>
            </div>

            {(methods || []).length > 2 && (
              <div className="shop-filter-row" role="group" aria-label="Filter metode pembayaran">
                {availableCategories.map(cat => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`shop-chip ${methodCategoryFilter === cat.id ? 'is-active' : ''}`}
                    onClick={() => setMethodCategoryFilter(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            )}

            <div className="shop-method-grid" role="radiogroup" aria-label="Metode Pembayaran">
              {((methods || []).length <= 2
                ? methods || []
                : (methods || []).filter(m => methodCategoryFilter === 'all' || m.category === methodCategoryFilter)
              ).map(method => {
                const isSelected = activeMethod === method.code;
                return (
                  <button
                    key={method.code}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`shop-method-tile ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {
                      sound.playClick();
                      setActiveMethod(method.code);
                    }}
                  >
                    <div className="shop-method-tile__top">
                      <span className="mp-method-tag">{methodCategoryLabel(method.category)}</span>
                      {method.badge && (
                        <span className={`badge ${method.badge === 'Instan' ? 'badge--success' : 'badge--popular'}`}>
                          {method.badge}
                        </span>
                      )}
                    </div>
                    <strong className="shop-method-tile__label">{method.label}</strong>
                  </button>
                );
              })}
            </div>

            <p className="muted shop-checkout-note">
              Metode dipilih: <strong>{activeMethodObj?.label || activeMethod}</strong>
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
