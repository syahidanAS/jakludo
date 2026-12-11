# Verifikasi Akhir Modular Monolith PlayGo

Tanggal: 11 Desember 2026
Pembanding: **old** = `9bb3fb6` (sebelum refactor), **new** = `1465234` (branch `fathur`, HEAD saat verifikasi).
Rencana acuan: [RENCANA-MODULAR-MONOLITH-PLAYGO.md](RENCANA-MODULAR-MONOLITH-PLAYGO.md).

Verifikasi dilakukan dengan dua worktree sementara (tidak mengubah kode apa pun), tanpa Postgres, dan tanpa menyentuh data repo utama.

---

## 1. Ringkasan

**Hasil: tidak ada regresi perilaku yang ditemukan.** Semua tes lama masih ada di new dan lulus. Setiap kegagalan saat tes lama dijalankan terhadap kode new sudah dicocokkan:

- **Perubahan disengaja** dari rencana (B7 stok item lawan, B9 aturan Coins dan izin keuangan, metrik server, B3 `match:finished`).
- **Pemindahan API** (fungsi pindah modul). Tes lama memanggil `db.X` atau `economyStore.X`, sedangkan kode baru memanggil modul barunya. Asersinya sama, dan tes versi baru dengan nama yang sama lulus.
- **Artefak pemasangan tes** (stub `db.getPool` yang tidak lagi terhubung ke jalur kode).

Ada tiga hal yang **belum bisa dibuktikan** di sesi ini dan perlu `npm run test:pg` di mesin dengan Postgres: jalur Postgres B1 (chat per percakapan), restart dengan snapshot dari tabel `rooms`, dan aturan Coins dari `reward_rules` setelah restart. Tes-tes itu ada di new, tetapi 36 di antaranya di-skip karena `JAKLUDO_TEST_DATABASE_URL` tidak diset.

Angka performa utama:

- Stok item lawan tidak lagi dikirim: `room:update` Ludo turun **dari median 4.313 B menjadi 3.413 B per penerima (−21%)**.
- Overhead metrik pada emit: sekitar **+6–7%** (rencana menulis sekitar 3%).
- Boot ke listen naik dari 247 ms ke 259 ms (median 5 ulangan). RSS setelah boot naik sekitar 5 MB. Memori setelah smoke hampir sama.
- Bundle: chunk admin naik 11 KB (gzip +3,3 KB). Main JS naik 1,8 KB. CSS utama identik.

---

## 2. Tes

### 2.1 `npm test`

| | Old (9bb3fb6) | New (1465234) |
|---|---|---|
| Jumlah tes | 233 | 427 |
| Lulus | 233 | 391 |
| Skip | 0 | 36 (semua tes Postgres, butuh `JAKLUDO_TEST_DATABASE_URL`) |
| Gagal | 0 | 0 |
| Durasi | 86 detik | 154 detik (belum dianalisis, sebagian dari tes baru) |

Perbandingan nama tes (multiset):

- **232 dari 233** nama tes old ada persis di new, dan lulus.
- **1 nama berubah dan diperketat**: `tidak ada siklus modul baru di luar baseline` (old) menjadi `tidak ada siklus modul sama sekali` (new, `server/architecture/architecture.test.js:56`). Baseline siklus turun dari 1 ke 0.
- 195 nama hanya ada di new (termasuk 36 tes Postgres yang skip).

### 2.2 Tes old dijalankan terhadap kode new

Salinan tes old di-port ke worktree new. Yang diubah hanya path `require` yang dipetakan ulang memakai peta rename git. Satu koreksi path client ikut dihitung sebagai path (`features/ludo/utils/oceanBlueHints.mjs`). Hasil per file:

