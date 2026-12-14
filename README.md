# JakLudo — React + Socket.IO

Game Ludo multiplayer realtime dengan React/Vite di sisi klien dan Node/Express/Socket.IO di sisi server. Room dibuat oleh server dan undangan memakai URL `?room=KODEROOM`. Satu room maksimal 4 pemain (manusia atau bot).

## Menjalankan secara lokal

Butuh Node.js 20+ dan PostgreSQL (opsional untuk test lokal, wajib untuk produksi lewat `DATABASE_URL`). Gunakan Node.js 24 untuk menyamai Docker dan CI.

```bash
npm ci
cp .env.example .env
# Sesuaikan DATABASE_URL di .env, lalu jalankan migrasi:
npm run db:migrate
npm run dev
```

Buka http://localhost:5173. Untuk mencoba multiplayer, buka URL yang sama di beberapa profil browser atau perangkat.

## Test

```bash
npm test
```

`npm test` menjalankan semua suite yang ditemukan oleh `node:test`, termasuk aturan main di `server/modules/ludo/rules.test.js` dan integrasi socket/HTTP di `server/test/server.test.js`. Runner mengabaikan konfigurasi aplikasi dari shell dan `.env` lokal. Tes integrasi memakai folder data sementara. GitHub Actions menjalankan tes dan build pada pull request serta push ke `main`.

## Production

```bash
npm run build
npm start
```

Server melayani folder `dist` dan Socket.IO pada `PORT` (default 5172). Panduan Docker + Nginx ada di [DEPLOYMENT.md](DEPLOYMENT.md).

Variabel lingkungan dibaca sekali lewat `load()` di `server/core/config/index.js`; tiap variabel cukup satu baris beserta default-nya, mis. `port: str(env.PORT, 5172)`. Kode server membaca `config.db.poolConfig`, `config.payments.gateway`, dan seterusnya, bukan `process.env`. Daftar lengkap beserta keterangannya ada di [.env.example](.env.example). Variabel yang paling sering diubah:

| Variabel | Default | Kegunaan |
| :--- | :--- | :--- |
| `PORT` | `5172` | Port HTTP/Socket.IO |
| `TRUST_PROXY` | `0` | Set `1` jika di belakang Nginx agar rate limit login memakai IP asli |
| `CORS_ORIGIN` | kosong | Daftar origin (dipisah koma) bila klien di-host di domain lain |
| `PUBLIC_URL` | kosong | URL publik situs (canonical, sitemap, email, URL kembali pembayaran) |
| `DATABASE_URL` | kosong | URL koneksi PostgreSQL (`postgresql://user:pass@host:5432/jakludo`); diabaikan bila `PGHOST` diisi |
| `PGHOST` | kosong (`postgres` di Docker Compose) | Host PostgreSQL; kredensial memakai `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `jakludo` / `jakludo_secret` / `jakludo` | Kredensial container postgres. Ganti password di production |
| `PGSSLMODE` | kosong | Set `require` atau `verify-full` jika PostgreSQL mewajibkan koneksi SSL |
| `JAKLUDO_DATA_DIR` | `server/data` | Folder data untuk backup & sumber migrasi otomatis `jakludo.db` lama |
| `S3_ENDPOINT` | kosong | Endpoint internal/publik MinIO S3 (`https://minio.contoh.com`) untuk unggah foto & voice note grup |
| `S3_PUBLIC_ENDPOINT` | `S3_ENDPOINT` | Endpoint publik MinIO yang dipakai menandatangani presigned URL untuk browser pemain |
| `S3_ACCESS_KEY` | kosong | Access Key MinIO S3 |
| `S3_SECRET_KEY` | kosong | Secret Key MinIO S3 |
| `S3_BUCKET` | `jakludo` | Nama bucket privat di MinIO |
| `S3_REGION` | `us-east-1` | Region S3 / MinIO |
| `S3_FORCE_PATH_STYLE` | `true` | Path-style URL untuk kompatibilitas MinIO |
| `PAYMENT_GATEWAY` | `midtrans` | Gateway aktif: `midtrans`, `doku`, atau `duitku` |
| `RECAPTCHA_MIN_SCORE` | `0.5` | Skor minimum reCAPTCHA v3 |

## Fitur Sosial, Grup & MinIO Media

