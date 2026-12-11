export const ADMIN_MODULES = [
  {
    id: 'overview',
    path: '/admin',
    group: 'Operasional Inti',
    label: 'Ringkasan',
    subtitle: 'Statistik platform, kesehatan server, dan aktivitas terbaru',
    icon: 'grid',
    ready: true
  },
  {
    id: 'users',
    path: '/admin/users',
    group: 'Operasional Inti',
    label: 'Manajemen User',
    subtitle: 'CRUD akun pemain & admin, saldo, inventaris, dan kontrol sesi',
    icon: 'users',
    ready: true
  },
  {
    id: 'rooms',
    path: '/admin/rooms',
    group: 'Operasional Inti',
    label: 'Room Aktif',
    subtitle: 'Monitoring realtime room JakLudo, Quiz, Chess Master & Ular Tangga',
    icon: 'radio',
    ready: true
  },
  {
    id: 'finance',
    path: '/admin/finance',
    group: 'Operasional Inti',
    label: 'Transaksi & Keuangan',
    subtitle: 'Order top-up, verifikasi gateway, ledger mutasi, webhook & penyesuaian saldo',
    icon: 'wallet',
    ready: true
  },
  {
    id: 'economy',
    path: '/admin/economy',
    group: 'Operasional Inti',
    label: 'Ekonomi Toko',
    subtitle: 'Kurs Coins ↔ Diamonds, paket top-up, skin Ludo, penyesuaian saldo, dan log pembayaran',
    icon: 'layers',
    ready: true
  },
  {
    id: 'email-queue',
    path: '/admin/email-queue',
    group: 'Operasional Inti',
    label: 'Antrean Email',
    subtitle: 'Kelola antrean notifikasi email pertemanan, pantau kegagalan, dan kirim ulang manual',
    icon: 'mail',
    ready: true
  },
  {
    id: 'feedback',
    path: '/admin/feedback',
    group: 'Operasional Inti',
    label: 'Rating & Ulasan',
    subtitle: 'Kelola rating bintang 1-5, saran & kritik pemain secara realtime, serta broadcast email ulasan',
    icon: 'star',
    ready: true
  },
  {
    id: 'weekly-rewards',
    path: '/admin/weekly-rewards',
    group: 'Game Management',
    label: 'Weekly Rewards',
    subtitle: 'Konfigurasi Global, Daily Roulette, Weekly Streak, Mystery Box, Kampanye & Ekonomi',
    icon: 'gift',
    ready: true
  },
  {
    id: 'echo',
    path: '/admin/echo',
    group: 'Game Management',
    label: 'ECHO Companion',
    subtitle: 'Kelola Spesies Echo, Lokasi Eksplorasi, Material, Toko Kosmetik, Memori & Analitik',
    icon: 'gift',
    ready: true
  },
  {
    id: 'security',
    path: '/admin/security',
    group: 'Modul Berikutnya',
    label: 'Audit & Pengaturan',
    subtitle: 'Pengaturan sistem, moderasi referral, dan riwayat audit terpusat',
    icon: 'shield',
    ready: false
  }
];

export function resolveModuleFromPath(pathname) {
  const clean = String(pathname || '/admin').replace(/\/+$/, '') || '/admin';
  const found = ADMIN_MODULES.find(m => m.path === clean && m.ready);
  return found ? found.id : 'overview';
}
