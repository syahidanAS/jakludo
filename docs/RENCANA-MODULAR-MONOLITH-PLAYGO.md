# Rencana Modular Monolith PlayGo

5 Desember 2026 · Fathur · direvisi 11 Desember 2026

Angka diukur ulang pada 10 Desember 2026 di branch `fathur`, termasuk perubahan yang belum di-commit. Catatan teknis fase awal (graf impor, tes arsitektur, bus event) ada di [RANCANGAN-MONOLITH-MODULAR.md](RANCANGAN-MONOLITH-MODULAR.md).

## Ringkasan

Server PlayGo sekarang sekitar 44 ribu baris JavaScript (di luar test) dan klien sekitar 48 ribu baris JavaScript ditambah 24 ribu baris CSS. Kodenya makin sulit dibaca karena beberapa file sudah menjadi pusat segalanya: `db.js` (3.143 baris), `realtime/socket.js` dan `http/routes.js` (semua domain dalam satu file), serta `ShopModal.jsx` (2.944 baris).

Usulan dokumen ini:

- **Modular monolith, bukan microservices.** Tetap satu aplikasi, satu proses, satu database, satu deploy. Yang berubah adalah pembagian kode: setiap domain (Ludo, catur, ekonomi, sosial, dan seterusnya) menjadi modul dengan batas yang jelas.
- **Dua jalur yang tidak dicampur.** Jalur A (restruktur) hanya memindah dan memecah kode tanpa mengubah perilaku. Jalur B (perubahan perilaku: hadiah, cache, pemulihan room, payload) punya PR dan keputusan sendiri.
- **Bertahap, satu modul per PR**, dengan tes kontrak sebagai prasyarat, dijadwalkan bersama supaya tidak bentrok dengan fitur yang sedang dikerjakan.
- **Masalah state room di memori** dibahas terpisah di bagian tersendiri, karena solusinya berbeda dari restruktur folder.

Dokumen ini menjadi bahan diskusi dengan upstream sebelum restruktur dikerjakan.

## Kondisi sekarang

File terbesar di server (tanpa test):

| File | Baris | Isi |
| --- | --- | --- |
| `server/db.js` | 3.143 | Koneksi Postgres, cache memori, user, auth, profil, sesi, leaderboard, item, top-up, snapshot room |
| `server/echo/store.js` | 3.102 | Seluruh state dan logika Echo |
| `server/economy/store.js` | 2.747 | Wallet Diamonds, top-up, skin Ludo, admin ekonomi |
| `server/weeklyRewards/store.js` | 2.297 | Weekly Rewards |
| `server/chess/engine.js` | 2.066 | Room, matchmaking, langkah, jam catur |
| `server/social/store.js` | 1.894 | Teman, grup, chat, media |
| `server/quiz/engine.js` | 1.856 | Monster Quiz |
| `server/snakes/engine.js` | 1.731 | Ular Tangga |
| `server/http/routes.js` | 1.005 | Route auth, profil, leaderboard, toko, top-up, avatar, referral |
| `server/realtime/socket.js` | 902 | 81 event socket semua domain (Ludo, catur, quiz, ular tangga, Echo, sosial, admin) |

Di klien: `ShopModal.jsx` (2.944 baris: toko, top-up, skin, sekaligus panel admin ekonomi), `EchoArtwork.jsx` (1.869), `GroupsScreen.jsx` (1.812), `ChessMasterScreen.jsx` (1.693), `App.jsx` (1.297).

Yang sudah tersedia sebagai modal:

- `npm test` menjalankan seluruh file test (233 tes, semuanya lolos) tanpa daftar manual, dan workflow CI untuk build + test sudah ditulis.
- `server/architecture/architecture.test.js` menggagalkan test bila muncul siklus atau impor lintas modul baru di luar `server/architecture/baseline.json`.
- Bus event sinkron sudah ada di `server/lib/events.js`, dan siaran penonton admin sudah memakainya. Tidak ada lagi domain yang mengimpor `admin`.

Masalah yang paling terasa:

- **Penamaan tidak konsisten.** Ludo ada di `server/game/`, sementara game lain punya folder sendiri (`chess/`, `quiz/`, `snakes/`). Di klien, file Ludo (`LudoBoard.jsx`, `Dice3D.jsx`, `ItemControls.jsx`, `boardConstants.js`) tercecer di root `src/`.
- **Pusat yang menumpuk semua domain.** Untuk menambah event socket di game mana pun, orang harus menyentuh `realtime/socket.js` yang sama. Hal yang sama berlaku untuk `http/routes.js` dan `db.js`.
- **Modul masuk ke bagian dalam modul lain.** Contoh: `economy/store.js` memanggil langsung `game/store.syncPlayerSkin`, dan banyak modul memanggil fungsi `db.js` yang tidak terkait domainnya.
- **Satu siklus besar.** 12 modul (`chess`, `db`, `echo`, `economy`, `email`, `feedback`, `game`, `items`, `quiz`, `snakes`, `social`, `weeklyRewards`) masih berada dalam satu komponen siklik.
- **File gabungan beberapa tanggung jawab**, seperti `ShopModal.jsx` yang berisi toko untuk pemain sekaligus panel admin.

## Prinsip modular monolith

Struktur target server:

```
server/
  index.js            bootstrap saja: load config, init db, pasang modul, listen
  core/               infrastruktur bersama, tanpa logika bisnis
    config/           env (.env), konstanta global
    db/               pool Postgres, cache write-through, migrate, migrations/, backup
    http/             setup Express, middleware umum (auth token, rate limit)
    realtime/         setup Socket.IO, wrapper on(), log koneksi
    rooms/            registry room bersama semua game (kode room unik)
    events.js         bus event di dalam proses (dari lib/events.js)
    metrics.js        pengukuran (temuan 5)
    lib/              storage S3, media, recaptcha, limiter
  modules/
    <nama-modul>/
      index.js        API publik modul (satu-satunya pintu untuk modul lain)
      routes.js       register(app) untuk route HTTP modul ini
      socket.js       register(io, socket) untuk event socket modul ini
      service.js      logika bisnis (boleh dipecah lagi)
      repository.js   akses database modul ini
      *.test.js
```

Aturan batas antar modul:

1. **Modul lain hanya boleh `require('modules/<x>')`**, yaitu `index.js` modul itu, tidak boleh file internalnya. Contoh yang harus berubah: `economy/store.js` memanggil langsung `game/store.syncPlayerSkin`.
2. **Setiap modul mendaftarkan route dan event socket-nya sendiri.** `index.js` server hanya memanggil `register()` milik tiap modul. Pola `registerChessRoutes` yang sudah ada dijadikan standar.
3. **Tidak ada dependensi melingkar.** Sekarang ada lingkaran `game` ↔ `economy` (Ludo memanggil wallet, ekonomi memanggil store Ludo untuk skin). Arah yang benar: game boleh memanggil `economy`, `economy` tidak tahu soal game. Notifikasi balik memakai event, misalnya `economy` memancarkan `skin:equipped` dan modul Ludo yang mendengarkan.
4. **`core/` tidak boleh `require` apa pun dari `modules/`.**
5. **Tabel database dimiliki satu modul** (lihat daftar kepemilikan tabel). Modul lain membaca dan menulis lewat API modul pemilik, bukan lewat query sendiri.
6. **Event untuk pemberitahuan, panggilan langsung untuk hasil.** Event dipakai bila pengirim tidak butuh jawaban. Bila butuh nilai balik atau harus ikut satu transaksi, panggil API modul sesuai arah dependensi.
7. **Satu proses, satu deploy, satu database.** Pemisahan ini hanya di level kode.

Aturan 1, 3, dan 4 dijaga oleh tes arsitektur yang sudah ada, jadi tidak perlu menambah ESLint. Yang perlu disesuaikan saat `core/` dan `modules/` dibuat:

- `server/architecture/graph.js` baru mengenal `lib`/`kernel` sebagai modul bersama dan `admin`/`ops`/`modules/ops` sebagai admin. Tambahkan `core` dan `modules/admin`.
- Tambahkan aturan "`core/` tidak mengimpor `modules/`", yang belum diuji.

### Kepemilikan tabel

| Modul pemilik | Tabel |
| --- | --- |
| `auth` | `sessions` |
| `users` | `users`, `referrals` |
| `leaderboard` | `leaderboard` (termasuk Coins di kolom `points`) |
| `shop` | `shop_items`, `user_items`, `item_purchase_monthly` |
| `payments` | `topup_orders`, `payment_orders`, `payment_callback_logs`, `diamond_packages`, `diamond_topup_packages` |
| `economy` | `diamond_wallets`, `diamond_transactions`, `coin_conversion_transactions`, `economy_settings` |
| `ludo/skins` | `ludo_skins`, `user_ludo_skins`, `user_ludo_equipped_skins` |
| `snakes` | `game_rooms`, `game_room_players`, `game_matchmaking_queue`, `game_match_history` |
| `social` | `friendships`, `direct_messages`, `groups`, `group_members`, `group_invites`, `group_messages` |
| `email` | `email_queue`, `email_marketing_opt_outs` |
| `feedback` | `player_feedback` |
| `chess`, `quiz`, `echo`, `weeklyRewards` | tabel berawalan `chess_`, `quiz_`, `echo_`, `weekly_reward_` |
| `core` | `rooms` (snapshot), `schema_migrations` |

Pelanggaran yang sudah diketahui:

