// Util pembayaran top-up: membuka Midtrans Snap dan checkout DOKU. Dipakai ShopModal dan panel pembayaran.

export const DEFAULT_MIDTRANS_METHODS = [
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

export function openMidtransSnap({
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

export function openDokuCheckout(paymentUrl) {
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
