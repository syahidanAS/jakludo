# Rencana Enkripsi End-to-End Chat PlayGo

Status: tahap 1 (kunci user dan DM teks) selesai dan sudah diperbaiki keamanannya (lihat "Perbaikan keamanan tahap 1"). Tahap 2 (grup teks) selesai. Tahap 3 (media) belum. Dibuat 14 Des 2026.

## Keputusan

| No | Keputusan |
|---|---|
| K1 | Yang dienkripsi isi chat (teks, lalu media). Database tidak dienkripsi utuh. |
| K2 | Enkripsi sederhana: tanpa ratchet atau rotasi kunci per pesan. Cukup Web Crypto bawaan browser, tanpa library. |
| K3 | Kunci per user (username), bukan per perangkat. Login di perangkat mana pun langsung bisa membaca chat. |
| K4 | Tanpa PIN. Kunci dibuka dengan **password login**. |
| K5 | Pemain tanpa password (login Google yang belum membuat password) memakai mode kunci server. |
| K6 | Link undangan room tidak dienkripsi. Pesan sistem grup dan kartu match juga tidak. |
| K7 | Pesan lama tetap plaintext. Hanya pesan baru yang terenkripsi. |
| K8 | Urutan: chat pribadi (DM) teks, lalu grup teks, lalu media. |

## Model ancaman

| Pihak | Bisa membaca chat? |
|---|---|
| Orang yang mendapat dump DB, backup, atau isi MinIO | Tidak (mode password). Untuk mode server, tidak bila kunci server tidak ikut bocor. |
| Admin yang membuka DB atau panel admin | Tidak (mode password). Ya untuk mode server bila ia punya kunci server. |
| Admin yang mengubah kode server | Ya. Password dikirim ke server saat login dan JS klien disajikan server, jadi server yang dikuasai bisa menangkap password atau kunci. Ini batas semua E2EE di web dan kita terima. |
| Admin yang membuat akun dengan password awal (`/api/admin/register-basic`) | Ya, sampai pemain mengganti password. |
| Admin yang mereset password pemain | Pesan yang dikirim setelah reset dan sebelum pemain login lagi: ya (kunci server sementara). Pesan sebelum reset: tidak, kecuali lawan bicara yang bisa membukanya dengan kuncinya sendiri. |
| Orang yang memegang `CHAT_SERVER_KEY` dan backup DB dari sebelum user login | Tidak, sejak perbaikan keamanan: kunci password adalah pasangan baru yang tidak pernah ada di server. Pesan lama dari kunci server tetap terbaca, itu memang sudah bisa dibaca server sejak awal. |

## Kriptografi

Semua memakai Web Crypto (`crypto.subtle`), yang juga tersedia di Node 24 sehingga kode yang sama bisa dites di server.

- **Pasangan kunci user:** ECDH P-256. Public key disimpan terbuka (format SPKI, base64). Setiap peralihan versi memakai pasangan baru yang dibuat browser (mode password) atau server (kunci sementara).
- **Pembungkus private key (mode password):** PBKDF2-SHA256, 600.000 iterasi, salt acak 16 byte dari password, menghasilkan kunci AES-GCM 256. Private key (PKCS8) dienkripsi dengan kunci itu. Salt dan jumlah iterasi disimpan agar bisa dinaikkan nanti.
- **Pembungkus private key (mode server):** AES-GCM dengan kunci server `CHAT_SERVER_KEY` (env). Bila env kosong, server membuat kunci sekali di `server/data/chat-server.key`.
- **Kunci DM:** ECDH(private saya, public teman), lalu HKDF-SHA256 dengan salt `pair_key` dan info `playgo-dm-v1`, menghasilkan kunci AES-GCM 256. Kedua sisi menghitung kunci yang sama tanpa pertukaran apa pun.
- **Kunci grup:** kunci AES-GCM 256 acak per versi grup. Dibungkus untuk tiap anggota memakai ECDH(private pembagi, public anggota) + HKDF info `playgo-group-wrap-v1`.
- **Pesan:** IV acak 12 byte per pesan. Yang dienkripsi adalah JSON `{ text }`; nanti media menambah metadatanya di sini.

