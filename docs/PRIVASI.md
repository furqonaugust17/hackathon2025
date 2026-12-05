# Data pribadi

Pemberitahuan ditampilkan di halaman upload (`backend/public/index.html`), dan server menolak upload tanpa persetujuan.

| Data | Tujuan | Disimpan |
|---|---|---|
| File PDF | ekstraksi teks | dihapus segera, termasuk saat error |
| Teks dokumen, soal, jawaban | sidang | maksimal 24 jam (job tiap 15 menit) |
| Nama, akun Instagram | pemberian akses | selama layanan |
| Waktu login, pemakaian AI, error | operasional | 30 hari |

Teks dokumen dan jawaban **dikirim ke penyedia AI** lewat 9router. Periksa kebijakan retensi dan pelatihan data provider yang dipakai.

## Kewajiban UU PDP (UU 27/2022): perlu diperiksa pemilik layanan

Ini daftar periksa, bukan nasihat hukum.

- [ ] Dasar pemrosesan (persetujuan eksplisit) dan cara menarik persetujuan
- [ ] Identitas pengendali data dan kontak ditulis di pemberitahuan
- [ ] Hak akses, perbaikan, penghapusan
- [ ] Transfer data ke luar Indonesia (hosting dan provider AI)
- [ ] Pemberitahuan kegagalan pelindungan data
- [ ] Dokumen skripsi bisa memuat data pribadi pihak ketiga (responden penelitian)
