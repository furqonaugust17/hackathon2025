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

## Rilis dan pembaruan

Satu sumber versi: `latest.json` di bucket pembaruan. Backend (`GET /api/version`, cache 60 detik), game, dan
landing page membacanya; begitu berkas ini diganti, semua ikut berubah tanpa deploy ulang.

| Domain | Isi |
|---|---|
| `sidang-panic.furqonaugust.id` | landing page (Astro, Cloudflare Worker), lihat [spesifikasi](docs/LANDING_PAGE_OTA.md) |
| `sidang-panic-app.furqonaugust.id` | backend Vercel: halaman unggah, game web, API |
| `sidang-panic-update.furqonaugust.id` | bucket R2 pembaruan, baca publik: `latest.json`, `desktop/`, `unduh/` |

Cara memperbarui per platform: Windows dan Linux memakai pembaru bawaan Ren'Py (rpu, ditandatangani `update.pem`);
Android dan macOS mendapat layar "Versi baru tersedia" dengan tautan unduh dan SHA-256; web cukup muat ulang halaman.
Versi di bawah `min` ditolak server (HTTP 426) dan game hanya menampilkan tombol perbarui.

### Persiapan (sekali)

1. Buat bucket R2 **terpisah** dari bucket PDF (misalnya `sidang-panic-update`). Hubungkan custom domain
   `sidang-panic-update.furqonaugust.id` (baca publik lewat HTTPS). Jangan aktifkan alamat `r2.dev`.
2. Buat token API R2 "Object Read & Write" yang **hanya** untuk bucket itu. Token ini hanya ada di laptop rilis,
   tidak di backend, Vercel, Worker, atau game.
3. Di Vercel, isi `UPDATE_MANIFEST_URL=https://sidang-panic-update.furqonaugust.id/latest.json`.
4. Kunci tanda tangan pembaruan: buka launcher Ren'Py, pilih proyek `hackathon`, **Build Distributions**.
   Launcher membuat `renpy/hackathon/update.pem`. Langsung cadangkan (lihat di bawah).
5. Konfigurasi Android rilis ada di `renpy/hackathon/android.json`: paket `id.furqonaugust.sidangpanic`
   (tidak bisa diganti setelah rilis), nama "Sidang Panic!!", landscape, tanpa Google Play. Ikon `.exe` Windows
   dari `renpy/hackathon/icon.ico`.
6. Buat `backend/.env.rilis` (tidak di-commit, tertangkap pola `.env.*`):

   ```
   RENPY_SDK=/jalur/ke/renpy-8.4.1-sdk
   UPDATE_PUBLIC_URL=https://sidang-panic-update.furqonaugust.id
   UPDATE_R2_ACCOUNT_ID=
   UPDATE_R2_ACCESS_KEY_ID=
   UPDATE_R2_SECRET_ACCESS_KEY=
   UPDATE_R2_BUCKET=sidang-panic-update
   ```

### Urutan rilis

1. Commit semua perubahan game. Bila game web ikut berubah, deploy backend (Vercel) **lebih dulu**, karena game web
   dan halaman unggah ikut versi yang ter-deploy.
2. Pastikan `server_url` di `renpy/hackathon/game/sidang.rpy` berisi `https://sidang-panic-app.furqonaugust.id`
   (bukan `localhost` dari pengembangan lokal); skrip menolak rilis bila tidak.
3. Coba dulu tanpa mengunggah: `cd backend && npm run rilis -- 1.1.0 --coba`.
4. Rilis: `npm run rilis -- 1.1.0`. Tambahkan `--min 1.1.0` bila versi lama tidak boleh dipakai lagi
   (misalnya API berubah), atau `--tanpa-android`. Skrip ini:
   - menaikkan `config.version` dan `version` di `android.json` (versionCode Android diisi RAPT dari waktu build),
   - build Windows, Linux (beserta `updates.json`, `updates.ecdsa`, `rpu/`) dan APK,
   - menghitung SHA-256, mengunggah berkas, lalu menulis `latest.json` **paling akhir**.
5. Commit perubahan `config.version` dan `android.json` yang dibuat skrip.

Versi wajib semver dan harus naik; `min` tidak boleh turun atau melebihi versi terbaru. Nomor versi jangan pernah
dipakai ulang.

Aturan cache (dipasang skrip saat mengunggah):

| Berkas | Cache-Control |
|---|---|
| `latest.json`, `desktop/updates.json`, `desktop/updates.ecdsa`, `desktop/rpu/*.files.rpu` | `no-cache` (nama tetap, isi berubah) |
| `desktop/rpu/<sha256>.rpu`, `unduh/<versi>/*` | `public, max-age=31536000, immutable` |

### Mencabut versi lama

`npm run rilis -- --cabut 1.1.0`: versi di bawah 1.1.0 wajib memperbarui, berlaku paling lama 1 menit.
Versi baru yang rusak tidak "dikembalikan"; rilis nomor yang lebih tinggi dari kode yang sudah diperbaiki
(atau dari commit lama). `min` sengaja tidak bisa diturunkan lewat skrip.

### Mencadangkan kunci dan keystore

Tiga berkas di `renpy/hackathon/` tidak masuk repo (`.gitignore`) dan tidak ikut terbungkus build (`build.classify`):

| Berkas | Bila hilang |
|---|---|
| `update.pem` | Game desktop yang sudah terpasang menolak pembaruan baru (tanda tangan tidak cocok). Pemain harus mengunduh ulang manual. |
| `android.keystore`, `bundle.keystore` | APK baru tidak bisa dipasang di atas versi lama. Pemain harus menghapus aplikasi dulu. **Jangan pernah membuat ulang.** Sertifikat yang benar: `CN=Penjaga Bumi`, SHA-256 `55ecb0ae320d047e104bd30aafe352ee90b9c8c45634ad903c567ec66a5895d4` (cek: `apksigner verify --print-certs <apk>`). |

Simpan terenkripsi di dua tempat terpisah (misalnya pengelola kata sandi dan diska luring):

```
cd renpy/hackathon
tar czf - update.pem android.keystore bundle.keystore | gpg -c > ~/kunci-sidang-panic.tar.gz.gpg
```

Jangan menaruh berkas ini di repo, chat, log, atau penyimpanan awan tanpa enkripsi. Uji pemulihan sekali:
`gpg -d ~/kunci-sidang-panic.tar.gz.gpg | tar tzf -`.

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
| [Landing page dan OTA](docs/LANDING_PAGE_OTA.md) | spesifikasi halaman unduh untuk repo landing page |
| [Admin](docs/ADMIN.md) | akun dan dashboard |
| [Insiden](docs/INSIDEN.md) | langkah darurat |
| [Privasi](docs/PRIVASI.md) | data yang disimpan, UU PDP |
| [Security checklist](docs/SECURITY_CHECKLIST.md) | status S-01 sampai S-55 |
| [Laporan pengerjaan](docs/LAPORAN_PENGERJAAN.md) | status fase dan langkah berikutnya |
| [Rencana update](docs/RENCANA_UPDATE.md) | rencana asli |
