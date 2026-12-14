# Deploy Production

Server production adalah mini PC di belakang Cloudflare Tunnel, jadi GitHub tidak bisa masuk ke server.
Deploy dijalankan oleh **self-hosted runner** GitHub Actions yang terpasang di mini PC itu. Runner hanya
membuat koneksi keluar ke GitHub, tanpa port yang dibuka.

## Alur

1. Merge ke `main`, lalu push tag release: `git tag v1.2.3 && git push origin v1.2.3`.
2. Workflow `CD` (`.github/workflows/cd.yml`) menjalankan build dan tes di runner GitHub biasa.
3. Bila lulus, job `deploy` jalan di runner mini PC. Job ini mengambil tag ke folder aplikasi
   (`PROD_APP_DIR`), lalu menjalankan `cd.sh v1.2.3` dari versi tag itu.
4. `cd.sh` memastikan commit tag ada di `main`, checkout tag, build `devgate/playgo:latest` selagi
   container lama tetap jalan, mengganti container, lalu menunggu `/health`. Bila tidak sehat, image dan
   commit sebelumnya dipulihkan.

## Setup sekali

### Di mini PC

1. Siapkan folder aplikasi: clone repo dan isi `.env`. Path folder ini dipakai sebagai `PROD_APP_DIR`.
2. Buat user khusus runner (mis. `github-runner`) yang masuk grup `docker` dan bisa menulis ke folder
   aplikasi. Jangan jalankan runner sebagai root.
3. Pasang runner: GitHub repo > Settings > Actions > Runners > New self-hosted runner > Linux, lalu ikuti
   perintah unduh dan `./config.sh` yang ditampilkan. Saat ditanya label, isi `playgo-production`.
   Runner butuh Linux berbasis glibc (Debian, Ubuntu, Fedora, dll.).
4. Jadikan service supaya jalan otomatis setelah reboot: `sudo ./svc.sh install github-runner && sudo ./svc.sh start`.

Kebutuhan di server: `bash`, `git`, `base64`, `docker` dengan `docker compose` v2. `flock` opsional.

### Di GitHub

1. Settings > Secrets and variables > Actions > Variables: buat `PROD_APP_DIR`, isinya path folder aplikasi.
2. Settings > Environments: buat environment `production`. Opsional: aktifkan "Required reviewers" bila
   setiap deploy harus disetujui dulu.

## Keamanan runner (wajib dibaca karena repo public)

Self-hosted runner menjalankan kode dari workflow di server production. Di repo public, pull request dari
fork bisa membawa workflow sendiri yang meminta `runs-on: [self-hosted, playgo-production]`. Bila workflow
itu jalan, kode orang lain dieksekusi di mini PC dengan akses Docker. Untuk mencegahnya:

- Settings > Actions > General > "Fork pull request workflows from outside collaborators": pilih
  **Require approval for all outside collaborators**. Jangan menyetujui run dari PR fork yang mengubah
  `.github/workflows/`.
- Workflow `CD` hanya dipicu push tag. Push tag hanya bisa dilakukan orang dengan akses tulis.
- Lebih aman lagi bila repo dijadikan private, atau runner dipindah ke organisasi dengan runner group
  yang dibatasi ke workflow `CD` saja.
- Runner memakai user non-root. Grup `docker` tetap setara akses root di mesin itu, jadi batasi siapa yang
  punya akses tulis ke repo.

## Operasional

- **Deploy manual tag tertentu:** dari folder aplikasi, `bash cd.sh v1.2.3`.
- **Ulang deploy yang gagal:** GitHub > Actions > run `CD` tag itu > Re-run failed jobs.
- **Rollback manual:** `docker tag devgate/playgo:previous devgate/playgo:latest && docker compose up -d jakludo`.
  Migrasi database tidak ikut dibatalkan.
- **Downtime:** beberapa detik saat container diganti. Room yang sedang main dipulihkan dari snapshot.