Tidak ada forward secrecy: bila private key user bocor, semua pesan lama user itu ikut terbaca. Sesuai K2.

## Siklus kunci user

1. **Pemain lama dan pemain Google:** server membuat pasangan kunci mode server untuk user yang belum punya kunci (malas, saat pertama dibutuhkan). Jadi pengirim selalu punya public key tujuan dan tidak pernah perlu mengirim plaintext.
2. **Login dengan password (mode server):** klien membuat pasangan kunci BARU, membungkusnya dengan password, dan mengirim PUT dengan `expectedVersion` versi sekarang. Server memindahkan kunci server lama ke `user_chat_key_history` (private key tetap dibungkus `CHAT_SERVER_KEY`) dan menaikkan versi. Server tidak pernah melihat private key baru. Kalau gagal, sesi memakai kunci server dan upgrade dicoba lagi saat login berikutnya.
3. **Login dengan password (mode password):** klien membuka blob dengan password. Tidak ada perubahan versi.
4. **Setelah dibuka:** private key diimpor ulang sebagai CryptoKey non-extractable dan disimpan di IndexedDB per userId, supaya reload halaman tidak meminta password. Logout menghapusnya. Private key riwayat (mode server) diimpor dari `GET /api/chat-keys/me` setiap sesi dibuka.
5. **IndexedDB kosong tapi sesi masih aktif** (data browser dihapus, perangkat lain dengan token lama): tampilkan "Masukkan password untuk membuka chat".
6. **Ganti password di profil (mode password):** pasangan sama dibungkus ulang dengan password baru, versi tetap. Request PATCH membawa blob baru dan perubahan password dalam satu transaksi.
7. **Ganti password di profil (mode server):** sama dengan poin 2, dibuat dalam request PATCH yang sama (pasangan baru, versi naik).
8. **Admin mereset password (mode password):** kunci password diarsipkan ke riwayat tanpa private key (hanya public key), lalu server membuat kunci mode server SEMENTARA dengan versi berikutnya. Teman tetap bisa mengirim DM. Saat user login dengan password baru, kunci sementara itu diganti pasangan baru (poin 2). Pesan yang hanya bisa dibuka dengan kunci yang hilang tampil "kunci lama". Reset admin tidak mengubah kunci user yang masih mode server.

Belum ada alur lupa password untuk pemain. Bila nanti dibuat, konsekuensinya sama dengan poin 8.

## Skema database (migrasi baru)

```sql
CREATE TABLE user_chat_keys (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL DEFAULT 1,
  mode TEXT NOT NULL CHECK (mode IN ('password', 'server')),
  public_key TEXT NOT NULL,
  wrapped_private_key TEXT NOT NULL,
  wrap_iv TEXT NOT NULL,
  kdf_salt TEXT,            -- hanya mode password
  kdf_iterations INTEGER,   -- hanya mode password
  updated_at BIGINT NOT NULL
);

-- Migrasi 043 (riwayat): versi kunci yang sudah diganti. Public key semua versi; private key hanya mode server.
CREATE TABLE user_chat_key_history (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL,
  mode TEXT NOT NULL,            -- mode saat versi itu aktif: 'server' (wrapped_private_key terisi) atau 'password' (kosong, kunci hilang)
  public_key TEXT NOT NULL,
  wrapped_private_key TEXT NOT NULL DEFAULT '',
  wrap_iv TEXT NOT NULL DEFAULT '',
  retired_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, key_version)
);

CREATE TABLE group_chat_keys (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  member_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  distributor_id TEXT NOT NULL,
  distributor_key_version INTEGER NOT NULL,
  wrapped_key TEXT NOT NULL,
  wrap_iv TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (group_id, version, member_id)
);
ALTER TABLE groups ADD COLUMN chat_key_version INTEGER NOT NULL DEFAULT 0;

-- Pesan: enc 0 = plaintext (pesan lama, undangan room, sistem), 1 = terenkripsi.
ALTER TABLE direct_messages ADD COLUMN enc SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE direct_messages ADD COLUMN enc_iv TEXT;
ALTER TABLE direct_messages ADD COLUMN sender_key_version INTEGER;
ALTER TABLE direct_messages ADD COLUMN recipient_key_version INTEGER;
ALTER TABLE group_messages ADD COLUMN enc SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE group_messages ADD COLUMN enc_iv TEXT;
ALTER TABLE group_messages ADD COLUMN group_key_version INTEGER;
```

