# Security checklist

Status: ✅ diuji · 🟡 sebagian · ⬜ belum (butuh tindakan pemilik).
"Uji" merujuk ke `backend/test/api.test.js` (`npm test`, 21 lulus, 5 Desember 2026, LLM palsu).
Checklist ini mengurangi risiko, tidak menjamin tidak ada celah.

| ID | Status | Bukti / sisa pekerjaan |
|---|---|---|
| S-01 | ✅ | `.gitignore` root |
| S-02 | 🟡 | PDF dan artefak dikeluarkan dari indeks di `feat/rilis-web`. **Masih ada di riwayat dan branch lain.** Pembersihan butuh force push: menunggu keputusan |
| S-03 | ⬜ | `gitleaks` tidak dijalankan (unduhannya ditolak pengaman izin). Pengganti: regex pada `git log --all -p` (pola Google, Hugging Face, `sk-`, GitHub, AWS, private key, assignment mencurigakan) tidak menemukan apa pun; `.env` tidak pernah ter-commit. **Tetap cabut dan ganti semua key Gemini/Hugging Face, termasuk milik anggota tim** |
| S-04 | 🟡 | Key hanya dari environment server; image Docker diperiksa tanpa `.env`; client web tidak memuat key. Periksa ulang build web/APK |
| S-05 | ⬜ | Disiapkan di `docker-compose.yml` dan `DEPLOYMENT.md`; 9router belum dijalankan |
| S-06 | ✅ | 192 bit, hash SHA-256, uji admin: token tampil sekali |
| S-07 | ✅ | Uji pencabutan seketika dan logout; kredensial 24 jam |
| S-08 | 🟡 | Uji blokir setelah 5 gagal. `TRUST_PROXY` harus dicek di hosting asli |
| S-09 | ✅ | Uji upload paralel, kuota 3, satu sesi aktif |
| S-10 | ✅ | Uji `GEN_LIMIT` setelah 5 kegagalan/24 jam |
| S-11 | ✅ | Uji akses soal milik token lain |
| S-12 | ✅ | Uji pengiriman ganda paralel dan berulang: satu panggilan |
| S-13 | ✅ | Uji tiket sekali pakai dan kedaluwarsa; fragment URL |
| S-14 | ✅ | Auth sebelum body diterima; batas 10 MB saat streaming |
| S-15 | ✅ | Uji bukan PDF, rusak, tanpa teks, 101 halaman. Batas panjang teks belum punya uji khusus |
| S-16 | 🟡 | Proses terpisah, tanpa environment, timeout 30 dtk, heap 256 MB. Timeout dan memori belum diuji dengan PDF jahat; memori non-heap tidak dibatasi |
| S-17 | ✅ | Nama acak, uji folder upload kosong setelah sukses/gagal |
| S-18 | ✅ | Data dipagari tag acak; LLM tanpa tool |
| S-19 | 🟡 | Uji struktural saja. **Injeksi dengan model asli (dari jawaban dan dari PDF) belum diuji.** Risiko sisa: model tetap bisa dibujuk memberi skor tinggi atau membuat soal menyimpang; pemain yang menyuntik PDF-nya sendiri hanya memengaruhi sidangnya sendiri |
| S-20 | ✅ | Uji skor di luar rentang ditolak, pose liar diganti, teks dipotong |
| S-21 | ✅ | Diuji di Ren'Py 8.4.1 desktop (`renpy/uji/uji.sh`): `[ { 【 %` tampil apa adanya; `config.old_substitutions = False` |
| S-22 | 🟡 | `config.developer`/`console` False, soal contoh dihapus. Build rilis belum ada |
| S-23 | 🟡 | `renpy.session` / cookie HttpOnly, tombol keluar. Token tidak ditemukan di folder save dan log uji; kredensial sesi di save dan versi web belum diperiksa |
| S-24 | ✅ | argon2id, TOTP (vektor RFC), kode sekali pakai, tanpa akun bawaan |
| S-25 | ✅ | Uji flag cookie, CSRF, kedaluwarsa; rate limit login ada di kode (tanpa uji khusus) |
| S-26 | ✅ | Uji XSS pada nama; semua data dashboard di-escape |
| S-27 | ✅ | Uji semua endpoint admin tanpa login; aksi dicatat |
| S-28 | ✅ | Log hanya jenis error dan status; pemain menerima pesan umum |
| S-29 | ✅ | Uji kill switch dan batas harian (token AI, pengaman 300 panggilan); peringatan 80% |
| S-30 | 🟡 | Uji redirect HTTPS, HSTS, CSP. **CSP `/game` belum diuji dengan game web** |
| S-31 | ✅ | Tidak ada header CORS (diuji) |
| S-32 | ⬜ | Variabel platform dan 2FA akun: tindakan pemilik |
| S-33 | ✅ | Image dibangun, proses uid 1000, `npm ci`, `npm audit` 0 temuan |
| S-34 | 🟡 | Backup harian, dibuka di uji. Volume dan uji pemulihan di server asli belum |
| S-35 | ✅ | Uji penghapusan 24 jam; backup tanpa isi dokumen |
| S-36 | 🟡 | Pemberitahuan dan persetujuan ada. Kewajiban UU PDP belum diperiksa (`PRIVASI.md`) |
| S-37 | ⬜ | Keystore belum dibuat |
| S-38 | ⬜ | APK belum dibangun |
| S-39 | ⬜ | Belum ada rilis |

## Audit dashboard admin (5 Desember 2026)

Dilakukan sendiri oleh pembuat kode, **bukan** peninjauan independen atau uji penetrasi.

| Serangan | Perlindungan | Diuji |
|---|---|---|
| Tebak password / token admin | argon2id, 10 percobaan per 15 menit per IP, maksimal 4 pemeriksaan bersamaan | sebagian |
| Password bocor, tebak kode 2FA dari banyak IP | akun terkunci 15 menit setelah 5 kode salah | ya |
| Putar ulang kode 2FA | sekali pakai | ya |
| CSRF | token per sesi, `SameSite=Strict`, `Sec-Fetch-Site` | ya |
| XSS | semua data di-escape; CSP `default-src 'none'` tanpa inline dan tanpa origin luar | ya |
| Clickjacking | `frame-ancestors 'none'`, `X-Frame-Options: DENY` | ya |
| SQL injection | query berparameter | ya (login, filter) |
| Pesan lewat tautan palsu | hanya kode pesan terdaftar | ya |
| Token ganda karena muat ulang / klik dua kali | kode formulir sekali pakai | ya |
| Body raksasa | batas 4 KB | ya |

### Risiko tersisa

- Dashboard satu origin dengan game web, yang butuh CSP longgar di `/game`. Celah XSS di build game bisa memakai sesi admin di browser yang sama. Pakai browser/profil terpisah untuk admin atau keluar setelah selesai; pemisahan subdomain adalah perbaikan sebenarnya.
- Secret 2FA tersimpan terbaca di database dan backup.
- Rate limit dan kunci akun disimpan di memori: hilang saat restart.
- Rate limit per IP bergantung pada `TRUST_PROXY` yang benar.
- Tidak ada perlindungan DDoS di aplikasi; andalkan hosting.
- Siapa pun yang menguasai server atau akun hosting menguasai semuanya (S-32: 2FA).