- `economy/store.js` mengubah `leaderboard.points` langsung saat konversi Coins dan Diamonds. Penggantinya harus berupa fungsi `leaderboard` yang **menerima client transaksi**, supaya saldo Coins dan Diamonds tetap berubah dalam satu transaksi.
- `quiz/store.js` menulis akun bot ke tabel `users`. Pindahkan ke fungsi `users` khusus pembuatan akun bot.
- Top-up ditangani dua jalur: `topup_orders` di `db.js` dan `payment_orders` di `economy/store.js`. Keduanya pindah ke `payments` apa adanya; penyatuan jalur bukan bagian restruktur.

## Peta server

Kolom **Asal** adalah lokasi sebelum pemindahan. Folder domain `economy`, `chess`, `quiz`, `snakes`, `echo`, `social`, `weeklyRewards`, `feedback`, `email`, dan `admin` sudah dipindah ke `server/modules/<nama>/` (A11a). `migrate.js`, `migrations/`, dan `backup.js` sudah pindah ke `server/core/db/`, serta `http/routes.js`, `http/activeRooms.js`, `realtime/socket.js`, dan `realtime/roomInvite.js` ke `server/bootstrap/` (A11b). Semua pemindahan memakai `git mv` supaya riwayat file tetap terlacak. Tes di root `server/` juga sudah pindah ke folder pemiliknya atau ke `server/test/` (A11c).

### core/

| Lokasi baru | Asal | Catatan |
| --- | --- | --- |
| `server/index.js` | `server/index.js` | Dipangkas jadi bootstrap. Setup Express, static, SEO/SSR meta, dan sitemap pindah keluar |
| `core/http/app.js` | `server/index.js` (setup Express, static `/assets`, `/engine`) |  |
| `core/http/seo.js` | `server/index.js` (robots, sitemap, SSR meta) |  |
| `core/config/env.js` | `server/migrate.js` (`loadDotEnv`, `reloadDotEnvIfChanged`) | Dipakai banyak modul, jadi milik core |
| `core/db/pool.js`, `core/db/cache.js` | `server/db.js` (bagian STATE WRITE-THROUGH & KONEKSI) | Pool, `execPg`, transaksi, pelacakan query |
| `core/db/migrate.js` | `server/migrate.js` |  |
| `core/db/migrations/` | `server/migrations/` | Nomor versi tetap |
| `core/db/backup.js` | `server/backup.js` |  |
| `core/realtime/io.js` | `server/realtime/socket.js` (setup, `on()`, log koneksi) | Sisa event dipindah ke `socket.js` tiap modul |
| `core/rooms/registry.js` | `game/store.js` (`rooms` Map) | Map Ludo ini juga diteruskan ke catur, quiz, dan ular tangga, tetapi hanya untuk cek kode bentrok; room mereka disimpan di Map sendiri. Map tiap game: `store.rooms`, `chessRooms`, `quizRooms`, `snakesRooms` |
| `core/events.js` | `lib/events.js` | Sudah ada, tinggal dipindah |
| `core/lib/` | `lib/storage.js`, `lib/media.js`, `lib/limiter.js`, `lib/recaptcha.js` |  |

### modules/

| Modul | Asal | Catatan |
| --- | --- | --- |
| `auth/` | `db.js` (password, user, verifikasi email, sesi), `http/routes.js` (14 route `/auth/*`), `lib/googleAuth.js` | Login, register, Google, verifikasi email, token sesi |
| `users/` | `db.js` (PROFIL USER, referral, admin user), `http/routes.js` (`/avatars`, `/referral/*`) | Profil, avatar, referral |
| `leaderboard/` | `db.js` (LEADERBOARD & LUDO KING), `http/routes.js` (`/leaderboard`) | Termasuk Coins (`points`) |
| `shop/` | `items/*`, `db.js` (TOKO & INVENTARIS ITEM), `http/routes.js` (`/shop/*`) | Katalog item, stok, batas beli bulanan |
| `payments/` | `lib/paymentGateway.js`, `lib/midtrans.js`, `lib/doku.js`, `lib/duitku.js`, `db.js` (TOPUP), `http/routes.js` (8 route `/topup/*`) | Order top-up dan callback gateway |
| `economy/` | `economy/store.js` (wallet, konversi, pengaturan), `economy/routes.js` | Wallet Diamonds saja; bagian skin pindah ke `ludo/skins/` |
| `ludo/` | `game/*` (engine, lobby, rules, radar, store, config, inventory, organicBots, skinSkills/), event `room:*` dan `game:*` dari `realtime/socket.js` | Rename `game` → `ludo` |
| `ludo/skins/` | `economy/store.js` (katalog skin, kepemilikan, equip), route `/economy/skins/*` | Skin adalah kosmetik Ludo yang dibeli dengan Diamonds; modul ini memanggil API `economy` untuk memotong saldo. Ini yang memutus lingkaran `game` ↔ `economy` |
| `chess/` | `chess/*`, event `chess:*` dari `realtime/socket.js` |  |
| `quiz/` | `quiz/*`, event `quiz:*` |  |
| `snakes/` | `snakes/*`, event `snakes:*` |  |
| `echo/` | `echo/*`, event `echo:*` | `echo/store.js` (3.102 baris) layak dipecah per bagian (pet, toko, balapan) di PR terpisah |
| `social/` | `social/*`, event `social:*` |  |
| `weeklyRewards/` | `weeklyRewards/*` |  |
| `feedback/` | `feedback/*` |  |
| `email/` | `email/*` |  |
| `admin/` | `admin/*`, event `admin:*` | Admin boleh memanggil banyak modul, tapi hanya lewat `index.js` masing-masing. Game tidak memanggil admin: siaran penonton lewat event `spectator:*` (sudah jalan). Sisanya, `admin` berhenti membaca Map room milik engine dan memakai API baca tiap game |
| `rewards/` | `lib/rewards.js` | Atau digabung ke `leaderboard/`. Isinya aturan anti-farming Coins; saat ini baru dipakai Ludo (lewat `db.js`) dan Quiz |

Test ikut pindah ke modulnya masing-masing. `server.test.js` (2.730 baris) dipecah: bagian Ludo ke `modules/ludo/`, bagian skin ke `modules/ludo/skins/`, bagian umum (SEO, restart, keamanan) ke `server/test/`. **Sudah dikerjakan (A11c):** `server.test.js` menjadi `server/test/server.test.js` (7 tes umum), `modules/ludo/ludo.test.js` (28 tes), `modules/ludo/skins/skins.skills.test.js` (11 tes), dan auth, users, payments, serta leaderboard ke modulnya masing-masing (14 tes).

## Pemecahan db.js

`db.js` mengekspor 82 nama (85 entri, tiga di antaranya tertulis dua kali) dan diimpor oleh 37 file. Isinya sudah terbagi per bagian, jadi pemecahannya bisa mengikuti bagian yang ada:

| Baris | Bagian di db.js | Tujuan |
| --- | --- | --- |
| 56–758 | State write-through & koneksi PostgreSQL | `core/db/pool.js` (pool, `execPg`, transaksi) dan `core/db/cache.js` (pola cache). Hidrasi state dipindah ke repository tiap modul |
| 759–842 | Helper user & item | `modules/users/repository.js` dan `modules/shop/repository.js` |
| 843–919 | Standar keamanan password & validasi | `modules/auth/password.js` |
| 920–1450 | Manajemen user & verifikasi email | `modules/auth/` |
| 1451–2175 | Profil user, role, Coins, referral, admin user | `modules/users/` (profil, referral, admin user) dan `modules/leaderboard/` (Coins) |
| 2176–2242 | Session management (token) | `modules/auth/sessions.js` |
| 2243–2390 | Leaderboard & Ludo King | `modules/leaderboard/` |
| 2391–2688 | Toko & inventaris item | `modules/shop/` |
| 2689–2996 | Top-up Diamonds / order & daftar harga | `modules/payments/` |
| 2997–akhir | Snapshot room | `core/rooms/snapshot.js` (dipakai semua game) |

Cara memecahnya supaya tidak ada yang rusak di tengah jalan:

1. **Pindahkan isi ke file baru, tapi `db.js` tetap ada sebagai fasad** yang hanya me-*re-export* fungsi dari lokasi baru. Semua pemanggil lama tetap jalan tanpa diubah.
2. **Ganti pemanggil secara bertahap** dari `require('../db')` ke API modul yang benar.
3. **Hapus fasad** setelah jumlah file yang mengimpor `db.js` mencapai 0 (sekarang 37). Angka ini dicatat di setiap PR langkah 6 dan tidak boleh naik. Fungsi baru dilarang masuk ke `db.js`.

Bagian tersulit adalah cache write-through: semua data saat ini ada di satu objek `state` yang dimuat sekaligus saat start. Setiap repository perlu memiliki potongan `state`-nya sendiri beserta fungsi hidrasinya, dan `core/db` hanya mengatur urutan hidrasi. Dua hal yang wajib dipertahankan selama pemecahan:

- **Pembacaan tetap sinkron.** `getUserByToken` dan `findUserById` dipanggil tanpa `await` di banyak tempat. Mengubahnya menjadi async adalah pekerjaan jalur B, bukan bagian pemecahan file.
- **Mode fallback lokal tetap jalan.** `persistLocalFallback` menulis satu dump gabungan, jadi format dump tidak boleh berubah.

Urutannya dari yang paling terisolasi: snapshot room, payments, shop, leaderboard, users, lalu auth dan sesi terakhir karena paling banyak pemanggilnya.

## Peta klien

Struktur target:

```
client/src/
  app/          main.jsx, App.jsx (dipecah), navigasi & tombol Back, seo
  shared/       komponen, hooks, utilitas, audio, dan style dasar yang dipakai banyak fitur
  features/     satu folder per fitur: screen, komponen, hook, audio, dan CSS miliknya
  admin/        aplikasi admin (sudah terpisah), ditambah panel ekonomi dari ShopModal
```

| Lokasi baru | Asal | Catatan |
| --- | --- | --- |
| `app/` | `main.jsx`, `App.jsx`, `backHandlers.js`, `seo.js` | `App.jsx` (1.297 baris) dipecah: navigasi/riwayat, pemuatan screen, dan modal global |
| `shared/components/` | `components/Modal`, `Icon`, `PlayerAvatar`, `Toasts`, `AppHeader`, `MobileBottomNav`, `NetworkStatus`, `ThemeToggle`, `InstallGuide`, `FloatingInstallButton`, `NotificationPrompt`, `EmailReminderBanner`, `AvatarCropModal` |  |
| `shared/game-ui/` | `components/game/ChatPanel` (dipakai 4 game), `TurnTimer` (Ludo & ular tangga), `LeaveMatchConfirm` (quiz & ular tangga), `Dice3D.jsx` (Ludo & ular tangga) | Komponen permainan yang dipakai lebih dari satu game |
| `shared/hooks/` | `hooks/useAuth`, `useTheme`, `useNetworkStatus`, `usePwaInstall`, `useActiveRooms` |  |
| `shared/utils/` | `apiCache.js`, `storage.js`, `notifications.js`, `confetti.js`, `utils/shareRoom.js` |  |
| `shared/audio/` | `sound.js`, `audio/synth.js` | `sound.js` (1.233 baris) bisa dipecah per game nanti |
| `shared/styles/` | `styles/tokens.css`, `base.css`, `layout.css`, `modal.css`, `dialogs.css`, `index.css` | `dialogs.css` (3.085 baris) dipecah ke fitur pemiliknya, lihat A12 dan tabel keputusan default |
| `features/hub/` | `screens/HomeScreen.jsx`, `styles/home.css` (sudah di `features/hub/styles/`) | Daftar game & halaman depan |
| `features/auth/` | `AuthModal.jsx`, `components/ReferralPromptModal.jsx` |  |
| `features/ludo/` | `screens/GameScreen.jsx`, `screens/LobbyScreen.jsx`, `LudoBoard.jsx`, `ItemControls.jsx`, `boardConstants.js`, `hooks/useGameRoom.js`, `components/game/` (`GameHeader`, `GameNotices`, `TurnPanel`, `Scoreboard`, `ShieldPrompt`, `WinnerDialog`, `LudoSkinPawn`), `utils/oceanBlueHints.mjs`, `audio/electroBgm.js`, `audio/ludoSfx.js`, `styles/board.css`, `game.css`, `dice.css`, `lobby.css` | `boardConstants.js` juga dipakai admin (spectator), jadi diekspor dari `features/ludo/index.js` |
| `features/chess/` | `screens/ChessMasterScreen.jsx`, `hooks/useChessMaster.js`, `components/chess/*`, `chess/review/*`, `styles/chess.css` | `ChessMasterScreen.jsx` (1.693 baris) dipecah: hub, layar pertandingan, modal hasil |
| `features/quiz/` | `screens/MonsterQuizScreen.jsx`, `hooks/useMonsterQuiz.js`, `quiz/*`, `styles/quiz.css` |  |
| `features/snakes/` | `screens/SnakesLaddersScreen.jsx`, `hooks/useSnakesLadders.js`, `audio/snakesBgm.js`, `styles/snakes.css` |  |
| `features/echo/` | `screens/EchoScreen.jsx`, `echo/*`, `components/EchoCampaignTour.jsx`, `audio/echoMiniGameBgm.js`, `styles/echo.css` |  |
| `features/social/` | `social/*`, `screens/GroupsScreen.jsx`, `hooks/useSocial.js`, `components/SocialOnboardingTour.jsx`, `styles/social.css` | `GroupsScreen.jsx` (1.812 baris) dipecah: daftar grup, ruang chat, pengaturan grup |
| `features/shop/` | `ShopModal.jsx` (bagian pemain), `items.js`, `styles/shop.css` | `ShopModal.jsx` dipecah: toko item, top-up, skin Ludo |
| `features/weekly-rewards/` | `components/WeeklyRewardsModal.jsx`, `WeeklyRewardsPromoModal.jsx`, `styles/weeklyRewards.css` |  |
| `features/leaderboard/` | `LeaderboardModal.jsx` |  |
| `features/feedback/` | `components/FeedbackModal.jsx` |  |
| `features/settings/` | `AudioSettingsModal.jsx` |  |
| `admin/modules/EconomyModule.jsx` | `ShopModal.jsx` (tab admin: paket, skin, penyesuaian saldo) | Panel admin pindah ke aplikasi admin, tidak lagi ikut terunduh oleh pemain biasa |

Aturan klien sama dengan server: fitur lain hanya boleh mengimpor dari `features/<x>/index.js` atau `shared/`, tidak dari file internal fitur lain.

**Risiko CSS.** Semua style dimuat lewat `shared/styles/index.css` dengan urutan impor tetap, dan urutan itu menentukan aturan mana yang menang. Memecah `dialogs.css` atau mengimpor CSS dari komponen dapat mengubah tampilan tanpa error apa pun. Karena itu:

- `index.css` tetap menjadi satu-satunya tempat impor selama pemindahan; file boleh berpindah folder, urutannya tidak.
- Potongan `dialogs.css` diimpor berurutan di posisi `dialogs.css` yang lama.
- Pemindahan CSS menjadi PR sendiri. Verifikasinya memakai perbandingan byte, bukan screenshot: CSS hasil `npm run build` untuk entry `main` dan `admin` harus identik byte demi byte dengan sebelum pemindahan (A12).

## State room di memori: masalah dan solusinya

**Kondisi produksi saat ini:** server berjalan sebagai satu instance di home server (mini PC) yang diakses lewat Cloudflare Tunnel, dengan sekitar 100 pemain. Dalam kondisi ini state di memori satu proses **bukan masalah** dan tidak perlu diubah sekarang:

- 100-an pemain jauh di bawah kapasitas satu instance Node. Beban terberat, bot catur, sudah berjalan di worker thread, dan event loop maksimal 28 ms saat diuji.
- Restart server aman **untuk Ludo**: room disimpan sebagai snapshot di Postgres dan pemain bisa tersambung ulang. Pertandingan catur, ular tangga, dan quiz yang sedang berjalan ditutup saat restart (lihat temuan 2).

Bagian ini tetap dicatat supaya arah ke depan jelas kalau suatu saat pemain bertambah banyak atau server pindah ke VPS. Secara teknis, ada dua lapis yang membuat server hanya bisa berjalan sebagai satu instance:

1. **State room ada di memori satu proses.** Posisi bidak, giliran, dadu, dan jam catur tersimpan di `rooms` Map, dan timer giliran serta bot juga berjalan di proses itu. Snapshot ke tabel `rooms` di Postgres sudah ada, tapi hanya untuk Ludo dan hanya untuk memulihkan room setelah server restart.
2. **Data global juga di-cache di memori.** User, Coins, wallet Diamonds, skin, dan leaderboard dimuat ke memori oleh cache write-through `db.js`. Kalau ada dua instance, cache masing-masing bisa berbeda. Contoh: saldo dipotong di instance A, sementara instance B masih membaca saldo lama.

Memindahkan seluruh state room ke Redis bukan jalan yang baik. Setiap lemparan dadu dan langkah akan menjadi baca-ubah-tulis ke Redis dengan lock, timer giliran harus dipindah ke penjadwal terdistribusi, dan semua engine game harus ditulis ulang. Biayanya besar dan setiap langkah jadi lebih lambat.

**Yang dikerjakan sekarang: cukup tahap 0 dan 1.** Keduanya murah dan tidak menambah komponen baru.

**Tahap 0: ukur dulu.** Lakukan load test pada satu instance di mini PC produksi, misalnya ratusan room Ludo dan catur sekaligus, sambil memantau CPU, event loop lag, dan memori. Hasilnya menunjukkan berapa pemain yang masih bisa ditampung sebelum perlu memikirkan tahap 2 dan 3.

**Tahap 1: persiapan murah, ikut restruktur.**

- Semua akses room lewat `core/rooms/registry.js`, bukan Map langsung.
- Akses data global lewat repository modul, sehingga cara cache-nya bisa diganti tanpa mengubah pemanggil.
- Operasi saldo, Coins, dan stok item yang masih mengubah memori lalu menulis didata dulu. Mengubahnya menjadi transaksi SQL atomik masuk jalur B karena mengubah urutan dan penanganan gagal. Sebagian sudah begini, misalnya batas beli item bulanan.

**Risiko yang lebih nyata di home server: ketersediaan, bukan skala.**

- **Server dan database hidup kembali sendiri** setelah listrik atau internet rumah padam: `restart: unless-stopped` sudah ada di `docker-compose.yml`; yang perlu dipastikan adalah BIOS mini PC diatur menyala otomatis setelah listrik kembali.
- **Backup Postgres terjadwal ke penyimpanan di luar mini PC.** `server/core/db/backup.js` dan integrasi S3 sudah ada; yang perlu dipastikan adalah backup otomatis dan tidak hanya tersimpan di disk yang sama. Kalau disk mini PC rusak, data akun dan saldo pemain ikut hilang.
- **Uptime check dari luar** ke endpoint `/health` yang sudah ada, supaya kita tahu server mati sebelum pemain yang melapor.
- **Websocket lewat Cloudflare Tunnel** tidak perlu diubah: ping bawaan Socket.IO tiap 25 detik sudah menjaga koneksi tetap hidup.

