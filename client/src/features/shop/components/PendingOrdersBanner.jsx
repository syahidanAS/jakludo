import { formatIdr } from '../utils';

export default function PendingOrdersBanner({ orders, checkingOrderId, onOpenInstruction, onVerifyOrder, onCancelOrder }) {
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
