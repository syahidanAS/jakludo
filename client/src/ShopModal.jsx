import React, { useCallback, useEffect, useRef, useState } from 'react';
import Modal from './components/Modal';
import Icon from './components/Icon';
import { LudoSkinPreview, LUDO_SKIN_META, resolveSkinKey, getSkinAbilityInfo } from './components/game/LudoSkinPawn';
import { useItemCatalogState } from './items';
import { sound } from './sound';
import { storage } from './storage';

// Nama parameter skill skin di form admin
const SKIN_SKILL_PARAM_LABELS = { charges: 'Kesempatan awal', max: 'Maksimal' };

function formatIdr(value) {
  return `Rp ${Number(value || 0).toLocaleString('id-ID')}`;
}

function formatDateTime(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso;
  }
}

function txTypeLabel(type) {
  switch (type) {
    case 'TOPUP':
      return { label: 'Top-Up Diamonds', tone: 'success' };
    case 'CONVERSION':
      return { label: 'Konversi Coins ↔ Diamonds', tone: 'info' };
    case 'SKIN_PURCHASE':
      return { label: 'Beli Skin Ludo', tone: 'warning' };
    case 'REFUND':
      return { label: 'Refund', tone: 'brand' };
    case 'ADMIN_ADJUSTMENT':
      return { label: 'Penyesuaian Admin', tone: 'neutral' };
    case 'WEEKLY_REWARD':
      return { label: 'Weekly Rewards', tone: 'brand' };
    case 'ECHO_PURCHASE':
      return { label: 'Belanja ECHO', tone: 'warning' };
    case 'ECHO_REWARD':
      return { label: 'Hadiah ECHO', tone: 'brand' };
    default:
      return { label: type || '-', tone: 'neutral' };
  }
}

function orderStatusMeta(status) {
  switch (status) {
    case 'PAID':
      return { label: 'Lunas', tone: 'success' };
    case 'PENDING':
      return { label: 'Menunggu Bayar', tone: 'warning' };
    case 'FAILED':
      return { label: 'Gagal', tone: 'error' };
    case 'CANCELLED':
      return { label: 'Dibatalkan', tone: 'error' };
    case 'EXPIRED':
      return { label: 'Kedaluwarsa', tone: 'error' };
    default:
      return { label: status || '-', tone: 'neutral' };
  }
}

function methodCategoryLabel(category) {
  if (category === 'snap') return 'Snap';
  if (category === 'qris') return 'QRIS';
  if (category === 'ewallet') return 'E-Wallet';
  return 'VA Bank';
}

function activeRoomGameLabel(key) {
  if (key === 'ludo') return 'JakLudo';
  if (key === 'quiz') return 'Monster Quiz Battle';
  if (key === 'chess') return 'Chess Master';
  if (key === 'snakes') return 'Ular Tangga';
  return '';
}

function resolveInitialTab(initialTab, initialGame, activeRoomGame = null, inActiveLudoMatch = false) {
  const allowSkins = !activeRoomGame || activeRoomGame === 'ludo';
  if (initialTab === 'diamonds') return { tab: 'topup', mode: 'diamonds' };
  if (initialTab === 'coins') return { tab: 'topup', mode: 'coins' };
  if (['skins', 'items', 'topup', 'wallet', 'admin'].includes(initialTab)) {
    if (initialTab === 'skins' && !allowSkins) {
      return { tab: 'items', mode: 'diamonds' };
    }
    return { tab: initialTab, mode: 'diamonds' };
  }
  if (inActiveLudoMatch) {
    return { tab: 'items', mode: 'diamonds' };
  }
  if (activeRoomGame && activeRoomGame !== 'ludo') {
    return { tab: 'items', mode: 'diamonds' };
  }
  return {
    tab: initialGame === 'quiz' || initialGame === 'chess' ? 'items' : 'skins',
    mode: 'diamonds'
  };
}

const DEFAULT_MIDTRANS_METHODS = [
  {
    code: 'snap',
    label: 'Midtrans Snap (QRIS, GoPay & VA)',
    category: 'snap',
    bank: 'Midtrans',
    badge: 'Instan',
    description: 'Bayar instan via GoPay Dynamic QRIS, GoPay, atau Virtual Account aktif melalui pop-up resmi Midtrans Snap.'
  },
  {
    code: 'qris',
    label: 'GoPay Dynamic QRIS',
    category: 'qris',
    bank: 'QRIS',
    badge: 'Instan',
    description: 'Scan QRIS dinamis atau bayar via aplikasi GoPay melalui Midtrans Snap.'
  },
  {
    code: 'bank_transfer',
    label: 'Virtual Account Bank',
    category: 'va',
    bank: 'VA Bank',
    badge: 'Populer',
    description: 'Transfer Virtual Account (BNI, BRI, Mandiri, Permata, CIMB, BCA) via Midtrans Snap.'
  }
];

function openMidtransSnap({
  snapToken,
  clientKey,
  snapJsUrl,
  paymentUrl,
  isSimulation = false,
  onSuccess,
  onPending,
  onError,
  onClose
}) {
  if (!snapToken || isSimulation || !clientKey || !snapJsUrl) {
    if (paymentUrl && !isSimulation) {
      window.open(paymentUrl, '_blank', 'noopener,noreferrer');
      return true;
    }
    return false;
  }

  const callbacks = {
    onSuccess: result => onSuccess?.(result),
    onPending: result => onPending?.(result),
    onError: result => onError?.(result),
    onClose: () => onClose?.()
  };

  const invokeSnapPay = () => {
    if (typeof window.snap?.pay !== 'function') return false;
    try {
      window.snap.pay(snapToken, callbacks);
      return true;
    } catch (e) {
      console.warn('[MIDTRANS SNAP] snap.pay failed:', e);
      if (paymentUrl) {
        window.open(paymentUrl, '_blank', 'noopener,noreferrer');
        return true;
      }
      return false;
    }
  };

  const existingScript = document.querySelector('script[data-playgo-midtrans-snap="true"]');
  if (
    existingScript &&
    existingScript.getAttribute('src') === snapJsUrl &&
    existingScript.getAttribute('data-client-key') === clientKey &&
    typeof window.snap?.pay === 'function'
  ) {
    return invokeSnapPay();
  }

  if (existingScript) {
    existingScript.remove();
  }

  const script = document.createElement('script');
  script.src = snapJsUrl;
  script.async = true;
  script.setAttribute('data-client-key', clientKey);
  script.setAttribute('data-playgo-midtrans-snap', 'true');
  script.onload = () => {
    invokeSnapPay();
  };
  script.onerror = () => {
    console.warn('[MIDTRANS SNAP] Gagal memuat snap.js, fallback ke redirect URL.');
    if (paymentUrl) {
      window.open(paymentUrl, '_blank', 'noopener,noreferrer');
    } else {
      onError?.(new Error('Gagal memuat skrip Midtrans Snap.'));
    }
  };
  document.head.appendChild(script);
  return true;
}

function openDokuCheckout(paymentUrl) {
  if (!paymentUrl) return false;
  if (typeof window.loadJokulCheckout === 'function') {
    try {
      window.loadJokulCheckout(paymentUrl);
      return true;
    } catch (e) {
      console.warn('[DOKU] loadJokulCheckout failed:', e);
    }
  }

  const isProd = !paymentUrl.includes('sandbox.doku.com');
  const scriptUrl = isProd
    ? 'https://jokul.doku.com/jokul-checkout-js/v1/jokul-checkout-1.0.0.js'
    : 'https://sandbox.doku.com/jokul-checkout-js/v1/jokul-checkout-1.0.0.js';

  if (!document.querySelector(`script[src="${scriptUrl}"]`)) {
    const script = document.createElement('script');
    script.src = scriptUrl;
    script.async = true;
    script.onload = () => {
      if (typeof window.loadJokulCheckout === 'function') {
        try {
          window.loadJokulCheckout(paymentUrl);
        } catch {}
      }
    };
    document.head.appendChild(script);
  }
  return false;
}