Ciphertext disimpan di kolom `text` yang sudah ada (base64) supaya alur simpan, paginasi, dan reply tidak berubah.

## API

| Endpoint | Fungsi |
|---|---|
| `GET /api/chat-keys/me` | Kunci saya. Mode password: blob terbungkus + salt. Mode server: private key yang sudah dibuka server (lewat TLS). Selalu menyertakan `history`: private key riwayat mode server milik sendiri (`Cache-Control: no-store`). |
| `PUT /api/chat-keys/me` | Simpan kunci baru atau bungkus ulang, dengan `expectedVersion` agar tidak tertimpa dari dua perangkat. Dari mode server wajib pasangan baru (versi naik). |
| `GET /api/chat-keys?userIds=` | Public key versi aktif teman atau sesama anggota grup saja. |
| `GET /api/chat-keys/history?userId=` | Semua public key teman atau sesama anggota grup (versi lama dan aktif), dan diri sendiri. Dipakai untuk pesan dengan versi lama lawan bicara dan untuk membuka kunci grup. |
| `GET /api/groups/:id/chat-keys` | Kunci grup yang dibungkus untuk saya (semua versi), versi terbaru, dan status rotasi. `Cache-Control: no-store`. |
| `GET /api/groups/:id/chat-keys/pending` | Semua anggota dengan public key versi aktifnya dan `hasKey` (sudah punya kunci versi terbaru). Dipakai pembagi. |
| `POST /api/groups/:id/chat-keys` | Buat versi baru (`version = chatKeyVersion + 1`, `expectedVersion = chatKeyVersion`, wajib mencakup semua anggota) atau bagikan versi yang ada (`version = chatKeyVersion`) ke anggota yang belum punya atau kuncinya berganti. Versi kunci pembagi dan anggota dicek server. |
| `POST .../messages` (grup) | Teks grup wajib `enc: 1` dengan `keyVersion` = versi terbaru. 409 `rotation_required` bila rotasi menunggu. |
| `GET /api/groups/:id/chat-keys` | Kunci grup yang dibungkus untuk saya (semua versi yang saya punya). |
| `POST /api/groups/:id/chat-keys` | Bagikan kunci versi tertentu ke anggota yang belum punya, atau buat versi baru (`expectedVersion`). |
| `PATCH /api/auth/profile` | Bila password berubah, wajib menyertakan blob kunci baru. |
| `POST .../messages` | Menerima `{ enc: 1, ciphertext, iv, keyVersion }`. Server hanya memeriksa ukuran dan format base64, tidak membaca isi. |

Event socket `dm:message` dan pesan grup ikut membawa `enc`, `encIv`, dan versi kunci. `server/contract/socket-events.json` diperbarui.

## Kunci grup

- Grup baru: pembuat grup **tidak** membuat kunci. Versi 1 dibuat pengirim pertama yang kuncinya sudah siap (`expectedVersion = 0`).
- **Anggota masuk:** anggota online yang memegang kunci terbaru membungkusnya untuk anggota baru secara otomatis saat membuka grup (`syncGroupKeys`). Anggota baru tidak bisa membaca pesan dari versi sebelum ia masuk.
- **Anggota keluar atau dikeluarkan:** server menandai grup perlu rotasi. Pengirim berikutnya membuat versi baru untuk anggota yang tersisa sebelum mengirim. Pengiriman yang masuk sebelum rotasi dibuat ditolak 409 `rotation_required`, klien membuat versi lalu mengirim ulang.
- **Belum ada yang online untuk membagikan kunci:** anggota baru boleh membuat versi baru sendiri lewat `expectedVersion`. Bila bentrok, server menolak dan klien mengambil versi terbaru.
- Pesan sistem dan kartu match tetap plaintext (K6). Link undangan room ke grup juga tetap `enc = 0`, teksnya utuh, sehingga kartu "Gabung" tetap bisa dibaca setelah merge.
- Media grup tetap plaintext sampai tahap 3.