| File tes old | Tes | Strict (hanya path) | Hasil |
|---|---|---|---|
| admin | 6 | 6/6 | lulus |
| chess | 7 | 7/7 | lulus |
| echo/echo | 6 | 6/6 | lulus |
| echo/raceEngine | 5 | 5/5 | lulus |
| economy | 6 | 6/6 | lulus |
| game/rules | 39 | 39/39 | lulus |
| items | 18 | 17/18 | **1 gagal**, lihat 2.3 |
| lib/events | 5 | 5/5 | lulus |
| lib/midtrans | 6 | 6/6 | lulus |
| migrate | 3 | 3/3 | lulus |
| quiz | 17 | 17/17 | lulus |
| snakes | 7 | 7/7 | lulus |
| social | 6 | 6/6 | lulus |
| email | 12 | 10/12 | **2 gagal**, lihat 2.3 |
| feedback | 3 | 2/3 | **1 gagal**, lihat 2.3 |
| security | 6 | 5/6 | **1 gagal**, lihat 2.3 |
| weeklyRewards | 11 | 10/11 | **1 gagal**, lihat 2.3 |
| architecture | 10 | tidak bisa dimuat (path baseline lama) | lihat 2.4 |
| server.test | 60 | 60/60 setelah adaptasi | lihat 2.4 |

Total: 163 tes strict di 17 file, **157 lulus dan 6 gagal**. Ditambah architecture (10) dan server.test (60), totalnya 233, sama dengan jumlah tes old.

### 2.3 Setiap kegagalan dicocokkan

| Tes old | Penyebab | Kategori | Bukti |
|---|---|---|---|
| email #6 `backfillPendingFriendRequests` | fungsi pindah ke `modules/social/emailBackfill` (dipanggil dari `server/index.js:114`) | pemindahan API | diff tes new hanya di pemanggil; tes dengan nama sama lulus |
| email #12 `enqueueFeedbackRequestBlast` | pindah ke `modules/feedback/blast.js:17` | pemindahan API | sama |
| weeklyRewards #6 `economyStore.listLudoSkins` | pindah ke `modules/ludo/skins` (`index.js:9`) | pemindahan API | diff tes new hanya di pemanggil; asersi sama |
| feedback #3 pool query | tes lama menimpa `db.getPool`, kode baru memakai `core/db/pool`; shim tidak tersambung | artefak shim | tes new menimpa `coreDb.getPool` dan lulus |
| items #6 Force Return | `publicRoom(room)` kini hanya memuat `items` untuk `viewerId` (`modules/ludo/store.js:73` dan `:68`) | **disengaja: B7** | old: `publicRoom(room).players[0].items` terisi untuk semua pemain. Tes new memakai `viewerId`. |
| security #4 Chess Master | `finalizeMatchRecord` kini mengembalikan `{ match, awards }` (`modules/chess/store.js:688`), dan `match:finished` membawa `awards` | **perubahan kontrak internal** (engine sudah menyesuaikan, `modules/chess/engine.js:528`) | asersi `rewardCoins === 0` dan `whiteRatingChange === 0` untuk bot tetap ada dan lulus di tes new |

Catatan: di sesi ini saya memeriksa diff setiap file tes yang gagal. Di luar baris `require`, perubahannya hanya pemanggil API (`db.X` menjadi `modul.X`), `bootstrap.initLocal()`, `viewerId` untuk B7, dan `.match` untuk security. Tidak ada asersi yang dilonggarkan.

**Regresi perilaku: 0.**

### 2.4 architecture dan server.test

- **architecture (old 10 tes):** file lama tidak bisa dimuat di path baru karena baseline dipindah. Semua 10 nama tesnya ada di `server/architecture/architecture.test.js` (new), dan **14/14 lulus** di new. Old 10/10 lulus.
- **server.test (old 60 tes):** dijalankan dengan dua penyesuaian, dan asersinya tidak diubah. (a) `db.js` sudah dihapus, jadi bootstrap memakai `db-shim` dan `bootstrap/state.js`. (b) Satu path `economy/store` ke `modules/ludo/skins` (`upsertLudoSkin` pindah). Hasilnya **60/60 lulus**.

### 2.5 Catatan jujur soal proses

- Tes architecture sempat gagal 2 di new. Penyebabnya folder salinan tes saya sendiri (`server/__oldtests__`) yang ikut dipindai. Setelah folder itu dikeluarkan dari worktree, hasilnya 14/14. Di `npm test` tidak ada masalah ini karena folder belum ada.
- Run port pertama dan kedua tidak konsisten (sebagian salinan tidak tertimpa). Semua angka di atas dari run ulang dengan salinan yang diverifikasi `cmp`.

---

## 3. Disengaja vs regresi

