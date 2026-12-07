# Panduan admin

## Membuat akun

```bash
npm run create-admin -- nama
```

Password minimal 12 karakter. Secret TOTP tampil sekali; tambahkan ke aplikasi authenticator. Menjalankan ulang untuk nama yang sama mereset password dan 2FA. Tidak ada akun bawaan.

## Dashboard `/admin`

Tampilan mengikuti `docs/design/admin-panel.dc.html`; aturan UX dan aksesibilitas memakai panduan skill `ui-ux-pro-max` (hanya dibaca, tidak dipasang). Tindakan berisiko membuka kotak konfirmasi dengan tombol **Batal**. Semua berfungsi tanpa JavaScript; `admin-ui.js` hanya menambah tombol **Salin token** dan mencegah kirim ganda. Waktu ditampilkan dalam WIB. Di layar HP tabel berubah menjadi kartu.

| Halaman | Isi |
|---|---|
| Ringkasan | token aktif (dari 8), sesi terpakai, token AI hari ini, error 24 jam, grafik 7 hari, "Perlu perhatian", batas harian |
| Token pemain | buat token (nama wajib, Instagram opsional; tampil sekali), **Cabut**, **Hapus pemain**, **Cabut semua token** |
| Aktivitas | masuk, soal dibuat, jawaban, sidang selesai, PDF ditolak; progres dan token AI per kegiatan |
| Log dan error | filter Semua / Error / Peringatan |

- Di semua halaman: status AI dan tombol **Matikan AI** (kill switch).
- Maksimal 8 pemain aktif (belum dicabut, belum kedaluwarsa, masih punya kuota).
- Batas harian dalam **token AI** (bawaan 200.000, reset 00.00 WIB), dengan pengaman 300 panggilan bila penyedia tidak melaporkan token. Peringatan muncul di 80%. Beberapa permintaan bersamaan bisa sedikit melampaui batas.
- **Cabut** mematikan token tetapi pemain tetap tercatat. **Hapus pemain** menghapus permanen token, nama, Instagram, sidang, dokumen, jawaban, dan riwayatnya. Angka pemakaian AI dan catatan aksi admin tersisa tanpa kaitan ke pemain. Salinan nama masih ada di backup sampai tergantikan (maksimal 7 berkas).
- 100 entri terakhir ditampilkan. Huruf dilayani dari server sendiri.

Sesi admin berakhir setelah 2 jam. 10 percobaan login per 15 menit per IP; 5 kode 2FA salah dengan password benar mengunci akun 15 menit.
