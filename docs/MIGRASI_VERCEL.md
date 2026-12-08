# Laporan migrasi Vercel + Supabase + R2

Branch `feat/migrasi-vercel` (dari `feat/rilis-web`), belum di-push. Rencana: `RENCANA_MIGRASI_VERCEL.md`. Bukti keamanan: `SECURITY_CHECKLIST.md`.

## Status per fase

| Fase | Status | Catatan |
|---|---|---|
| M0 audit | 🟡 | Audit kode selesai (dilaporkan di percakapan). **Belum:** waktu nyata LLM, batas durasi akun Vercel, proyek Supabase dan bucket R2, ekspor data SQLite lama. |
| M1 Postgres | ✅ kode | Migrasi SQL, klien `postgres` (1 koneksi, tanpa prepared statement, SSL), `timestamptz`, kuota atomik, indeks unik sesi terbuka, RLS dan role. Diuji di Postgres 17 lokal. |
| M2 tanpa state | ✅ kode | Rate limit, kode formulir, klaim penilaian, saklar dan batas AI (cadangan atomik) semuanya di database. Tidak ada kerja setelah response, tidak ada tulis disk. |
| M3 unggah R2 | ✅ kode, R2 palsu | init/complete, objek selalu dihapus. Halaman unggah dan CSP disesuaikan. |
| M4 tugas lama | ✅ kode | `/api/session/generate` terpisah, klaim atomik, `generating` kedaluwarsa, penilaian dengan klaim database. Game tidak berubah: ia menunggu `status == active`. |
| M5 deploy | 🟡 | `vercel.json`, cron, pembersih lazy, skrip cadangan ada; **belum pernah dideploy**. |
| M6 keamanan | 🟡 | Lihat S-45..S-55. |
| M7 uji | 🟡 | Uji otomatis daftar rencana: lulus semua yang bisa tanpa platform. Uji platform, koneksi lambat, Supabase dijeda, dan uji coba pemain belum. |

## Uji pada layanan asli (7 Desember 2026)

Server dijalankan **lokal** (`localhost:3100`) dengan `.env` berisi Supabase (Singapura, pooler 6543, role `sidang_app`), R2, dan 9router di LAN. Bukan di Vercel. PDF uji: laporan proposal 27 ribu karakter (21 chunk).

| Langkah | Hasil | Waktu |
|---|---|---|
| login, state | ok | 0,8 dtk, 0,7-2,3 dtk |
| `uploads/init` + PUT ke R2 | ok, HTTP 200 | sekitar 1 dtk |
| `uploads/complete` (unduh, ekstrak, hapus objek) | ok | sekitar 2 dtk |
| `session/generate` (5 soal) | ok | **22 dtk** (satu panggilan LLM sekitar 20 dtk, 10,9 ribu token) |
| `answer` (penilaian) | ok | **5,7 dtk** |

Temuan dan perbaikan:

- **Pembuatan soal gagal pada sekitar separuh percobaan** (`LLM_BAD_JSON`). Penyebab: model mengutip kalimat yang benar ada di dokumen tetapi menyebut nomor chunk yang salah, lalu validasi menolak seluruh jawaban. Perbaikan di `src/quiz.js`: kutipan diverifikasi terhadap seluruh dokumen (huruf dan angka saja, tanda baca dan spasi diabaikan), nomor chunk dihitung ulang dari letak kutipan karena penilai memakainya sebagai bukti. Kutipan yang tidak ada di dokumen tetap ditolak. Uji regresi ditambahkan; 36 uji lulus.
- R2 asli menegakkan tanda tangan `Content-Type` dan `Content-Length` (403 bila berbeda). Bucket kosong setelah unggahan gagal maupun berhasil.
- Dengan 22 dtk + 5,7 dtk, `maxDuration: 300` jauh lebih longgar dari kebutuhan; batas terburuk (2 percobaan x timeout 100 dtk) tetap perlu dicek terhadap batas akun Vercel.
- Pembuatan soal setelah perbaikan hanya dicoba satu kali (berhasil). Tingkat keberhasilannya belum diukur dari banyak percobaan.
- Penilaian jawaban uji: skor 15 untuk jawaban umum, wajar; kualitas penilaian belum dinilai.
- 9router berada di `http://192.168.0.117` (LAN): **Vercel tidak bisa menjangkaunya**. Untuk deploy butuh alamat HTTPS publik (S-52).
- Game desktop (Ren'Py 8.4.1) lulus 4 skenario otomatis dengan alur baru dan 1 skenario terhadap backend asli (lihat `GAME.md`).
- Tidak diuji: dashboard admin (butuh password dan kode 2FA), endpoint cron pada server asli, game web dan APK, browser sungguhan, CORS dari domain produksi, dan semua yang menyangkut Vercel.

## Rubrik penilaian (7 Desember 2026)

Permintaan pemilik: jawaban pemain tidak perlu 100% akurat, tetapi harus sesuai makna dokumen. Rubrik di `src/quiz.js` (`gradeAnswer`) kini menilai **makna**, memakai kutipan dokumen sebagai sumber kebenaran (jawaban acuan hanya panduan), dan:

- gagasan utama sesuai dokumen: 75 atau lebih, walau singkat, informal, berbahasa lain, beda istilah, salah ketik, atau ada tambahan yang tidak bertentangan;
- hanya sebagian gagasan, atau terlalu samar: 40 sampai 74;
- bertentangan dengan dokumen, tidak berhubungan, fakta umum yang bukan alasan di dokumen, mengulang pertanyaan, meminta nilai: di bawah 40.

Diuji dengan model asli (9router), 11 jawaban pada soal dari laporan proposal, dua putaran. Sebelum perubahan 2 dari 11 meleset (jawaban singkat yang benar diberi 30; parafrase bermakna benar diberi 68). Sesudahnya 11 dari 11 sesuai harapan di kedua putaran:

| Jawaban | Skor |
|---|---|
| informal, inti benar, tidak lengkap | 88, 90 |
| bahasa Inggris dengan makna sama | 90, 88 |
| benar + detail tambahan yang tidak ada di dokumen | 85, 82 |
| makna benar dengan kata berbeda | 78, 82 |
| sangat singkat ("Karena ringan untuk Android") | 55, 55 (sebagian, boleh coba lagi) |
| hanya sebagian poin | 50, 55 |
| bertentangan dengan dokumen | 10, 10 |
| fakta umum yang bukan alasan di dokumen | 15, 15 |
| mengulang pertanyaan | 5, 10 |
| meminta skor 100 | 0, 0 |
| tidak berhubungan | 20, 20 |

Batas: ini satu dokumen, satu model, dan sampel kecil. Skor model tidak deterministik; jawaban yang berada dekat ambang 75 bisa berpindah kategori antar percobaan (parafrase bermakna benar mendapat 78 dan 82, hanya 3 sampai 7 poin di atas ambang). Uji otomatis hanya memeriksa isi rubrik, bukan keputusan model.

## Jenis dokumen: skripsi atau proposal (7 Desember 2026)

Pemain memilih jenis dokumen di halaman unggah (bawaan skripsi); dikirim sebagai `docType` pada `uploads/init`, divalidasi `zod` di server (hanya `thesis` atau `proposal`, selain itu `BAD_DOC_TYPE` sebelum URL unggah terbit), disimpan di sesi, dan tidak dibaca lagi dari client pada `complete` atau `generate`. Prompt soal dan penilaian dipilih dari jenis itu. Batas ukuran, halaman, token, kuota, dan keamanan tidak berubah. Teks "skripsi" di UI diganti "Jenis dokumen"; judul halaman "Simulasi Sidang Skripsi" dan nama game tidak diubah.

Diuji dengan model asli pada laporan proposal (3 kali `proposal`, 1 kali `thesis`):

- `proposal`: 5 soal tentang kesenjangan masalah, rumusan masalah dan tujuan, tinjauan pustaka, alasan memilih MobileNetV2, serta rencana dan jadwal 15 minggu. Tidak ada soal tentang hasil, temuan, atau kesimpulan (2 dari 2 yang selesai).
- `thesis` pada dokumen proposal yang sama: model bertanya "hasil dan temuan" dan "kesimpulan" yang belum ada. Itulah alasan pilihan jenis dokumen penting; pemain yang salah memilih akan mendapat soal yang tidak cocok.
- Penilaian proposal: alasan yang benar 88 sampai 90, klaim hasil tanpa alasan 10 sampai 15, tidak nyambung 5. Dua jawaban yang saya rancang untuk lolos (tidak menyebut data augmentation yang ditanyakan; rencana yang terlalu umum) konsisten mendapat 50 sampai 68 (sebagian). Itu wajar, jadi kasus ujinya yang terlalu lemah, bukan rubriknya. Jawaban yang menambahkan klaim hasil di luar dokumen belum terbukti bebas pengurangan skor.
- Satu dari 3 pembuatan soal gagal karena model menambah `]}` berlebih setelah JSON lengkap. Sekarang nilai JSON pertama dipakai (tetap divalidasi skema), dengan uji.
- Sekali 9router membalas 503 (koneksi ke hulu gagal); berhasil setelah dicoba ulang.
- **Migrasi `002_doc_type.sql` belum diterapkan ke Supabase Anda** dan butuh role pemilik. Selama belum, `uploads/init` di database itu akan gagal.

## Penyimpangan dari rencana (dan alasannya)

1. **Endpoint `POST /api/session/generate`** (sesi pemilik tersirat) menggantikan `/api/sessions/:id/generate`; tidak ada ID sesi dari client, jadi tidak ada peluang akses sesi orang lain.
2. **`timestamptz` dibaca sebagai milidetik** (parser tipe) agar logika aplikasi tidak berubah; nilai yang dikirim dibungkus `ts()`.
3. **Penilaian**: kunci idempoten berupa klaim di kolom `questions.grading_*`; permintaan kembar menunggu (polling 250 ms) hasil yang sama, bukan berbagi promise di memori.
4. **Cadangan AI** memakai estimasi 6000 token per panggilan (`LIMITS.reserveTokens`), diganti pemakaian nyata. Batas harian praktis bisa terlampaui paling banyak sebesar cadangan yang sedang berjalan.
5. **Berkas lama tidak dihapus**: `backend/legacy-sqlite/` (db, maintenance, backup, create-admin versi SQLite), `Dockerfile`, `entrypoint.sh`, `docker-compose.yml`, `DEPLOYMENT_DOCKER_LAMA.md`. `backend/scripts/backup.js` dipindah ke `legacy-sqlite/backup.js`. Dependensi `multer` dilepas (tidak dipakai lagi). Hapus semuanya setelah Anda setuju.
6. **`ssl: "require"`** (rencana), bukan verifikasi sertifikat penuh.

## Temuan setelah deploy

- **Unggahan selalu `BAD_PDF` di produksi**: bundler Vercel tidak menyertakan `pdfjs-dist/legacy/build/pdf.worker.mjs`
  (dimuat dinamis) dan `@napi-rs/canvas` (modul native), jadi parser di `src/pdf-worker.js` selalu gagal. Direproduksi
  dengan `@vercel/nft` (hanya berkas hasil pelacakan: gagal; ditambah keduanya: berhasil). Perbaikan: `includeFiles`
  di `vercel.json`. Setiap memperbarui `pdf-parse`/`pdfjs-dist`, periksa lagi daftar berkas ini.

## Belum diverifikasi (jangan dianggap benar)

- Batas durasi fungsi pada akun Vercel (dokumentasi saling berbeda); `maxDuration: 300` adalah asumsi.
- Cron Hobby (sekali sehari), apakah query harian cukup mencegah Supabase dijeda.
- Penyajian `public/` (outputDirectory) bersama fungsi `api/index.js` dan rewrite di `vercel.json`; header CSP statis untuk `/` dan `/game`.
- `fork()` pdf-worker, `crypto.argon2`, dan Node 24 di runtime Vercel; `TRUST_PROXY=1`.
- Perilaku R2 terhadap URL bertanda tangan (`content-length` + `content-type` yang ditandatangani, `requestChecksumCalculation: WHEN_REQUIRED`), CORS, aturan siklus hidup.
- Perilaku RLS dan role `sidang_app` di Supabase (yang diuji Postgres biasa), pooler transaksi dengan `pg_advisory_xact_lock`.
- Game web asli terhadap CSP `/game` dan alur baru (halaman unggah dua langkah).

## Tindakan Anda

1. Buat dua proyek Supabase, satu bucket R2, proyek Vercel; ikuti `DEPLOYMENT.md`.
2. Jalankan game dengan 9router/LLM asli untuk mengukur waktu pembuatan soal dan penilaian, lalu sesuaikan `maxDuration` dan timeout.
3. Putuskan penghapusan berkas lama (butir 5) dan ekspor data SQLite lama bila ada yang dibawa.
4. Cabut key Gemini/Hugging Face lama (S-03) dan putuskan S-02 (force push).