| Perubahan | Sumber | Status | Bukti |
|---|---|---|---|
| Stok item lawan tidak dikirim, `items` jadi opsional | B7 (`b05b21a`) | **disengaja** | `contract/socket-payloads.json` (`items` menjadi `items?`); smoke `room:update` −21%; tes items |
| `room:update` Ludo dikirim per penerima | B7 | disengaja | `modules/ludo/store.js:168` (`emitRoom`); jumlah pesan host 101 / guest 100 per 5 ulangan |
| Aturan Coins bisa diatur admin, disimpan di DB, dikunci per match | B9 (`ffe0482`) | disengaja | `http-routes.json`: `GET /api/admin/rewards/rules`, `PUT /api/admin/rewards/rules/:game`, `POST .../reset`; tes `rewards-rules.test.js` lulus |
| Endpoint metrik admin | metrik (`2e6e4c9`) | disengaja | `http-routes.json`: `GET /api/admin/metrics` |
| `match:finished` untuk semua game, siaran `leaderboard:update` global | B3 | disengaja | `modules/ludo/engine.js:151`, `modules/chess/engine.js:579`, `modules/quiz/engine.js:1579`, `modules/snakes/engine.js:796`; listener di `modules/leaderboard/index.js:17` |
| `finalizeMatchRecord` mengembalikan `{ match, awards }` | B3/B9 | disengaja (internal) | lihat 2.3 |
| Chat sosial dibaca dari Postgres per percakapan | B1 | disengaja, **belum diuji di sesi ini** | butuh Postgres (tes skip) |
| Snapshot room rusak tidak membuat boot crash | B5 | disengaja | tes `core/rooms/restore.test.js` lulus; belum diuji dengan snapshot rusak nyata |
| Tes architecture diperketat (0 siklus) | refactor | disengaja | baseline siklus 1 → 0 |
| Kontrak: 4 route admin baru, tidak ada route yang hilang | B9 + metrik | disengaja | diff `http-routes.json` hanya tambahan (+34 baris) |
| Kontrak: `http-payloads-extra.json` dan `local-state.json` baru | `aa40897` | snapshot baru, **tidak ada baseline di old** | hanya diverifikasi di tes kontrak new (lulus) |
| Ludo `room:update` dari 4.313 B ke 3.413 B | B7 | disengaja | smoke, 5 ulangan |
| Chunk admin JS naik 11 KB | B9 + panel metrik | disengaja | lihat bagian 5 |
| `ludoAcks` berbeda (ID, timestamp, kode room) | RNG berbeda urutan panggilan | bukan perilaku | hasil dadu dan langkah sama di 5 ulangan |

**Regresi: tidak ada.**

---

## 4. Kontrak API

Baseline "old" adalah snapshot di `2b8b777`, yang direkam **sebelum** kode dipecah dan hanya berjarak satu commit tes dari `9bb3fb6`. Perbandingan `2b8b777..HEAD`:

| File | Perubahan |
|---|---|
| `socket-events.json` | tidak berubah |
| `disconnect-order.json` | tidak berubah |
| `http-payloads.json` | tidak berubah |
| `socket-payloads.json` | 1 baris: `items` menjadi `items?` (B7) |
| `http-routes.json` | +4 route (metrik dan B9), tidak ada yang hilang |
| `http-payloads-extra.json`, `local-state.json` | baru, tidak bisa dibandingkan ke old |

---

## 5. Smoke gameplay socket (5 ulangan, old vs new)

Lima game dijalankan dengan RNG deterministik. Ludo memakai dua pemain (host dan guest), Chess, Quiz, Ular Tangga, dan Echo race memakai satu lawan.

| Hasil | Old | New |
|---|---|---|
| Event yang muncul | 40 | 40 (nama sama, bentuk sama) |
| Bentuk payload (path dan tipe) | — | **identik di semua 40 event** |
| Jumlah pesan per event | — | **identik** |
| Flow Ludo (dadu, pion, pemenang, pemain) | — | **identik di 5 ulangan** |
| Flow Chess, Quiz, Ular Tangga, Echo | — | **identik di 5 ulangan** |
| Ukuran payload | — | sama kecuali Ludo `room:update` (tabel di bagian 6) |

Ringkasan event utama (median byte per penerima, 5 ulangan):

