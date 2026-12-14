import Modal from '../shared/components/Modal';
import Icon from '../shared/components/Icon';
import { sound } from '../shared/audio/sound';

// Dialog hasil verifikasi tautan email (status: memuat, berhasil, atau gagal).
export default function VerifyEmailModal({ verifyEmailModal, onClose, onResend, onOpenAuthPage }) {
  return (
    <Modal
      isOpen={Boolean(verifyEmailModal)}
      onClose={onClose}
      size="sm"
      icon={verifyEmailModal?.status === 'success' ? 'check' : 'mail'}
      title={
        verifyEmailModal?.status === 'success'
          ? 'Email Terverifikasi'
          : verifyEmailModal?.status === 'error'
            ? 'Verifikasi Email Gagal'
            : 'Memverifikasi Email...'
      }
    >
      {verifyEmailModal && (
        <div className="auth-verify-card" role="status">
          <div className="auth-verify-card__icon" aria-hidden="true">
            {verifyEmailModal.status === 'loading' ? (
              <span className="spinner" />
            ) : (
              <Icon name={verifyEmailModal.status === 'success' ? 'check' : 'mail'} size={28} />
            )}
          </div>
          <p className="auth-verify-card__desc">{verifyEmailModal.message}</p>
          {verifyEmailModal.maskedEmail && verifyEmailModal.status !== 'loading' && (
            <div className="auth-verify-card__email">{verifyEmailModal.maskedEmail}</div>
          )}
          {verifyEmailModal.resendNotice && (
            <p className="alert alert--info" role="status">{verifyEmailModal.resendNotice}</p>
          )}
          <div className="auth-verify-card__actions">
            {verifyEmailModal.status === 'error' && verifyEmailModal.email && (
              <button
                type="button"
                className="btn btn--primary btn--block"
                disabled={verifyEmailModal.resendLoading}
                onClick={onResend}
              >
                {verifyEmailModal.resendLoading ? 'Mengirim Ulang...' : 'Kirim Ulang Email Verifikasi'}
              </button>
            )}
            {verifyEmailModal.status === 'error' && (
              <button
                type="button"
                className="btn btn--secondary btn--block"
                onClick={() => {
                  onClose();
                  onOpenAuthPage();
                }}
              >
                Buka Halaman Masuk
              </button>
            )}
            {verifyEmailModal.status === 'success' && (
              <button
                type="button"
                className="btn btn--primary btn--block"
                onClick={() => {
                  sound.playClick();
                  onClose();
                }}
              >
                Mulai Bermain di PlayGo
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}