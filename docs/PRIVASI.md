# Data pribadi

Pemberitahuan ditampilkan di halaman upload (`backend/public/index.html`), dan server menolak upload tanpa persetujuan.

| Data | Tujuan | Disimpan |
|---|---|---|
| File PDF | ekstraksi teks | diunggah sementara ke R2 (privat), dihapus segera setelah diekstrak, termasuk saat error; bila gagal terhapus, aturan siklus hidup bucket menghapusnya dalam 1 hari |
| Teks dokumen, soal, jawaban | sidang | maksimal 24 jam: dihapus saat pemain kembali, oleh pembersih lazy (paling sering tiap 15 menit bila ada lalu lintas), dan cron harian; tanpa lalu lintas bisa sampai cron berikutnya |
| Nama, akun Instagram | pemberian akses | selama layanan |
| Waktu login, pemakaian AI, error | operasional | 30 hari |

Pihak yang memproses data (S-54): **Vercel** (menjalankan aplikasi dan menyimpan log fungsi), **Supabase** (basis data), **Cloudflare R2** (PDF sementara), dan penyedia AI lewat 9router. Cadangan manual (`pg_dump`) tidak memuat isi dokumen, jawaban, atau kredensial hidup, tetapi memuat nama, Instagram, dan riwayat aktivitas; simpan terenkripsi.

Teks dokumen dan jawaban **dikirim ke penyedia AI** lewat 9router. Periksa kebijakan retensi dan pelatihan data provider yang dipakai.

## Kewajiban UU PDP (UU 27/2022): perlu diperiksa pemilik layanan

Ini daftar periksa, bukan nasihat hukum.

- [ ] Dasar pemrosesan (persetujuan eksplisit) dan cara menarik persetujuan
- [ ] Identitas pengendali data dan kontak ditulis di pemberitahuan
- [ ] Hak akses, perbaikan, penghapusan
- [ ] Transfer data ke luar Indonesia (Vercel, Supabase, Cloudflare, provider AI): periksa wilayah proyek Supabase dan bucket R2
- [ ] Pemberitahuan kegagalan pelindungan data
- [ ] Dokumen skripsi bisa memuat data pribadi pihak ketiga (responden penelitian)