| Event | Jumlah (old/new) | Byte old | Byte new |
|---|---|---|---|
| `ludo` `room:update` ke host | 101 / 101 | 4.313 | **3.413** |
| `ludo` `room:update` ke guest | 100 / 100 | 4.319 | **3.403** |
| `ludo` `room:joined` | 1 / 1 | 133 | 133 |
| `chess:room:state` | 9 / 9 | 802 | 802 |
| `quiz:room:state` | 13 / 13 | 1.362 | 1.362 |
| `snakes:room:state` | 7 / 7 | 2.881 | 2.881 |
| `echo:race:state` | 7 / 7 | 4.092 | 4.092 |
| `echo:race:tick` | 16 / 16 | 443 | 443 |
| `MatchCompleted` (chess) | — | — | tidak muncul di smoke |

Data lengkap 40 event ada di `rep/smoke-*.json` di scratchpad. Smoke tidak memicu `match:finished` penuh di Ludo maupun Chess, jadi B3 hanya diverifikasi lewat tes.

---

## 6. Performa

Semua angka dari mesin yang sama, dengan proses lain masih berjalan. Median dihitung dari median 5 ulangan, rentang di dalam kurung.

### 6.1 Boot dan memori

| Ukuran | Old | New | Selisih |
|---|---|---|---|
| Listen (proses terpisah, 5 ulangan) | 247,4 ms (244–266) | 259,4 ms (259–319) | +12 ms (+5%) |
| RSS setelah boot | 104,7 MB (104,5–106,0) | 110,1 MB (108,2–110,6) | +5,4 MB (+5%) |
| heapUsed setelah boot | 21,1 MB | 20,7 MB | −0,4 MB |
| heapTotal setelah boot | 33,0 MB | 54,1 MB | +21 MB (heap dicadangkan, tidak dipakai) |
| RSS setelah smoke | 190,2 MB (189,5–190,8) | 191,3 MB (190,3–191,7) | +1,1 MB (+0,6%) |
| heapUsed setelah smoke | 26,0 MB | 25,9 MB | −0,1 MB |

Rencana tidak punya angka boot untuk perbandingan.

### 6.2 Latensi (200 percobaan × 5 ulangan = 1.000 per baris)

| Pengukuran | Median old | Median new | p95 old | p95 new | Error |
|---|---|---|---|---|---|
| HTTP `GET /api/leaderboard` | 2,54 ms | 2,71 ms | 3,60 ms | 4,03 ms | 0 / 0 |
| HTTP `POST /api/auth/login` | 39,86 ms | 40,04 ms | 49,64 ms | 55,88 ms | 0 / 0 |
| Socket `network:ping` (ack) | 0,16 ms | 0,14 ms | 0,27 ms | 0,26 ms | 0 / 0 |
| Socket `chess:leaderboard:get` (ack) | 0,16 ms | 0,14 ms | 0,28 ms | 0,25 ms | 0 / 0 |
| Socket `room:create` Ludo (`room:joined`) | 0,94 ms | 1,05 ms | 1,60 ms | 1,60 ms | 0 / 0 |

Selisih median di bawah 0,2 ms dan rentangnya tumpang tindih. Yang paling terlihat adalah p95 login (+6 ms), tetapi itu tidak diuji berulang dengan beban.

### 6.3 Biaya emit (microbenchmark, 2.000 emit ke 4 klien, payload ~3 KB, 5 proses × 5 run)

| Mode | Median per 2.000 emit | µs per emit | Rentang per ulangan |
|---|---|---|---|
| Old (Socket.IO biasa) | 20,10 ms | 10,06 | 19,0–21,7 |
| New, metrik mati | 19,90 ms | 9,95 | 19,0–21,0 |
| New, metrik aktif | 21,20 ms | 10,61 | 20,5–21,3 |

**Overhead metrik: sekitar +1,3 ms per 2.000 emit (+0,65 µs per emit, +6–7%).** Rencana menulis sekitar 3%. Angka ini lebih besar, jadi perlu diperbarui di rencana atau diukur ulang pada payload produksi.

### 6.4 Payload per event per penerima

Diukur dari smoke. Hanya Ludo yang berubah.

| Event | Old | New |
|---|---|---|
| Ludo `room:update` (2 pemain, median) | 4.313 B | 3.413 B (−21%) |
| Ludo `room:update` (maks) | 4.566 B | 3.610 B |

Rencana mengukur 4,4 KB menjadi 3,0 KB per pemain dengan 4 pemain. Ukuran itu tidak direproduksi di sini, karena smoke hanya 2 pemain.

