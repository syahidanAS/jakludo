// Helper murni fitur toko: format angka/tanggal, label status, dan penentuan tab awal. Tanpa state React.

export function formatIdr(value) {
  return `Rp ${Number(value || 0).toLocaleString('id-ID')}`;
}

export function formatDateTime(iso) {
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

export function txTypeLabel(type) {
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

export function orderStatusMeta(status) {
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

export function methodCategoryLabel(category) {
  if (category === 'snap') return 'Snap';
  if (category === 'qris') return 'QRIS';
  if (category === 'ewallet') return 'E-Wallet';
  return 'VA Bank';
}

export function activeRoomGameLabel(key) {
  if (key === 'ludo') return 'JakLudo';
  if (key === 'quiz') return 'Monster Quiz Battle';
  if (key === 'chess') return 'Chess Master';
  if (key === 'snakes') return 'Ular Tangga';
  return '';
}

export function resolveInitialTab(initialTab, initialGame, activeRoomGame = null, inActiveLudoMatch = false) {
  const allowSkins = !activeRoomGame || activeRoomGame === 'ludo';
  if (initialTab === 'diamonds') return { tab: 'topup', mode: 'diamonds' };
  if (initialTab === 'coins') return { tab: 'topup', mode: 'coins' };
  if (['skins', 'items', 'topup', 'wallet'].includes(initialTab)) {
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