**Nanti, bila pindah ke VPS dan butuh lebih dari satu instance**, baru tahap 2 dan 3 dikerjakan:

**Tahap 2: data global aman untuk banyak instance.** Postgres menjadi sumber kebenaran untuk saldo dan kepemilikan. Cache memori hanya dipakai untuk data yang jarang berubah, seperti katalog item dan skin, dengan invalidasi lewat Redis pub/sub saat admin mengubahnya.

**Tahap 3: setiap room dimiliki satu instance.**

- **Room tetap di memori, tapi hanya di instance pemiliknya.** Engine game dan timer tidak perlu ditulis ulang.
- **Redis menyimpan peta kode room ke instance pemilik.** Koneksi ke sebuah room diarahkan ke instance itu oleh Nginx berdasarkan kode room.
- **Klien perlu koneksi socket khusus per room.** Sekarang klien hanya punya satu koneksi untuk semua fitur, yang dibuat sebelum pemain masuk room, jadi belum bisa diarahkan berdasarkan kode room. Koneksi umum (sosial, notifikasi) dan koneksi room (dengan kode room di query) perlu dipisah.
- **Adapter Redis untuk Socket.IO** menangani pesan lintas instance: status online teman, notifikasi, chat grup, dan daftar room aktif.
- **Instance mati:** room dipulihkan instance lain dari snapshot Postgres (syaratnya game itu sudah punya snapshot, lihat temuan 2), lalu pemain tersambung ulang seperti setelah restart sekarang.
- **Matchmaking** (quick match catur, lawan acak Ludo) butuh satu antrean bersama di Redis.
- **Sticky session:** transport polling Socket.IO butuh sticky session di Nginx, atau klien dipaksa hanya memakai websocket.

## Temuan arsitektur dan performa

Lima temuan dari kode saat ini. Dua yang pertama sudah menimbulkan masalah nyata, dua berikutnya masih berupa potensi yang terus membesar, dan yang terakhir adalah alat untuk memantau semuanya.

### 1. Hadiah, leaderboard, dan skin belum punya jalur bersama

**Masalah nyata sekarang:**

- **Aturan hadiah Coins berbeda di tiap game:**

  | Game | Lawan bot | Lawan keluar | Hadiah |
  | --- | --- | --- | --- |
  | Ludo | Pemain manusia 2 atau lebih: dihitung, bot diabaikan. Satu manusia melawan bot matchmaking: tidak dihitung kecuali `countBotMatches` menyala | `forfeit` ditolak | Menurut peringkat, ditambah bonus harian |
  | Quiz | Pemain manusia 2 atau lebih: dihitung, bot diabaikan. Lawan bot saja tidak dihitung (`min-humans`, `countBotMatches` tidak berpengaruh) | `forfeit` ditolak | Pemenang saja (10) |
  | Catur | Satu manusia melawan bot: tidak dihitung kecuali `countBotMatches` menyala. Elo tidak pernah berubah untuk lawan bot | Ditolak hanya bila kurang dari 4 langkah | Menang 15, seri 5 (minimal 6 langkah) |
  | Ular Tangga | Pemain manusia 2 atau lebih: dihitung, bot diabaikan. Lawan bot saja tidak dihitung (`countBotMatches` tidak berpengaruh) | Ditolak hanya bila kurang dari 6 giliran dan 6 langkah | Menang 15 |

  **Aturan bot (11 Desember 2026, berlaku untuk semua game):** pertandingan yang lawannya semua bot tidak memberi Coins, poin leaderboard, atau tambahan menang, dan tidak mengubah Elo catur. Statistik pribadi (mis. jumlah menang lawan bot di riwayat game) tetap dicatat. Pertandingan dengan 2 pemain manusia atau lebih tetap dihitung untuk pemain manusia, dan bot di dalamnya diabaikan. Pemenang bot tidak pernah mendapat hadiah. Admin bisa menyalakan `countBotMatches` per game lewat panel Coins (default mati). Rincian yang disetujui: Quiz dan Ular Tangga tetap wajib minimal 2 manusia sehingga flag itu tidak berpengaruh di sana; Elo catur tidak pernah berubah melawan bot walau flag menyala; `matches_played` Ludo tidak bertambah untuk satu manusia melawan bot; pemenang bot di Quiz mendapat hadiah 0.

  **Keputusan (11 Desember 2026):** perbedaan ini dipertahankan. Nantinya aturan Coins memang berbeda per game dan didefinisikan lewat config atau database. Jadi yang perlu dibenahi bukan perbedaannya, melainkan aturannya yang tersebar di kode empat game.
- **Leaderboard global hanya disiarkan setelah Ludo.** Catur, quiz, dan ular tangga sudah menyiarkan leaderboard masing-masing (`chess:leaderboard:update` dan seterusnya), tetapi tidak `leaderboard:update`, padahal hadiahnya mengubah Coins di sana.
- **Dependensi melingkar dihindari dengan trik.** `economy/store.js` dan `game/lobby.js` saling memanggil lewat `require()` di dalam fungsi, ditambah pengecekan `typeof` dan `catch` kosong. Kalau urutan load berubah, fungsi bisa diam-diam tidak terpanggil.

**Solusi:**

- **Pemberian hadiah tetap panggilan langsung.** Ludo memakai nilai balik `recordMatchResult` untuk layar hasil (`room.matchResult.awards`), sedangkan bus event tidak mengembalikan nilai dan menelan error. Jadi game memanggil API `rewards`/`leaderboard`, menerima hasilnya, baru memancarkan event.
- **`match:finished` hanya pemberitahuan**, dipancarkan satu kali setelah hadiah tercatat, berisi game, kode room, pemain, pemenang, alasan selesai, dan hadiah yang sudah diberikan. Pendengarnya adalah siaran `leaderboard:update`, leaderboard grup, dan nanti misi atau statistik. Pendengar tidak boleh menambah Coins untuk pertandingan itu, sehingga hadiah tidak bisa dobel.
- **Aturan per game menjadi definisi di `rewards`**, dalam dua tahap:
  1. Config di kode, satu entri per game, dengan nilai yang persis sama seperti tabel di atas: besaran hadiah (tetap atau menurut peringkat), hadiah seri, bonus harian, izin lawan bot, dan syarat forfeit. Tes membuktikan hasilnya sama dengan kode lama.
  2. Bila perlu diubah tanpa deploy, nilainya pindah ke tabel milik `rewards` lewat migrasi baru, dengan config tahap 1 sebagai nilai awal dan cadangan. Nilai divalidasi di server, perubahan oleh admin dicatat, dan pertandingan memakai aturan yang berlaku saat dimulai.
- **Status B4 (11 Desember 2026):** tahap 1 selesai. Aturan ada di `server/modules/rewards/config.js` dan dipakai lewat `rewards.evaluateMatch`; nilainya persis sama dengan kode lama dan dikunci tes karakterisasi.
- Game hanya memanggil `rewards` dengan nama game dan hasil pertandingan; angka hadiah tidak lagi ditulis di engine atau store game.
- **Skin:** `economy/store.js` juga *bertanya* ke Ludo apakah pemain sedang bertanding, dan pertanyaan seperti itu tidak bisa diganti event. Memindahkan skin ke `ludo/skins/` menyelesaikan keduanya: cek pertandingan dan `syncPlayerSkin` menjadi urusan internal Ludo, dan event `skin:equipped` tidak diperlukan.

### 2. Siklus hidup room ditulis ulang di tiap game

**Masalah nyata sekarang:**

- **Kode yang sama ditulis berulang.** `scheduleLobbyExpiration`, `closeRoom`, `leaveRoom`, `handleDisconnect`, dan Map `userActiveRoom` ada di catur dan ular tangga dengan isi yang nyaris identik, dan quiz punya versinya sendiri. Setiap game menyimpan room di Map masing-masing (`chessRooms`, `snakesRooms`, `quizRooms`, `store.rooms`).
- **Perilaku saat server restart berbeda-beda:**
  - Ludo: room disimpan sebagai snapshot dan dilanjutkan setelah restart.
  - Quiz: pertandingan sengaja dibatalkan saat server mati.
  - Catur dan ular tangga: room tidak dipulihkan, jadi pertandingan yang sedang berjalan hilang. Ular tangga memang menulis ke tabel `game_rooms`, tetapi tidak dipakai untuk melanjutkan pertandingan.

  Di home server yang bisa restart karena listrik padam atau update, ini langsung terasa oleh pemain.

- **Kode room belum unik antar game.** Ludo hanya memeriksa Map-nya sendiri, sedangkan catur, quiz, dan ular tangga memeriksa Map sendiri dan (bila diberikan) Map Ludo. Catur dan ular tangga, misalnya, bisa memakai kode yang sama. Peluangnya kecil (5 karakter dari 32 huruf/angka), tetapi akan menjadi bug nyata begitu semua room disimpan di satu Map.

**Potensi:** game baru akan menyalin pola yang sama lagi, beserta bug-bugnya.

**Solusi:**