### 6.5 Bundle client

| File | Old | New | Selisih raw | Selisih gzip -9 |
|---|---|---|---|---|
| `main-*.js` | 393.517 B (gz 108.378) | 395.366 B (gz 108.987) | +1.849 B (+0,5%) | +609 B |
| `admin-*.js` | 234.922 B (gz 54.920) | 246.107 B (gz 58.223) | **+11.185 B (+4,8%)** | **+3.303 B (+6,0%)** |
| `main-*.css` | 323.186 B (gz 54.727) | 323.186 B (gz 54.727) | identik | identik |
| `admin-*.css` | 35.350 B (gz 6.713) | 36.702 B (gz 6.939) | +1.352 B | +226 B |
| `EchoScreen-*.js` | 108.183 B (gz 30.610) | 108.183 B (gz 30.611) | identik isi | +1 B |
| Total JS + CSS | 1.661.214 B (gz 426.747) | 1.682.272 B (gz 433.831) | +1,3% | +1,7% |

Nama file hash berubah di hampir semua chunk, jadi perbedaan nama bukan bukti perbedaan isi. Kenaikan di admin dan main berasal dari perubahan kode yang disengaja (panel B9 dan metrik). Saya tidak memecahnya per commit.

---

## 7. Arsitektur

- **Tes arsitektur (new):** 14/14 lulus. Old 10/10.
- **Baseline:** siklus 1 → 0. `crossModuleImports` naik dari 154 ke 214. Baseline diperbarui, jadi 60 impor lintas modul baru sekarang "diterima". Itu perlu dicek satu per satu (bagian 8).
- **Jumlah file server (non-tes):** 87 → 165.
- **Total baris server (non-tes):** 44.324 → 48.066 (+8%).

File terbesar:

| Old | Baris | New | Baris |
|---|---|---|---|
| `server/db.js` | 3.143 | `modules/weeklyRewards/store.js` | 2.287 |
| `server/echo/store.js` | 3.102 | `modules/chess/engine.js` | 2.261 |
| `server/economy/store.js` | 2.747 | `modules/economy/store.js` | 2.132 |
| `server/weeklyRewards/store.js` | 2.297 | `modules/social/store.js` | 2.096 |
| `server/chess/engine.js` | 2.066 | `modules/quiz/engine.js` | 1.880 |

`db.js` yang 3.143 baris sudah pecah. File terbesar baru 2.287 baris, dan masih besar: `weeklyRewards/store.js` layak dipecah lagi.

---

## 8. Yang tidak bisa diukur atau belum diverifikasi

1. **Postgres tidak dijalankan.** 36 tes PG skip. B1 (hydrate social 372 ms → 2 ms, heap 66 → 25 MB di rencana) tidak bisa direproduksi. Perilaku B1 yang berubah (pesan gagal tulis tidak muncul di riwayat, `created_at` naik ketat) juga belum diuji.
2. **Satu mesin, localhost.** Latensi tanpa jaringan nyata. Proses lain ikut berjalan.
3. **Ludo hanya 2 pemain di smoke.** Biaya CPU emit per penerima untuk 4 pemain belum diukur. `emitRoom` (`modules/ludo/store.js:168`) sekarang membuat satu payload per penerima.
4. **Latensi hanya 5 pengukuran** (2 HTTP, 3 socket). Event game (lempar dadu, langkah) belum diukur latensinya.
5. **Kontrak `http-payloads-extra.json` dan `local-state.json` tidak bisa dijalankan di old,** karena `server/test/contract.test.js` mengacu ke path modul baru. Dua file itu hanya diverifikasi di new.
6. **Kode room Ludo acak berbeda** antara old dan new (urutan pemanggilan RNG berbeda). Bukan perilaku, tetapi berarti smoke tidak byte-identik.
7. **Microbenchmark emit memakai payload dummy.** Hanya mengukur CPU emit, bukan throughput nyata.
8. **Bundle berisi perubahan kode, bukan hanya refactor.** Tidak bisa dipisah dari efek B7/B9/metrik tanpa build per commit.
9. **Tes old tidak murni.** Hanya 157 dari 163 tes strict yang lulus. Sisanya dan server.test memakai penyesuaian call site atau shim, dan itu dibuktikan dari diff, bukan dengan tes ulang di sumber asli.
10. **B3 (siaran leaderboard untuk semua game), B5 (snapshot rusak), dan B9 (aturan setelah restart) hanya lewat tes new,** bukan smoke atau angka.
11. **Durasi `npm test` naik dari 86 detik ke 154 detik.** Belum dianalisis.

