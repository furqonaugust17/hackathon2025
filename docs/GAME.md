# Game (Ren'Py)

| Berkas | Isi |
|---|---|
| `script.rpy` | Cerita pembuka, aturan sidang, penutup |
| `sidang.rpy` | Komunikasi server, layar token/tunggu/jawab/keluar, loop soal |
| `options.rpy` | Konfigurasi, bar respect dan confidence, `config.developer = False` |

- Semua request lewat `renpy.fetch`; tanpa `requests` atau thread.
- Teks dari AI, PDF, pemain, dan server selalu lewat `esc()` sebelum ditampilkan.
- Kredensial APK/desktop disimpan di `renpy.session` (tidak masuk save). Setelah aplikasi ditutup, pemain memasukkan token lagi dan sidang dilanjutkan.
- Web: pemain masuk dan upload di `/`, lalu game memakai cookie same-origin.
- Rollback, autosave, dan quicksave dimatikan.
- Pose karakter harus sama antara `backend/src/quiz.js` (`POSES`) dan `game/images/`.

## Uji otomatis

```bash
RENPY_SDK=/path/renpy-8.4.1-sdk bash renpy/uji/uji.sh
```

Linux dengan Node dan Xephyr (membuka satu jendela). Menjalankan lint, lalu memainkan salinan game terhadap server lokal dengan AI palsu.

Hasil 5 Desember 2026 (Ren'Py 8.4.1, Linux): lint bersih, 4 skenario lulus.

| Skenario | Yang diperiksa |
|---|---|
| `penuh` | token salah lalu benar, tiket upload, satu sidang: jawab, 2 coba ulang, lewati, AI gagal lalu "Kirim lagi", waktu habis, hasil akhir |
| `putus` + `lanjut` | aplikasi ditutup di soal 3, dibuka lagi, sidang dilanjutkan; keluar akun |
| `mati` | server tidak terjangkau |

Teks `[config] {b}x{/b} 【a|b】 %s` dari AI dan pemain tampil tanpa diproses (font bawaan menampilkan `【】` sebagai kotak).

Pemain otomatis memanggil aksi layar langsung: **ketikan keyboard dan klik asli tidak diuji**, dan peramban digantikan skrip.

## Belum diuji (manual)

1. Mengetik dan mengklik sendiri di desktop; tombol "Keluar" saat layar jawab terbuka.
2. **Web:** pasang dukungan Web di launcher, build ke `backend/public/game`, login di `/`, mulai sidang. Pastikan `renpy.fetch` mengirim cookie same-origin. Jika game selalu kembali ke halaman utama, mekanisme kredensial web harus diganti.
3. CSP: konsol browser tidak boleh memuat pelanggaran saat game web berjalan.
4. Android di perangkat asli.
