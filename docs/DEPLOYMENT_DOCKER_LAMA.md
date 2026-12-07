# Deployment

Hosting Railway masih **asumsi**. Belum ada yang di-deploy; langkah di bawah belum dijalankan di Railway.

## 1. Build game web

Di launcher Ren'Py: pasang dukungan Web, pilih proyek `renpy/hackathon`, **Web (Beta) → Build**. Salin isi hasil build (termasuk `index.html`) ke `backend/public/game/`, lalu commit. Periksa S-22 sebelum commit.

## 2. Railway

1. Aktifkan 2FA di Railway, GitHub, registrar domain, dan provider LLM.
2. Service **app**: dari repo GitHub, Root Directory `backend` (memakai `Dockerfile`).
3. Tambah volume, mount di `/data`.
4. Variables: `LLM_BASE_URL=http://9router.railway.internal:20128/v1`, `LLM_API_KEY`, `LLM_MODEL`. (`NODE_ENV`, `DATA_DIR`, `TRUST_PROXY=1`, `PORT=3000` sudah di image.)
5. Generate domain HTTPS untuk service app saja, target port 3000.
6. Shell service: `node scripts/create-admin.js nama` (jalankan sebagai user `node`: `setpriv --reuid=node --regid=node --init-groups node scripts/create-admin.js nama`).
7. Cek `TRUST_PROXY`: login salah 5 kali dari satu jaringan; jaringan lain harus tetap bisa login. Jika ikut terblokir, naikkan nilainya.

## 3. 9router (S-05)

Service dari image `decolua/9router:0.5.81` (cek tag/digest terbaru lalu kunci), nama service `9router`, volume di `/app/data`, **tanpa domain publik**.

| Variable | Nilai |
|---|---|
| `DATA_DIR` | `/app/data` |
| `PORT` | `20128` |
| `HOSTNAME` | `::` (agar terjangkau lewat jaringan privat) |
| `INITIAL_PASSWORD` | acak panjang (bawaan harus diganti) |
| `JWT_SECRET`, `API_KEY_SECRET` | acak panjang |
| `REQUIRE_API_KEY` | `true` |
| `ENABLE_REQUEST_LOGS` | `false` |
| `OBSERVABILITY_ENABLED` | `false` |

Nama variabel diambil dari `.env.example` dan README 9router; cocokkan lagi dengan versi yang dipakai. Untuk mengatur dashboard 9router perlu akses sementara (SSH tunnel di VPS); jangan biarkan domain publik terpasang. Setelah diatur, buat API key di dashboard dan isi ke `LLM_API_KEY`.

## Alternatif: VPS / lokal

```bash
cp .env.example .env   # isi
docker compose up -d --build
docker compose exec -u node app node scripts/create-admin.js nama
```

Port hanya terikat ke `127.0.0.1`. Pasang reverse proxy HTTPS (mis. Caddy) ke `127.0.0.1:3000` yang mengirim `X-Forwarded-Proto` dan `X-Forwarded-For`. Dashboard 9router: `ssh -L 20128:127.0.0.1:20128 server`.

## Backup dan pemulihan (S-34, S-35)

- Otomatis harian ke `/data/backups`, 7 berkas terakhir. Manual: `npm run backup`.
- Backup **tidak** memuat teks dokumen, soal, jawaban, atau kredensial. Memuat token (hash), nama/Instagram, log, dan akun admin (secret TOTP terbaca): perlakukan sebagai rahasia.
- Backup berada di volume yang sama; salin berkala ke tempat lain.
- Pulihkan: hentikan app, salin `db-TANGGAL.sqlite` menjadi `/data/app.db`, hapus `app.db-wal` dan `app.db-shm`, jalankan lagi, cek login admin.
- Uji otomatis membuka hasil backup; **uji pemulihan di server asli belum dilakukan**.