---

## 9. Rekomendasi

1. **Jalankan `npm run test:pg` sebelum deploy.** Ini gerbang utama yang belum dijalankan. Tes B1, B5, dan B9 restart semuanya di sana.
2. **Perbarui angka overhead metrik di rencana** dari ~3% ke ~6–7%, atau ukur ulang di payload produksi. Jika terlalu mahal, pertimbangkan sampling yang lebih jarang untuk emit besar.
3. **Periksa 60 impor lintas modul baru di baseline arsitektur** (154 → 214) satu per satu. Pastikan itu memang impor yang disengaja, bukan pelonggaran tes.
4. **Ukur ulang payload dan CPU Ludo dengan 4 pemain** setelah B7 per penerima, karena `emitRoom` kini membuat satu payload per penerima.
5. **Simpan snapshot old untuk `http-payloads-extra.json` dan `local-state.json`,** supaya nanti bisa dibandingkan lintas versi.
6. **Pecah `modules/weeklyRewards/store.js` (2.287 baris)** di iterasi berikutnya.
7. **Cek apa yang membuat `npm test` naik ke 154 detik,** karena bisa menghambat CI.
8. Pertimbangkan `publicRoom` tanpa `viewerId` sebagai default yang aman (tanpa stok), supaya pemanggil baru tidak diam-diam bocor. Saat ini kalau lupa `viewerId`, `items` hilang, bukan bocor, tapi tetap membingungkan (`modules/ludo/store.js:73`).

---

## 10. Metode dan data mentah

- Worktree: `old` (9bb3fb6) dan `new` (1465234), keduanya dihapus setelah verifikasi.
- Node dijalankan dengan `NODE_ENV=test`, `DATABASE_URL` dihapus, `JAKLUDO_DATA_DIR` ke folder sementara, dan port acak dari OS (`listen(0)`).
- Smoke: 5 ulangan per versi, RNG dengan seed tetap.
- Latensi: `latency.js`, 200 percobaan per pengukuran, 5 ulangan per versi.
- Boot: `boot.js`, satu proses per pengukuran, 5 ulangan per versi.
- Emit: `bench-emit.js`, 5 proses × 5 run internal per mode.
- Data mentah ada di scratchpad sesi (`out/`, `rep/`, `perf/`, `strict-out/`, dan `cmp-smoke.js` serta `summarize-perf.js`). Hanya folder worktree `tmp.k5odx1bEAF` yang dihapus setelah verifikasi. Ringkasan sudah tercantum di atas.

## 11. Tambahan setelah review

- **`npm run test:pg` sudah dijalankan** di HEAD 1465234 dengan container Postgres sementara: 44 lulus, 0 gagal (db.pg 32, chat 5, restart ular tangga 2, restart catur 4, restart aturan Coins 1). Jadi jalur Postgres B1, restart dari snapshot `rooms` (B5), dan aturan Coins setelah restart (B9) sudah teruji. Suite yang sama juga lulus di setiap commit refactor sejak B1. Yang masih belum diukur hanya angka performa B1 di Postgres (hydrate dan heap); angka di rencana diambil saat B1 dikerjakan.
- **`crossModuleImports` 154 → 214** wajar: `db.js`, `http/routes.js`, dan `realtime/socket.js` dipecah ke modul `auth`, `users`, `leaderboard`, `shop`, `payments`, `rewards`, dan `ludo/skins`. Impor yang dulu terjadi di dalam satu file sekarang terhitung sebagai pasangan antar modul. Yang penting tetap terpenuhi: siklus 0, impor internal 0, dan setiap pasangan baru mengikuti urutan lapisan di `server/architecture/layers.js`.
- **Overhead metrik +6–7%** di microbenchmark berarti sekitar 0,65 µs per emit. Angka 3% di rencana diukur di alur gameplay, bukan microbenchmark. Keduanya kecil; tidak perlu tindakan.
- **Durasi `npm test` 86 → 154 detik** karena jumlah tes naik dari 233 ke 427 dan setiap file pecahan `server.test.js` menyalakan server sendiri.
