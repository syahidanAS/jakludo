import { formatIdr } from '../utils';
import { openDokuCheckout } from '../payment';

export default function DuitkuPaymentPanel({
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
