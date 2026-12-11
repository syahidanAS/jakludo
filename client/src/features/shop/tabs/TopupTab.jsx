import Icon from '../../../shared/components/Icon';
import { sound } from '../../../shared/audio/sound';
import UnifiedTopupSection from '../components/UnifiedTopupSection';
import PendingOrdersBanner from '../components/PendingOrdersBanner';

export default function TopupTab({
  topupMode,
  setTopupMode,
  diamondPackages,
  selectedPkg,
  setSelectedPkgId,
  duitkuMethods,
  paymentMethod,
  setPaymentMethod,
  selectedMethodObj,
  activePayment,
  setActivePayment,
  verifyingPayment,
  checkingOrderId,
  copiedField,
  copyToClipboard,
  verifyDiamondOrder,
  cancelDiamondOrder,
  launchMidtransSnapForPayment,
  currentUser,
  onOpenAuth,
  creatingOrderPkgId,
  handleCreateDiamondTopup,
  legacyPackages,
  selectedCoinPkg,
  setSelectedCoinPkgId,
  verifyLegacyCoinsOrder,
  cancelLegacyCoinsOrder,
  topupLegacyId,
  handleLegacyTopup,
  combinedPaymentOrders,
  verifyOrderFromHistory,
  cancelOrderFromHistory,
  openOrderInstruction
}) {
  return (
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
  );
}
