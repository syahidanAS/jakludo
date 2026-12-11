# PRD JakLudo dan Workflow Engineering

**Status:** Draft berbasis kondisi repo  
**Tanggal:** 10 Desember 2026  
**Sumber:** README, DEPLOYMENT, DESIGN, package.json, dan struktur kode saat ini. Ini bukan spesifikasi bisnis yang disetujui pemilik produk.

## 1. Ringkasan

JakLudo adalah platform permainan sosial berbasis web. Pengguna bermain Ludo multiplayer realtime, dengan akun, grup dan pertemanan, leaderboard, serta beberapa permainan tambahan. Server Node.js/Express/Socket.IO menjadi sumber kebenaran game; React/Vite menyediakan antarmuka. PostgreSQL menyimpan data produksi; MinIO menyimpan media grup.

Dokumen ini menangkap produk yang terlihat di repository, bukan menjanjikan seluruh fitur yang tercantum telah diverifikasi di produksi. Perubahan scope bisnis, monetisasi, target pengguna, metrik dan komitmen rilis memerlukan persetujuan product owner.

## 2. Pengguna dan kebutuhan

- **Pemain kasual via ponsel:** membuat atau bergabung ke room, memahami giliran, bermain tanpa kehilangan state saat koneksi terputus.
- **Pemain terdaftar:** menjaga akun dan progres, berinteraksi dengan teman/grup, melihat peringkat dan hadiah.
- **Administrator:** mengelola pengguna, room, keuangan, konten/fitur yang tersedia di CMS serta mengawasi room dengan otorisasi.
- **Operator:** menjalankan aplikasi dengan konfigurasi database, backup, migrasi dan penyimpanan media yang jelas.

## 3. Ruang lingkup produk (inventaris kode/dokumentasi)

### P0: pengalaman permainan

- Ludo multiplayer realtime, room hingga empat pemain manusia/bot, aturan permainan dan dadu server-authoritative.
- Lobby, berbagi kode/tautan room, identitas pemain, status koneksi/reconnect.
- Antarmuka responsif, kontrol keyboard/touch yang layak, serta status loading, kosong dan error.

### P1: akun dan sosial

- Registrasi/login dan profil pemain.
- Teman, status online, grup dengan peran, undangan match dan chat grup.
- Leaderboard, item/skin, hadiah mingguan/referral sesuai fitur yang aktif di konfigurasi.
- Foto dan voice note grup melalui bucket privat MinIO bila layanan dikonfigurasi.

### P1: permainan tambahan

- Chess Master, Snakes & Ladders, Monster Quiz dan Echo. Aturan, akses dan status ketersediaannya mengikuti implementasi aktual per modul.

### P1: operasional/admin

- CMS/admin terautentikasi dan dibatasi berdasarkan izin.
- PostgreSQL migrations, jalur impor legacy yang didokumentasikan dan backup.
- Build client/admin, health/deploy mengikuti DEPLOYMENT.md.

### Di luar scope yang dapat disimpulkan

SLA, target MAU/retensi/konversi, anggaran, jadwal rilis, dukungan platform native, kebijakan moderasi/SLA support, serta provider pembayaran produksi. Repo tidak menetapkan nilai-nilai tersebut.

## 4. Prinsip UX dan desain

- Acuan visual utama [DESIGN.md](DESIGN.md): papan Ludo hangat, identitas empat warna, tipografi Fredoka/Nunito, mobile-first.
- Papan tetap fokus utama; motion hanya memberi umpan balik permainan.
- Jangan membuat klaim statistik, keamanan, pembayaran, atau dukungan yang belum dibuktikan.
- Tiap aksi pengguna harus punya hasil/error yang dapat dipahami, termasuk disconnect dan room tidak valid.

## 5. Kriteria penerimaan produk

- [ ] Dua atau lebih klien dapat membuat/bergabung room dan menerima state permainan server yang konsisten.
- [ ] Room mematuhi kapasitas dan validasi aturan; klien tidak dapat memaksakan hasil dadu/gerakan.
- [ ] Pemain dapat mengetahui room, giliran, status koneksi dan hasil aksi utama.
- [ ] Endpoint dan event terlindungi autentikasi/otorisasi/rate limit sesuai sensitivitasnya.
- [ ] Fitur sosial membatasi akses berdasarkan membership/role; media privat hanya dapat diakses melalui otorisasi/presigned URL.
- [ ] UI dapat digunakan pada breakpoint ponsel dan desktop serta menangani loading/empty/error.
- [ ] Migrasi dapat diterapkan pada PostgreSQL baru tanpa merusak data; prosedur backup/restore didokumentasikan dan diuji sebelum rilis.

## 6. Kualitas dan definisi selesai

Sebuah perubahan dianggap selesai ketika acceptance criteria khususnya terpenuhi, tes relevan lulus, `npm test` lulus, `npm run build` lulus untuk perubahan UI/build, keamanan/otorisasi dan migrasi diperiksa bila tersentuh, dokumentasi/env example diperbarui, dan reviewer dapat menelusuri bukti verifikasi. Untuk perubahan produksi berisiko, staging dan prosedur rollback juga diverifikasi. CI adalah gate otomatis; keberhasilan lokal saja bukan bukti bahwa CI remote telah berjalan.

## 7. Risiko dan pertanyaan terbuka

1. Apa prioritas produk resmi: Ludo inti, sosial, Echo, permainan tambahan, atau monetisasi?
2. Provider dan kebijakan pembayaran produksi apa yang disetujui, termasuk refund, webhook dan rekonsiliasi?
3. Target ketersediaan, retensi data, pemulihan backup (RPO/RTO) dan moderasi konten apa yang diwajibkan?
4. Apakah semua mini-game setara prioritas atau ada yang eksperimental/akan dihentikan?
5. Siapa yang menyetujui perubahan hadiah, harga, probabilitas, kampanye dan balance game?

Jangan mengisi pertanyaan ini dengan asumsi sebagai requirement final.

## 8. Workflow engineering

1. Baca `AGENT.md`, spesifikasi relevan dan implementasi aktual sebelum mengubah kode.
2. Untuk pekerjaan fitur, tulis tujuan, pengguna, alur utama, acceptance criteria dan batasan; tandai keputusan asumsi.
3. Ubah scope terkecil yang menyelesaikan kebutuhan; jangan menghapus data lokal atau mengubah konfigurasi produksi tanpa izin.
4. Tambahkan/perbarui tes untuk perilaku dan regresi. Jalankan `npm test`, serta build/lint/typecheck yang relevan (`npm run build` untuk build utama).
5. Periksa diff, rahasia, migrasi, otorisasi, logging dan dokumentasi. Laporkan hasil aktual, termasuk tes gagal/tidak dijalankan.
6. Commit, push, membuka PR, deploy atau menjalankan tindakan berdampak eksternal hanya jika diminta/diotorisasi.
7. Bila tersedia beberapa model, ikuti [MODEL-WORKFLOW.md](MODEL-WORKFLOW.md) untuk pembagian kerja dan pemilihan model.

Lihat instruksi operasional dan keputusan implementasi di [AGENT.md](AGENT.md).
