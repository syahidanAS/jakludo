# Instruksi Agen Repository

Instruksi ini berlaku untuk agen coding yang bekerja di repository JakLudo.

## Sumber acuan

- `PRD.md`: konteks produk dan acceptance criteria tingkat tinggi. Draft ini diinferensikan dari repo, bukan spesifikasi resmi product owner.
- `DESIGN.md`: arah visual wajib untuk perubahan UI.
- `README.md`, `DEPLOYMENT.md`, `.env.example`, `package.json`, tes dan source code: panduan teknis; kode dan konfigurasi aktual menjadi acuan perilaku saat ini.
- `MODEL-WORKFLOW.md`: aturan pembagian tugas dan pemilihan model jika multi-model tersedia.
- Jika dokumen bertentangan dengan implementasi, jangan menganggap fitur selesai atau diam-diam mengubahnya. Jelaskan konflik dan pilih perubahan minimal yang diminta.

## Sebelum mengubah kode

1. Pahami permintaan, batas perubahan, alur pengguna dan acceptance criteria. Untuk keputusan produk yang ambigu atau berdampak luas, tanyakan/nyatakan asumsi alih-alih mengarang requirement.
2. Periksa `git status` dan diff terlebih dahulu. Perlakukan perubahan lokal, file untracked dan data di `server/data` sebagai milik pengguna. Jangan reset, checkout, menghapus, membersihkan data atau menimpa file tersebut.
3. Telusuri pola yang sudah ada pada modul, tes, route/event, migrasi dan UI terkait. Hindari refactor tak diminta.
4. Untuk UI, baca `DESIGN.md`; gunakan aset dan arah brand yang sudah ada. Jangan membuat logo/avatar/klaim/fitur fiktif.

## Aturan implementasi

- Pertahankan arsitektur React/Vite pada client dan Node/Express/Socket.IO pada server. Validasi dan aturan otoritatif harus ada di server, bukan dipercayakan kepada client.
- Terapkan autentikasi, otorisasi per resource/role, validasi input, rate limit dan penanganan error secara konsisten dengan modul yang berdekatan.
- Perubahan skema database harus berupa migrasi baru, kompatibel dengan deployment, aman untuk data lama, dan diuji. Jangan mengedit migrasi yang sudah diterapkan kecuali diminta khusus dan dampaknya jelas.
- Jangan mencetak kredensial, token, data pemain sensitif, atau payload privat ke log. Jangan menambahkan secret ke kode, tes, dokumen, atau commit.
- Jangan membuat panggilan eksternal, charge/refund, pengiriman email massal, perubahan data produksi, deploy atau push tanpa otorisasi eksplisit.
- Perubahan UI wajib menjaga responsive layout, akses keyboard/focus, label aksesibel, reduced motion, status loading/empty/error dan kontrol yang berfungsi.
- Jangan menambah dependency kecuali perlu; jelaskan alasan dan dampak ketika menambah/mengubah dependency.

## Verifikasi

Jalankan verifikasi sesuai scope:

```sh
npm test
npm run build
git diff --check
```

- Tes yang menyentuh modul tertentu boleh dijalankan lebih dulu, tetapi jangan menggantikan suite penuh ketika sesuai dan memungkinkan.
- Untuk UI, cek perilaku kontrol yang berubah dan breakpoint relevan bila browser tersedia. Jangan mengklaim pemeriksaan yang tidak benar-benar dilakukan.
- Untuk DB/integrasi, gunakan layanan dan data lokal/temporer terisolasi. Jangan mengandalkan atau memodifikasi database runtime pengguna.
- Jika tes gagal, laporkan nama tes, penyebab yang diketahui, dan apakah kegagalan terkait perubahan. Jangan menyatakan selesai dengan menyembunyikan kegagalan.

## Penutupan tugas

Jawab ringkas dalam bahasa pengguna: apa yang berubah, file penting, hasil tes/build, risiko atau pekerjaan yang belum terverifikasi. Bedakan bukti dari dugaan. Jangan commit/push atau buat PR kecuali diminta.

## Peta repository

- `client/src`: aplikasi pemain; `client/src/admin`: aplikasi admin.
- `server`: HTTP/socket, database, game, sosial, admin dan domain backend.
- `server/core/db/migrations`: skema PostgreSQL berurutan.
- `server/**/*.test.js`: tes Node.js.
- `DESIGN.md`, `README.md`, `DEPLOYMENT.md`: desain dan dokumentasi operasional.
