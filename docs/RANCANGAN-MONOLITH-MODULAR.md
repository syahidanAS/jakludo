# Rancangan Refactor: Monolith Modular JakLudo

> **Acuan terbaru:** struktur target dan urutan kerja mengikuti [RENCANA-MODULAR-MONOLITH-PLAYGO.md](RENCANA-MODULAR-MONOLITH-PLAYGO.md), yang menggantikan §2.2, §2.3, §3.1, §4, dan §8 dokumen ini. Dokumen ini dipertahankan sebagai catatan analisis graf impor, tes arsitektur, dan hasil fase 0–2.

**Status:** Fase 0–2 sudah diimplementasikan (lihat §9); fase 3–9 belum
**Tanggal:** 10 Desember 2026
**Basis:** `server/` @ `a97124c`, 82 modul JS non-tes, 19 direktori domain. Angka di §1 adalah hasil ukur pada commit itu; §9 mencatat kondisi setelah fase 0–2.

Dokumen ini merancang refactor dari struktur sekarang (modul per-fitur yang saling `require` bebas) menjadi **monolith modular** dengan batas modul yang ditegakkan. Semua angka di bagian temuan **diukur dari kode**, bukan perkiraan.

---

## 1. Kondisi sekarang

### 1.1 Yang sudah bagus (jangan dirusak)

Repository **belum** menjadi kode spaghetti: setiap fitur sudah punya direktori sendiri, dan tidak ada file raksasa berisi semua hal.

| Fakta | Nilai |
|---|---|
| Direktori domain | 19 (`game`, `social`, `economy`, `weeklyRewards`, `quiz`, `chess`, `snakes`, `echo`, `email`, `feedback`, `admin`, `http`, `realtime`, `lib`, `items`, `migrations`, dll.) |
| Modul non-tes | 82 file, 43.877 baris |
| Berkas `require` relatif yang gagal resolve | **0** dari seluruh modul non-tes |
| Suite tes | 17 file, 11.424 baris, 216 tes, semuanya lulus |

Tidak ada modul yatim atau impor rusak. Ini modal bagus untuk refactor bertahap.

### 1.2 Masalah sebenarnya: satu siklus dependensi raksasa

Analisis graf impor antar-modul (alat ukur di `server/architecture/graph.js`, dijalankan pada `a97124c`) menghasilkan temuan utama:

```
KOMPONEN BERSIKLUS: 1
  {admin, chess, db, echo, economy, email, feedback, game, items, quiz, snakes, social, weeklyRewards}
MODUL: 20 | EDGE: 101
```

**Tiga belas dari dua puluh modul berada dalam satu komponen siklik.** Artinya tidak ada satu modul pun di dalamnya yang bisa dipahami, dites, atau diekstrak tanpa menyentuh dua belas modul lain. Inilah yang membuat perubahan kecil terasa berisiko, dan yang membuat "monolith modular" saat ini belum benar-benar modular.

### 1.3 Siklus yang bisa diputus

Dari 28 pasangan timbal balik, **11 adalah siklus langsung** (tidak lewat hub `db`/`lib`) dan **17 hanya terjadi karena `db`/`lib` menjadi hub**.

Siklus langsung:

| Pasangan | Jalur A | Jalur B |
|---|---|---|
| `admin` ↔ `game` | `admin > game` | `game > admin` |
| `admin` ↔ `quiz` | `admin > quiz` | `quiz > admin` |
| `admin` ↔ `chess` | `admin > chess` | `chess > admin` |
| `admin` ↔ `snakes` | `admin > snakes` | `snakes > admin` |
| `admin` ↔ `economy` | `admin > economy` | `economy > game > admin` |
| `admin` ↔ `weeklyRewards` | `admin > weeklyRewards` | `weeklyRewards > admin` |
| `admin` ↔ `items` | `admin > items` | `items > game > admin` |
| `game` ↔ `social` | `game > social` | `social > game` |
| `game` ↔ `economy` | `game > economy` | `economy > game` |
| `game` ↔ `items` | `game > items` | `items > game` |
| `email` ↔ `social` | `email > social` | `social > email` |

Kesimpulan penting: **`admin` muncul di 7 dari 11 siklus langsung.** Admin adalah lapisan konsumen (baca/tulis operasional), tetapi sekarang ia diimpor balik oleh domain yang dilayaninya. Ini penyebab tunggal terbesar.

### 1.4 Titik kopling konkret (bukan opini)

