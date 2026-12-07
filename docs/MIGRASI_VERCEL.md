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

## Penyimpangan dari rencana (dan alasannya)

1. **Endpoint `POST /api/session/generate`** (sesi pemilik tersirat) menggantikan `/api/sessions/:id/generate`; tidak ada ID sesi dari client, jadi tidak ada peluang akses sesi orang lain.
2. **`timestamptz` dibaca sebagai milidetik** (parser tipe) agar logika aplikasi tidak berubah; nilai yang dikirim dibungkus `ts()`.
3. **Penilaian**: kunci idempoten berupa klaim di kolom `questions.grading_*`; permintaan kembar menunggu (polling 250 ms) hasil yang sama, bukan berbagi promise di memori.
4. **Cadangan AI** memakai estimasi 6000 token per panggilan (`LIMITS.reserveTokens`), diganti pemakaian nyata. Batas harian praktis bisa terlampaui paling banyak sebesar cadangan yang sedang berjalan.
5. **Berkas lama tidak dihapus**: `backend/legacy-sqlite/` (db, maintenance, backup, create-admin versi SQLite), `Dockerfile`, `entrypoint.sh`, `docker-compose.yml`, `DEPLOYMENT_DOCKER_LAMA.md`. `backend/scripts/backup.js` dipindah ke `legacy-sqlite/backup.js`. Dependensi `multer` dilepas (tidak dipakai lagi). Hapus semuanya setelah Anda setuju.
6. **`ssl: "require"`** (rencana), bukan verifikasi sertifikat penuh.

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
