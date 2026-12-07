# Deployment: Vercel + Supabase + Cloudflare R2

Panduan langkah demi langkah. **Belum pernah dijalankan di platform asli** (lihat `MIGRASI_VERCEL.md`, bagian "Belum diverifikasi"). Panduan Docker/Railway lama: `DEPLOYMENT_DOCKER_LAMA.md`.

Hobby Vercel hanya untuk penggunaan personal non-komersial. Jangan dipakai bila ada pembayaran.

## 1. Supabase (dua proyek: produksi dan pengembangan)

1. Buat proyek. Pilih wilayah dekat pemain; catat soal UU PDP (`PRIVASI.md`).
2. Aktifkan 2FA akun. Catat password database.
3. Ambil connection string **Transaction pooler** (port 6543).
4. Jalankan migrasi sebagai role pemilik (`postgres`) dengan string itu: `DATABASE_URL=... npm run migrate`. Ulangi setiap ada berkas baru di `backend/migrations/` (role `sidang_app` tidak bisa mengubah skema); terakhir `002_doc_type.sql` (jenis dokumen).
5. Buat role aplikasi: `psql "$ADMIN_DATABASE_URL" -v pw="'password-acak-panjang'" -f backend/scripts/create-app-role.sql`.
6. Pakai role `sidang_app` di `DATABASE_URL` Vercel (bentuk `postgres://sidang_app.<project-ref>:...@...:6543/postgres`).
7. Nonaktifkan Data API bila tidak dipakai; kunci `anon` dan `service_role` tidak boleh ada di repo atau game. **[VERIFIKASI]** pengaturannya di dashboard.
8. Buat admin pertama: `DATABASE_URL=... npm run create-admin -- nama` (kunci 2FA hanya tampil sekali).

Paket Free: proyek dijeda setelah 1 minggu sepi, tanpa backup otomatis, maksimal 500 MB.

## 2. Cloudflare R2

1. Buat bucket **privat** (jangan aktifkan domain publik atau r2.dev).
2. Buat token API yang hanya untuk bucket ini, izin baca dan tulis objek. Isi `R2_*` di Vercel.
3. CORS bucket: origin = domain produksi saja, metode `PUT`, header `Content-Type` dan `Content-Length`. Tanpa `*`.
4. Aturan siklus hidup: hapus objek berumur lebih dari 1 hari, dan batalkan unggahan multipart yang tidak selesai.
5. Aktifkan 2FA akun Cloudflare.

## 3. Vercel

1. Impor repo; **Root Directory: `backend`**. Framework: Other (dipaksa `"framework": null` di `vercel.json`; tanpa itu Vercel mengira proyek Express dan gagal "No entrypoint found"). `vercel.json` sudah mengatur build, fungsi, header, dan cron.
2. Environment variables (Production dan Preview **terpisah**; Preview memakai proyek Supabase pengembangan dan rahasia berbeda): lihat `backend/.env.example`. Wajib: `DATABASE_URL`, `LLM_*`, `R2_*`, `CRON_SECRET`, `NODE_ENV=production`, `TRUST_PROXY=1`.
3. Aktifkan Deployment Protection untuk Preview. **[VERIFIKASI]** caranya di akun Anda.
4. `maxDuration` fungsi di `vercel.json` adalah 300 detik. Batas sebenarnya akun Anda **belum diverifikasi**: bila lebih kecil dari lama pembuatan soal (timeout LLM 100 detik x 2 percobaan), turunkan nilainya dan perkecil timeout di `src/quiz.js`.
5. Cron harian `/api/cron/purge` menghapus data kedaluwarsa dan sekaligus menyentuh database. Hobby membatasi cron (sekali sehari, waktu tidak presisi).
6. Domain sendiri dengan HTTPS. Alamat itu yang dipakai game (`server_url`) dan CORS R2.

## 4. 9router / LLM

Urusan pemilik. Backend hanya butuh `LLM_BASE_URL` (HTTPS), `LLM_API_KEY`, `LLM_MODEL`. Dashboard 9router tidak boleh terbuka ke publik. Jangan membatasi dengan daftar IP: IP keluar fungsi serverless tidak tetap.

## 5. Cadangan (S-53)

```bash
DATABASE_URL=<string langsung, bukan pooler> BACKUP_PASSPHRASE=... bash backend/scripts/backup.sh ./cadangan
DATABASE_URL=<database kosong> BACKUP_PASSPHRASE=... bash backend/scripts/restore.sh berkas.sql.enc
```

Perlu `pg_dump` yang versinya sama atau lebih baru dari server. Cadangan tidak memuat isi dokumen, soal, jawaban, dan kredensial hidup. Simpan di luar Supabase dan **uji pemulihan** secara berkala.

## 6. Build game web

Taruh hasil build Ren'Py web di `backend/public/game/` (belum ada; SDK Ren'Py di komputer ini belum memasang dukungan web). Uji CSP `/game` dengan game asli (S-30).

## 7. Sebelum dibagikan

Ikuti `SECURITY_CHECKLIST.md` (item bertanda ⬜), jalankan uji coba 1-2 pemain, pantau pemakaian Vercel, Supabase, R2, dan provider AI.