| Lokasi | Masalah | Dampak |
|---|---|---|
| `server/game/store.js:7`, `server/chess/engine.js:15`, `server/quiz/engine.js:11`, `server/snakes/engine.js:14` | Domain game `require('../admin/spectator')` untuk siaran penonton | Domain bergantung pada fitur admin; admin tak bisa dinonaktifkan/dites terpisah |
| `server/weeklyRewards/store.js:6` | `require('../admin/middleware')` **hanya** untuk fungsi `csvEscape` | Kopling vertikal penuh hanya karena satu util |
| `server/admin/{rooms,users,spectator}.js` | Membaca state privat engine (`store.rooms`, `quizEngine.quizRooms`, dst.) langsung | Admin menembus enkapsulasi 4 domain sekaligus |
| `server/social/store.js:200` | `require('../game/store')` di dalam fungsi (lazy) untuk `getIo()` | Siklus dipertahankan dengan trik urutan pemuatan |
| `server/email/notifications.js:93` | `require('../social/store')` di dalam fungsi | Siklus email ↔ social |
| `server/economy/store.js:1760,1771` | `require('../game/store')` saat runtime untuk cek match aktif | Ekonomi bergantung pada state game |
| `server/game/lobby.js:105,208` | `require('../economy/store')` di dalam handler | Game bergantung pada ekonomi |
| 11 file | `require('../game/store')` internal (bukan `index`) | Tidak ada kontrak publik modul |
| 10 file | `require('../social/store')` internal | Sama |
| 11 modul | Memanggil `db.getPool()` langsung | Query SQL bocor ke lapisan domain |
| `server/db.js` | 3.143 baris, 83 properti export, `bootstrapLocalState()` jalan saat `require` | Modul "database" sebenarnya adalah seluruh lapisan data + aturan bisnis + seed |
| 8 modul | Pola `init(io)` menyimpan `io` di variabel global modul | Sulit dites paralel; dependensi tidak eksplisit |

**Diagnosis satu kalimat:** strukturnya sudah *folder-per-fitur*, tetapi belum *modul-per-batas*. Yang hilang bukan pemecahan file, melainkan **aturan dependensi dan kontrak eksplisit**.

---

## 2. Sasaran arsitektur

### 2.1 Prinsip

1. **Modular monolith, bukan microservice.** Satu proses, satu deploy, satu database. Batas modul ditegakkan oleh aturan impor dan tes, bukan oleh jaringan.
2. **Dependency rule:** impor hanya boleh mengarah ke dalam lapisan, dan ke modul yang diizinkan. Domain tidak tahu HTTP, Socket.IO, SQL, atau admin.
3. **Satu pintu masuk per modul.** Antar-modul hanya boleh `require('<modul>')` (file `index.js`), tidak pernah `require('<modul>/store')`.
4. **Efek samping lintas modul lewat event, bukan impor balik.** Game selesai → event; ekonomi dan hadiah mendengarkan. Bukan `economy` mengimpor `game`.
5. **Dependensi eksplisit.** Tidak ada `init(io)` yang menyimpan global. Modul adalah factory yang menerima dependensi.
6. **Kernel tidak tahu domain.** Util, logger, config, koneksi database, limitter: tanpa aturan bisnis.

### 2.2 Lapisan di dalam satu modul

```
server/modules/<modul>/
├── index.js          # Satu-satunya pintu ekspor publik
├── domain/           # Aturan bisnis murni: fungsi, tanpa I/O (mudah dites)
├── application/      # Use case: orkestrasi domain + port
├── ports.js          # Interface yang dibutuhkan modul ini (dependency inversion)
├── infrastructure/   # Implementasi port: repository SQL, storage, email transport
└── interface/        # routes.js (HTTP), events.js (Socket.IO) — tipis, hanya validasi + panggil use case
```

Aturan ketat: `domain/` **tidak boleh** mengimpor `infrastructure/`, `express`, atau `pg`.

### 2.3 Modul target

| Modul | Isi (dari kode sekarang) | Bergantung pada |
|---|---|---|
| `kernel` | `lib/limiter`, `lib/logger` (baru), `lib/rewards`, helper CSV, `config`, koneksi `pg` + transaksi | — |
| `identity` | `db.js` bagian user/session/password/email verification | `kernel` |
| `social` | `social/store`, `social/routes` | `kernel`, `identity` |
| `economy` | `economy/store`, `economy/routes`, item & skin, topup gateway (`lib/{midtrans,doku,duitku}`) | `kernel`, `identity` |
| `rewards` | `weeklyRewards/*` | `kernel`, `identity`, `economy` |
| `notifications` | `email/*` | `kernel`, `identity` |
| `games/ludo` | `game/*` | `kernel`, `identity`, `social` (lewat port) |
| `games/chess` | `chess/*` | `kernel`, `identity` |
| `games/snakes` | `snakes/*` | `kernel`, `identity` |
| `games/quiz` | `quiz/*` | `kernel`, `identity` |
| `games/echo` | `echo/*` | `kernel`, `identity`, `economy` |
| `ops` (admin) | `admin/*` | **semua modul, hanya lewat port baca** — tidak diimpor siapa pun |
| `platform` | `http/routes`, `realtime/socket`, `index.js` | semua modul (composition root) |

