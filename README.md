# Simulasi Sidang Skripsi

Visual novel (Ren'Py) tempat mahasiswa berlatih sidang: upload skripsi, proposal, atau laporan penelitian, lalu jawab 5 pertanyaan dosen penguji dengan ketikan bebas. AI membuat soal dari dokumen dan menilai jawaban.

> **Status: belum siap dirilis.** Backend lulus uji otomatis dengan AI palsu. Game desktop lulus lint dan uji otomatis di Ren'Py. Belum diuji dengan model asli, versi web, Android, dan belum di-deploy. Lihat [laporan pengerjaan](docs/LAPORAN_PENGERJAAN.md).

## Fitur

- Akses dengan token: 3 sidang, berlaku 7 hari, bisa dicabut seketika
- PDF berteks, maksimal 10 MB dan 100 halaman; PDF dihapus setelah ekstraksi, data lain setelah 24 jam
- Jawaban maksimal 400 karakter, timer 120 detik, 2 coba ulang, bisa dilanjutkan setelah refresh
- Lulus jika rata-rata skor >= 70
- Dashboard admin (password + 2FA): token, pemakaian AI, log, kill switch

## Menjalankan

Butuh Node.js >= 24.7, Docker (Postgres uji), dan akun Supabase + Cloudflare R2 + Vercel untuk produksi.

```bash
cd backend
npm ci
bash scripts/test-db.sh start   # Postgres lokal untuk uji
npm test
cp .env.example .env            # isi DATABASE_URL, LLM_*, R2_* (DATABASE_SSL=off untuk Postgres lokal)
npm run migrate
npm run create-admin -- nama
npm start                       # http://localhost:3000  (admin: /admin)
```

## Struktur

```
backend/   server Node.js, halaman upload, dashboard, uji
renpy/     game Ren'Py
docs/      dokumentasi
docker-compose.yml   cara lama (SQLite + 9router), disimpan
```

## Dokumentasi

| Dokumen | Isi |
|---|---|
| [Arsitektur](docs/ARSITEKTUR.md) | komponen, data, alur |
| [API](docs/API.md) | endpoint dan kode kegagalan |
| [Pengembangan](docs/PENGEMBANGAN.md) | menjalankan lokal, branch |
| [Game](docs/GAME.md) | skrip Ren'Py dan daftar uji manual |
| [Deployment](docs/DEPLOYMENT.md) | Vercel, Supabase, R2, 9router, backup |
| [Migrasi Vercel](docs/MIGRASI_VERCEL.md) | status fase M0-M7, penyimpangan, yang belum diverifikasi |
| [APK dan desktop](docs/BUILD_APK_DESKTOP.md) | build dan distribusi |
| [Admin](docs/ADMIN.md) | akun dan dashboard |
| [Insiden](docs/INSIDEN.md) | langkah darurat |
| [Privasi](docs/PRIVASI.md) | data yang disimpan, UU PDP |
| [Security checklist](docs/SECURITY_CHECKLIST.md) | status S-01 sampai S-55 |
| [Laporan pengerjaan](docs/LAPORAN_PENGERJAAN.md) | status fase dan langkah berikutnya |
| [Rencana update](docs/RENCANA_UPDATE.md) | rencana asli |