- **Pertemanan & Undangan Match (`username`)**: Pemain terdaftar dapat menambah teman menggunakan `username`, melihat status online realtime, dan mengundang teman atau anggota grup langsung ke dalam lobby room.
- **Grup & Peran (`owner`, `admin`, `member`)**:
  - Semua anggota (`owner`, `admin`, `member`) dapat mengundang pemain lain ke grup melalui `username`.
  - `owner` (pembuat grup) dapat mengangkat/menurunkan `admin`, mengubah nama grup, mengeluarkan anggota, dan membubarkan grup.
  - `admin` dapat mengubah nama grup dan mengeluarkan `member` biasa.
- **Chat Grup, Foto & Voice Note Terkompresi (MinIO S3)**:
  - **Kompresi 2 Lapis**: Foto diperkecil di sisi browser (Canvas WebP maks 1600px, kualitas 0.75) lalu divalidasi & dikompres ulang di server dengan `sharp` (WebP kualitas 75, orientasi otomatis, tanpa EXIF). Voice note direkam di browser dengan `MediaRecorder` Opus 24 kbps (maks 2 menit) lalu dikompres ulang di server dengan `ffmpeg` (`libopus` 24 kbps mono WebM).
  - **Bucket Privat + Presigned URL**: File disimpan di bucket MinIO privat pada key `groups/<groupId>/<yyyy-mm>/<uuid>.<ext>` dan diakses melalui *presigned GET URL* berumur 10 menit yang hanya diberikan kepada anggota grup.
- **Match Khusus Grup & Leaderboard Grup**: Anggota grup dapat membuat room khusus grup (`room:create` dengan `groupId`). Hanya anggota grup tersebut yang dapat bergabung dan kartu undangan otomatis dikirim ke chat grup. Selain itu, aturan main, dadu, dan poin sama persis dengan room biasa (poin per peringkat + bonus harian, masuk leaderboard global). Leaderboard grup menampilkan skor anggota grup dari leaderboard yang sama.

## Migrasi Database (SQLite -> PostgreSQL)

Saat pertama kali dijalankan dengan `DATABASE_URL`, server otomatis:
1. Menerapkan seluruh file skema SQL di `server/core/db/migrations/*.sql` (dilacak pada tabel `schema_migrations` dengan PostgreSQL *advisory lock*).
2. Jika menemukan file SQLite lama (`server/data/jakludo.db`) atau JSON lama, seluruh data (`users`, `user_items`, `sessions`, `leaderboard`, `rooms`) otomatis dipindahkan ke PostgreSQL dalam satu transaksi idempoten, lalu file lama diubah namanya menjadi `jakludo.db.migrated-<timestamp>`.

Kamu juga bisa menjalankan migrasi atau mengecek status secara manual:
```bash
npm run db:migrate                              # jalankan skema + impor server/data/jakludo.db
node server/core/db/migrate.js --from-sqlite path.db    # impor eksplisit dari file SQLite tertentu
npm run db:status                               # cek versi migrasi & jumlah baris di PostgreSQL
npm run backup                                  # backup PostgreSQL (pg_dump / JSON)
```

## Aturan dadu

Dadu JakLudo bukan dadu random murni. Tujuannya tiga hal sekaligus:

1. **Adil**: tiap angka tetap keluar sekitar 1/6 dalam jangka panjang, dan keberuntungan antar pemain dalam satu permainan tidak timpang.
2. **Tidak terlalu random**: tidak ada pemain yang menunggu puluhan lemparan untuk keluar markas.
3. **Tidak gampang ditebak**: pemain yang mencatat semua lemparannya tetap tidak bisa yakin angka berikutnya.

Kodenya ada di `server/modules/ludo/rules.js` (`captureFaces`, `diceWeights`, `rollWeighted`) dan dipanggil dari `handleRoll` di `server/modules/ludo/engine.js`. Semua pengaturan ada di `DICE` pada `server/modules/ludo/config.js`.

Aturan ini berlaku sama untuk room biasa dan room grup.

### Rumus

Setiap lemparan, server menghitung bobot untuk angka 1–6, lalu mengambil satu angka dengan sumber acak `crypto`:

```
bobot(f) = e^(beta × (n/6 − jumlah f yang sudah keluar))      koreksi defisit
         × (1 + gamma) × chainDecay^streak  jika f bisa makan  dorongan makan yang meluruh
```

- `n` = jumlah lemparan pemain itu di permainan ini.
- `streak` = berapa kali pemain itu makan berturut-turut di lemparannya sendiri. Rantai putus setiap kali lemparannya tidak makan, termasuk lemparan tanpa langkah dan hangus 3× angka 6.
- Kenaikan peluang angka makan dibatasi `maxAdd` poin persen.

