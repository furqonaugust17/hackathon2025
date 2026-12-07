# Rencana Migrasi: Vercel + Cloudflare R2 + Supabase

Lanjutan dari `RENCANA_UPDATE.md` (versi 2), yang menurut user sudah selesai dikerjakan. Dokumen ini hanya memuat perubahan akibat pindah hosting. Fase dan item S-01 sampai S-39 di versi 2 tetap berlaku kecuali disebut di sini.

## Instruksi untuk Claude Code

1. Jalankan `git status`, `git log`, dan baca kode saat ini. **Jangan percaya begitu saja bahwa versi 2 sudah selesai**: periksa test dan `SECURITY_CHECKLIST.md`, lalu laporkan item yang belum terpenuhi sebelum migrasi.
2. Kerjakan di branch baru. Jangan menghapus data atau file lama sebelum user menyetujui.
3. Kerjakan per fase dan berhenti di tiap akhir fase untuk diuji user.
4. Tambahkan item S-40 sampai S-55 ke `SECURITY_CHECKLIST.md`; fase selesai hanya jika item terkaitnya sudah diuji.
5. Hal bertanda **[VERIFIKASI]** belum dipastikan. Cek ke dokumentasi resmi versi yang dipakai, jangan menebak.

## Keputusan

| Hal | Keputusan |
|---|---|
| Hosting aplikasi | Vercel (paket Hobby, gratis) |
| Penyimpanan PDF sementara | Cloudflare R2, bucket privat |
| Database | Supabase Postgres (paket Free) |
| 9router | Dikelola user di luar proyek ini; backend hanya memakai `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` |
| Alasan | Tidak ada biaya tetap bulanan; penggunaan pemain tidak menentu |

## Fakta platform yang membentuk desain

| Fakta (dari dokumentasi, Desember 2026) | Dampak |
|---|---|
| Body request fungsi Vercel dibatasi 4,5 MB. Batas 20 MiB masih beta dan butuh fluid compute serta memori 4 GB yang hanya tersedia di Pro dan Enterprise | PDF 10 MB tidak bisa lewat fungsi di Hobby. Wajib unggah langsung ke R2 |
| Hobby: hanya untuk penggunaan personal non-komersial | Cocok untuk uji coba gratis 5-8 orang. Jangan dipakai bila nanti ada pembayaran |
| Cron Vercel di Hobby dibatasi (dokumentasi menyebut sekali sehari dan waktu tidak presisi) **[VERIFIKASI]** | Jangan bergantung pada cron untuk penghapusan tepat waktu |
| Supabase Free: proyek dijeda otomatis setelah 1 minggu tanpa aktivitas | Jika tidak ada yang bermain seminggu, game berhenti sampai proyek di-resume manual |
| Supabase Free: tidak ada backup otomatis, database maksimal 500 MB | Backup harus manual. Data kecil, jadi cukup |
| Fungsi serverless tidak berbagi memori dan tidak punya disk permanen | Rate limit, sesi, dan antrean tidak boleh disimpan di memori atau file lokal |
| Dari serverless, Supabase menyarankan connection string transaction pooler, pool 1 koneksi, prepared statement dimatikan, SSL wajib | Atur klien database sesuai itu |
| R2: URL unggah bertanda tangan bisa mengunci `Content-Type`; CORS diatur di bucket; ada aturan siklus hidup (hapus berdasarkan umur) | Dipakai untuk S-42 sampai S-44 |

## Arsitektur

```
Browser (web) / APK / Desktop
   |-- HTTPS --> Vercel: game statis + API + dashboard admin
   |                 |-- Postgres (transaction pooler) --> Supabase
   |                 |-- URL bertanda tangan / baca-hapus --> R2 (privat)
   |                 |-- HTTPS + API key --> 9router (urusan user) --> LLM
   '-- PUT PDF langsung --------------------------------> R2
```

## Fase M0: Audit dan persiapan

- [ ] Daftar semua bagian yang bergantung pada server yang selalu hidup: SQLite, folder `uploads/`, state di memori (sesi, rate limit, kill switch), `setInterval`, pemrosesan setelah response dikirim, `app.listen`.
- [ ] Catat waktu nyata pembuatan pertanyaan dan penilaian dengan provider yang dipakai. Angka ini menentukan `maxDuration` yang dibutuhkan.
- [ ] **[VERIFIKASI]** batas durasi fungsi pada akun Vercel user. Dokumentasi yang ditemukan saling berbeda.
- [ ] Buat dua proyek Supabase (produksi dan pengembangan; Free mengizinkan 2 aktif) dan satu bucket R2.
- [ ] Siapkan ekspor data SQLite lama jika ada data yang harus dibawa.