`games/*` memakai kernel bersama `kernel/gamekit` (dadu, giliran, `EMOJIS`, `MAX_CHATS`) alih-alih `game/config`.

### 2.4 Aturan dependensi (yang akan ditegakkan otomatis)

```
platform  →  modules/*
ops       →  modules/*        (baca/tulis lewat port, tidak menembus store)
modules/* →  kernel
modules/* ↛  ops, platform
modules/* ↛  internal modul lain (hanya index.js)
domain/   ↛  infrastructure/, express, pg, socket.io
```

Empat larangan di atas adalah **definisi selesai** dari refactor ini. Selama masih ada pelanggaran, target belum tercapai.

---

## 3. Pola pengganti tiga kopling terbesar

### 3.1 Event lintas modul (menggantikan impor balik)

Sekarang: ekonomi memanggil `game/store` untuk cek match aktif; social memanggil `game/store` untuk `io`.

Target:

```js
// kernel/events.js — bus sederhana, sinkron untuk efek samping lokal
const handlers = new Map();
function on(name, fn) { (handlers.get(name) || handlers.set(name, []).get(name)).push(fn); }
function emit(name, payload) { for (const fn of handlers.get(name) || []) fn(payload); }
```

```js
// games/ludo/index.js — penerbit
events.emit('match:started', { userIds, roomCode });
events.emit('match:finished', { roomCode, results });

// economy/index.js — pendengar, tanpa mengimpor game
events.on('match:started', ({ userIds }) => activeLudoPlayers.addAll(userIds));
events.on('match:finished', ({ results }) => grantRewards(results));

// social/index.js — pendengar, menggantikan social → game untuk getIo
events.on('match:finished', ({ roomCode }) => postGroupMessage(roomCode));
events.on('socket:ready', ({ io }) => bindIo(io));
```

Efek: siklus `game ↔ economy` dan `game ↔ social` hilang tanpa mengubah perilaku, karena pemanggilannya tetap sinkron di dalam satu proses.

### 3.2 Port untuk pembacaan lintas modul

Admin butuh melihat room aktif di empat game. Sekarang ia mengimpor empat engine. Target: kontrak sempit yang didaftarkan oleh game.

```js
// modules/ops/ports.js
// { listRooms(): RoomSummary[], getRoom(game, code): RoomSummary|null, kick(userId) }

// platform/index.js — composition root menyambungkan
ops.registerGameDirectory({
  listRooms: () => [...ludo.listRooms(), ...chess.listRooms(), ...],
  getRoom: (game, code) => games[game]?.getRoom(code) ?? null
});
```

`ops` hanya tahu bentuk `RoomSummary`, bukan `store.rooms` atau `quizEngine.quizRooms`.

### 3.3 Kernel untuk util bersama

`csvEscape` pindah dari `admin/middleware` ke `kernel/csv.js`. Ini sendirian memutus siklus `admin ↔ weeklyRewards`, karena saat ini `weeklyRewards` mengimpor seluruh modul admin hanya untuk satu fungsi.

### 3.4 Layer data dipecah dari `db.js`

`db.js` sekarang mencampur koneksi, migrasi, seed, repo user, repo item, repo leaderboard, repo topup, fallback file lokal, plus bootstrap saat `require`.

Target pemecahan (tanpa mengubah SQL, hanya memindahkan):

```
kernel/db/{pool,transaction,health}.js
identity/infrastructure/userRepository.js
economy/infrastructure/{itemRepository,topupRepository,skinRepository}.js
game/…/infrastructure/leaderboardRepository.js
```

`getPool()` berhenti dipakai domain. Modul menerima repository lewat port, bukan pool mentah. Ini yang membuat query SQL tidak lagi bocor ke 11 modul.

**Catatan penting:** pemecahan `db.js` adalah fase paling berisiko dan **dilakukan paling akhir**, setelah siklus diputus dan tes arsitektur aktif. Ia juga akan mengubah 83 titik ekspor, jadi perlu adapter kompatibilitas sementara (`db.js` tetap ada sebagai re-export) agar seluruh suite tetap hijau selama transisi.

---

## 4. Urutan pengerjaan

Prinsip: **putus siklus termurah lebih dulu, pecah data paling akhir.** Setiap fase harus lulus `npm test` dan tidak mengubah perilaku.

