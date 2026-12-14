# Workflow Multi-Model dan Pemisahan Sesi

Dokumen ini mengatur workflow **jika runtime menyediakan lebih dari satu model** dan mendukung pemilihan model/sesi. Ini bukan izin otomatis untuk memakai provider, membuat sesi, atau mengirim kode/data ke layanan eksternal yang tidak tersedia atau tidak diizinkan.

## Tujuan

Menyelesaikan pekerjaan dengan model yang paling efisien untuk tiap tahap, dengan mempertimbangkan **biaya dan kemampuan** serta menghindari pemakaian model mahal untuk pekerjaan rutin. Jika memungkinkan, pisahkan sesi perancangan dari sesi implementasi agar implementasi dimulai dari spesifikasi yang stabil dan konteksnya fokus.

## 1. Ukur dan pecah beban kerja

Sebelum memilih model atau mendelegasikan:

1. Rumuskan hasil akhir dan kriteria penerimaan.
2. Pecah pekerjaan menjadi unit terkecil yang bisa diverifikasi: riset/baca repo, spesifikasi, UI, backend, migrasi, tes, review, integrasi.
3. Untuk setiap unit, nilai secara kualitatif:
   - kompleksitas dan ambiguitas;
   - luas konteks yang perlu dibaca;
   - tingkat risiko (data, auth, pembayaran, keamanan, produksi);
   - kebutuhan tool atau kemampuan khusus;
   - kemandirian dari unit lain;
   - upaya verifikasi dan biaya kegagalan/rework.
4. Catat dependensi dan urutan. Jangan pecah tugas terlalu kecil hingga overhead koordinasi melebihi manfaat.

Pekerjaan independen boleh paralel. Pekerjaan dengan dependensi keras harus berurutan, misalnya rancangan migrasi sebelum implementasi yang bergantung padanya.

## 2. Pilih model paling efisien

Untuk setiap unit, pilih model berbiaya terendah yang **terverifikasi tersedia** dan diperkirakan memenuhi kebutuhan kualitas, konteks, tool dan keandalan tugas tersebut.

- Pekerjaan rutin dan berbatas jelas (format, dokumentasi kecil, perubahan mekanis, triase awal) dapat memakai model yang lebih hemat jika kemampuannya memadai.
- Pekerjaan ambigu, lintas modul, berisiko tinggi (security, auth, pembayaran, migrasi/data produksi), atau memerlukan reasoning mendalam memakai model dengan kemampuan yang sesuai, meski tarifnya lebih tinggi bila manfaatnya sepadan.
- Pertimbangkan tarif input/output, konteks yang diperlukan, latency, tool access, kualitas yang terukur dan kemungkinan rework; jangan memilih berdasarkan harga nominal saja.
- Jangan mengarang harga, benchmark, ketersediaan atau kemampuan. Jika metadata tidak tersedia, tandai biaya sebagai tidak diketahui, gunakan model aktif/tersedia yang mampu, dan jangan mengklaim pilihan itu paling murah.
- Gunakan jumlah konteks dan keluaran secukupnya. Berikan hanya file, requirement, batasan dan interface yang diperlukan untuk unit itu.
- Jika model yang dipilih tidak tersedia, gagal, atau tidak memiliki tool yang diperlukan, berhenti dan laporkan batasannya. Jangan diam-diam mengirim tugas/data ke model/provider lain tanpa aturan produk atau izin yang membolehkan fallback tersebut.

## 3. Pisahkan perancangan dan implementasi

Jika sesi terpisah didukung dan overheadnya wajar:

1. **Sesi perancangan** menghasilkan brief/plan yang dapat dieksekusi: konteks, tujuan, scope in/out, keputusan/asumsi, interface, acceptance criteria, rencana tes, file/area yang diperkirakan terdampak dan risiko.
2. Tinjau brief terhadap requirement dan kondisi repository. Jangan menganggap output model sebagai fakta tanpa bukti.
3. **Sesi implementasi baru** menerima brief final dan konteks kode minimum yang diperlukan. Implementer membaca status kerja sebelum edit, mengikuti `AGENT.md`, dan tidak memperluas scope diam-diam.
4. Jalankan integrasi dan tes dalam sesi kerja yang memiliki repository/perubahan aktual. Brief saja bukan hasil implementasi.

Jika sesi terpisah tidak tersedia, tugas sangat kecil, atau pemisahan menambah risiko kehilangan konteks lebih besar daripada manfaatnya, kerjakan berurutan dalam sesi yang sama dengan batas eksplisit antara tahap desain dan implementasi. Catat alasan singkat.

## 4. Delegasi dan integrasi

- Delegasikan hanya pekerjaan yang punya hasil dan acceptance criteria terukur serta tidak saling menimpa file yang sama.
- Sertakan branch/base dan batas akses yang benar menurut kemampuan platform. Jangan meminta agen membuat checkout/worktree melalui cara yang tidak didukung.
- Satu pemilik integrasi bertanggung jawab menyatukan hasil, menyelesaikan konflik, memastikan konsistensi dan menjalankan tes penuh.
- Anggap hasil agen sebagai kontribusi yang perlu ditinjau, bukan bukti bahwa tugas selesai. Periksa diff dan tesnya sendiri sebelum menggabungkan.
- Jangan mendelegasikan rahasia, kredensial, data pribadi, database produksi atau tindakan eksternal kecuali akses dan penggunaannya secara eksplisit diizinkan.
- Untuk review model kedua, utamakan area risiko tinggi atau perubahan luas. Jangan menjalankan review redundan tanpa pertanyaan spesifik.

## 5. Ringkasan keputusan

Untuk pekerjaan multi-model yang berarti, rangkum tanpa mengarang angka:

```text
Unit kerja: ...
Model dipilih: ... (tersedia/terverifikasi melalui ...)
Alasan: trade-off kemampuan, biaya, konteks dan risiko
Sesi terpisah: ya/tidak, alasan
Hasil dan verifikasi: ...
Keterbatasan biaya/metadata: ...
```

Jangan mencatat chain-of-thought atau informasi rahasia. Jika pilihan model ditangani otomatis oleh runtime dan metadata pilihan tidak terekspos, cukup nyatakan batas transparansi tersebut.

## 6. Gate selesai

Pekerjaan multi-model selesai hanya jika hasil dari semua unit telah diintegrasikan, perubahan ditinjau, acceptance criteria diperiksa, verifikasi yang relevan dijalankan, dan gap yang tersisa dilaporkan. Pemilihan model atau delegasi bukan pengganti tanggung jawab atas hasil akhir.