## Fase M1: Database ke Postgres

- [ ] Skema sebagai file migrasi SQL di repo. Kolom waktu memakai `timestamptz`.
- [ ] Klien: `postgres` dengan `max: 1`, `prepare: false`, `ssl: 'require'`, dibuat sekali di level modul, memakai connection string **transaction pooler**.
- [ ] Kuota atomik dalam satu pernyataan, contoh pola: `UPDATE tokens SET sessions_left = sessions_left - 1 WHERE id = $1 AND sessions_left > 0 AND revoked_at IS NULL AND expires_at > now() RETURNING ...`.
- [ ] Satu sesi aktif per token dijamin oleh unique partial index.
- [ ] S-45: aktifkan RLS di semua tabel tanpa policy, agar API otomatis Supabase tidak bisa membaca data. Server memakai koneksi database langsung. **[VERIFIKASI]** perilaku RLS dengan role yang dipakai server.
- [ ] S-46: buat role database khusus aplikasi dengan hak seminimal mungkin. **[VERIFIKASI]**
- [ ] Hapus kode SQLite setelah semua test lulus.

## Fase M2: Server tanpa state

- [ ] S-47: rate limit disimpan di Postgres (tabel jendela waktu, upsert atomik), bukan di memori.
- [ ] Sesi admin dan sesi pemain disimpan di database.
- [ ] Kill switch dan batas harian token AI disimpan di database. Panggilan LLM wajib memeriksa dan **mencadangkan** pemakaian secara atomik sebelum dikirim.
- [ ] Tidak ada pekerjaan yang diharapkan berjalan setelah response dikirim. **[VERIFIKASI]** `waitUntil` di Vercel bila dibutuhkan.
- [ ] Tidak menulis ke disk selain `/tmp`, dan tidak mengandalkan isinya.

## Fase M3: Unggah PDF lewat R2

Alur:
1. `POST /api/uploads/init`: periksa token, kuota, sesi aktif, rate limit. Buat catatan upload dan kunci objek acak. Kembalikan URL PUT bertanda tangan.
2. Browser mengunggah PDF langsung ke R2.
3. `POST /api/uploads/complete`: server memeriksa `HeadObject` (ukuran), mengunduh, memeriksa `%PDF`, jumlah halaman, dan teks, mengekstrak, menyimpan chunk, **lalu menghapus objek dari R2** (juga saat gagal).

Item:
- [ ] S-40: bucket privat, tanpa akses publik dan tanpa domain publik.
- [ ] S-41: token API R2 hanya untuk bucket ini dengan izin baca dan tulis objek. Disimpan hanya di environment Vercel.
- [ ] S-42: URL berlaku maksimal 5 menit, kunci acak, `Content-Type: application/pdf` ikut ditandatangani, hanya diterbitkan setelah token dan kuota diperiksa, satu upload aktif per sesi.
- [ ] S-43: CORS bucket hanya untuk domain produksi dan metode PUT.
- [ ] S-44: batas 10 MB **tidak** dipercayakan ke browser. Periksa ukuran sebelum mengunduh; objek melebihi batas langsung dihapus. **[VERIFIKASI]** apakah R2 bisa membatasi ukuran pada URL bertanda tangan. Pasang aturan siklus hidup hapus setelah 1 hari dan batalkan multipart yang tidak selesai.
- [ ] Alur APK dan desktop tetap memakai halaman unggah di browser dengan tiket sekali pakai (S-13); halaman itulah yang melakukan PUT ke R2.

## Fase M4: Tugas yang lama