| Fase | Pekerjaan | Risiko | Kenapa di urutan ini |
|---|---|---|---|
| **0** | Tes arsitektur: skrip graf impor + `server/architecture.test.js` yang gagal jika ada siklus baru atau impor terlarang | Rendah | Tanpa ini, refactor berikutnya bisa diam-diam menambah siklus baru |
| **1** | Pindahkan util bersama ke `kernel`: `csvEscape`, `config`, `limiter` re-export | Rendah | Memutus `admin ↔ weeklyRewards` dan mengurangi beban `lib` (dipakai 12 domain) |
| **2** | `ops` berhenti diimpor domain: ganti `game/store → admin/spectator` dan `chess/engine → admin/spectator` dengan event `spectator:*` | Sedang | Menghapus 5 dari 11 siklus langsung sekaligus |
| **3** | `ops` membaca lewat port `GameDirectory`, bukan engine langsung | Sedang | Menutup arah `admin → engine`; menyisakan satu arah saja |
| **4** | Event `match:*` untuk `game ↔ economy` dan `game ↔ social` | Sedang | Memutus dua siklus inti dengan perubahan lokal |
| **5** | Event `friend-request:*` untuk `email ↔ social`; `social` menerima `io` lewat `socket:ready` | Rendah | Siklus terakhir yang tersisa dan paling sempit |
| **6** | Perkenalkan `index.js` per modul sebagai satu-satunya pintu; ganti 21 impor internal (`game/store`, `social/store`) | Sedang | Menegakkan enkapsulasi setelah siklus hilang |
| **7** | Factory `createXxx(deps)` menggantikan `init(io)` global | Sedang–tinggi | Butuh composition root; lakukan setelah kontrak stabil |
| **8** | Pecah `db.js` per repository, `db.js` jadi adapter kompatibilitas | Tinggi | Paling berisiko; hanya masuk akal setelah semua di atas stabil |
| **9** | Hapus adapter kompatibilitas & jalur fallback ganda | Sedang | Pembersihan akhir |

Perkiraan proporsional (bukan janji waktu): fase 0–2 sekitar sepertiga pekerjaan, fase 3–6 sekitar setengah, fase 7–9 sisanya dengan porsi risiko terbesar di fase 8.

### Yang **tidak** dilakukan

- Tidak memecah menjadi microservice atau menambah message broker. Monolith modular tidak butuh itu, dan seluruh suite integrasi saat ini bergantung pada satu proses.
- Tidak menulis ulang modul game yang sudah stabil hanya demi kerapian.
- Tidak melakukan big-bang. Setiap fase harus bisa di-merge sendiri.
- Tidak mengubah skema database kecuali diperlukan oleh pemecahan repository (fase 8), dan itu pun tanpa perubahan struktur tabel.

---

## 5. Penegakan aturan

Tanpa penegakan otomatis, batas modul akan luruh lagi dalam beberapa sprint. Fase 0 menghasilkan dua artefak:

- `server/architecture/graph.js` — pembangun graf impor + deteksi komponen siklik (Tarjan).
- `server/architecture.test.js` + `server/architecture/baseline.json` — **ratchet**: baseline merekam kopling yang masih ada, dan tes gagal bila ada yang **bertambah** atau bila baseline tidak lagi cocok dengan kode.

Sepuluh tes yang ditegakkan:

| Tes | Aturan |
|---|---|
| require bisa di-resolve | Tidak ada impor ke file yang tidak ada |
| tanpa argumen dinamis | `require`/`import` wajib literal agar bisa dianalisis |
| siklus = baseline | Tidak ada komponen siklik baru; anggota wajib sama |
| impor lintas modul = baseline | Setiap pasangan file lintas modul dicatat (154 pasangan saat fase 2) |
| index.js = baseline | Modul yang punya `index.js` hanya boleh diakses lewat `index.js` |
| ops tidak diimpor domain | `admin`/`ops` tidak boleh jadi tujuan impor modul domain |
| layer domain bersih | `server/modules/**/domain` bebas I/O dan tidak keluar ke `application`/`infrastructure` |
| `moduleOf` | `server/modules/games/ludo` diukur sebagai modul sendiri, bukan satu `modules` |
| bentuk baseline | Baseline terurut dan tanpa duplikat |
| fixture layer | Aturan layer diuji langsung pada pohon sementara |

Baseline dicatat per **pasangan file**, bukan per modul, karena perbandingan tingkat modul saja tidak menangkap kopling baru di dalam komponen siklik yang sudah ada.