| Pengaturan | Nilai | Arti | Nilai netral |
|---|---|---|---|
| `beta` | 0,3 | kekuatan koreksi defisit | 0 |
| `gamma` | 0,1 | dorongan untuk angka yang bisa memakan lawan | 0 |
| `maxAdd` | 0,02 | kenaikan maksimum peluang makan (2 poin persen) | 1 |
| `chainDecay` | 0,5 | pengali tiap makan beruntun | 1 |

`beta: 0, gamma: 0, chainDecay: 1` = dadu random murni seperti dulu.

Catatan lemparan (`diceStats`) disimpan per pemain, di-reset saat permainan mulai, ikut snapshot room di SQLite, dan **tidak dikirim ke klien**.

### 1. Koreksi defisit

Angka yang jarang keluar untuk pemain itu di permainan ini mendapat bobot sedikit lebih besar. Peluangnya tetap acak di setiap lemparan, tapi nasib buruk yang panjang pelan-pelan dikoreksi.

Simulasi 400–600 ribu lemparan per skema, satu permainan dihitung 50 lemparan per pemain:

| Skema | Permainan 4 pemain timpang 2×* | Terlama menunggu keluar markas | Tebakan terbaik benar** | Lemparan bisa ditebak ≥ 40% yakin |
|---|---|---|---|---|
| Random murni (dulu) | 48,5–51,8% | 35–42 lemparan | 16,7% | 0% |
| Kantong 1–6 dikocok | 0% | 9 | 40,8% | 33,3% |
| Kantong 12, sisakan 3 | 8,2% | 17 | 26,2% | 14,1% |
| Random teredam | 32,5% | 23 | 20,5% | 0% |
| Defisit β 0,20 | 5,8% | 28 | 22,2% | 0% |
| **Defisit β 0,30 (dipakai)** | **1,3%** | **22** | **24,1%** | **0,3%** |
| Defisit β 0,45 | 0,1% | 20 | 26,3% | 2,8% |

\* satu pemain mendapat angka 6 minimal dua kali lipat pemain lain.
\*\* penebak sempurna yang tahu rumus dan seluruh riwayat lemparan pemain itu; ini batas atas.

Kenapa "tebakan benar 24%" aman: di Ludo pemain wajib melempar setiap giliran, jadi tidak ada keputusan yang bisa memanfaatkan tebakan. Pemain biasa yang tidak mencatat semua lemparannya tetap menebak di sekitar 16,7%.

### 2. Dorongan makan yang meluruh

Sebelum dadu keluar, server mencari angka yang membuat salah satu bidak memakan bidak lawan (`captureFaces`). Bidak lawan yang terlindungi tidak dihitung: bidak di petak start warnanya sendiri, atau di petak bintang saat safe zone aktif.

Dorongannya sengaja kecil supaya makan tidak terasa "sudah diatur", dan pengalinya turun setengah setiap kali pemain makan beruntun:

| Makan beruntun sebelumnya | Pengali | Peluang jika 1 angka bisa makan | Peluang jika 2 angka bisa makan |
|---|---|---|---|
| 0 (makan pertama) | 1,1 | 18,0% (normal 16,7%) | 35,3%, kena batas +2 poin (normal 33,3%) |
| 1 (makan kedua) | 0,55 | 9,9% | 21,6% |
| 2 (makan ketiga) | 0,275 | 5,2% | 12,1% |
| 3 (makan keempat) | 0,1375 | 2,7% | 6,4% |

Angka di tabel dihitung tanpa koreksi defisit; di permainan, koreksi defisit menggeser sedikit naik atau turun.

#### Hasil di permainan penuh

Simulasi 3.000 permainan penuh per varian memakai `diceWeights` asli dari `rules.js`: 4 bot dengan AI JakLudo, safe zone aktif, Black Hole mati, bonus giliran dan hangus 3× angka 6 ikut dihitung. "Peluang makan pertama" = dari lemparan yang punya kesempatan makan (dan pemainnya belum makan beruntun), berapa persen yang benar-benar keluar angka makan.

| Dadu | Peluang makan pertama | Korban hampir finish | Makan per permainan | Giliran dengan ≥ 2 makan | Permainan dengan giliran ≥ 3 makan |
|---|---|---|---|---|---|
| Random murni | 22,3% | 24,6% | 35,4 | 3,97 | 38,5% |
| γ 0,4, batas +6 (versi sebelumnya) | 27,1% | 29,2% | 43,9 | 3,90 | 25,5% |
| **γ 0,1, batas +2 (dipakai)** | **24,1%** | **26,4%** | **39,3** | **3,34** | **22,0%** |