- Satu kerangka room di `core/rooms/`:
  - **registry:** satu tempat pembuatan kode, unik untuk semua game. Format tetap 5 karakter tanpa prefiks supaya tautan undangan lama tidak berubah. Kode dari snapshot Ludo didaftarkan sebelum room baru boleh dibuat;
  - **siklus hidup:** kedaluwarsa lobby, keluar, masa tenggang saat terputus, tersambung ulang, pembersihan room;
  - **snapshot dan pemulihan:** setiap game cukup menyediakan fungsi `serialize`, `restore`, dan `resume` (memasang ulang timer).
- Setiap game hanya mengisi aturan mainnya: menerima pemain, memproses aksi, dan timer giliran.
- Kerangka diambil dari Ludo, yang paling lengkap karena sudah punya snapshot dan pemulihan. Ular tangga pindah lebih dulu karena paling mirip, lalu catur.
- **Catur lebih mahal** dan dikerjakan sebagai proyek sendiri. Selain `serialize`/`restore`/`resume`, **jam catur dijeda selama server mati** (keputusan 11 Desember 2026): snapshot menyimpan sisa waktu kedua pemain, dan saat pulih jam dihitung dari waktu pemulihan, bukan dari waktu langkah terakhir. Bila server mati mendadak, sisa waktu diambil dari snapshot terakhir. Bot Stockfish di worker harus diminta berpikir ulang, dan `userActiveRoom` serta antrean matchmaking harus dibangun ulang.
- Quiz bisa tetap dibatalkan karena ronde berbasis waktu, tapi lewat jalur yang sama.
- **Status B5 (11 Desember 2026):** kerangka di `server/core/rooms/restore.js` dan snapshot Ular Tangga selesai. Snapshot Ludo dan Ular Tangga sama-sama disimpan di tabel `rooms`, yang sekarang punya kolom `game` (migrasi 039, idempotent, default `ludo`, jadi snapshot Ludo yang sudah ada tetap terpulihkan). Batas umur `ROOM_RESTORE_MAX_AGE_MS` (default 30 menit) menutup snapshot yang lebih tua tanpa memulihkannya. Ini satu-satunya perubahan perilaku Ludo di kerangka; Ludo lainnya dikunci tes karakterisasi. Lobi Ular Tangga ikut dipulihkan karena jalur reconnect-nya sudah ada. Helper siklus hidup bersama (kedaluwarsa lobi, keluar, masa tenggang) belum dipindah karena perilaku Ludo dan Ular Tangga masih berbeda; ditunda. Snapshot Ular Tangga ditulis setiap perubahan penting, termasuk tiap giliran; di mode lokal ini berarti `jakludo-state.json` ditulis ulang tiap perubahan, tidak di-debounce seperti Ludo.
- **Status B6 (11 Desember 2026):** catur terdaftar di kerangka lewat `registerRoomGame`. Snapshot ditulis saat lobi dibuat atau berubah (pemain masuk, pengaturan, siap), saat mulai, setiap langkah, saat tawaran remis berubah, saat selesai, dan saat shutdown (sisa jam ditulis ulang, snapshot tidak dihapus). Pemulihan membangun ulang posisi dengan memutar ulang riwayat langkah dan mencocokkannya dengan FEN tersimpan; match harus ada di penyimpanan dengan status yang sama, kalau tidak snapshot dilewati. Jam dijeda selama server mati: selisih ukur pada restart lintas proses 35 ms, pada SIGKILL jam kembali ke nilai langkah terakhir (selisih 27 ms). Pemain manusia tersambung ulang lewat `chess:room:join`, bot diminta berpikir ulang, `userActiveRoom` dibangun ulang, dan antrean matchmaking tidak dipulihkan. Perbedaan perilaku: shutdown tidak lagi mengirim `chess:room:closed` ke pemain dan tidak membatalkan match tanpa langkah. Ditunda: match aktif yang tidak termuat di store (hydrate hanya 300 match terbaru) dilewati saat pulih; snapshot yang ditutup karena umur meninggalkan rekaman `chess_matches` berstatus `active`; bot room yang sudah selesai tidak ditutup saat pemain putus, karena pengecekan `players.some(connected)` selalu benar akibat bot (perilaku lama, ikut terbawa).

### 3. Cache memuat semua data saat start

**Masalah nyata, sudah tumbuh tapi belum terasa:** saat start, server memuat seluruh isi banyak tabel ke memori tanpa batas, antara lain `users`, `leaderboard`, `user_items`, `diamond_wallets`, `friendships`, `groups`, tabel Echo, dan `weekly_reward_player_progress`. Yang paling berat: **seluruh riwayat chat** (`direct_messages` dan `group_messages`, tanpa `LIMIT`, di `social/store.js`). Data ini bertambah selamanya, terlepas dari jumlah pemain yang online.

**Potensi:** pemakaian memori mini PC dan waktu start naik terus seiring umur aplikasi. Waktu start yang makin lama juga berarti downtime yang makin panjang setiap kali restart.

**Solusi, dari yang paling berdampak:**

1. **Chat, dikerjakan pertama.** Tidak dimuat saat start. API daftar pesan sudah memakai halaman (`before` dan `limit`), jadi klien tidak perlu berubah; yang berubah hanya sumbernya, dari memori ke Postgres. Yang ikut harus dipindah: pesan terakhir di daftar teman dan grup, ringkasan balasan, dan pencarian voice note. Periksa indeks untuk query per percakapan, dan pertahankan mode tanpa Postgres.
   **Status B1 (11 Desember 2026):** selesai. Dengan Postgres, riwayat chat dibaca per percakapan memakai indeks yang sudah ada. Diukur dengan 50.000 DM ditambah 50.000 pesan grup: hydrate social turun dari 372 ms menjadi 2 ms, heap setelah hydrate turun dari 66 MB menjadi 25 MB, dan halaman pertama chat naik sekitar 1 ms. Tiga perbedaan perilaku. Pertama, kalau penulisan ke Postgres gagal, pesan tidak muncul di riwayat (dulu masih terlihat sampai restart). Kedua, `created_at` dibuat naik ketat per proses, ditambah 1 ms kalau bertabrakan. Ketiga, event `friends:changed` tidak dikirim kalau query gagal.
2. **Leaderboard:** cukup simpan peringkat teratas di cache dan perbarui saat ada perubahan Coins. Baru bisa dilakukan setelah saldo Coins tidak lagi dibaca dari Map yang sama.
3. **User dan data per pemain** (wallet, item, skin): cache LRU untuk pemain aktif. **Ditunda** sampai pengukuran membuktikan perlu, karena ini pekerjaan termahal di dokumen: pembacaan user dan sesi menjadi async dan menyentuh middleware, autentikasi socket, serta semua engine.
4. **Data kecil dan jarang berubah** (katalog item, skin, konfigurasi) tetap dimuat penuh.

Ukur RSS memori dan waktu start sebelum dan sesudah tiap langkah (poin 5).

### 4. Payload room dikirim utuh di setiap perubahan

**Hasil ukur nyata:** satu update room Ludo dengan 4 pemain berukuran sekitar **5,8 KB**. Bagian terbesar:

- `players` sekitar 3,5 KB, termasuk ringkasan stok semua item setiap pemain yang ikut dikirim ke lawan;
- `history` sekitar 1,6 KB: 15 baris riwayat yang dikirim ulang di setiap update, padahal biasanya hanya bertambah satu baris.

Satu giliran memicu beberapa update (lempar dadu, hasil dadu, mulai jalan, selesai jalan, ganti giliran), dan setiap update dikirim ke semua pemain di room.

**Potensi yang spesifik untuk home server:** semua payload keluar lewat bandwidth **upload** internet rumah, yang biasanya jauh lebih kecil dari download. Dengan 100-an pemain masih aman, tapi upload kemungkinan menjadi batas pertama sebelum CPU. Di sisi pemain, kuota data HP juga ikut terpakai.

**Solusi** (ukur ulang rincian payload dulu supaya yang dioptimalkan memang bagian terbesar):

- **Protokol dan sinkron ulang dulu.** Setiap update membawa nomor urut; bila klien melihat nomor yang terlewat, ia meminta state penuh. Klien PWA versi lama bisa masih terbuka setelah deploy, jadi server tetap mengirim payload penuh ke klien yang tidak menyatakan dukungan.
- **Riwayat sebagai tambahan:** riwayat lengkap dikirim sekali saat pemain masuk atau tersambung ulang; update berikutnya hanya membawa baris baru.
- **Stok item hanya untuk pemiliknya** (keputusan 11 Desember 2026: pemain tidak boleh melihat stok lawan). Server yang menyaring, bukan klien: `items` pemain lain tidak ikut di payload. Sekarang `emitRoom` menyiarkan satu payload yang sama ke seluruh room, kecuali saat ada skin tak terlihat, jadi pengiriman perlu dibuat per penerima atau stok dikirim lewat event pribadi seperti `skin:radar`. Semua jalur yang memakai `publicRoom` ikut dicek. Tampilan penonton admin tetap seperti sekarang. Ini tidak bergantung pada payload inkremental, jadi dikerjakan lebih dulu sebagai B7.
- **Pisahkan data jarang berubah dari data per giliran:** profil pemain, skin, dan pengaturan room dikirim saat berubah saja; update per giliran hanya membawa giliran, dadu, posisi bidak, dan status skill.
- Pola yang sama diterapkan ke catur, quiz, dan ular tangga setelah Ludo, lewat kerangka room di poin 2.
- Target diukur dengan poin 5: byte per giliran sebelum dan sesudah.

### 5. Pengukuran belum lengkap