function DuitkuPaymentPanel({
  payment,
  verifying,
  cancelling,
  copiedField,
  onCopy,
  onCheckStatus,
  onCancelOrder,
  onBack,
  onOpenSnap
}) {
  if (!payment) return null;
  const qrSrc =
    payment.qrCodeUrl ||
    (payment.qrString
      ? `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(payment.qrString)}`
      : null);

  return (
    <div className="shop-pay-panel">
      <div className="shop-pay-summary">
        <div className="shop-pay-summary__meta">
          <span className="badge badge--warning">Menunggu Pembayaran</span>
          <h4>{payment.title}</h4>
          <p className="muted shop-pay-summary__sub">
            {payment.paymentMethodName || payment.paymentMethod || 'Pembayaran Online'} ·{' '}
            <code className="code-text">{payment.orderId}</code>
          </p>
        </div>
        <div className="shop-pay-summary__amount">
          <span className="muted">Total Tagihan</span>
          <strong className="shop-pay-amount">{formatIdr(payment.amountIdr)}</strong>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => onCopy(String(payment.amountIdr), 'amount')}
          >
            {copiedField === 'amount' ? '✓ Nominal Disalin' : 'Salin Nominal'}
          </button>
        </div>
      </div>

      <div className="shop-pay-body">
        {payment.deeplinkUrl && (
          <div className="shop-pay-block">
            <h4>Buka Aplikasi {payment.bank || payment.paymentMethodName || 'E-Wallet'}</h4>
            <p className="muted shop-pay-hint">
              Ketuk tombol di bawah untuk menyelesaikan pembayaran lewat aplikasi{' '}
              <strong>{payment.bank || 'E-Wallet'}</strong>.
            </p>
            <a
              href={payment.deeplinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn--primary"
            >
              Buka Aplikasi {payment.bank || 'E-Wallet'} ↗
            </a>
          </div>
        )}

        {qrSrc && (
          <div className="shop-pay-block">
            <h4>
              {payment.paymentMethodName || 'Scan GoPay Dynamic QRIS'}
            </h4>
            <div className="topup-qr-container">
              <img src={qrSrc} alt="Kode GoPay Dynamic QRIS PlayGo" className="topup-qr-image" />
              <div className="shop-qr-caption">
                PlayGo Indonesia · GoPay Dynamic QRIS
              </div>
            </div>
            <p className="muted shop-pay-hint">
              Buka aplikasi GoPay atau e-wallet/mobile banking yang mendukung QRIS, lalu scan kode QR dinamis di atas.
            </p>
            {payment.qrString && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onCopy(payment.qrString, 'qr')}
              >
                {copiedField === 'qr' ? '✓ Kode QRIS Disalin' : 'Salin Kode QRIS'}
              </button>
            )}
          </div>
        )}

        {payment.vaNumber && (
          <div className="shop-pay-block">
            <h4>Transfer ke {payment.bank || payment.paymentMethodName || 'Virtual Account'}</h4>
            <div className="topup-va-display">
              <span className="muted">Nomor Virtual Account</span>
              <span className="topup-va-number">{payment.vaNumber}</span>
              <button
                type="button"
                className="btn btn--secondary topup-copy-btn"
                onClick={() => onCopy(payment.vaNumber, 'va')}
              >
                {copiedField === 'va' ? '✓ Nomor VA Disalin' : 'Salin Nomor VA'}
              </button>
            </div>
            <p className="muted shop-pay-hint">
              Transfer tepat sebesar <strong>{formatIdr(payment.amountIdr)}</strong>. Saldo otomatis bertambah begitu
              pembayaran terkonfirmasi.
            </p>
          </div>
        )}

        {payment.gateway === 'midtrans' && (payment.snapToken || payment.paymentUrl) && (
          <div className="shop-pay-block">
            <h4>Pembayaran Resmi Midtrans Snap</h4>
            <p className="muted shop-pay-hint">
              Selesaikan pembayaran melalui jendela pop-up Midtrans Snap (mendukung GoPay Dynamic QRIS, GoPay, dan Virtual Account).
            </p>
            <div className="shop-pay-actions">
              {payment.snapToken && !payment.isSimulation && onOpenSnap && (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={onOpenSnap}
                >
                  Buka Pop-up Midtrans Snap
                </button>
              )}
              {payment.paymentUrl && (
                <a
                  href={payment.paymentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={payment.snapToken && !payment.isSimulation && onOpenSnap ? 'btn btn--secondary' : 'btn btn--primary'}
                >
                  Buka Halaman Midtrans ↗
                </a>
              )}
            </div>
          </div>
        )}

        {payment.gateway === 'doku' && payment.paymentUrl && (
          <div className="shop-pay-block">
            <h4>Pembayaran Resmi DOKU</h4>
            <p className="muted shop-pay-hint">Klik tombol di bawah jika jendela checkout belum terbuka.</p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => openDokuCheckout(payment.paymentUrl)}
            >
              Buka Jendela Pembayaran DOKU ↗
            </button>
          </div>
        )}

        <div className="topup-live-indicator">
          <span className="topup-live-dot" />
          <span>Status pembayaran dipantau otomatis...</span>
        </div>

        <div className="shop-pay-actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={verifying}
            onClick={onCheckStatus}
          >
            {verifying ? 'Memeriksa...' : 'Cek Status'}
          </button>
          {onCancelOrder && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={cancelling || verifying}
              onClick={onCancelOrder}
            >
              {cancelling ? 'Membatalkan...' : 'Batalkan'}
            </button>
          )}
          <button type="button" className="btn btn--secondary" onClick={onBack}>
            ← Paket Lain
          </button>
        </div>
      </div>
    </div>
  );
}

