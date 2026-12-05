# Panduan admin

## Membuat akun

```bash
npm run create-admin -- nama
```

Password minimal 12 karakter. Secret TOTP tampil sekali; tambahkan ke aplikasi authenticator. Menjalankan ulang untuk nama yang sama mereset password dan 2FA. Tidak ada akun bawaan.

## Dashboard `/admin`

- **Buat token:** isi nama (dan Instagram). Token tampil sekali; kirim lewat DM. 3 sidang, berlaku 7 hari.
- **Cabut:** berlaku seketika untuk semua perangkat. **Cabut semua** untuk keadaan darurat.
- **Hapus data:** menghapus dokumen, soal, dan jawaban milik token (permintaan penghapusan). Nama dan log tetap ada sampai retensi; hapus manual di database bila diminta.
- **Kill switch** dan **batas panggilan AI harian** (bawaan 300, direset 00:00 UTC). Peringatan muncul di 80%.
- Tabel error dan aktivitas menampilkan 50 entri terakhir.

Sesi admin berakhir setelah 2 jam. 10 percobaan login per 15 menit per IP.
