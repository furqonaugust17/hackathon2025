# Arsitektur

```
Browser / APK / Desktop --HTTPS--> Node.js (publik)
                                     |- backend/public: halaman token + upload, game web di /game
                                     |- /api    pemain
                                     |- /admin  dashboard
                                     |- SQLite di DATA_DIR (volume)
                                     |--jaringan privat--> 9router --> provider LLM
```

Prinsip: **client tidak dipercaya**. Token, kuota, timer, skor, dan kunci jawaban diputuskan server.

## Berkas backend (`backend/src`)

| Berkas | Isi |
|---|---|
| `server.js` | Titik masuk, job penghapusan (tiap 15 menit) dan backup (harian) |
| `app.js` | Express, helmet/CSP, redirect HTTPS |
| `config.js` | Variabel environment dan semua batas (`LIMITS`) |
| `db.js` | Skema SQLite (`node:sqlite`) |
| `player.js` | API pemain: login, tiket, upload, sidang, jawaban |
| `quiz.js` | Chunking, prompt, validasi `zod`, daftar pose |
| `llm.js` | Klien SDK `openai`, kill switch, batas harian, 1 coba ulang |
| `pdf.js`, `pdf-worker.js` | Cek `%PDF-`, ekstraksi di proses terpisah |
| `admin.js` | Dashboard HTML tanpa JavaScript |
| `security.js` | Hash, rate limit, argon2id, TOTP |
| `maintenance.js` | Retensi data dan backup |

## Data

| Tabel | Isi | Umur |
|---|---|---|
| `tokens` | hash SHA-256 token, nama, Instagram, kuota | selama layanan |
| `credentials`, `tickets`, `admin_sessions` | hash kredensial berumur pendek | 24 jam / 10 menit / 2 jam |
| `sessions` | status sidang, rata-rata, lulus | selama layanan |
| `documents`, `questions`, `answers` | teks PDF, soal, jawaban | 24 jam sejak sidang dibuat |
| `events` | aktivitas, log, pemakaian AI (kolom `cost` dan `step` ditambahkan otomatis ke database lama) | 30 hari |
| `admins`, `settings` | akun admin, kill switch, batas harian | permanen |

## Alur sidang

1. Login dengan token → kredensial 24 jam (web: cookie HttpOnly; APK/desktop: Bearer).
2. Upload PDF → teks diekstrak, PDF dihapus → AI membuat 5 soal; tiap soal wajib punya kutipan yang benar-benar ada di dokumen.
3. Kuota berkurang hanya setelah soal tersimpan.
4. `GET /api/session` memulai timer 120 detik (toleransi 15 detik).
5. Jawaban dinilai: >= 75 benar, 40-74 sebagian, < 40 salah. Jika belum benar boleh 2 coba ulang; **skor terbaik** yang dipakai.
6. Rata-rata >= 70 berarti lulus.

## Batas yang disengaja

- Satu instance saja (SQLite, rate limit di memori).
- Soal dibuat dari maksimal 30 chunk (±45 ribu karakter) yang diambil merata dari seluruh dokumen.
- Batas memori parser PDF hanya heap V8; batas memori container adalah pagar luarnya.