**Kondisi sekarang:** sebagian sudah ada. `/health` menampilkan jumlah room per game, dan panel admin menampilkan pemakaian memori serta uptime. Yang belum ada: lag event loop, jumlah koneksi socket, ukuran dan frekuensi payload, serta riwayat dari waktu ke waktu (sekarang hanya angka saat itu juga).

**Potensi:** tanpa data ini, kita tidak tahu poin 3 dan 4 sudah sedekat apa ke batas mini PC dan upload rumah, dan tahap 0 di bagian state room ("ukur dulu") tidak bisa dijalankan.

**Solusi:**

- Tambahkan di `core/metrics.js`:
  - lag event loop memakai `monitorEventLoopDelay` bawaan Node (p50, p99, maksimum);
  - jumlah koneksi socket aktif dan jumlah room per game;
  - total byte yang dikirim per jenis event socket, dihitung dari ukuran payload saat dipancarkan;
  - memori (RSS dan heap) dan lama waktu start.
- Simpan ringkasan per menit untuk 24 jam terakhir di memori (ring buffer), lalu tampilkan sebagai grafik di overview panel admin. Tidak perlu layanan monitoring tambahan.
- Uptime check dari luar ke `/health` tetap dipakai untuk tahu server mati.
- Dikerjakan sebelum B1, B8, dan B10, karena hasilnya menentukan seberapa mendesak poin 3 dan 4.

**Status (11 Desember 2026):** sudah ada di `server/core/metrics.js`, endpoint `GET /api/admin/metrics`, dan grafik di overview admin. Batasan: byte dihitung sekali per emit, bukan per penerima, jadi trafik upload broadcast ke room sebenarnya kira-kira dikali jumlah penerima. Payload besar diukur dengan sampling (50 emit pertama per event penuh, lalu 1 dari 10); overhead sekitar 3% pada loop emit.

## Urutan eksekusi dan aturan PR

### Syarat selesai setiap PR

- `npm test`, `npm run build`, dan `git diff --check` lolos.
- Tes kontrak lolos tanpa perubahan snapshot (jalur A). Di jalur B, perubahan snapshot dijelaskan di deskripsi PR.
- `baseline.json` diperbarui di PR yang sama. Tidak ada siklus baru dan tidak ada impor domain ke `admin`.
- Satu modul per PR. Pemindahan file memakai `git mv` dan dipisah dari commit yang mengubah isi, supaya riwayat terlacak.
- Perbaikan bug dan fitur baru tidak dicampur ke PR jalur A.
- Modul yang sedang dipindah tidak disentuh PR lain sampai PR restrukturnya masuk.
- Setiap PR bisa di-revert sendiri.

### Ukuran kemajuan

| Ukuran | Sekarang | Target |
| --- | --- | --- |
| Modul dalam komponen siklik | 12 | 0 |
| File yang mengimpor `db.js` | 37 | 0, lalu fasad dihapus |
| Impor domain ke `admin` | 0 | tetap 0 |
| Impor ke file internal modul lain | belum dihitung untuk modul tanpa `index.js` | 0 |
| Pasangan impor lintas modul | 154 | dipantau, tanpa target |

Jumlah pasangan impor tidak diberi target karena memecah satu file menjadi beberapa file bisa menaikkannya walaupun batas modul membaik.

### Sudah dikerjakan

Semua file test ikut `npm test`, workflow CI, tes arsitektur dengan baseline, bus event, dan pemutusan impor domain ke `admin`. Semuanya sudah di-commit di branch `fathur`.

### Jalur A: restruktur tanpa mengubah perilaku

1. **Tes kontrak** (selesai: `server/test/contract.test.js`). Prasyarat untuk semua langkah berikutnya.
   - Socket: snapshot nama 81 event yang diterima server (79 lewat `on()`, ditambah `network:ping` dan `disconnect`), serta bentuk ack dan payload untuk alur utama tiap game.
   - HTTP: snapshot daftar method + path, termasuk urutan middleware, dan bentuk respons route utama.
   - Urutan penanganan `disconnect`. Sekarang penonton admin dan `social.detachSocket` dijalankan sebelum engine game; urutan ini harus tetap eksplisit setelah dipecah.
   - `core/metrics.js` (temuan 5) tidak dibutuhkan untuk memindah kode, jadi dikerjakan setelah jalur A server dan sebelum B1, B8, dan B10.
2. **Kerangka `core/`**: `events`, `lib`, `config`, dan penyesuaian tes arsitektur.
3. **Rename `game/` → `modules/ludo/`**, dengan `index.js` sebagai pintu publik. `admin` beralih ke API baca room.
4. **Pecah `bootstrap/socket.js`** menjadi `socket.js` per modul dengan pola `register(io, socket)`, satu domain per PR.
5. **Pecah `bootstrap/routes.js`** (34 route) menjadi `routes.js` per modul. Pola `registerXxxRoutes` sudah dipakai modul lain.
6. **Pecah `db.js` lewat fasad**, satu domain per PR: snapshot room, payments, shop, leaderboard, users, auth dan sesi.
7. **Pindahkan skin ke `modules/ludo/skins/`** untuk memutus lingkaran `ludo` ↔ `economy`. Setelah itu putuskan sisa siklus, termasuk `ludo` ↔ `social` dan `email` ↔ `social`.
8. **Klien:** `shared/` dan `features/ludo/` dulu, lalu fitur lain satu per satu. CSS di PR tersendiri (**A12, selesai**, lihat tabel keputusan default).
9. **Pecah `ShopModal.jsx`** dan pindahkan panel admin ekonomi ke aplikasi admin.
10. **Pecah file raksasa yang tersisa:** `echo/store.js`, `ChessMasterScreen.jsx`, `GroupsScreen.jsx`, `App.jsx`.

Langkah 8–10 (klien) boleh berjalan paralel dengan langkah 4–7. Pemecahan `echo/store.js` menunggu langkah 6.

### Jalur B: perubahan perilaku

| PR | Isi | Syarat mulai | Keputusan yang dibutuhkan |
| --- | --- | --- | --- |
| B1 | Chat tidak dimuat saat start | A1 dan metrik | Tidak ada |
| B2 | Kode room unik antar game lewat `core/rooms/registry.js` | A3 | Tidak ada |
| B3 | `match:finished` dan siaran `leaderboard:update` untuk semua game | A6 (leaderboard) | Tidak ada |
| B4 | Aturan Coins per game menjadi config di `rewards`, nilai tetap sama | B3 | Sudah: perbedaan antar game dipertahankan |
| B5 | Kerangka room dan pemulihan ular tangga | B2 | Batas umur room yang dipulihkan |
| B6 | Pemulihan catur | B5 | Sudah: jam dijeda selama server mati |
| B7 | Stok item lawan tidak dikirim ke pemain | A1 | Sudah: tidak boleh terlihat |
| B8 | Payload inkremental Ludo | B7 dan hasil ukur metrik | Tidak ada |
| B9 | Aturan Coins per game di database, bisa diatur admin | B4 | Nilai baru tiap game dan siapa yang boleh mengubah |
| B10 | Cache LRU user dan sesi | Hasil ukur setelah B1 | Apakah memang diperlukan |

### Keputusan produk (11 Desember 2026)

1. **Aturan Coins:** perbedaan antar game dipertahankan. Nanti dibuat berbeda per game dan didefinisikan lewat config atau database.
2. **Jam catur:** dijeda selama server mati.
3. **Stok item lawan:** tidak boleh terlihat oleh pemain lain.

### Keputusan default, menunggu review Fathur

Dipilih memakai rekomendasi supaya pekerjaan tidak berhenti. Belum direview.