"Korban hampir finish" = kesempatan memakan bidak lawan yang sudah di langkah ke-30 atau lebih.

Dengan pengaturan sekarang:

- Peluang makan pertama hanya sekitar 2 poin di atas dadu biasa, jadi tidak bisa ditebak dari posisi bidak.
- Makan 2 dan 3 kali dalam satu giliran lebih jarang daripada dadu random murni.
- Peluang menang tiap kursi tetap sekitar 25%, dan frekuensi tiap angka tetap 16,6–16,7%.
- Kesan "bidak hampir finish selalu dimakan" lebih banyak datang dari bot: AI bot memang mengutamakan memakan bidak lawan yang sudah jauh, sedangkan dadunya tidak membedakan korban.

### Dampak ke aturan lain

- **Hangus 3× angka 6** tetap bisa terjadi, hanya sedikit lebih jarang (sekitar 3,8 → 2,6 per 1.000 lemparan).
- **Keluar markas dengan 1 atau 6**: rata-rata tetap 3 lemparan; kasus terburuk turun dari 35–42 menjadi sekitar 22 lemparan.
- **Lemparan bonus, auto-play (AFK/terputus), dan bot** memakai dadu yang sama.
- **Reconnect dan restart server** tidak mengubah apa pun, karena catatan lemparan ikut snapshot room.

### Menyetel ulang

| Kalau terasa… | Ubah |
|---|---|
| makan terlalu sering secara umum | turunkan `gamma` (mis. 0,05) atau `0` untuk mematikan dorongan |
| makan beruntun masih terlalu sering | turunkan `chainDecay` (mis. 0,4) |
| keberuntungan antar pemain masih timpang | naikkan `beta` (mis. 0,35); di atas 0,45 dadu mulai lebih mudah ditebak |
| ingin kembali ke dadu biasa | `beta: 0, gamma: 0, chainDecay: 1` |

### Batasan

- Semua angka berasal dari simulasi Node.js, bukan data permainan sungguhan. Simulasi permainan penuh memakai 4 bot yang selalu mengejar lawan, jadi jumlah makan bersama pemain manusia akan lebih kecil; perbandingan antar varian tetap berlaku.
- Selisih antar putaran simulasi sekitar ±2 poin persen.
- Black Hole tidak ikut disimulasikan.

## Arsitektur singkat

```
server/
  index.js            bootstrap: menyusun core, route, Socket.IO, inisialisasi PostgreSQL, restore room, shutdown
  core/               infrastruktur bersama, tanpa logika bisnis dan tanpa impor ke modul domain
    config/env.js     pemuat .env dari root repository
    http/app.js       setup Express: CORS, header keamanan, body parser, berkas statis
    http/seo.js       robots.txt, ads.txt, sitemap.xml, dan meta SSR per game
    realtime/io.js    instance Socket.IO dengan opsi yang sama
    realtime/handlers.js  on() (payload aman dari error), allowAction(), logConnection()
    realtime/limiters.js  limiter chat dan reaksi yang dipakai bersama beberapa game
    events.js         bus event di dalam proses
    config/chat.js    batas chat dan daftar reaksi emoji (dipakai lintas game)
    lib/              storage S3, media, limiter, recaptcha, csv
  bootstrap/state.js  composition root: menyusun slice state, DI antar modul, initLocal() dan init() (dipanggil eksplisit)
  core/db/            pool PostgreSQL, antrean query, registri state write-through, dump/load file lokal
  core/rooms/         snapshot room (tabel rooms)
  modules/leaderboard/repository.js, modules/shop/repository.js, modules/payments/repository.js  tabel masing-masing
  core/db/migrate.js   migrasi skema SQL berversi & migrasi data dari SQLite (jakludo.db) ke PostgreSQL
  core/db/migrations/  file skema SQL berurutan (001_initial_schema.sql, dst.)
  core/db/backup.js    backup database tanpa menghentikan server (npm run backup)
  bootstrap/routes.js  penyusun REST API: tiap modul mendaftarkan route-nya lewat index.js
  bootstrap/activeRooms.js route /rooms/active (platform, karena membaca beberapa game)
  bootstrap/socket.js  penyusun Socket.IO: memanggil register() tiap domain, log koneksi, dan disconnect
  bootstrap/roomInvite.js  event room:invite (lintas game), ditaruh di platform
  modules/
    ludo/
      index.js        API publik JakLudo; satu-satunya pintu untuk kode di luar modules/ludo/
      socket.js       event room:* dan game:*, dipasang lewat registerSocket di index.js
      config.js       semua angka waktu & batas permainan
      rules.js        aturan main murni (gerak bidak, safe zone, pilihan bot)
      store.js        state room, broadcast ke klien, snapshot, siklus hidup room
      lobby.js        buat room, join/reconnect, bot, pemain keluar/terputus
      engine.js       giliran, dadu, langkah bidak, pemakaian item, keputusan perisai
      inventory.js    stok item per pemain (milik akun vs gratis dari pertandingan)
      skins/          skin bidak: katalog, kepemilikan (permanen & trial), pasang, beli, dan admin skin
                      (index.js API publik; store.js state & logika; routes.js rute /economy/skins/* dan /admin/economy/skins*)
    auth/             login, daftar, verifikasi email, Google, dan sesi (index.js + routes.js)
    users/            profil, referral, avatar, dan pemeriksaan pemain/admin (requireUser)
    leaderboard/      leaderboard global dan grup, event leaderboard:get
    shop/             katalog dan stok item, toko, koreksi stok admin
      items/          registry item (index.js) dan satu file per item toko
    payments/         gateway DOKU, Duitku, Midtrans, dan route top-up Coins
    rewards/          aturan hadiah Coins (index.js)
  modules/email/routes.js  route berhenti berlangganan email
  modules/{economy,chess,quiz,snakes,echo,social,weeklyRewards,feedback,email,admin}/  domain yang dipindah ke server/modules/ (lihat "Peta server" di docs/RENCANA-MODULAR-MONOLITH-PLAYGO.md)
```