Tambahan gate: `npm test` mencakup seluruh suite, dan CI menjalankan build sebelum tes karena tiga tes membaca hasil `vite build`.

---

## 6. Kriteria selesai

Refactor dinyatakan selesai ketika semuanya benar:

- [ ] Tes arsitektur ada dan **lulus**; tidak ada komponen siklik antar-modul.
- [ ] `admin`/`ops` tidak diimpor oleh modul domain mana pun.
- [ ] Antar-modul hanya lewat `index.js`; tidak ada `require('../<modul>/store')` dari luar modul.
- [ ] `domain/` bebas dari `express`, `pg`, `socket.io`, dan I/O.
- [ ] Tidak ada `init(io)` global; dependensi eksplisit lewat factory/composition root.
- [ ] Tidak ada domain yang memanggil `db.getPool()` langsung.
- [ ] Seluruh suite (231 tes saat fase 2) tetap lulus, tanpa tes yang dilewati.
- [ ] `npm run build` lulus; perilaku UI tidak berubah.
- [ ] `PRD.md` dan `AGENT.md` diperbarui dengan peta modul baru.

---

## 7. Risiko

| Risiko | Mitigasi |
|---|---|
| Siklus tersembunyi hanya muncul saat runtime (urutan `require`) | Tes arsitektur statis + seluruh suite integrasi yang sudah memuat semua modul |
| Perubahan perilaku halus pada event bus (dulu panggilan langsung) | Bus sinkron, urutan handler eksplisit, tes perilaku per event |
| Fase 8 (`db.js`) menyentuh 83 ekspor | Adapter re-export sementara; migrasi per-repository satu per satu |
| Refactor berhenti di tengah dan meninggalkan dua pola | Setiap fase berdiri sendiri dan bisa di-merge; tidak ada fase yang meninggalkan keadaan setengah rusak |
| Data pengguna di `server/data` tersentuh | `AGENT.md` sudah melarang; gunakan data sementara terisolasi |

---

## 8. Langkah berikutnya

Fase 0–2 sudah selesai. Berikutnya fase 3: `ops` berhenti membaca state engine secara langsung.

Saat ini `server/admin/{rooms,users,spectator}.js` mengimpor `game/store`, `game/inventory`, `quiz/engine`, `chess/engine`, dan `snakes/engine`, lalu membaca state privat (`store.rooms`, `quizEngine.quizRooms`). Targetnya satu kontrak sempit yang didaftarkan composition root:

```js
// modules/ops/ports.js
// { listRooms(): RoomSummary[], getRoom(game, code): RoomSummary|null }
```

Langkah pertama yang konkret: definisikan `RoomSummary` dari bentuk yang benar-benar dipakai admin, lalu ganti `buildSnapshot` di `server/admin/spectator.js` agar memakai kontrak itu. `config`/`limiter` tidak dipindah: keduanya sudah berada di `lib` dan tidak membuat siklus, sehingga pemindahan hanya menambah indireksi.

---

## 9. Status implementasi

Diukur dengan `node server/architecture/graph.js` setelah setiap fase.

| Fase | Isi | Hasil terukur |
|---|---|---|
| 0 | Tes arsitektur + baseline + skrip graf | 10 tes, baseline per pasangan file |
| 1 | `csvEscape` dipindah ke `server/lib/csv.js` | Edge langsung `weeklyRewards → admin` hilang |
| 2 | Siaran penonton lewat bus `spectator:*` di `server/lib/events.js` | Impor domain → `admin` **habis**; `admin` keluar dari komponen siklik |

Kondisi sekarang:

```
MODUL: 21 | EDGE: 97 | require gagal resolve: 0
KOMPONEN BERSIKLUS: 1
  {chess, db, echo, economy, email, feedback, game, items, quiz, snakes, social, weeklyRewards}
IMPOR DOMAIN → ADMIN: 0
IMPOR LINTAS MODUL (baseline): 154 pasangan file
```

Keputusan implementasi yang menyimpang dari rancangan awal:

- **Bus ditempatkan di `server/lib/events.js`**, bukan `server/kernel/`. `kernel/` baru dibuat pada fase 6; membuatnya sekarang hanya memindahkan satu file.
- **Payload state bersifat lazy** (`getState` berupa fungsi). `emitRoom` dipanggil di jalur panas; tanpa lazy, serialisasi berjalan walau tidak ada admin yang memantau.
- **Error handler ditelan dan dicatat** (`try/catch` per listener). Sebelumnya error siaran penonton merambat ke engine game; itu tidak diinginkan.
- **`config`/`limiter` tidak dipindah** pada fase 1 karena tidak memutus siklus apa pun.

Belum dikerjakan: fase 3–9.
