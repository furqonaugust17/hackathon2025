# Arsitektur

Sejak migrasi (branch `feat/migrasi-vercel`) aplikasi berjalan **tanpa server yang selalu hidup**. Rencana dan keputusan: `RENCANA_MIGRASI_VERCEL.md`. Laporan hasil: `MIGRASI_VERCEL.md`.

```
Browser / APK / Desktop
   |-- HTTPS --> Vercel: game statis (/game), halaman unggah, /api (pemain), /admin (dashboard)
   |                |-- Postgres lewat transaction pooler --> Supabase
   |                |-- URL bertanda tangan, baca, hapus --> Cloudflare R2 (bucket privat)
   |                '-- HTTPS + API key --> 9router (dikelola pemilik) --> provider LLM
   '-- PUT PDF langsung ------------------------------------------> R2
```

Prinsip: **client tidak dipercaya**. Token, kuota, timer, skor, dan kunci jawaban diputuskan server. **Instance tidak dipercaya menyimpan apa pun**: semua state ada di Postgres.

## Berkas backend

| Berkas | Isi |
|---|---|
| `api/index.js` | Fungsi Vercel (`export default app`) |
| `src/server.js` | Server lokal; memakai `src/boot.js` yang sama |
| `src/app.js` | Express, helmet/CSP, redirect HTTPS, `/api/cron/purge` |
| `src/db.js` | Klien `postgres` (1 koneksi, tanpa prepared statement, SSL), `ts()` untuk waktu |
| `src/migrate.js`, `migrations/*.sql` | Skema dan RLS; dijalankan dengan `npm run migrate` |
| `src/limit.js` | Pembatas laju di tabel `rate_limits` (upsert atomik) |
| `src/player.js` | API pemain: login, tiket, unggah (init/complete), buat soal, jawaban |
| `src/storage.js` | R2 (URL bertanda tangan, baca, hapus) dan pengganti memori untuk uji |
| `src/llm.js` | SDK `openai`, saklar, batas harian dengan **cadangan atomik**, 1 coba ulang |
| `src/quiz.js` | Chunking, prompt, validasi `zod`, daftar pose |
| `src/pdf.js`, `pdf-worker.js` | Cek `%PDF-`; ekstraksi di proses anak lewat stdin (tanpa disk) |
| `src/admin.js` | Dashboard HTML tanpa JavaScript wajib |
| `src/security.js` | Hash, argon2id, TOTP |
| `src/maintenance.js` | Retensi 24 jam (lazy, cron), hapus pemain |
| `legacy-sqlite/` | Kode SQLite lama, **disimpan sampai Anda setujui dihapus** |

## Data (Postgres)

| Tabel | Isi | Umur |
|---|---|---|
| `tokens` | hash SHA-256, nama, Instagram, kuota (CHECK `used <= quota`) | selama layanan |
| `credentials`, `tickets`, `admin_sessions` | hash kredensial berumur pendek | 24 jam / 10 menit / 2 jam |
| `sessions` | status, rata-rata, lulus; indeks unik: satu sesi terbuka per token | selama layanan |
| `documents`, `questions`, `answers` | teks PDF, soal, jawaban | 24 jam sejak sidang dibuat |
| `uploads` | unggahan ke R2 (satu aktif per token) | 1 hari |
| `events` | aktivitas, log, pemakaian AI | 30 hari |
| `rate_limits`, `once_keys` | pembatas laju, kode formulir sekali pakai | menit sampai 1 hari |
| `admins`, `settings` | akun admin, saklar AI, batas harian | permanen |

RLS aktif di semua tabel. Aplikasi memakai role `sidang_app` (`backend/scripts/create-app-role.sql`) yang satu-satunya diberi policy.

## Alur sidang

1. Login dengan token, mendapat kredensial 24 jam (web: cookie HttpOnly; APK/desktop: Bearer).
2. `POST /api/uploads/init`: server memeriksa token, kuota, sesi terbuka, laju, **jenis dokumen (`thesis` atau `proposal`, divalidasi `zod`)**, lalu memberi URL PUT ke R2 (5 menit, tipe dan ukuran ikut ditandatangani).
3. Browser mengunggah PDF langsung ke R2.
4. `POST /api/uploads/complete`: server memeriksa ukuran, mengunduh, memeriksa `%PDF-`, mengekstrak, menyimpan teks (sesi `extracted`), lalu **menghapus objek R2** (juga saat gagal).
5. `POST /api/session/generate`: klaim atomik `extracted|failed -> generating`; AI membuat 5 soal; kuota berkurang hanya bersama soal tersimpan (sesi `active`). Gagal: `failed`, kuota utuh, maksimal 3 percobaan. `generating` yang macet lebih dari 3 menit dianggap `failed` saat dibaca.
6. `GET /api/session` memulai timer 120 detik (toleransi 15 detik).
7. Jawaban dinilai (>= 75 benar, 40-74 sebagian, < 40 salah), maksimal 2 coba ulang, **skor terbaik** dipakai. Satu pemilik penilaian per soal (klaim di database); jawaban kembar menunggu hasil yang sama.
8. Rata-rata >= 70 berarti lulus.

## Jenis dokumen

`thesis` (skripsi, bawaan): soal tentang latar belakang, metode, hasil, temuan, dan kesimpulan. `proposal`: soal tentang latar belakang dan masalah, rumusan masalah, tujuan, tinjauan pustaka, alasan memilih metode, serta rencana dan jadwal; prompt melarang menanyakan hasil, temuan, atau kesimpulan, dan server menolak pertanyaan yang tetap menyinggungnya (kata temuan, kesimpulan, simpulan, "hasil penelitian/pengujian/eksperimen/akhir/uji/evaluasi") lalu membuat ulang. Penilaian proposal menilai kejelasan alasan dan kesesuaian dengan dokumen, bukan kebenaran hasil. Jenis disimpan di `uploads.doc_type` dan `sessions.doc_type` (migrasi `002_doc_type.sql`).

## Batas yang disengaja

- Pembatas laju per IP bergantung pada `TRUST_PROXY` yang benar di Vercel (belum diverifikasi).
- Batas 4 pemeriksaan password bersamaan di dashboard dihitung per instance (melindungi memori instance itu, bukan state keamanan).
- Soal dibuat dari maksimal 30 chunk (sekitar 45 ribu karakter) yang diambil merata dari dokumen.
- Batas memori parser PDF hanya heap V8; batas memori fungsi adalah pagar luarnya.
- Retensi 24 jam ditegakkan lazy (paling sering tiap 15 menit bila ada lalu lintas) dan cron harian. Tanpa lalu lintas data bisa bertahan sampai cron berikutnya; aturan siklus hidup R2 membatasi PDF 1 hari.