| PR | Default yang dipakai | Cara mengubahnya nanti |
| --- | --- | --- |
| B5, B6 | Room dengan snapshot lebih tua dari 30 menit ditutup, tidak dipulihkan. Angka ini perkiraan, bukan hasil ukur | Satu konstanta/env |
| B9 | Nilai Coins di database diisi persis seperti nilai sekarang. Hanya admin dengan izin keuangan yang boleh mengubah, dan setiap perubahan masuk audit log | Lewat panel/API admin |
| A9 | **Selesai, disetujui.** Panel admin ekonomi dipindah ke aplikasi admin (`admin/modules/EconomyModule.jsx`, menu Ekonomi Toko) dan tab Admin di toko dihapus. Bundle pemain tidak lagi memuat kodenya. Endpoint `/api/admin/economy/*` tidak berubah. Penyesuaian saldo hanya lewat modul Keuangan (sub-tab di Ekonomi dihapus, endpoint `economy/wallets/adjust` dibiarkan untuk kompatibilitas), placeholder menu Katalog dihapus, tampilan panel mengikuti gaya admin (disetujui 11 Des 2026) | Sudah pindah, tidak ada lagi di toko |
| B2 | Kode room Ludo baru memakai alfabet 32 karakter yang sama dengan game lain (tanpa I, O, 0, 1), menggantikan base36. Kode lama tetap bisa dipakai join. Kode race Echo (6 karakter) tidak masuk registry karena panjangnya berbeda sehingga tidak bisa bentrok | Ubah `CODE_ALPHABET` di `core/rooms/registry.js`, atau daftarkan Echo |
| B3 | Siaran `leaderboard:update` global kini datang dari pendengar `match:finished` di modul leaderboard. Catur, quiz, dan ular tangga ikut menyiarkannya. Siaran hanya dikirim bila pertandingan memberi hadiah (`awards` tidak kosong), sehingga pertandingan yang hanya melawan bot tidak menyiarkan apa pun (11 Desember 2026, mengikuti aturan bot di tabel Coins). Leaderboard grup tetap disiarkan dari Ludo, karena payload `match:finished` tidak memuat `groupId`. Catur, quiz, dan ular tangga tidak punya siaran grup setelah pertandingan | Tambah `groupId` ke payload dan pindahkan siaran grup ke pendengar, bila game lain juga butuh |
| B7 | Stok item juga dihapus dari tampilan pantau admin, karena panel admin tidak memakainya. Room Ludo sekarang dikirim per penerima: payload turun dari 4,4 KB ke 3,0 KB per pemain, dengan biaya CPU sekitar +50 µs per update untuk room 4 pemain | Tambahkan `withItems` untuk spectator bila panel admin butuh |
| B8 | Ditunda. Setelah B7, payload room Ludo sekitar 3 KB per pemain per update, dan belum ada data metrik produksi yang menunjukkan bandwidth upload jadi masalah. Dikerjakan bila grafik byte per event di admin menunjukkan `room:update` mendekati batas upload rumah | Lihat `/api/admin/metrics` setelah beberapa hari di produksi |
| B9 | Izin baru `finance.view` dan `finance.update` untuk aturan Coins. Sebelumnya belum ada nama izin keuangan. Admin tanpa daftar izin eksplisit tetap punya semua izin. Struktur aturan (jenis hadiah, `soloBots`, alasan selesai) tidak bisa diubah lewat API. Admin mengubah angka dan satu flag per game, `countBotMatches` (default `false`: pertandingan yang hanya melawan bot tidak dihitung, sesuai aturan bot di tabel Coins). Kunci format lama `botOpponent` dan `winnerMustBeHuman` dibuang saat dibaca, dan override lama tanpa `countBotMatches` tetap valid dengan nilai default. Rating catur tetap memakai config kode dan tidak berubah untuk lawan bot. Audit perubahan aturan ikut masuk database lewat D.16 | Ganti konstanta `FINANCE_*_PERMISSION` di `server/modules/admin/rewards.js` |
| D.15 | Override Coins yang dibuang saat dibaca (struktur aturan berubah, mis. field tidak dikenal atau jumlah angka placement salah) dicatat per game dengan alasan dan waktu, lalu dikirim di `GET /api/admin/rewards/rules` sebagai `droppedOverride`. Panel menampilkan peringatan dan nilai default dipakai. Kunci format lama `botOpponent` / `winnerMustBeHuman` tidak memicu peringatan. Catatan hilang saat aturan disimpan ulang atau direset. Perilaku hadiah tidak berubah | Ubah `readStoredRules` / `loadOverride` di `server/modules/rewards/` |
| D.16 | Audit log admin disimpan ke tabel `admin_audit_logs` (migrasi 041, index `created_at`). Penulisan dilakukan best-effort setelah entri masuk memori, error dicatat tanpa menggagalkan aksi admin. Saat boot dengan PostgreSQL, 200 entri terbaru dimuat ke memori. Mode lokal tetap hanya di memori. Format respons `/api/admin/audit` tidak berubah. Belum ada pembersihan otomatis: semua baris disimpan | Tambah retensi (mis. hapus baris lebih tua dari N hari) di migrasi atau job terpisah bila tabel mulai besar |
| A11b | `http/routes.js`, `realtime/socket.js`, dan `roomInvite.js` ditaruh di `bootstrap/` (composition root) karena menyusun banyak modul sekaligus. Alternatifnya memecahnya ke `socket.js` dan `routes.js` tiap modul | Pecah per modul seperti langkah 4 dan 5 Jalur A, lalu file tiap modul pindah ke `modules/<nama>/` |
| A11c | Tes root `server/*.test.js` pindah ke folder pemiliknya: `architecture/`, `core/db/`, dan `core/rooms/`. Tes lintas modul (contract, security, match-*, room-item-visibility yang mencakup Ludo dan Quiz) ke `server/test/`. `server.test.js` dipecah per modul. Helper bersama ada di `server/testing/helpers.js`, bukan `server/test/`, karena Node `--test` menjalankan semua berkas di dalam folder `test/` sebagai tes sehingga helper ikut dihitung | Tes baru ikut modul pemiliknya. Yang lintas modul ke `server/test/`. Berkas helper yang bukan tes ke `server/testing/`, yang sudah dimasukkan ke tier 0 di `architecture/layers.js` |
| A12 | **Selesai.** Semua berkas CSS pindah ke folder pemiliknya (`shared/styles/`, `features/<fitur>/styles/`) dengan `git mv`. `dialogs.css` dipecah menjadi 24 potongan berurutan `dialogs-01.css` sampai `dialogs-24.css`. Setiap potongan adalah rentang blok berurutan dari `dialogs.css` lama, dan gabungannya identik byte demi byte dengan berkas lama. Pemilik ditentukan dari grep `className` di `client/src`: selector yang dipakai satu fitur masuk ke fitur itu, selector yang dipakai banyak fitur atau tidak jelas pemiliknya tetap di `shared/styles/`. Selector yang tidak ditemukan di source (sebagian besar marketplace `mp-*`, `econ-*`, dan skin intro Ocean) ditaruh menurut awalan nama, misalnya `shop` untuk `mp-*`, `ludo` untuk `ocean-*`, dan sisanya tetap di shared. Selector mati itu tidak dihapus di PR ini, supaya CSS hasil build tidak berubah. Pelaksanaannya: `index.css` tetap satu-satunya tempat impor dan urutannya sama. Verifikasi: CSS `main` dan `admin` hasil build identik dengan sebelum pemindahan, JS bundle juga identik, dan `npm test` tidak berubah. Urutan dan pemilik tiap potongan terlihat dari path impornya di `client/src/shared/styles/index.css` | Gabungkan atau pindahkan potongan per fitur dengan mengubah urutan impor di `index.css` saja. Hapus selector mati di PR terpisah, dengan cek CSS sebelum dan sesudah |
| Undangan | **Disetujui 11 Desember 2026.** Semua game (Ludo, Catur, Quiz, Ular Tangga, Balap Echo) memakai layanan undangan bersama `server/modules/social/invites.js` dan panel `RoomInvitePanel`: undang teman, undang semua yang online, dan bagikan link ke grup atau chat pribadi. "Undang semua online" dibatasi sebanyak kursi kosong. Tombol salin kode dan bagikan link tetap di area kode room, bukan di panel. Kode room tetap 5 karakter. Panel di Echo dan Ular Tangga diberi gaya mengikuti game masing-masing | Ubah `invites.js` atau `RoomInvitePanel.jsx`, berlaku ke semua game |
| E.17, E.18 | **Disetujui 11 Desember 2026.** E.17: 362 selector CSS mati (`econ-*`, sebagian besar `mp-*`) dihapus, CSS utama turun sekitar 10%. E.18: branch `backup/sebelum-hapus-skill` dihapus; file skill Graphity di `.claude/` dan `.opencode/` tetap di luar git (`.git/info/exclude`); branch `fathur` belum di-push, review dan push dilakukan Fathur sendiri. Audit log admin disimpan tanpa batas umur dulu (aksi admin sedikit), dan tombol "Kembalikan ke Bawaan" juga aktif untuk override yang dibuang | Tambah pembersihan audit bila tabel `admin_audit_logs` membesar |
| B10 | Tidak dikerjakan kecuali hasil ukur setelah B1 menunjukkan data user dan sesi memang membebani memori atau waktu start | Keputusan dari angka metrik |

### Bug lama yang ditemukan selama refactor

Sudah ada sebelum refactor dan sengaja tidak diperbaiki di jalur A. Perlu keputusan dan PR tersendiri.