## Yang berubah di fitur lain

| Fitur | Perubahan |
|---|---|
| Link undangan room (`shareRoomToChat`) | Tetap dari server, `enc = 0`. |
| Preview pesan terakhir di daftar chat | Server mengirim ciphertext, klien mendekripsi. |
| Kompresi gambar (sharp) dan voice note (ffmpeg) | Tahap 3: pindah ke browser (canvas ke WebP, MediaRecorder Opus). File terenkripsi diunggah apa adanya ke MinIO. |
| Notifikasi atau email berisi isi pesan | Dicek saat implementasi; bila ada, diganti menjadi "Ada pesan baru". |
| Moderasi admin | Tidak bisa membaca chat terenkripsi. |
| Pesan dengan versi kunci yang sudah hilang | Ditampilkan "Pesan tidak bisa dibuka (kunci lama)". |

## Beban server

Enkripsi dan dekripsi terjadi di browser. Server menambah dua tabel kecil dan beberapa endpoint; ukuran pesan naik sekitar 28 byte plus overhead base64. Setelah tahap 3, CPU server justru turun karena kompresi media pindah ke browser.

## Tahapan

1. **Kunci user + DM teks.** Migrasi, `user_chat_keys`, endpoint kunci, alur login dan ganti password, enkripsi DM, peringatan reset password di admin.
2. **Grup teks.** `group_chat_keys`, distribusi dan rotasi kunci.
3. **Media.** Kompresi di browser, enkripsi file sebelum diunggah.

Tes tiap tahap: modul kripto diuji di Node (Web Crypto yang sama), alur kunci dan rotasi grup diuji lewat integration test, dan alur UI dengan harness Chromium headless.

## Catatan implementasi

### Tahap 1: kunci user dan DM teks (selesai)

Keputusan tambahan yang diambil saat implementasi:

- **Migrasi dipecah.** `042_chat_keys_dm.sql` hanya membuat `user_chat_keys` dan kolom `enc` di `direct_messages`. Tabel grup (`group_chat_keys`, `groups.chat_key_version`, dan kolom `group_messages`) menjadi migrasi 043 di tahap 2.
- **Mode `lost` ditambahkan** ke `CHECK` pada `user_chat_keys.mode` (dokumen hanya menyebut `password` dan `server`). *Diganti di perbaikan keamanan (lihat bagian di bawah):* reset admin sekarang membuat kunci mode server sementara, sehingga mode `lost` tidak dipakai lagi. Baris `lost` sisa tahap 1 diubah menjadi `server` saat pertama dibaca (versi tetap).
- **Teks DM dari pemain wajib terenkripsi** (`enc: 1`). Permintaan tanpa `enc` ditolak 400. Ini menjalankan "hanya pesan baru yang terenkripsi". Pesan yang dibuat server (link undangan room) memakai `sendDirectServerTextMessage` dan tetap `enc = 0` (K6).
- **Bentuk request DM:** `{ enc: 1, ciphertext, iv, keyVersion, recipientKeyVersion, replyToId? }`. Dokumen menyebut `keyVersion` saja. Server memeriksa keduanya: versi pengirim harus versi kunci saat ini, dan versi penerima harus cocok dengan kunci penerima saat ini. Jika tidak, 409 dan klien memuat ulang kunci. Batas ciphertext 8.192 karakter base64.
- **Snippet balasan dan pratinjau `lastMessage` berisi ciphertext utuh** beserta `enc` dan `encIv`. Klien yang membukanya. Server tidak pernah memotong ciphertext (`slice(0, 1000)` hanya untuk plaintext).
- **Ganti password wajib membawa `chatKey`** (public key, blob, `kdfSalt`, `kdfIterations`, `expectedVersion`) dalam satu request. Tanpa itu, 400. Konflik versi atau public key yang berubah menghasilkan 409, dan transaksi dibatalkan, sehingga password tidak ikut berubah.
- **Penulisan kunci bersyarat.** `INSERT ... ON CONFLICT DO UPDATE ... WHERE key_version = $expected AND (mode = 'lost' OR public_key = $pk)`, jadi konflik dua perangkat diputuskan di DB dan tidak perlu `SELECT ... FOR UPDATE`.
- **Kunci mode server dibuat malas** di `GET /api/chat-keys/me` dan `GET /api/chat-keys?userIds=`. Pembuatan memakai `INSERT ... ON CONFLICT DO NOTHING` lalu membaca ulang baris dari DB, sehingga pembuat paralel tidak menghasilkan dua kunci berbeda.
- **`GET /api/chat-keys/me` memakai `Cache-Control: no-store`** karena mode server mengirim private key polos (lewat TLS).
- **Kunci server:** `CHAT_SERVER_KEY` (32 byte base64), atau `data/chat-server.key` yang dibuat sekali dengan `flag: 'wx'` (mode 0600). Didokumentasikan di `.env.example`.
- **Kunci publik hanya untuk diri sendiri dan teman.** Grup menyusul di tahap 2.
- **Notifikasi browser** memakai teks yang sudah dibuka. Server tidak mengirim notifikasi atau email berisi isi DM, jadi tidak ada kebocoran lewat jalur itu.
- **Reset admin di UI:** form reset password menampilkan peringatan dan checkbox konfirmasi wajib sebelum tombol simpan aktif. Peringatan memakai kelas `adm-chat-reset-warning` (teks diperbarui di perbaikan keamanan).
- **Password dipakai sekali.** `startChatKeys({ password })` dipanggil dari AuthModal dan tidak ditunggu, jadi login tidak tertahan oleh PBKDF2 (600.000 iterasi). Password tidak disimpan di mana pun.
- **Pembaca restart PostgreSQL** (`db.pg.reader.test.js`) membandingkan baris kunci lewat `getRow` (tanpa membuat kunci baru). Dengan begitu hidrasi `user_chat_keys` ikut diuji.

Verifikasi tahap 1:

- `npm test`: 477 pass, 0 fail, 57 skip (skip = tes PostgreSQL saat `npm test`, dijalankan lewat `test:pg`).
- `npm run test:pg`: semua suite pass (termasuk `chat.test.js` mode PostgreSQL dan restart).
- `npm run build`: pass.
- Unit test kripto (`server/modules/social/chatCrypto.test.js`) menguji modul klien yang sama, termasuk kunci server buatan Node.
- Catatan: satu kali `npm test` di awal (sebelum perubahan apa pun) melaporkan 3 fail; dua proses ulang berikutnya hijau. Tidak diselidiki lebih jauh.

- Sesi kunci (`chatKeySession.mjs`) diuji di `server/modules/social/chatKeySession.test.js` terhadap server sungguhan: login membuka kunci dan mengubah mode server ke password, DM dua arah, sesi terkunci, password salah, reset admin lalu kunci baru dan pesan lama tidak terbuka, ganti password, dan logout.
- Browser (Chromium headless, lewat CDP): Web Crypto dan modul kripto berjalan di browser. CryptoKey non-extractable tersimpan di IndexedDB, bisa dibaca lagi dan dipakai untuk enkripsi, dan tidak bisa diekspor. Bungkus dan buka private key dengan PBKDF2 600.000 iterasi memakan sekitar 0,4 detik di browser ini.

Belum diverifikasi:

- Komponen React di browser nyata (banner buka kunci di FriendsModal, form ganti password, form reset admin) belum dijalankan. Penyimpanan IndexedDB di jalur `chatKeySession` (readLocal, writeLocal) belum diuji end-to-end karena tes Node tidak punya IndexedDB.
- Tes browser ini tidak dimasukkan ke repo. Harness kecil memakai server statis di luar repo.

### Perbaikan keamanan tahap 1 (migrasi 043)

