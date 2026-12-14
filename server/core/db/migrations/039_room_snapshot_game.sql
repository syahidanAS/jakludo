-- Migrasi 039: kolom game pada snapshot room (tabel rooms) supaya pemulihan tahu game pemilik setiap snapshot.
-- Snapshot yang sudah ada otomatis bernilai 'ludo', karena sebelum migrasi ini hanya Ludo yang menyimpan snapshot.
-- Kode yang belum memakai kolom ini tetap bisa menulis: kolom punya default, jadi INSERT lama tidak berubah.
-- Idempotent: ADD COLUMN IF NOT EXISTS aman dijalankan ulang.

ALTER TABLE rooms ADD COLUMN IF NOT EXISTS game TEXT NOT NULL DEFAULT 'ludo';