1. **Error transaksi Postgres tertelan. Sudah diperbaiki (branch `fix/transaksi-db`).** `execPg` dan `execPgTransaction` di `server/core/db/pool.js` tetap mencatat lalu menelan error untuk tulisan best effort. Untuk akun, saldo, referral, dan admin user ditambahkan `runPg` dan `runPgTransaction` yang meneruskan error. Operasi berikut sekarang write-through: database di-await dulu, memori berubah hanya setelah berhasil, dan error diteruskan ke pemanggil. Tambahan setelah merge: lempar dadu atau langkah bidak Ludo yang datang saat tulisan item masih berjalan dicoba ulang 150 ms kemudian (sebelumnya dibuang sehingga giliran bot bisa macet), dan hari streak Weekly Rewards dikembalikan bila hadiahnya gagal ditulis. Sisa yang diterima: penyelesaian pertandingan di semua game tidak di-`await` oleh pemanggil timer (status di memori langsung selesai, emit menunggu tulisan), dan hint Quiz bisa terpakai tanpa efek bila ronde habis tepat saat stok ditulis (celah milidetik, dicatat di log).
   - Akun dan registrasi (`modules/users/repository.js`, `modules/auth/accounts.js`, `modules/auth/emailVerification.js`): `persistPasswordAccount`, `persistGoogleAccount`, `persistEmailVerified`, `persistVerificationToken`, `persistGoogleLink` (dipanggil dari login Google dan tautan Google), `setUserRole`, `updateUserAvatar` (sekarang async, dipanggil `uploadUserAvatar` di `modules/social/store.js`; berkas avatar lama dihapus setelah DB berhasil), `updateUserEmail` (sekarang async; belum ada pemanggil).
   - Profil, referral, dan admin user: `updateUserProfile`, `claimReferral`, `adminCreateUser`, `adminUpdateUser`, `adminDeleteUser`.
   - Saldo Coins (`modules/leaderboard/repository.js`): `setUserPoints` dan `adjustUserPoints` (saldo DB yang tidak cukup tetap dibalas 400). `deductUserPoints` sudah write-through sebelumnya.
   - Toko (`modules/shop/repository.js`): `purchaseItem` (error commit ikut tertangkap, tidak lagi sukses di memori) dan `setUserItemQuantities`.
   - Dompet Diamonds dan Coins (`modules/economy/store.js`): konversi Coins ke Diamonds dan sebaliknya, kredit top-up (`applyOrderPaidCredit`, sehingga callback gagal dibalas 500 dan gateway mencoba lagi), `adminAdjustDiamonds`, `grantDiamondReward`, dan `spendDiamondsInTransaction`.
   - Respons klien: error database lewat route menjadi HTTP 500 dengan pesan `Terjadi kesalahan pada server.` (handler error di `core/http/app.js`), atau `Terjadi kesalahan pada server ekonomi.` untuk rute ekonomi. Bentuk respons sukses tidak berubah. Pelanggaran unique tetap dipetakan ke pesan 400 seperti sebelumnya.
   - Tes: `server/core/db/db.pg.test.js` (trigger PostgreSQL sementara yang menggagalkan tulisan, 14 tes baru termasuk `runPgTransaction`) dan `server/modules/users/users.write-through.test.js` (HTTP dengan pool pengganti yang gagal, berjalan di `npm test`).
   - **Hadiah pertandingan dan item (sudah ikut write-through, branch `fix/hadiah-write-through`):** `recordMatchResult` dan `awardUserPoints` (`modules/leaderboard/repository.js`) serta `consumeUserItem` (`modules/shop/repository.js`) sekarang async dan write-through. Pemanggil di-await: Ludo (`declareWinner`, pemakaian item, perisai, Black Hole), Quiz (`finishMatch`, hint), Catur (`completeMatch`, `finalizeMatchRecord`, hint), Ular Tangga (`finishGameInRoom`, `recordCompletedMatch`), Weekly Rewards, dan top-up (`completeTopupOrder`: status order dan Coins kini satu transaksi). Jika tulisan hadiah gagal, pertandingan tetap selesai, error dicatat, dan hasil yang dikirim ke klien tidak memuat hadiah yang gagal. Jika tulisan item gagal, item tidak dipakai dan pemain menerima pesan `gagal dipakai`.
   - Pesan error toko: `purchaseItem` untuk error database non-bisnis membalas `Pembelian gagal diproses, coba lagi sebentar lagi.` dengan status 500 (pesan asli PostgreSQL hanya di log). Pesan bisnis (saldo kurang, batas bulanan) tetap. Rute `payments/routes.js` tidak lagi meneruskan pesan galat 5xx mentah.
   - **Sisa yang belum write-through:** kemajuan Weekly Rewards (streak) masih diubah di memori sebelum hadiah ditulis, sehingga jika tulisan Coins gagal kemajuan hari itu tetap tercatat. Penyelesaian Ludo, Quiz, Ular Tangga, dan Catur tetap dipanggil tanpa `await` dari jalur sinkron (galat ditangani di dalam). Penulisan lain yang masih best effort: log callback pembayaran (`payment_callback_logs`) dan antrean email. Data sosial (grup, pertemanan), state game (quiz, catur, ular tangga, room), dan sesi juga belum diubah.
2. **Id referral berbeda** antara memori dan database saat registrasi. Setelah restart yang terbaca adalah id dari database. **Sudah diperbaiki:** id referral dibuat sekali di `server/modules/auth/accounts.js` (registrasi password dan Google) dan dipakai untuk memori serta tabel `referrals`. Tes PG di `server/core/db/db.pg.test.js` sekarang mengharapkan id yang sama, dan perbandingan setelah restart ikut memeriksa id.
3. **`deductUserPoints`** mengurangi memori dulu lalu database tanpa memeriksa hasilnya (dari membaca kode, belum diuji). **Sudah diperbaiki:** `server/modules/leaderboard/repository.js` sekarang write-through. Tulisan database di-await dan saldo memori berubah hanya setelah berhasil. Error database diteruskan ke pemanggil dan saldo tidak berubah. Fungsi ini tidak punya pemanggil di luar tes, jadi tidak ada respons klien yang berubah. Tes: `db.pg.test.js` (trigger gagal tulis) dan `leaderboard.test.js` (pool pengganti yang gagal).
6. **Rekaman `chess_matches` bisa tertinggal `active`. Sudah diperbaiki:** snapshot catur yang ditutup karena melewati `ROOM_RESTORE_MAX_AGE_MS` atau gagal dipulihkan sekarang menutup rekaman match-nya lewat hook `onDiscard` di `core/rooms/restore.js` (alasan `server_restart_expired`, atau `server_restart_failed` untuk snapshot yang gagal). Sweep di `modules/chess/engine.js` (`sweepStaleMatches`) berjalan saat start setelah room dipulihkan dan tiap jam (timer di-unref, dihentikan lewat `stopAllTimers`). Sweep menutup match `active` yang tidak punya room hidup di memori dan belum diperbarui sejak batas umur, termasuk match di luar 300 match yang dimuat saat start (query ke database, memakai `chess_matches_status_idx`, tanpa migrasi baru). Status yang dipakai `cancelled` karena itu nilai yang diizinkan CHECK di migrasi 018 (`aborted` tidak ada). Tidak ada Coins atau Elo. Mode lokal ikut dibersihkan di memori. Tes: `chess.restore.test.js` dan `core/rooms/restore.test.js` (lokal), `chess.restart.test.js` (PostgreSQL, dua kasus: snapshot kedaluwarsa dan sweep saat start). Lanjutan di branch `fix/catur-sisa`: sweep juga menutup match `waiting` tanpa room hidup yang sudah lewat batas umur (alasan `waiting_expired`), dan tetap melewati match yang masih punya room. Snapshot catur yang gagal dipulihkan tetap dibiarkan untuk diperiksa, lalu dihapus sweep `sweepFailedSnapshots` (`core/rooms/restore.js`) setelah 7 hari sejak kegagalan (`ROOM_FAILED_SNAPSHOT_MAX_AGE_MS`); snapshot yang kodenya dipakai room hidup tidak disentuh. Room yang ditutup saat match `active` sudah punya langkah (admin, lobi, dsb.) kini dibatalkan dengan alasan `room_closed`, tanpa Coins atau Elo; pemain yang keluar tetap dihitung menyerah lewat jalur yang ada. Shutdown tetap tidak membatalkan match.
5. **Snapshot Ludo tanpa `players` dulu membuat boot crash.** Sejak B5, snapshot yang gagal dipulihkan dilewati dan dicatat di log, lalu server tetap jalan. Snapshot-nya dibiarkan untuk diperiksa.
4. **Tab toko kembali ke `initialTab`. Sudah diperbaiki.** Efek di `ShopModal` yang bergantung pada `[initialTab, …, activeTab]` mengembalikan tab aktif ke `initialTab` setiap kali pemain pindah tab, selama prop itu masih terisi (ditemukan saat A9). Sekarang efek itu hanya membaca `initialTab` dan `initialSkinId` saat toko dibuka atau propnya berubah. Belum dicek di browser.

### Insiden saat pengerjaan (10-11 Desember 2026)

Dua kejadian waktu sub agent mengerjakan A7. Keduanya sudah berhenti, dan brief sub agent berikutnya sudah diperketat.

1. **`server/data/jakludo-state.json` sempat tertimpa.** Skrip pembuat fixture memakai `env -i`, sehingga `JAKLUDO_DATA_DIR` ikut terhapus dan data ditulis ke `server/data`. Akibatnya ada user, sesi, dan leaderboard `fixture_player`, serta `economy-state.json` baru. Sub agent lalu menghapus entri itu dan file baru tersebut. Isi sekarang 3 user, 8 baris leaderboard, dan 0 sesi. Jumlah sesi sebelum kejadian tidak bisa dipastikan; kalau ada sesi lokal yang hilang, cukup login ulang.
2. **Server sempat terhubung ke Postgres lokal (`univ_postgres`, database `jakludo`).** Boot uji coba dijalankan tanpa `NODE_ENV=test`, jadi `loadDotEnv()` membaca `.env`. Server berjalan beberapa detik dan hanya menerima request baca (`/health`, daftar skin, rute admin yang ditolak 401). Saat start, server menjalankan migrasi schema yang idempotent, hidrasi, dan pruning sesi kedaluwarsa. Hasilnya sama dengan menyalakan server dev biasa. A7 tidak menambah SQL baru. SMTP kosong, jadi tidak ada email yang terkirim. Pengecekan lewat `SELECT` bisa dilakukan kalau perlu kepastian.

Aturan untuk sub agent sejak ini: proses server selalu `NODE_ENV=test` dengan `JAKLUDO_DATA_DIR` sementara yang di-export (bukan diletakkan sebelum `env -i`), Postgres hanya lewat `npm run test:pg`, dan dilarang menulis ke `server/data`.

### Verifikasi akhir

Setelah semua langkah selesai, versi akhir dibandingkan dengan commit `9bb3fb6` (sebelum implementasi): gameplay semua game, API, tampilan klien, serta performa (waktu start, memori, latensi, ukuran payload, ukuran bundle). Perbedaan yang memang disengaja di jalur B dicatat terpisah dari regresi.