Masalah dari review: semua kunci user dibuat server lebih dulu (mode server). Saat login dengan password, browser dulu hanya membungkus ulang kunci yang sama. Akibatnya siapa pun yang memegang `CHAT_SERVER_KEY` dan backup DB dari sebelum login bisa membuka kunci user selamanya. Itu melanggar janji utama (admin tidak bisa membaca chat user mode password). Perbaikannya:

- **Peralihan server -> password memakai pasangan baru.** Browser membuat pasangan ECDH baru, membungkusnya dengan password, dan mengirim PUT dengan `expectedVersion` versi sekarang. Server menolak public key yang sama dengan kunci server (400) dan menaikkan versi. Server tidak pernah melihat private key baru.
- **Riwayat kunci** (`user_chat_key_history`, migrasi 043). Versi yang diganti dipindah ke sini, di transaksi yang sama dengan penulisan versi baru. Private key versi mode server tetap dibungkus `CHAT_SERVER_KEY` dan dikembalikan ke pemiliknya lewat `GET /api/chat-keys/me` (`history`, `no-store`). Ini tidak membuka kerahasiaan baru: server sudah bisa membaca pesan itu sejak awal. Versi mode password yang direset disimpan tanpa private key.
- **Pesan memakai versi yang tercatat.** Pesan DM sudah menyimpan `sender_key_version` dan `recipient_key_version`. Klien membuka pesan dengan private key versi saya dan public key versi lawan bicara dari `GET /api/chat-keys/history?userId=` (teman atau diri sendiri saja). Akibatnya pesan lama tetap terbaca oleh lawan bicara yang masih memegang kuncinya sendiri.
- **Reset admin tidak mengosongkan public key.** Kunci password diarsipkan (public key saja), lalu server membuat kunci mode server sementara dengan versi berikutnya. DM ke user tetap terkirim. Saat user login dengan password baru, kunci sementara itu diganti pasangan baru dari browser (versi naik lagi). Reset admin untuk user yang masih mode server tidak mengubah kunci.
- **Ganti password mode password** tetap memakai pasangan yang sama dan versi tetap (tidak berubah).
- **UI.** Status `needs-key` dan tombol "Buat kunci" dihapus karena tidak ada lagi kondisi itu. Peringatan reset admin menjelaskan bahwa pemain tidak bisa lagi membaca pesan lama yang dikirim atau diterimanya, sementara teman tetap bisa mengirim.

Model ancaman yang berubah:

- Admin yang mereset password bisa membaca pesan ke/dari user itu di antara reset dan login berikutnya, karena kunci sementara dibuat server. Ini konsekuensi yang diterima supaya DM tetap terkirim (permintaan perbaikan poin 4).
- Server yang memegang `CHAT_SERVER_KEY` tetap bisa membuka riwayat mode server milik user (pesan lama sebelum peralihan). Pesan sesudah peralihan tidak bisa dibuka server.

Keputusan yang diambil sendiri:

- Mode `lost` tidak dibuat lagi. Baris sisa tahap 1 diubah ke `server` dengan versi yang sama saat pertama dibaca.
- Peralihan versi di server memakai satu transaksi (arsip + upsert bersyarat); konflik `expectedVersion` atau public key berubah dibatalkan dan dikembalikan 409.
- `createChatKey` dan status `needs-key` di klien dihapus, bukan dibiarkan sebagai kode mati.
- Tahap 2 mulai dengan migrasi 044 (tabel grup), karena 043 dipakai untuk riwayat.

Tes (ditambahkan atau diubah):

- `server/modules/users/chatKeys.test.js`: PUT dari mode server membuat pasangan baru dengan versi naik dan kunci server lama masuk riwayat; bungkus ulang tetap versi sama; reset admin membuat kunci server sementara versi baru dan kunci password hilang dari riwayat privat; endpoint riwayat hanya untuk teman dan diri sendiri.
- `server/modules/social/chatKeySession.test.js`: login memakai pasangan baru (tidak pernah sama dengan kunci server sebelumnya); pesan sebelum reset terbaca lawan bicara; DM tetap terkirim setelah reset; pesan dengan versi lama lawan bicara terbaca; pesan dengan versi yang hilang tampil "kunci lama".
- `server/modules/social/chatEncryption.test.js`: DM ke user setelah reset admin tetap terkirim dengan versi server sementara; riwayat public key pesan dengan versi lama lawan bicara.
- `server/core/db/db.pg.test.js`: migrasi 043 dan arsip versi di PostgreSQL.

