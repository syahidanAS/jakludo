import { useState } from 'react';
import Icon from './Icon';

const DISMISS_KEY = 'playgo_pwa_fab_dismissed';

function readDismissed() {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Floating PWA install button shown on the main hub/lobby screens.
 */
export default function FloatingInstallButton({ visible, isInstalled, onInstall }) {
  const [dismissed, setDismissed] = useState(readDismissed);

  if (!visible || isInstalled || dismissed) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Ignore storage errors in restricted contexts
    }
  };

  return (
    <div className="pwa-fab" role="region" aria-label="Install aplikasi PlayGo">
      <button
        type="button"
        className="pwa-fab__btn"
        onClick={onInstall}
        aria-label="Install Game PlayGo ke perangkat"
      >
        <span className="pwa-fab__icon" aria-hidden="true">
          <Icon name="install" size={18} />
        </span>
        <span className="pwa-fab__text">
          <strong>Install Game</strong>
          <span className="pwa-fab__sub">Main lebih cepat</span>
        </span>
      </button>
      <button
        type="button"
        className="pwa-fab__close"
        onClick={handleDismiss}
        aria-label="Tutup tombol install"
        title="Sembunyikan sementara"
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
