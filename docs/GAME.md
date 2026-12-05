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

## BELUM DIUJI di Ren'Py

SDK tidak tersedia saat pengerjaan. Yang sudah dicek hanya sintaks blok Python dan fungsi `esc()`. Uji ini dulu:

1. Launcher → **Check Script (Lint)**.
2. **Prototipe web:** build web, taruh di `backend/public/game`, login di `/`, mulai sidang. Pastikan `renpy.fetch` mengirim cookie same-origin. Jika game selalu kembali ke halaman utama, cookie tidak terkirim dan mekanisme kredensial web harus diganti.
3. Satu sidang penuh: jawab, coba ulang, lewati, waktu habis.
4. Refresh di tengah sidang → lanjut dari soal yang sama.
5. Ketik `[config] {b}x{/b} 【a|b】` sebagai jawaban → tampil apa adanya.
6. Putuskan jaringan saat mengirim → muncul "Kirim lagi".
7. Tombol "Keluar akun", termasuk saat layar jawab terbuka.
8. CSP: konsol browser tidak boleh memuat pelanggaran saat game berjalan.
