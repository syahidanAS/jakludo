import { formatDateTime, formatIdr, orderStatusMeta, txTypeLabel } from '../utils';

export default function WalletTab({
  currentUser,
  onOpenAuth,
  diamonds,
  points,
  wallet,
  combinedPaymentOrders,
  copyToClipboard,
  historySubTab,
  setHistorySubTab,
  transactions,
  txTypeFilter,
  setTxTypeFilter,
  checkingOrderId,
  openOrderInstruction,
  verifyOrderFromHistory,
  cancelOrderFromHistory
}) {
  return (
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
  );
}