- [ ] Pembuatan pertanyaan dipisah dari unggah: `POST /api/sessions/:id/generate` lalu game polling `GET /api/sessions/:id`.
- [ ] S-48: transisi status dijaga di database (`UPDATE ... WHERE state IN ('extracted','failed') RETURNING`), sehingga klik ganda, retry, atau request paralel tidak memanggil LLM dua kali.
- [ ] Timeout panggilan LLM lebih kecil dari `maxDuration`. Jika habis, status `failed`, kuota tidak terpakai, maksimal 2 percobaan ulang.
- [ ] Status `generating` yang melewati batas waktu otomatis dianggap `failed` saat dibaca.
- [ ] Penilaian jawaban memakai satu request sinkron dengan kunci idempoten per pertanyaan dan timeout di bawah `maxDuration`. Respons gagal bisa dicoba ulang tanpa mengurangi bar pemain.
- [ ] Di game, ubah `timeout` `renpy.fetch` sesuai durasi tugas (bawaan hanya 5 detik).

## Fase M5: Deploy, pembersihan, dan konfigurasi

- [ ] `vercel.json`: fungsi API, `maxDuration`, header keamanan, dan routing game statis dan API pada satu domain (same-origin).
- [ ] S-50: variabel environment dipisah untuk Production dan Preview. Preview memakai proyek Supabase pengembangan dan rahasia berbeda. **[VERIFIKASI]** cara melindungi URL Preview (Deployment Protection).
- [ ] S-49: endpoint cron hanya menerima `Authorization: Bearer <CRON_SECRET>`.
- [ ] Penghapusan data retensi (teks dan jawaban 24 jam): lakukan **secara lazy** pada setiap request yang menyentuh sesi, ditambah cron harian sebagai pembersih, ditambah aturan siklus hidup R2. Dengan cron harian, data bisa bertahan lebih dari 24 jam, jadi tampilkan masa simpan yang sesuai di pemberitahuan privasi atau perketat dengan penghapusan lazy.
- [ ] Anti-jeda Supabase: cron harian melakukan satu query ringan. **[VERIFIKASI]** apakah itu dihitung sebagai aktivitas yang cukup; jika tidak, siapkan halaman "sedang dijeda" dan cara resume cepat.
- [ ] S-53: backup manual berkala (`pg_dump`, dienkripsi, disimpan di luar Supabase) dan uji pemulihan, karena paket Free tidak punya backup otomatis.

## Fase M6: Keamanan tambahan

- [ ] S-45 (lanjutan): kunci `anon` dan `service_role` Supabase tidak ada di repo, game, APK, atau browser. Game tidak memakai klien Supabase. **[VERIFIKASI]** opsi menonaktifkan Data API bila tidak dipakai.
- [ ] S-51: peringatan pemakaian di Vercel, Supabase, R2, dan provider LLM; 2FA di semua akun; batas pengeluaran bila tersedia **[VERIFIKASI]**.
- [ ] S-52: alamat 9router memakai HTTPS dan API key. Jangan mengandalkan daftar IP yang diizinkan, karena IP keluar fungsi serverless tidak tetap **[VERIFIKASI]**. Dashboard 9router tidak boleh terbuka ke publik.
- [ ] S-54: pemberitahuan privasi menyebut Vercel, Supabase, dan Cloudflare sebagai pihak yang memproses data, serta masa simpan PDF di R2.
- [ ] S-55: log fungsi Vercel tidak memuat token, header Authorization, URL bertanda tangan, API key, atau isi dokumen.

## Fase M7: Uji dan rilis kecil

- [ ] Uji otomatis: dua request paralel pada token dengan sisa 1 sesi hanya satu yang lolos; generate ganda hanya memanggil LLM sekali; unggah melebihi 10 MB ditolak dan dihapus; URL unggah kedaluwarsa gagal; tipe konten selain PDF gagal; cron tanpa rahasia ditolak; sesi orang lain tidak bisa diakses; endpoint admin tanpa login ditolak.
- [ ] Uji semua platform: web, APK, dan desktop dengan koneksi lambat dan putus.
- [ ] Simulasikan proyek Supabase dijeda dan R2 tidak bisa dijangkau; pastikan pesan ke pemain jelas dan kuota tidak berkurang.
- [ ] Pantau pemakaian selama uji coba 1-2 pemain sebelum dibagikan ke semua.

## Risiko yang diterima

- Batas paket gratis Vercel, Supabase, dan R2 dapat berubah. Pantau.
- Proyek Supabase Free bisa dijeda saat sepi.
- Tanpa backup otomatis, kehilangan data antar backup manual mungkin terjadi.
- Hobby Vercel tidak boleh dipakai untuk penggunaan komersial.
- Checklist ini mengurangi risiko, tetapi tidak menjamin tidak ada celah.