Impor antar-modul hanya boleh menuju lapisan yang sama atau lebih bawah: platform > admin > weeklyRewards > game (ludo, quiz, chess, snakes, echo) > shop > payments > economy > social > feedback > email > auth > users > leaderboard > rewards > core. Siklus impor tidak diizinkan; `server/architecture/layers.js` dan `server/architecture/architecture.test.js` menjaganya. Ekonomi tidak mengenal Ludo: skin dipasang oleh `modules/ludo/skins` lewat slice dan gateway yang disuntikkan di `bootstrap/state.js`.

Server mengirim daftar bidak yang boleh jalan (`room.movable`) dan katalog item (`/api/shop/items`) ke klien, jadi aturan dan item hanya didefinisikan di satu tempat.

### Menambah item toko baru

1. Buat file baru di `server/modules/shop/items/`, misalnya `double-dice.js`, yang meng-export definisi item: data toko (`id`, `name`, `icon`, `price`, `description`), `kind` (`active` / `passive` / `reactive`), lalu:
   - `use(ctx)` untuk item aktif (dipakai lewat tombol, sebelum melempar dadu), opsional `target: 'opponentPawn'`, `canUse(ctx)`, dan `attack: 'forceReturn'` jika serangannya boleh ditahan perisai lawan;
   - `hooks` untuk item pasif yang bereaksi otomatis pada event permainan (`capture`, `blackHole`);
   - `protects` + `protect(ctx)` untuk item reaktif: saat event di `protects` (`forceReturn`, `blackHole`) mengenai bidak pemiliknya, pemain mendapat popup untuk memakai item atau tidak (bot dan pemain terputus otomatis memakai, waktu habis juga berarti dipakai).
   Kontrak lengkap dan helper yang tersedia di `ctx` ada di komentar `server/modules/shop/items/index.js`.
2. Daftarkan di array `ITEMS` pada `server/modules/shop/items/index.js`.

Toko, inventaris, tombol pemakaian, dan stok di database ikut menyesuaikan tanpa mengubah file lain. Kalau item butuh event permainan baru, tambahkan satu pemanggilan `runItemHooks(room, player, '<event>', data)` di `server/modules/ludo/engine.js`.

Room aktif berjalan di memori dan disimpan sebagai snapshot ke SQLite setiap ada perubahan, sehingga restart atau deploy ulang tidak menghapus permainan. Pemain tinggal tersambung ulang ke kursinya. Siklus hidup room:
- Lobby tanpa pemain yang tersambung dihapus setelah 5 menit. Kursi pembuat room ditahan selama room masih ada, kursi pemain lain ditahan 2 menit.
- Permainan yang sedang berjalan hanya dihapus jika semua pemain manusia sudah OUT.
- Permainan yang selesai dihapus 5 menit kemudian (memberi waktu untuk "Main Lagi").

Untuk menjalankan lebih dari satu instance, dibutuhkan adapter Socket.IO bersama dan penyimpanan room terpusat.