### Tahap 2: grup teks (selesai)

Keputusan tambahan yang diambil saat implementasi:

- **Migrasi 044** (`044_group_chat_keys.sql`): `groups.chat_key_version`, `groups.chat_key_rotation_pending`, tabel `group_chat_keys`, dan kolom `enc`, `enc_iv`, `group_key_version` di `group_messages`. Tabel riwayat ada di 043.
- **Kolom tambahan di `group_chat_keys`:** `member_key_version` (versi kunci anggota saat dibungkus) dan `distributor_key_version`. Tanpa `member_key_version`, entri yang dibungkus untuk kunci lama anggota tidak bisa dikenali sebagai basi setelah ia ganti kunci (peralihan server -> password, reset admin). Anggota yang kuncinya berganti dibagi ulang lewat `hasKey = false`.
- **Pembagi tidak diverifikasi.** Server tidak bisa memeriksa bahwa pembagi benar-benar memegang kunci versi itu (isinya terbungkus). Server hanya memeriksa bentuk, versi kunci pembagi, dan keanggotaan. Anggota yang nakal bisa mengirim bungkusan rusak; anggota lain tidak bisa membuka versi itu (pesan tampil "kunci lama"). Risiko ini diterima untuk tahap 2.
- **Anggota yang dikeluarkan kehilangan akses ke kunci grup** (`GET /chat-keys` 403). Pesan yang sudah ada dan kuncinya dimiliknya hanya terbuka selama sesi itu. Setelah dikeluarkan, ia tidak mendapat versi baru dan tidak bisa membuka pesan versi baru. Ini yang dijanjikan rotasi.
- **Akses kunci publik grup:** diri sendiri, teman, atau sesama anggota grup yang sama (`canReadChatKeys`). Orang lain tetap 403.
- **Kunci grup hanya di memori browser** (bytes mentah, tidak di IndexedDB). Perlu dibagi ulang lewat `syncGroupKeys` setiap kali sesi dibuka. Bytes mentah perlu untuk membungkus ulang ke anggota lain.
- **Pratinjau pesan grup terakhir** di daftar grup dan event socket dibuka di browser sebelum ditampilkan, sama seperti DM. Balasan (`replyTo`) juga memakai `groupKeyVersion` di snippet.
- **Pengiriman gagal 409** (rotasi atau versi berubah): klien sekali lagi mengambil status lalu mengirim ulang. Lebih dari sekali gagal ditampilkan sebagai error.
- **Ukuran pesan grup** sama dengan DM: ciphertext sampai 8.192 karakter base64.
- Route `POST /groups/:id/messages` menolak teks polos dengan 400. Pesan sistem dan undangan room dibuat server dengan `sendGroupServerTextMessage` (`enc = 0`).

Tes (ditambahkan atau diubah):

- `server/modules/social/groupChatKeys.test.js` (juga di `test:pg`): versi 1 lewat `expectedVersion` dan konflik 409; versi baru wajib mencakup semua anggota; pembagi harus memakai versi sekarang; teks polos ditolak; rotasi memaksa versi baru dan anggota yang keluar tidak mendapat versi baru; anggota baru dan kunci yang berganti dibagi ulang; kunci publik sesama anggota grup; pesan sistem tetap plaintext.
- `server/modules/social/chatKeySession.test.js`: pengirim pertama membuat versi 1; anggota membuka pesan; anggota baru membaca pesan versi lama lewat pembagian dari anggota lain; rotasi setelah keluar, dan anggota yang keluar tidak bisa membuka pesan versi baru.
- `server/modules/social/chat.test.js` dan `social.test.js`: teks grup dikirim terenkripsi; snippet balasan berisi ciphertext utuh.
- `server/test/contract.test.js` snapshot rute baru dan field `enc`, `encIv`, `groupKeyVersion` di pratinjau grup.