function LegacyShopItemCard({ item, points, ownedCount, currentUser, buyingId, onBuy }) {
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

function UnifiedTopupSection({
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

function PendingOrdersBanner({ orders, checkingOrderId, onOpenInstruction, onVerifyOrder, onCancelOrder }) {
  const pending = (orders || []).filter(o => o.displayStatus === 'PENDING');
  if (pending.length === 0) return null;

  return (
    <section className="card shop-pending-box" aria-label="Pesanan menunggu pembayaran">
      <div className="shop-pending-box__head">
        <strong>Menunggu Pembayaran ({pending.length})</strong>
        <span className="muted">Selesaikan tagihan yang masih aktif</span>
      </div>
      <ul className="shop-history-list">
        {pending.slice(0, 3).map(ord => {
          const busy = checkingOrderId === ord.displayId;
          return (
            <li key={ord.displayId} className="shop-history-item">
              <div className="shop-history-item__main">
                <div className="shop-history-item__top">
                  <strong>{ord.displayPackage}</strong>
                  <span className="badge badge--warning">Menunggu Bayar</span>
                </div>
                <p className="muted shop-history-item__meta">
                  {ord.paymentMethodName || ord.paymentMethod || 'Pembayaran'} · {formatIdr(ord.displayAmount)} ·{' '}
                  <code className="code-text">{ord.displayId}</code>
                </p>
              </div>
              <div className="shop-history-item__actions">
                {(ord.vaNumber || ord.qrCodeUrl || ord.qrString || ord.paymentUrl || ord.snapToken || ord.rawCreateResponse?.snapToken) && (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => onOpenInstruction(ord, ord.kind)}
                  >
                    Bayar
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={busy}
                  onClick={() => onVerifyOrder(ord)}
                >
                  {busy ? '...' : 'Cek'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busy}
                  onClick={() => onCancelOrder(ord)}
                >
                  Batal
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function ShopModal({
  isOpen = true,
  onClose,
  currentUser,
  onUpdateUser,
  authToken,
  initialGame = 'all',
  initialTab = null,
  initialSkinId = null,
  activeRoomGame = null,
  inActiveLudoMatch = false,
  onOpenAuth
}) {
  const catalog = useItemCatalogState();
  const token = authToken || storage.get('token') || '';
  const isAdmin = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin');
  const showSkinsTab = !activeRoomGame || activeRoomGame === 'ludo';

  const initResolved = resolveInitialTab(initialTab, initialGame, activeRoomGame, inActiveLudoMatch);
  const [activeTab, setActiveTab] = useState(initResolved.tab);
  const [topupMode, setTopupMode] = useState(initResolved.mode);
  const [historySubTab, setHistorySubTab] = useState('orders');
  const [feedback, setFeedback] = useState(null);
  const [serverSkinEquipLocked, setServerSkinEquipLocked] = useState(false);

  // Dual currency economy state
  const [wallet, setWallet] = useState(null);
  const [economySettings, setEconomySettings] = useState({
    coinsPerDiamond: 100,
    minConvertDiamonds: 10,
    maxConvertDiamonds: 50,
    conversionEnabled: true
  });
  const [diamondPackages, setDiamondPackages] = useState([]);
  const [paymentOrders, setPaymentOrders] = useState([]);
  const [skins, setSkins] = useState([]);
  const [equippedSkinId, setEquippedSkinId] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [txTypeFilter, setTxTypeFilter] = useState('');

  // Skin Filters & Detail Modal
  const [skinFilter, setSkinFilter] = useState('all');
  const [skinQuery, setSkinQuery] = useState('');
  const [inspectedSkinId, setInspectedSkinId] = useState(initialSkinId || null);

  useEffect(() => {
    if (initialTab) {
      const next = resolveInitialTab(initialTab, initialGame, activeRoomGame, inActiveLudoMatch);
      setActiveTab(next.tab);
      if (initialTab === 'diamonds' || initialTab === 'coins') {
        setTopupMode(next.mode);
      }
    } else if (!showSkinsTab && activeTab === 'skins') {
      setActiveTab('items');
    } else if (inActiveLudoMatch && isOpen && !initialTab && !initialSkinId) {
      setActiveTab(prev => (prev === 'skins' ? 'items' : prev));
    }
    if (initialSkinId) setInspectedSkinId(initialSkinId);
  }, [initialTab, initialGame, initialSkinId, activeRoomGame, inActiveLudoMatch, showSkinsTab, isOpen, activeTab]);

  // Payment Gateway Top-Up State
  const [duitkuMethods, setDuitkuMethods] = useState(DEFAULT_MIDTRANS_METHODS);
  const [paymentMethod, setPaymentMethod] = useState('snap');
  const [midtransSnapConfig, setMidtransSnapConfig] = useState({ clientKey: '', snapJsUrl: '', isProduction: false });
  const [selectedPkgId, setSelectedPkgId] = useState('');
  const [selectedCoinPkgId, setSelectedCoinPkgId] = useState('');
  const [creatingOrderPkgId, setCreatingOrderPkgId] = useState('');
  const [checkingOrderId, setCheckingOrderId] = useState('');
  const [activePayment, setActivePayment] = useState(null);
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [copiedField, setCopiedField] = useState('');
  const [confirmSkin, setConfirmSkin] = useState(null);
  const [skinActionId, setSkinActionId] = useState('');

  // Coins Shop & Coins Top-Up
  const [legacyCategory, setLegacyCategory] = useState(
    initialGame === 'quiz' || initialGame === 'chess' ? initialGame : 'all'
  );
  const [legacyPackages, setLegacyPackages] = useState([]);
  const [coinPaymentOrders, setCoinPaymentOrders] = useState([]);
  const [buyingLegacyId, setBuyingLegacyId] = useState('');
  const [topupLegacyId, setTopupLegacyId] = useState('');

  // Admin state
  const [adminOverview, setAdminOverview] = useState(null);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminSubTab, setAdminSubTab] = useState('config');
  const [adminSettingsForm, setAdminSettingsForm] = useState({
    coinsPerDiamond: 100,
    minConvertDiamonds: 10,
    maxConvertDiamonds: 50,
    conversionEnabled: true
  });
  const [adminPkgForm, setAdminPkgForm] = useState({
    id: '',
    name: '',
    diamonds: 10,
    bonusDiamonds: 0,
    priceIdr: 5000,
    badge: '',
    sortOrder: 5,
    isActive: true
  });
  const [adminSkinForm, setAdminSkinForm] = useState({
    id: '',
    name: '',
    description: '',
    priceDiamonds: 25,
    rarity: 'Rare',
    assetKey: 'classic_gold',
    accentColor: '#38bdf8',
    sortOrder: 8,
    isActive: true,
    skills: []
  });
  const [adminAdjustForm, setAdminAdjustForm] = useState({
    userId: '',
    amount: 10,
    txType: 'ADMIN_ADJUSTMENT',
    reason: ''
  });

  const authHeaders = useCallback(() => {
    const h = { 'Content-Type': 'application/json' };
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }, [token]);

  const loadEconomyData = useCallback(async () => {
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const [pkgRes, skinRes] = await Promise.all([
        fetch('/api/economy/packages', { headers }),
        fetch('/api/economy/skins', { headers })
      ]);
      const pkgData = await pkgRes.json().catch(() => ({}));
      const skinData = await skinRes.json().catch(() => ({}));

      if (pkgRes.ok && pkgData.success) {
        const pkgs = pkgData.packages || [];
        setDiamondPackages(pkgs);
        setSelectedPkgId(prev => {
          if (prev && pkgs.some(p => p.id === prev)) return prev;
          return pkgs.find(p => p.id === 'pkg_popular')?.id || pkgs[0]?.id || '';
        });
        if (Array.isArray(pkgData.paymentMethods) && pkgData.paymentMethods.length > 0) {
          setDuitkuMethods(pkgData.paymentMethods);
        }
        if (pkgData.snapConfig) {
          setMidtransSnapConfig({
            clientKey: pkgData.snapConfig.clientKey || '',
            snapJsUrl: pkgData.snapConfig.snapJsUrl || '',
            isProduction: Boolean(pkgData.snapConfig.isProduction)
          });
        }
        if (pkgData.settings) {
          setEconomySettings(pkgData.settings);
        }
        if (pkgData.wallet) setWallet(pkgData.wallet);
      }
      if (skinRes.ok && skinData.success) {
        setSkins(skinData.skins || []);
        setEquippedSkinId(skinData.equippedSkinId || null);
        setServerSkinEquipLocked(Boolean(skinData.skinEquipLocked));
      }

      if (token) {
        const [wRes, txRes, ordRes, coinOrdRes] = await Promise.all([
          fetch('/api/economy/wallet', { headers }),
          fetch(`/api/economy/transactions${txTypeFilter ? `?txType=${encodeURIComponent(txTypeFilter)}` : ''}`, { headers }),
          fetch('/api/economy/topup/history', { headers }),
          fetch('/api/topup/history', { headers })
        ]);
        const wData = await wRes.json().catch(() => ({}));
        const txData = await txRes.json().catch(() => ({}));
        const ordData = await ordRes.json().catch(() => ({}));
        const coinOrdData = await coinOrdRes.json().catch(() => ({}));
        if (wRes.ok && wData.success) {
          setWallet(wData.wallet);
          if (wData.user) onUpdateUser?.(wData.user);
        }
        if (txRes.ok && txData.success) {
          setTransactions(txData.transactions || []);
        }
        if (ordRes.ok && ordData.success) {
          setPaymentOrders(ordData.orders || []);
        }
        if (coinOrdRes.ok && coinOrdData.success) {
          setCoinPaymentOrders(coinOrdData.orders || []);
        }
      }
    } catch {
      // Abaikan gangguan jaringan sementara
    }
  }, [token, txTypeFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadLegacyTopup = useCallback(async () => {
    try {
      const res = await fetch('/api/topup/config');
      const data = await res.json().catch(() => ({}));
      if (data?.success) {
        const cPkgs = data.packages || [];
        setLegacyPackages(cPkgs);
        setSelectedCoinPkgId(prev => {
          if (prev && cPkgs.some(p => p.id === prev)) return prev;
          return cPkgs.find(p => p.id === 'diamond_120')?.id || cPkgs[0]?.id || '';
        });
        if (Array.isArray(data.paymentMethods) && data.paymentMethods.length > 0) {
          setDuitkuMethods(data.paymentMethods);
        }
        if (data.clientKey || data.snapJsUrl) {
          setMidtransSnapConfig({
            clientKey: data.clientKey || '',
            snapJsUrl: data.snapJsUrl || '',
            isProduction: Boolean(data.isProduction)
          });
        }
      }
    } catch {}
  }, []);

  const loadLivePaymentMethods = useCallback(async amountIdr => {
    try {
      const amount = Math.max(1000, Number(amountIdr) || 10000);
      const res = await fetch(`/api/economy/payment-methods?amount=${encodeURIComponent(amount)}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && Array.isArray(data.methods) && data.methods.length > 0) {
        setDuitkuMethods(data.methods);
        setPaymentMethod(prev => (data.methods.some(m => m.code === prev) ? prev : data.methods[0].code));
      }
    } catch {}
  }, []);

  const loadAdminOverview = useCallback(async () => {
    if (!token || !isAdmin) return;
    setAdminLoading(true);
    try {
      const res = await fetch('/api/admin/economy/overview?limit=80', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setAdminOverview(data);
        if (data.settings) setAdminSettingsForm(data.settings);
      }
    } catch {} finally {
      setAdminLoading(false);
    }
  }, [token, isAdmin]);

  useEffect(() => {
    if (!isOpen) return;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    loadEconomyData();
    loadLegacyTopup();
    if (isAdmin && activeTab === 'admin') {
      loadAdminOverview();
    }
  }, [isOpen, loadEconomyData, loadLegacyTopup, isAdmin, activeTab, loadAdminOverview]);

  const selectedPkg =
    diamondPackages.find(p => p.id === selectedPkgId) ||
    diamondPackages[0] ||
    null;

  const selectedCoinPkg =
    legacyPackages.find(p => p.id === selectedCoinPkgId) ||
    legacyPackages[0] ||
    null;

  const activeTopupAmountIdr =
    topupMode === 'coins' ? selectedCoinPkg?.price : selectedPkg?.priceIdr;

  useEffect(() => {
    if (!isOpen || activeTab !== 'topup') return;
    if (activeTopupAmountIdr) {
      loadLivePaymentMethods(activeTopupAmountIdr);
    }
  }, [isOpen, activeTab, topupMode, activeTopupAmountIdr, loadLivePaymentMethods]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = e => {
      if (e.key === 'Escape' && !confirmSkin) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, confirmSkin, onClose]);

  const verifyDiamondOrder = useCallback(async (orderId, silentIfPending = false) => {
    if (!orderId) return;
    setCheckingOrderId(orderId);
    setVerifyingPayment(true);
    try {
      const res = await fetch(`/api/economy/topup/status/${encodeURIComponent(orderId)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.wallet) setWallet(data.wallet);
        if (data.order?.status === 'PAID') {
          sound.playShopPurchase();
          setActivePayment(prev => (prev?.orderId === orderId ? null : prev));
          setFeedback({
            type: 'success',
            message: `Pembayaran ${orderId} LUNAS! +${data.order.totalDiamonds} Diamonds ditambahkan.`
          });
          await loadEconomyData();
        } else if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(data.order?.status)) {
          setActivePayment(prev => (prev?.orderId === orderId ? null : prev));
          setFeedback({
            type: 'error',
            message: `Pesanan ${orderId} berstatus ${data.order.status}.`
          });
          await loadEconomyData();
        } else if (!silentIfPending) {
          setFeedback({
            type: 'info',
            message: `Order ${orderId} masih menunggu pembayaran (${data.order?.status || 'PENDING'}).`
          });
          await loadEconomyData();
        }
      }
    } catch {} finally {
      setCheckingOrderId('');
      setVerifyingPayment(false);
    }
  }, [token, loadEconomyData]);

  const verifyLegacyCoinsOrder = useCallback(async (orderId, silentIfPending = false) => {
    if (!orderId) return;
    setCheckingOrderId(orderId);
    setVerifyingPayment(true);
    try {
      const res = await fetch('/api/topup/verify', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ orderId })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.status === 'success') {
        sound.playShopPurchase();
        if (data.user) onUpdateUser?.(data.user);
        setActivePayment(prev => (prev?.orderId === orderId ? null : prev));
        setFeedback({
          type: 'success',
          message: `Pembayaran ${orderId} LUNAS! +${data.coins || data.diamonds} Coins ditambahkan.`
        });
        await loadEconomyData();
      } else if (!silentIfPending) {
        setFeedback({
          type: 'info',
          message: data.message || `Pesanan ${orderId} masih menunggu pembayaran.`
        });
      }
    } catch {} finally {
      setCheckingOrderId('');
      setVerifyingPayment(false);
    }
  }, [authHeaders, loadEconomyData, onUpdateUser]);

  // Realtime auto-polling ke backend saat layar instruksi pembayaran aktif
  const activePaymentRef = useRef(activePayment);
  activePaymentRef.current = activePayment;
  useEffect(() => {
    if (!isOpen || !activePayment?.orderId) return undefined;
    const orderId = activePayment.orderId;
    const mode = activePayment.mode;
    const timer = setInterval(() => {
      const cur = activePaymentRef.current;
      if (!cur || cur.orderId !== orderId) return;
      if (mode === 'diamonds') {
        verifyDiamondOrder(orderId, true);
      } else {
        verifyLegacyCoinsOrder(orderId, true);
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [isOpen, activePayment?.orderId, activePayment?.mode, verifyDiamondOrder, verifyLegacyCoinsOrder]);

  if (!isOpen) return null;

  const points = Number(wallet?.coins ?? currentUser?.points ?? 0);
  const diamonds = Number(wallet?.diamonds ?? currentUser?.diamonds ?? 0);
  const ownedItems = currentUser?.inventory || {};

  const copyToClipboard = async (text, field = '', successMsg = '') => {
    if (!text) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      sound.playClick();
      if (field) {
        setCopiedField(field);
        setTimeout(() => setCopiedField(''), 2200);
      }
      if (successMsg) {
        setFeedback({ type: 'success', message: successMsg });
      }
    } catch {}
  };

  const launchMidtransSnapForPayment = useCallback(
    paymentObj => {
      if (!paymentObj) return false;
      const resolvedClientKey = paymentObj.clientKey || midtransSnapConfig.clientKey;
      const resolvedSnapJsUrl = paymentObj.snapJsUrl || midtransSnapConfig.snapJsUrl;
      const isCoinsMode = paymentObj.mode === 'coins';
      const verifyFn = isCoinsMode ? verifyLegacyCoinsOrder : verifyDiamondOrder;

      return openMidtransSnap({
        snapToken: paymentObj.snapToken,
        clientKey: resolvedClientKey,
        snapJsUrl: resolvedSnapJsUrl,
        paymentUrl: paymentObj.paymentUrl,
        isSimulation: Boolean(paymentObj.isSimulation),
        onSuccess: () => {
          verifyFn(paymentObj.orderId, false);
        },
        onPending: () => {
          setFeedback({
            type: 'info',
            message: `Menunggu penyelesaian pembayaran untuk pesanan ${paymentObj.orderId}...`
          });
        },
        onError: () => {
          setFeedback({
            type: 'error',
            message: 'Pembayaran belum selesai atau gagal diproses. Kamu bisa mencoba lagi lewat tombol Midtrans Snap.'
          });
        },
        onClose: () => {
          setFeedback({
            type: 'info',
            message: `Jendela Midtrans Snap ditutup. Gunakan tombol "Buka Pop-up Midtrans Snap" untuk melanjutkan pembayaran ${paymentObj.orderId}.`
          });
        }
      });
    },
    [midtransSnapConfig, verifyDiamondOrder, verifyLegacyCoinsOrder]
  );

  // ---- DIAMOND TOP-UP ----
  const handleCreateDiamondTopup = async (pkg, methodOverride) => {
    if (!pkg) return false;
    if (!currentUser) {
      setFeedback({ type: 'error', message: 'Silakan masuk terlebih dahulu untuk top-up Diamonds.' });
      return false;
    }
    const chosenMethod = methodOverride || paymentMethod || 'snap';
    setCreatingOrderPkgId(pkg.id);
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/economy/topup/create', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ packageId: pkg.id, paymentMethod: chosenMethod })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membuat tagihan top-up Diamonds.');

      const order = data.order;
      const inv = data.invoice || {};
      const selectedMethodItem = duitkuMethods.find(m => m.code === (inv.paymentMethod || chosenMethod));
      const payUrl = inv.paymentUrl || order.paymentUrl || null;
      const gateway = order.gateway || inv.gateway;
      const snapToken = inv.snapToken || order.snapToken || null;
      const clientKey = inv.clientKey || order.clientKey || midtransSnapConfig.clientKey || null;
      const snapJsUrl = inv.snapJsUrl || order.snapJsUrl || midtransSnapConfig.snapJsUrl || null;
      const isSimulation = Boolean(inv.isSimulation);

      const nextPayment = {
        mode: 'diamonds',
        orderId: order.id,
        reference: inv.reference || order.gatewayReference,
        snapToken,
        clientKey,
        snapJsUrl,
        isSimulation,
        title: `${order.packageName} (${order.totalDiamonds} Diamonds)`,
        amountIdr: order.amountIdr,
        paymentMethod: inv.paymentMethod || order.paymentMethod || chosenMethod,
        paymentMethodName: inv.paymentMethodName || selectedMethodItem?.label || order.paymentMethod,
        paymentCategory: inv.paymentCategory || selectedMethodItem?.category || 'snap',
        bank: inv.bank || selectedMethodItem?.bank || null,
        vaNumber: inv.vaNumber || order.vaNumber || null,
        qrString: inv.qrString || order.qrString || null,
        qrCodeUrl: inv.qrCodeUrl || order.qrCodeUrl || null,
        deeplinkUrl: inv.deeplinkUrl || order.deeplinkUrl || null,
        paymentUrl: payUrl,
        gateway,
        status: order.status
      };

      setActivePayment(nextPayment);

      if (gateway === 'midtrans' && (snapToken || payUrl) && !isSimulation) {
        launchMidtransSnapForPayment(nextPayment);
      } else if (payUrl && gateway === 'doku') {
        openDokuCheckout(payUrl);
      }

      setFeedback({
        type: 'info',
        message: `Tagihan ${order.id} (${formatIdr(order.amountIdr)}) siap dibayar.`
      });
      loadEconomyData();
      return true;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return false;
    } finally {
      setCreatingOrderPkgId('');
    }
  };

  const openOrderInstruction = (ord, mode = 'diamonds') => {
    if (!ord) return;
    sound.playClick();
    const raw = ord.rawCreateResponse || {};
    const methodObj = duitkuMethods.find(m => m.code === ord.paymentMethod);
    const id = ord.id || ord.orderId;
    const isCoins = mode === 'coins';
    const payUrl = ord.paymentUrl || raw.paymentUrl || null;
    const gateway = ord.gateway || raw.gateway || null;
    const snapToken = ord.snapToken || raw.snapToken || (gateway === 'midtrans' ? ord.gatewayReference || raw.reference : null);
    const clientKey = ord.clientKey || raw.clientKey || midtransSnapConfig.clientKey || null;
    const snapJsUrl = ord.snapJsUrl || raw.snapJsUrl || midtransSnapConfig.snapJsUrl || null;
    const isSimulation = Boolean(raw.isSimulation);

    const nextPayment = {
      mode: isCoins ? 'coins' : 'diamonds',
      orderId: id,
      reference: ord.gatewayReference || ord.reference || raw.reference || null,
      snapToken,
      clientKey,
      snapJsUrl,
      isSimulation,
      title: isCoins
        ? ord.packageName || `${ord.coins} Coins`
        : `${ord.packageName} (${ord.totalDiamonds} Diamonds)`,
      amountIdr: ord.amountIdr ?? ord.grossAmount,
      paymentMethod: ord.paymentMethod || raw.paymentMethod,
      paymentMethodName: ord.paymentMethodName || raw.paymentMethodName || methodObj?.label || ord.paymentMethod,
      paymentCategory: ord.paymentCategory || raw.paymentCategory || methodObj?.category || 'snap',
      bank: ord.bank || raw.bank || methodObj?.bank || null,
      vaNumber: ord.vaNumber || raw.vaNumber || null,
      qrString: ord.qrString || raw.qrString || null,
      qrCodeUrl: ord.qrCodeUrl || raw.qrCodeUrl || null,
      deeplinkUrl: ord.deeplinkUrl || raw.deeplinkUrl || null,
      paymentUrl: payUrl,
      gateway,
      status: ord.status
    };

    setActiveTab('topup');
    setTopupMode(isCoins ? 'coins' : 'diamonds');
    setActivePayment(nextPayment);
    if (gateway === 'midtrans' && (snapToken || payUrl) && !isSimulation) {
      launchMidtransSnapForPayment(nextPayment);
    } else if (payUrl && gateway === 'doku') {
      openDokuCheckout(payUrl);
    }
    window.scrollTo({ top: 120, behavior: 'smooth' });
  };

  const cancelOrderRequest = async (orderId, endpoint) => {
    setCheckingOrderId(orderId);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ orderId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membatalkan order.');
      setActivePayment(prev => (prev?.orderId === orderId ? null : prev));
      setFeedback({ type: 'info', message: `Pesanan ${orderId} dibatalkan.` });
      await loadEconomyData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setCheckingOrderId('');
    }
  };

  const cancelDiamondOrder = orderId => cancelOrderRequest(orderId, '/api/economy/topup/cancel');
  const cancelLegacyCoinsOrder = orderId => cancelOrderRequest(orderId, '/api/topup/cancel');

  const skinEquipLocked = Boolean(inActiveLudoMatch || serverSkinEquipLocked);

  // ---- LUDO SKIN PURCHASE & EQUIP ----
  const executeBuySkin = async skin => {
    if (!skin || !currentUser) return;
    setSkinActionId(skin.id);
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/economy/skins/purchase', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          skinId: skin.id,
          idempotencyKey: `skin_${skin.id}_${Date.now()}`
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membeli skin.');
      sound.playShopPurchase();
      if (data.wallet) setWallet(data.wallet);
      if (data.user) onUpdateUser?.(data.user);
      setConfirmSkin(null);
      setFeedback({
        type: 'success',
        message: skinEquipLocked
          ? `Skin "${skin.name}" berhasil dibeli! Kamu bisa memasangnya setelah pertandingan selesai.`
          : `Skin "${skin.name}" berhasil dibeli! Klik Pasang untuk memakainya di JakLudo.`
      });
      await loadEconomyData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      setConfirmSkin(null);
    } finally {
      setSkinActionId('');
    }
  };

  const handleEquipSkin = async skinId => {
    if (!currentUser) return;
    if (skinEquipLocked) {
      setFeedback({
        type: 'error',
        message: 'Skin bidak tidak dapat diganti saat pertandingan JakLudo sedang berlangsung. Selesaikan permainan terlebih dahulu.'
      });
      return;
    }
    setSkinActionId(skinId || 'default');
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/economy/skins/equip', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ skinId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal memasang skin.');
      sound.playShopPurchase();
      setEquippedSkinId(data.equippedSkinId || null);
      if (data.user) onUpdateUser?.(data.user);
      setConfirmSkin(prev => (prev ? { ...prev, equipped: prev.id === (data.equippedSkinId || null) } : null));
      setFeedback({
        type: 'success',
        message: data.equippedSkin
          ? `Skin "${data.equippedSkin.name}" aktif untuk bidak JakLudo.`
          : 'Skin dikembalikan ke Standar PlayGo.'
      });
      await loadEconomyData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setSkinActionId('');
    }
  };

  // ---- ITEMS SHOP & COINS TOP-UP ----
  const buyLegacyItem = async item => {
    setBuyingLegacyId(item.id);
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/shop/buy', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ itemId: item.id })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Pembelian gagal.');
      sound.playShopPurchase();
      setFeedback({ type: 'success', message: `${item.name} berhasil dibeli.` });
      if (data.user) onUpdateUser?.(data.user);
      loadEconomyData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    } finally {
      setBuyingLegacyId('');
    }
  };

  const handleLegacyTopup = async (pkg, methodOverride) => {
    if (!pkg) return false;
    if (!currentUser) {
      setFeedback({ type: 'error', message: 'Silakan masuk terlebih dahulu.' });
      return false;
    }
    const chosenMethod = methodOverride || paymentMethod || 'snap';
    setTopupLegacyId(pkg.id);
    setFeedback(null);
    sound.playClick();
    try {
      const res = await fetch('/api/topup/create', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ packageId: pkg.id, paymentMethod: chosenMethod })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membuat tagihan top-up Coins.');

      const methodObj = duitkuMethods.find(m => m.code === (data.paymentMethod || chosenMethod));
      const payUrl = data.paymentUrl || data.payment?.paymentUrl || null;
      const gateway = data.gateway || data.payment?.gateway || null;
      const snapToken = data.snapToken || data.payment?.snapToken || null;
      const clientKey = data.clientKey || data.payment?.clientKey || midtransSnapConfig.clientKey || null;
      const snapJsUrl = data.snapJsUrl || data.payment?.snapJsUrl || midtransSnapConfig.snapJsUrl || null;
      const isSimulation = Boolean(data.isSimulation);

      const nextPayment = {
        mode: 'coins',
        orderId: data.orderId,
        reference: data.reference || null,
        snapToken,
        clientKey,
        snapJsUrl,
        isSimulation,
        title: `${pkg.name}`,
        amountIdr: pkg.price,
        paymentMethod: data.paymentMethod || chosenMethod,
        paymentMethodName: data.paymentMethodName || methodObj?.label || data.paymentMethod,
        paymentCategory: data.paymentCategory || methodObj?.category || 'snap',
        bank: data.bank || methodObj?.bank || null,
        vaNumber: data.vaNumber || data.payment?.vaNumber || null,
        qrString: data.qrString || data.payment?.qrString || null,
        qrCodeUrl: data.qrCodeUrl || data.payment?.qrCodeUrl || null,
        deeplinkUrl: data.deeplinkUrl || data.payment?.deeplinkUrl || null,
        paymentUrl: payUrl,
        gateway,
        status: 'PENDING'
      };

      setActivePayment(nextPayment);

      if (gateway === 'midtrans' && (snapToken || payUrl) && !isSimulation) {
        launchMidtransSnapForPayment(nextPayment);
      } else if (payUrl && gateway === 'doku') {
        openDokuCheckout(payUrl);
      }

      setFeedback({
        type: 'info',
        message: `Tagihan ${data.orderId} (${pkg.formattedPrice}) siap dibayar.`
      });
      loadEconomyData();
      return true;
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
      return false;
    } finally {
      setTopupLegacyId('');
    }
  };

  // ---- ADMIN ACTIONS ----
  const saveAdminSettings = async e => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/economy/settings', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          coinsPerDiamond: Number(adminSettingsForm.coinsPerDiamond),
          minConvertDiamonds: Number(adminSettingsForm.minConvertDiamonds),
          maxConvertDiamonds: Number(adminSettingsForm.maxConvertDiamonds),
          conversionEnabled: Boolean(adminSettingsForm.conversionEnabled)
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal menyimpan pengaturan konversi.');
      setFeedback({ type: 'success', message: 'Pengaturan konversi Coins → Diamonds diperbarui.' });
      await Promise.all([loadAdminOverview(), loadEconomyData()]);
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    }
  };

  const saveAdminPackage = async e => {
    e.preventDefault();
    setFeedback(null);
    try {
      const url = adminPkgForm.id
        ? `/api/admin/economy/packages/${encodeURIComponent(adminPkgForm.id)}`
        : '/api/admin/economy/packages';
      const method = adminPkgForm.id ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: authHeaders(),
        body: JSON.stringify({
          name: adminPkgForm.name,
          diamonds: Number(adminPkgForm.diamonds),
          bonusDiamonds: Number(adminPkgForm.bonusDiamonds || 0),
          priceIdr: Number(adminPkgForm.priceIdr),
          badge: adminPkgForm.badge,
          sortOrder: Number(adminPkgForm.sortOrder || 10),
          isActive: Boolean(adminPkgForm.isActive)
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal menyimpan paket Diamond.');
      setFeedback({ type: 'success', message: `Paket "${data.package?.name}" berhasil disimpan.` });
      await Promise.all([loadAdminOverview(), loadEconomyData()]);
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    }
  };

  const saveAdminSkin = async e => {
    e.preventDefault();
    setFeedback(null);
    try {
      const url = adminSkinForm.id
        ? `/api/admin/economy/skins/${encodeURIComponent(adminSkinForm.id)}`
        : '/api/admin/economy/skins';
      const method = adminSkinForm.id ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: authHeaders(),
        body: JSON.stringify({
          name: adminSkinForm.name,
          description: adminSkinForm.description,
          priceDiamonds: Number(adminSkinForm.priceDiamonds),
          rarity: adminSkinForm.rarity,
          assetKey: adminSkinForm.assetKey,
          accentColor: adminSkinForm.accentColor,
          sortOrder: Number(adminSkinForm.sortOrder || 10),
          isActive: Boolean(adminSkinForm.isActive),
          skills: adminSkinForm.skills || []
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal menyimpan Skin Ludo.');
      setFeedback({ type: 'success', message: `Skin "${data.skin?.name}" berhasil disimpan.` });
      await Promise.all([loadAdminOverview(), loadEconomyData()]);
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    }
  };

  const submitAdminAdjustment = async e => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/economy/wallets/adjust', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          username: adminAdjustForm.userId,
          amount: Number(adminAdjustForm.amount),
          txType: adminAdjustForm.txType,
          reason: adminAdjustForm.reason
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Gagal menyesuaikan saldo Diamonds.');
      setFeedback({
        type: 'success',
        message: `Saldo Diamonds pemain berhasil disesuaikan (${data.transaction?.amount > 0 ? '+' : ''}${data.transaction?.amount} Diamonds).`
      });
      setAdminAdjustForm(prev => ({ ...prev, reason: '' }));
      await Promise.all([loadAdminOverview(), loadEconomyData()]);
    } catch (err) {
      setFeedback({ type: 'error', message: err.message });
    }
  };

  const queryLower = skinQuery.trim().toLowerCase();
  const visibleSkins = skins.filter(s => {
    if (skinFilter === 'owned' && !s.owned) return false;
    if (['Common', 'Rare', 'Epic', 'Legendary'].includes(skinFilter) && s.rarity !== skinFilter) return false;
    if (queryLower && !s.name.toLowerCase().includes(queryLower) && !String(s.description || '').toLowerCase().includes(queryLower)) {
      return false;
    }
    return true;
  });

  const activeSkinObj = skins.find(s => s.id === equippedSkinId) || currentUser?.equippedLudoSkin || null;

  const combinedPaymentOrders = [
    ...paymentOrders.map(ord => ({
      ...ord,
      kind: 'diamonds',
      displayId: ord.id,
      displayPackage: `${ord.packageName} (${ord.totalDiamonds} 💎)`,
      displayAmount: ord.amountIdr,
      displayStatus: String(ord.status || 'PENDING').toUpperCase()
    })),
    ...coinPaymentOrders.map(ord => {
      const rawSt = String(ord.status || 'pending').toUpperCase();
      return {
        ...ord,
        id: ord.orderId || ord.id,
        kind: 'coins',
        displayId: ord.orderId || ord.id,
        displayPackage: `${ord.packageName || `${ord.coins} Coins`} 🪙`,
        displayAmount: ord.grossAmount ?? ord.amountIdr,
        displayStatus: rawSt === 'SUCCESS' ? 'PAID' : rawSt
      };
    })
  ].sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));

  const pendingOrdersCount = combinedPaymentOrders.filter(o => o.displayStatus === 'PENDING').length;

  const selectedMethodObj = duitkuMethods.find(m => m.code === paymentMethod) || duitkuMethods[0] || null;
  const verifyOrderFromHistory = ord =>
    ord.kind === 'coins' ? verifyLegacyCoinsOrder(ord.displayId) : verifyDiamondOrder(ord.displayId);
  const cancelOrderFromHistory = ord =>
    ord.kind === 'coins' ? cancelLegacyCoinsOrder(ord.displayId) : cancelDiamondOrder(ord.displayId);

  const catalogItems = Array.isArray(catalog?.items) ? catalog.items : [];
  const ludoItems = catalogItems.filter(i => (i.game || 'ludo') === 'ludo');
  const quizItems = catalogItems.filter(i => i.game === 'quiz');
  const chessItems = catalogItems.filter(i => i.game === 'chess');
  const effectiveItemCategory = activeRoomGame || legacyCategory;
  const legacyGroups = [
    {
      key: 'ludo',
      name: 'JakLudo — Item Taktik',
      desc: 'Aktifkan langsung dari tab Item saat bermain JakLudo.',
      icon: 'dice',
      items: ludoItems
    },
    {
      key: 'quiz',
      name: 'Monster Quiz — Bantuan Duel',
      desc: 'Hilangkan pilihan salah saat menjawab kuis.',
      icon: 'swords',
      items: quizItems
    },
    {
      key: 'chess',
      name: 'Chess Master — Bantuan Analisis',
      desc: 'Pakai tombol Hint saat giliranmu di catur.',
      icon: 'bulb',
      items: chessItems
    }
  ].filter(g => g.items.length > 0 && (effectiveItemCategory === 'all' || effectiveItemCategory === g.key));

  const navItems = [
    ...(showSkinsTab ? [{ id: 'skins', icon: 'pawn', label: 'Skin' }] : []),
    { id: 'items', icon: 'shop', label: 'Item' },
    { id: 'topup', icon: 'diamond', label: 'Top-Up' },
    { id: 'wallet', icon: 'trophy', label: 'Riwayat', badge: pendingOrdersCount > 0 ? pendingOrdersCount : null },
    ...(isAdmin ? [{ id: 'admin', icon: 'crown', label: 'Admin' }] : [])
  ];

  const switchToTopup = mode => {
    sound.playClick();
    setActiveTab('topup');
    setTopupMode(mode);
    setFeedback(null);
  };

  return (
    <main className="shop-page" id="main">
      {/* Header ringkas + Saldo */}
      <header className="shop-topbar card" aria-label="Header Toko PlayGo">
        <div className="shop-topbar__row">
          <div className="shop-topbar__left">
            <button
              type="button"
              className="btn btn--ghost btn--sm shop-topbar__back"
              onClick={() => {
                sound.playClick();
                onClose?.();
              }}
            >
              <Icon name="arrow-left" size={16} />
              <span>Kembali</span>
            </button>
            <div className="shop-topbar__titles">
              <h1>Toko PlayGo</h1>
              <p className="muted">Skin, item game &amp; top-up instan</p>
            </div>
          </div>
          {!currentUser && onOpenAuth && (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                sound.playClick();
                onOpenAuth();
              }}
            >
              Masuk
            </button>
          )}
        </div>

        <div className="shop-balances">
          <div className="shop-balance-pill shop-balance-pill--coins">
            <span className="shop-balance-pill__icon" aria-hidden="true">
              <Icon name="coin" size={20} />
            </span>
            <div className="shop-balance-pill__meta">
              <span>Coins</span>
              <strong>{points.toLocaleString('id-ID')}</strong>
            </div>
            <button
              type="button"
              className="shop-balance-pill__add"
              aria-label="Top-up Coins"
              title="Isi Coins"
              onClick={() => switchToTopup('coins')}
            >
              +
            </button>
          </div>

          <div className="shop-balance-pill shop-balance-pill--diamonds">
            <span className="shop-balance-pill__icon" aria-hidden="true">
              <Icon name="diamond" size={20} />
            </span>
            <div className="shop-balance-pill__meta">
              <span>Diamonds</span>
              <strong>{diamonds.toLocaleString('id-ID')}</strong>
            </div>
            <button
              type="button"
              className="shop-balance-pill__add"
              aria-label="Top-up Diamonds"
              title="Isi Diamonds"
              onClick={() => switchToTopup('diamonds')}
            >
              +
            </button>
          </div>
        </div>
      </header>

      {/* Navigasi Tab Horizontal yang Jelas & Ringkas */}
      <nav className="shop-tabs card" role="tablist" aria-label="Kategori Toko">
        {navItems.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={activeTab === item.id}
            className={`shop-tabs__btn ${activeTab === item.id ? 'is-active' : ''}`}
            onClick={() => {
              sound.playClick();
              setActiveTab(item.id);
              setFeedback(null);
            }}
          >
            <Icon name={item.icon} size={16} />
            <span>{item.label}</span>
            {item.badge ? <span className="shop-tabs__badge">{item.badge}</span> : null}
          </button>
        ))}
      </nav>

      {feedback && (
        <div
          className={`alert alert--${feedback.type === 'success' ? 'success' : feedback.type === 'info' ? 'info' : 'error'} shop-feedback`}
          role="alert"
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            className="shop-feedback__close"
            aria-label="Tutup notifikasi"
            onClick={() => setFeedback(null)}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {/* ================= TAB 1: SKIN JAKLUDO ================= */}
      {activeTab === 'skins' && showSkinsTab && (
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
      )}

      {/* ================= TAB 2: ITEM GAME ================= */}
      {activeTab === 'items' && (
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
      )}

      {/* ================= TAB 3: TOP-UP DIAMONDS & COINS ================= */}
      {activeTab === 'topup' && (
        <section className="shop-section" aria-label="Top Up Saldo">
          <div className="card shop-topup-wrap">
            <div className="shop-topup-header">
              <div className="shop-segment" role="tablist" aria-label="Pilih mata uang top-up">
                <button
                  type="button"
                  role="tab"
                  aria-selected={topupMode === 'diamonds'}
                  className={`shop-segment__btn ${topupMode === 'diamonds' ? 'is-active' : ''}`}
                  onClick={() => {
                    sound.playClick();
                    setTopupMode('diamonds');
                  }}
                >
                  <Icon name="diamond" size={16} />
                  <span>Diamonds</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={topupMode === 'coins'}
                  className={`shop-segment__btn ${topupMode === 'coins' ? 'is-active' : ''}`}
                  onClick={() => {
                    sound.playClick();
                    setTopupMode('coins');
                  }}
                >
                  <Icon name="coin" size={16} />
                  <span>Coins</span>
                </button>
              </div>
              <p className="muted shop-topup-subtitle">
                {topupMode === 'diamonds'
                  ? 'Diamonds dipakai untuk membuka Skin Bidak JakLudo. Pilih paket lalu bayar instan via Midtrans Snap (GoPay Dynamic QRIS, GoPay, atau Virtual Account).'
                  : 'Coins dipakai untuk membeli item taktik di JakLudo, Monster Quiz, dan Chess Master.'}
              </p>
            </div>

            {topupMode === 'diamonds' ? (
              <UnifiedTopupSection
                mode="diamonds"
                packages={diamondPackages}
                selectedPkg={selectedPkg}
                onSelectPkg={setSelectedPkgId}
                methods={duitkuMethods}
                selectedMethodCode={paymentMethod}
                onSelectMethod={setPaymentMethod}
                selectedMethodObj={selectedMethodObj}
                activePayment={activePayment}
                verifyingPayment={verifyingPayment}
                checkingOrderId={checkingOrderId}
                copiedField={copiedField}
                onCopy={copyToClipboard}
                onCheckStatus={verifyDiamondOrder}
                onCancelOrder={cancelDiamondOrder}
                onBackPayment={() => setActivePayment(null)}
                onOpenSnap={() => launchMidtransSnapForPayment(activePayment)}
                currentUser={currentUser}
                onOpenAuth={onOpenAuth}
                submitting={Boolean(selectedPkg && creatingOrderPkgId === selectedPkg.id)}
                onSubmitTopup={handleCreateDiamondTopup}
              />
            ) : (
              <UnifiedTopupSection
                mode="coins"
                packages={legacyPackages}
                selectedPkg={selectedCoinPkg}
                onSelectPkg={setSelectedCoinPkgId}
                methods={duitkuMethods}
                selectedMethodCode={paymentMethod}
                onSelectMethod={setPaymentMethod}
                selectedMethodObj={selectedMethodObj}
                activePayment={activePayment}
                verifyingPayment={verifyingPayment}
                checkingOrderId={checkingOrderId}
                copiedField={copiedField}
                onCopy={copyToClipboard}
                onCheckStatus={verifyLegacyCoinsOrder}
                onCancelOrder={cancelLegacyCoinsOrder}
                onBackPayment={() => setActivePayment(null)}
                onOpenSnap={() => launchMidtransSnapForPayment(activePayment)}
                currentUser={currentUser}
                onOpenAuth={onOpenAuth}
                submitting={Boolean(selectedCoinPkg && topupLegacyId === selectedCoinPkg.id)}
                onSubmitTopup={handleLegacyTopup}
              />
            )}
          </div>

          {currentUser && !activePayment && (
            <PendingOrdersBanner
              orders={combinedPaymentOrders}
              checkingOrderId={checkingOrderId}
              onOpenInstruction={openOrderInstruction}
              onVerifyOrder={verifyOrderFromHistory}
              onCancelOrder={cancelOrderFromHistory}
            />
          )}
        </section>
      )}

      {/* ================= TAB 4: RIWAYAT & DOMPET ================= */}
      {activeTab === 'wallet' && (
        <section className="shop-section" aria-label="Dompet dan Riwayat Transaksi">
          {!currentUser ? (
            <div className="card shop-empty">
              <p className="muted">Masuk ke akunmu untuk melihat riwayat order dan mutasi saldo.</p>
              {onOpenAuth && (
                <button type="button" className="btn btn--primary btn--sm" onClick={onOpenAuth}>
                  Masuk Sekarang
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="shop-kpi-grid">
                <div className="shop-kpi card">
                  <span className="muted">Saldo Diamonds</span>
                  <strong>{diamonds.toLocaleString('id-ID')} 💎</strong>
                </div>
                <div className="shop-kpi card">
                  <span className="muted">Saldo Coins</span>
                  <strong>{points.toLocaleString('id-ID')} 🪙</strong>
                </div>
                <div className="shop-kpi card">
                  <span className="muted">Total Top-Up</span>
                  <strong>{Number(wallet?.totalPurchased || 0).toLocaleString('id-ID')} 💎</strong>
                </div>
                <div className="shop-kpi card">
                  <span className="muted">Total Terpakai</span>
                  <strong>{Number(wallet?.totalSpent || 0).toLocaleString('id-ID')} 💎</strong>
                </div>
              </div>

              {currentUser?.referralCode && (
                <div className="card shop-referral-card">
                  <div className="shop-referral-card__head">
                    <div>
                      <h3>Program Referral</h3>
                      <p className="muted">Ajak teman daftar pakai kodemu &amp; dapatkan +50 Coins per pendaftar.</p>
                    </div>
                    <code className="shop-referral-code">{currentUser.referralCode}</code>
                  </div>
                  <div className="shop-referral-card__foot">
                    <span className="muted">
                      <strong>{currentUser.referralCount || 0}</strong> teman ·{' '}
                      <strong>+{(currentUser.referralBonusCoins || 0).toLocaleString('id-ID')}</strong> Coins
                    </span>
                    <div className="shop-referral-card__actions">
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={() =>
                          copyToClipboard(
                            currentUser.referralCode,
                            'ref_code',
                            `Kode referral "${currentUser.referralCode}" disalin!`
                          )
                        }
                      >
                        Salin Kode
                      </button>
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() =>
                          copyToClipboard(
                            `${window.location.origin}/?ref=${encodeURIComponent(currentUser.referralCode)}`,
                            'ref_link',
                            'Link undangan referral disalin!'
                          )
                        }
                      >
                        Bagikan Link
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="card shop-history-card">
                <div className="shop-history-card__head">
                  <div className="shop-segment" role="tablist" aria-label="Pilih riwayat">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={historySubTab === 'orders'}
                      className={`shop-segment__btn ${historySubTab === 'orders' ? 'is-active' : ''}`}
                      onClick={() => setHistorySubTab('orders')}
                    >
                      Order Top-Up ({combinedPaymentOrders.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={historySubTab === 'transactions'}
                      className={`shop-segment__btn ${historySubTab === 'transactions' ? 'is-active' : ''}`}
                      onClick={() => setHistorySubTab('transactions')}
                    >
                      Mutasi Diamonds ({transactions.length})
                    </button>
                  </div>

                  {historySubTab === 'transactions' && (
                    <select
                      className="input shop-tx-filter"
                      value={txTypeFilter}
                      onChange={e => setTxTypeFilter(e.target.value)}
                      aria-label="Filter tipe transaksi"
                    >
                      <option value="">Semua Tipe</option>
                      <option value="TOPUP">Top-Up Diamonds</option>
                      <option value="SKIN_PURCHASE">Beli Skin Ludo</option>
                      <option value="CONVERSION">Konversi Coins ↔ Diamonds</option>
                      <option value="REFUND">Refund</option>
                      <option value="ADMIN_ADJUSTMENT">Penyesuaian Admin</option>
                    </select>
                  )}
                </div>

                {historySubTab === 'orders' ? (
                  combinedPaymentOrders.length === 0 ? (
                    <p className="muted shop-history-empty">Belum ada order top-up.</p>
                  ) : (
                    <ul className="shop-history-list">
                      {combinedPaymentOrders.slice(0, 20).map(ord => {
                        const st = orderStatusMeta(ord.displayStatus);
                        const busy = checkingOrderId === ord.displayId;
                        return (
                          <li key={ord.displayId} className="shop-history-item">
                            <div className="shop-history-item__main">
                              <div className="shop-history-item__top">
                                <strong>{ord.displayPackage}</strong>
                                <span className={`badge badge--${st.tone}`}>{st.label}</span>
                              </div>
                              <p className="muted shop-history-item__meta">
                                {formatIdr(ord.displayAmount)} · {ord.paymentMethodName || ord.paymentMethod || '-'} ·{' '}
                                {formatDateTime(ord.createdAt)}
                              </p>
                              <code className="muted code-text shop-history-item__id">{ord.displayId}</code>
                            </div>
                            {ord.displayStatus === 'PENDING' && (
                              <div className="shop-history-item__actions">
                                {(ord.vaNumber || ord.qrCodeUrl || ord.qrString || ord.paymentUrl) && (
                                  <button
                                    type="button"
                                    className="btn btn--primary btn--sm"
                                    onClick={() => openOrderInstruction(ord, ord.kind)}
                                  >
                                    Bayar
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn--secondary btn--sm"
                                  disabled={busy}
                                  onClick={() => verifyOrderFromHistory(ord)}
                                >
                                  {busy ? '...' : 'Cek'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm"
                                  disabled={busy}
                                  onClick={() => cancelOrderFromHistory(ord)}
                                >
                                  Batal
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )
                ) : transactions.length === 0 ? (
                  <p className="muted shop-history-empty">Belum ada transaksi Diamonds.</p>
                ) : (
                  <ul className="shop-history-list">
                    {transactions.map(tx => {
                      const meta = txTypeLabel(tx.txType);
                      return (
                        <li key={tx.id} className="shop-history-item">
                          <div className="shop-history-item__main">
                            <div className="shop-history-item__top">
                              <span className={`badge badge--${meta.tone}`}>{meta.label}</span>
                              <strong className={tx.amount >= 0 ? 'tx-plus' : 'tx-minus'}>
                                {tx.amount >= 0 ? `+${tx.amount}` : tx.amount} 💎
                              </strong>
                            </div>
                            <p className="shop-history-item__desc">{tx.description}</p>
                            <p className="muted shop-history-item__meta">
                              {formatDateTime(tx.createdAt)} · Saldo: {tx.previousBalance} → {tx.newBalance} 💎
                              {tx.referenceId ? ` · Ref: ${tx.referenceId}` : ''}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {/* ================= TAB 5: ADMIN ECONOMY DASHBOARD ================= */}
      {activeTab === 'admin' && isAdmin && (
        <section className="shop-section" aria-label="Dashboard Admin Ekonomi">
          <div className="shop-toolbar card">
            <div className="admin-subtabs">
              {[
                { id: 'config', label: '⚙️ Kurs Konversi' },
                { id: 'packages', label: '📦 Paket Top-Up' },
                { id: 'skins', label: '🎨 Kelola Skin' },
                { id: 'adjust', label: '💎 Penyesuaian Saldo' },
                { id: 'logs', label: '📋 Log Pembayaran' }
              ].map(s => (
                <button
                  key={s.id}
                  type="button"
                  className={`btn btn--sm ${adminSubTab === s.id ? 'btn--primary' : 'btn--secondary'}`}
                  onClick={() => setAdminSubTab(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn--ghost btn--sm" onClick={loadAdminOverview} disabled={adminLoading}>
              {adminLoading ? 'Memuat...' : 'Refresh'}
            </button>
          </div>

          {adminOverview?.summary && (
            <div className="shop-kpi-grid">
              <div className="shop-kpi card">
                <span className="muted">Diamonds Beredar</span>
                <strong>{adminOverview.summary.totalDiamondsCirculating.toLocaleString('id-ID')} 💎</strong>
              </div>
              <div className="shop-kpi card">
                <span className="muted">Order Top-Up Lunas</span>
                <strong>{adminOverview.summary.totalPaidOrders} Order</strong>
              </div>
              <div className="shop-kpi card">
                <span className="muted">Total Revenue</span>
                <strong>{formatIdr(adminOverview.summary.totalRevenueIdr)}</strong>
              </div>
              <div className="shop-kpi card">
                <span className="muted">Skin Terjual / Konversi</span>
                <strong>{adminOverview.summary.totalSkinsSold} Skin · {adminOverview.summary.totalConversions} Konv</strong>
              </div>
            </div>
          )}

          {adminSubTab === 'config' && (
            <form className="card admin-econ-form" onSubmit={saveAdminSettings}>
              <h3>Pengaturan Kurs Diamonds ↔ Coins</h3>
              <p className="muted">
                Konversi Diamonds → Coins ditutup untuk pemain. Kurs di bawah berlaku untuk API konversi.
              </p>
              <div className="admin-form-grid">
                <label>
                  <span>Coins per 1 Diamond</span>
                  <input
                    type="number"
                    className="input"
                    min={1}
                    value={adminSettingsForm.coinsPerDiamond}
                    onChange={e => setAdminSettingsForm(f => ({ ...f, coinsPerDiamond: e.target.value }))}
                  />
                </label>
                <label>
                  <span>Minimum Konversi (Diamonds)</span>
                  <input
                    type="number"
                    className="input"
                    min={1}
                    value={adminSettingsForm.minConvertDiamonds}
                    onChange={e => setAdminSettingsForm(f => ({ ...f, minConvertDiamonds: e.target.value }))}
                  />
                </label>
                <label>
                  <span>Maksimum Konversi (Diamonds)</span>
                  <input
                    type="number"
                    className="input"
                    min={1}
                    value={adminSettingsForm.maxConvertDiamonds}
                    onChange={e => setAdminSettingsForm(f => ({ ...f, maxConvertDiamonds: e.target.value }))}
                  />
                </label>
                <label className="admin-checkbox-label">
                  <input
                    type="checkbox"
                    checked={Boolean(adminSettingsForm.conversionEnabled)}
                    onChange={e => setAdminSettingsForm(f => ({ ...f, conversionEnabled: e.target.checked }))}
                  />
                  <span>Aktifkan Fitur Konversi</span>
                </label>
              </div>
              <button type="submit" className="btn btn--primary">Simpan Pengaturan</button>
            </form>
          )}

          {adminSubTab === 'packages' && (
            <div className="shop-section">
              <form className="card admin-econ-form" onSubmit={saveAdminPackage}>
                <h3>{adminPkgForm.id ? `Edit Paket (${adminPkgForm.id})` : 'Tambah Paket Diamond Baru'}</h3>
                <div className="admin-form-grid">
                  <label>
                    <span>Nama Paket</span>
                    <input className="input" value={adminPkgForm.name} onChange={e => setAdminPkgForm(f => ({ ...f, name: e.target.value }))} required />
                  </label>
                  <label>
                    <span>Diamonds</span>
                    <input type="number" className="input" min={1} value={adminPkgForm.diamonds} onChange={e => setAdminPkgForm(f => ({ ...f, diamonds: e.target.value }))} required />
                  </label>
                  <label>
                    <span>Bonus Diamonds</span>
                    <input type="number" className="input" min={0} value={adminPkgForm.bonusDiamonds} onChange={e => setAdminPkgForm(f => ({ ...f, bonusDiamonds: e.target.value }))} />
                  </label>
                  <label>
                    <span>Harga (IDR)</span>
                    <input type="number" className="input" min={1000} value={adminPkgForm.priceIdr} onChange={e => setAdminPkgForm(f => ({ ...f, priceIdr: e.target.value }))} required />
                  </label>
                  <label>
                    <span>Badge Promo</span>
                    <input className="input" value={adminPkgForm.badge} onChange={e => setAdminPkgForm(f => ({ ...f, badge: e.target.value }))} />
                  </label>
                  <label className="admin-checkbox-label">
                    <input type="checkbox" checked={Boolean(adminPkgForm.isActive)} onChange={e => setAdminPkgForm(f => ({ ...f, isActive: e.target.checked }))} />
                    <span>Aktif Dijual</span>
                  </label>
                </div>
                <div className="admin-form-actions">
                  <button type="submit" className="btn btn--primary">Simpan Paket</button>
                  {adminPkgForm.id && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setAdminPkgForm({ id: '', name: '', diamonds: 10, bonusDiamonds: 0, priceIdr: 5000, badge: '', sortOrder: 5, isActive: true })}
                    >
                      Mode Tambah Baru
                    </button>
                  )}
                </div>
              </form>

              <div className="card tx-table-wrap">
                <table className="tx-table">
                  <thead>
                    <tr><th>Paket</th><th>Diamonds</th><th>Harga IDR</th><th>Status</th><th>Aksi</th></tr>
                  </thead>
                  <tbody>
                    {(adminOverview?.packages || []).map(p => (
                      <tr key={p.id}>
                        <td><strong>{p.name}</strong> {p.badge && <span className="badge">{p.badge}</span>}</td>
                        <td>{p.diamonds}{p.bonusDiamonds > 0 ? ` (+${p.bonusDiamonds})` : ''} 💎</td>
                        <td>{formatIdr(p.priceIdr)}</td>
                        <td><span className={`badge ${p.isActive ? 'badge--success' : ''}`}>{p.isActive ? 'Aktif' : 'Nonaktif'}</span></td>
                        <td>
                          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAdminPkgForm({ ...p })}>
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {adminSubTab === 'skins' && (
            <div className="shop-section">
              <form className="card admin-econ-form" onSubmit={saveAdminSkin}>
                <h3>{adminSkinForm.id ? `Edit Skin (${adminSkinForm.id})` : 'Tambah Skin Bidak Ludo Baru'}</h3>
                <div className="admin-form-grid">
                  <label>
                    <span>Nama Skin</span>
                    <input className="input" value={adminSkinForm.name} onChange={e => setAdminSkinForm(f => ({ ...f, name: e.target.value }))} required />
                  </label>
                  <label>
                    <span>Harga (10–50 Diamonds)</span>
                    <input type="number" className="input" min={10} max={50} value={adminSkinForm.priceDiamonds} onChange={e => setAdminSkinForm(f => ({ ...f, priceDiamonds: e.target.value }))} required />
                  </label>
                  <label>
                    <span>Rarity</span>
                    <select className="input" value={adminSkinForm.rarity} onChange={e => setAdminSkinForm(f => ({ ...f, rarity: e.target.value }))}>
                      <option value="Common">Common</option>
                      <option value="Rare">Rare</option>
                      <option value="Epic">Epic</option>
                      <option value="Legendary">Legendary</option>
                    </select>
                  </label>
                  <label>
                    <span>Template Visual</span>
                    <select className="input" value={adminSkinForm.assetKey} onChange={e => setAdminSkinForm(f => ({ ...f, assetKey: e.target.value }))}>
                      <option value="classic_gold">Classic Gold</option>
                      <option value="ruby_crystal">Ruby Crystal</option>
                      <option value="ocean_blue">Ocean Blue</option>
                      <option value="emerald_green">Emerald Green</option>
                      <option value="galaxy_purple">Galaxy Purple</option>
                      <option value="fire_phoenix">Fire Phoenix</option>
                      <option value="legendary_diamond">Legendary Diamond</option>
                    </select>
                  </label>
                  <label>
                    <span>Deskripsi</span>
                    <input className="input" value={adminSkinForm.description} onChange={e => setAdminSkinForm(f => ({ ...f, description: e.target.value }))} />
                  </label>
                  <label className="admin-checkbox-label">
                    <input type="checkbox" checked={Boolean(adminSkinForm.isActive)} onChange={e => setAdminSkinForm(f => ({ ...f, isActive: e.target.checked }))} />
                    <span>Aktif di Shop</span>
                  </label>
                </div>
                <fieldset className="admin-skin-skills">
                  <legend>Skill Skin</legend>
                  {(adminOverview?.skinSkillCatalog || []).map(def => {
                    const current = (adminSkinForm.skills || []).find(k => k.id === def.id);
                    const toggle = checked =>
                      setAdminSkinForm(f => {
                        const others = (f.skills || []).filter(k => k.id !== def.id);
                        return { ...f, skills: checked ? [...others, { id: def.id, ...def.defaults }] : others };
                      });
                    const setParam = (key, value) =>
                      setAdminSkinForm(f => ({
                        ...f,
                        skills: (f.skills || []).map(k => (k.id === def.id ? { ...k, [key]: value === '' ? '' : Number(value) } : k))
                      }));
                    return (
                      <div key={def.id} className="admin-skin-skill">
                        <label className="admin-checkbox-label">
                          <input type="checkbox" checked={Boolean(current)} onChange={e => toggle(e.target.checked)} />
                          <span>{def.icon} {def.label}</span>
                        </label>
                        {current &&
                          Object.keys(def.defaults).map(key => (
                            <label key={key} className="admin-skin-skill__param">
                              <span>{SKIN_SKILL_PARAM_LABELS[key] || key}</span>
                              <input
                                type="number"
                                className="input"
                                min={key === 'charges' ? 0 : 1}
                                max={5}
                                value={current[key] ?? ''}
                                onChange={e => setParam(key, e.target.value)}
                              />
                            </label>
                          ))}
                      </div>
                    );
                  })}
                </fieldset>
                <div className="admin-form-actions">
                  <button type="submit" className="btn btn--primary">Simpan Skin</button>
                  {adminSkinForm.id && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setAdminSkinForm({ id: '', name: '', description: '', priceDiamonds: 25, rarity: 'Rare', assetKey: 'classic_gold', accentColor: '#38bdf8', sortOrder: 8, isActive: true, skills: [] })}
                    >
                      Mode Tambah Baru
                    </button>
                  )}
                </div>
              </form>

              <div className="card tx-table-wrap">
                <table className="tx-table">
                  <thead>
                    <tr><th>Skin</th><th>Rarity</th><th>Harga</th><th>Status</th><th>Aksi</th></tr>
                  </thead>
                  <tbody>
                    {(adminOverview?.skins || []).map(s => (
                      <tr key={s.id}>
                        <td><strong>{s.name}</strong></td>
                        <td>{s.rarity}</td>
                        <td>{s.priceDiamonds} 💎</td>
                        <td><span className={`badge ${s.isActive ? 'badge--success' : ''}`}>{s.isActive ? 'Aktif' : 'Nonaktif'}</span></td>
                        <td>
                          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAdminSkinForm({ ...s })}>
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {adminSubTab === 'adjust' && (
            <form className="card admin-econ-form" onSubmit={submitAdminAdjustment}>
              <h3>Penyesuaian / Refund Saldo Diamonds Pemain</h3>
              <div className="admin-form-grid">
                <label>
                  <span>Username atau User ID Pemain</span>
                  <input className="input" placeholder="contoh: alice" value={adminAdjustForm.userId} onChange={e => setAdminAdjustForm(f => ({ ...f, userId: e.target.value }))} required />
                </label>
                <label>
                  <span>Tipe Transaksi</span>
                  <select className="input" value={adminAdjustForm.txType} onChange={e => setAdminAdjustForm(f => ({ ...f, txType: e.target.value }))}>
                    <option value="ADMIN_ADJUSTMENT">Penyesuaian Saldo (+ / -)</option>
                    <option value="REFUND">Refund (+)</option>
                  </select>
                </label>
                <label>
                  <span>Jumlah Diamonds (+ tambah / - kurang)</span>
                  <input type="number" className="input" value={adminAdjustForm.amount} onChange={e => setAdminAdjustForm(f => ({ ...f, amount: e.target.value }))} required />
                </label>
                <label>
                  <span>Alasan Audit (Wajib)</span>
                  <input className="input" placeholder="Alasan penyesuaian saldo" value={adminAdjustForm.reason} onChange={e => setAdminAdjustForm(f => ({ ...f, reason: e.target.value }))} required />
                </label>
              </div>
              <button type="submit" className="btn btn--primary">Eksekusi Penyesuaian Saldo</button>
            </form>
          )}

          {adminSubTab === 'logs' && (
            <div className="shop-section">
              <div className="card tx-table-wrap">
                <h4>Transaksi Diamonds Terbaru</h4>
                <table className="tx-table">
                  <thead>
                    <tr><th>Waktu</th><th>Pemain</th><th>Tipe</th><th>Jumlah</th><th>Keterangan</th></tr>
                  </thead>
                  <tbody>
                    {(adminOverview?.transactions || []).slice(0, 25).map(t => (
                      <tr key={t.id}>
                        <td>{formatDateTime(t.createdAt)}</td>
                        <td>{t.username}</td>
                        <td>{t.txType}</td>
                        <td className={t.amount >= 0 ? 'tx-plus' : 'tx-minus'}>{t.amount >= 0 ? `+${t.amount}` : t.amount} 💎</td>
                        <td>{t.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="card tx-table-wrap">
                <h4>Log Notifikasi Pembayaran</h4>
                <table className="tx-table">
                  <thead>
                    <tr><th>Waktu</th><th>Order ID</th><th>Sig Valid</th><th>Result</th><th>Status Proses</th></tr>
                  </thead>
                  <tbody>
                    {(adminOverview?.callbackLogs || []).slice(0, 20).map(l => (
                      <tr key={l.id}>
                        <td>{formatDateTime(l.createdAt)}</td>
                        <td className="code-text">{l.orderId || '-'}</td>
                        <td>{l.signatureValid ? '✅ Valid' : '❌ Ditolak'}</td>
                        <td>{l.resultCode || '-'}</td>
                        <td>{l.processingStatus} — <span className="muted">{l.notes}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
