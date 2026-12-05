# Rencana Update: Simulasi Sidang Skripsi (Web, APK, Desktop)

Versi 2. Menggantikan rencana sebelumnya.

## Instruksi untuk Claude Code

1. Jalankan `git status`, `git diff`, `git branch -a`. Ada perubahan lokal yang belum di-commit dan **belum dibaca saat rencana ini dibuat**. Jangan reset, checkout, stash drop, atau menimpanya.
2. Minta izin user untuk meng-commit kondisi lokal ke branch cadangan, lalu kerjakan di branch baru.
3. Jika rencana berbeda dari kode lokal, laporkan sebelum mengubah.
4. Kerjakan per fase. Berhenti di akhir tiap fase untuk diuji user.
5. Fase dianggap selesai hanya jika item keamanannya (S-xx) sudah diuji, dengan hasil uji ditulis di `SECURITY_CHECKLIST.md`.
6. Verifikasi API Ren'Py, Railway, dan 9router terhadap dokumentasi versi yang dipakai.

## Keputusan

| Hal | Keputusan |
|---|---|
| Platform | Web (rilis pertama), lalu APK Android dan desktop |
| Hosting | Railway (**asumsi**, belum dikonfirmasi user; alternatif VPS) |
| Pemain | 5-8 orang, gratis, minta akses lewat DM |
| Token | 1 orang 1 token, 3 sesi, berlaku 7 hari, 1 sesi aktif, bebas ganti perangkat |
| Dokumen | Skripsi, proposal, atau laporan penelitian; PDF berteks; maks 10 MB dan 100 halaman |
| Jawaban | Ketikan bebas, maks 400 karakter, maks 2 coba ulang |
| Penilaian | >= 75 benar, 40-74 sebagian, < 40 salah; lulus jika rata-rata >= 70 |
| Retensi | PDF dihapus setelah ekstraksi; teks dan jawaban dihapus setelah 24 jam |

## Kondisi kode di GitHub (5 Desember 2026)

- Basis yang disarankan: branch `hackathonfinal`. `main` masih memakai Hugging Face.
- `/generate-quiz` mengembalikan 5 soal hardcoded; pemanggilan AI dikomentari.
- Ekstraksi hanya mengambil bab tertentu lalu memotong 8000 karakter.
- `renpy.hide(store.current_dialogue['mahasiswa'][0])` crash jika dialog gagal diambil.
- `backend/uploads/` ikut ter-commit. Tidak ada autentikasi sama sekali.

## Arsitektur

```
Browser / APK / Desktop --HTTPS--> Node.js (publik)
                                     |- game web (statis), halaman token dan upload
                                     |- API pemain, dashboard admin, SQLite (volume)
                                     |--jaringan privat--> 9router --> provider LLM
```

Prinsip: **client tidak dipercaya**. APK, desktop, dan web bisa dibongkar. Token, kuota, skor, dan kunci jawaban diputuskan server.

## Alur

**Web:** buka domain, masukkan token, upload PDF di halaman yang sama, tunggu, "Mulai sidang", game dimuat.

**APK/desktop:** masukkan token di game, game membuka browser ke halaman upload dengan tiket sekali pakai, game polling sampai siap.

## Aturan teknis Ren'Py (berlaku di tiga platform)

- Semua request lewat `renpy.fetch`. Jangan pakai `requests`, threading, atau `renpy.invoke_in_thread` (web tidak mendukung thread).
- `renpy.fetch` default `timeout=5`. Set eksplisit (mis. 90) untuk penilaian.
- Token dikirim lewat `headers`, bukan query string.
- Dokumentasi tidak menjelaskan cara membaca status HTTP. Untuk kegagalan bisnis (kuota habis, token dicabut), balas 200 dengan `{ok:false, code}`, atau buktikan dulu perilaku `FetchError`.
- Panggil di luar Action agar layar tidak terblokir; tampilkan layar loading.
- `config.backend_url` mengarah ke domain HTTPS pada build rilis.
- Prototipe lebih dulu: cara game web menerima kredensial sesi dari halaman upload (cookie same-origin atau alternatif).

## Fase 0: Rapikan dan amankan repo

- [ ] Amankan perubahan lokal.
- [ ] S-01 `.gitignore`: `.env`, `uploads/`, `*.db`, `*.keystore`, `output_node.txt`, `pertanyaan.json`.
- [ ] S-02 Hapus PDF dari repo; tanyakan user soal pembersihan riwayat (force push).
- [ ] S-03 Scan riwayat semua branch dengan `gitleaks`. Cabut dan ganti semua key lama (Gemini, Hugging Face), termasuk milik anggota tim.

## Fase 1: LLM lewat provider yang bisa ditukar

- [ ] SDK `openai`; `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` dari environment. Tanpa LangChain.
- [ ] Validasi output dengan `zod`, coba ulang 1 kali, `stream:false`, timeout.
- [ ] S-04 API key hanya di server. Pastikan tidak ada di build mana pun.
- [ ] S-05 9router tanpa domain publik; hanya jaringan privat. Ganti password bawaan, aktifkan `REQUIRE_API_KEY`, matikan `ENABLE_REQUEST_LOGS` (menulis isi request ke disk). Kunci versi image.

## Fase 2: Token, sesi, kuota

Tabel: `tokens`, `sessions`, `documents`, `questions`, `answers`, `events`, `admins`.

- [ ] S-06 Token acak minimal 128 bit (`crypto.randomBytes`), ditampilkan sekali, disimpan sebagai hash SHA-256.
- [ ] S-07 Token ditukar menjadi kredensial sesi berumur pendek (24 jam). Bisa dicabut seketika.
- [ ] S-08 Rate limit per IP dan per token; blokir sementara setelah percobaan gagal berulang. Atur `trust proxy` dengan benar.
- [ ] S-09 Kuota dikurangi atomik dalam transaksi, hanya saat pertanyaan berhasil dibuat. Request paralel tidak boleh menembus batas 3 sesi atau 1 sesi aktif.
- [ ] S-10 Batasi percobaan pembuatan pertanyaan yang gagal, agar kegagalan tidak bisa dipakai menghabiskan token AI.
- [ ] S-11 Setiap request memeriksa kepemilikan sesi (tidak bisa mengakses sesi orang lain).
- [ ] S-12 Skor dan progres disimpan server. Client hanya mengirim `questionId` dan jawaban. Pengiriman ganda tidak memanggil LLM dua kali.
- [ ] S-13 Tiket upload APK/desktop: acak, sekali pakai, berlaku 10 menit, diletakkan di fragment URL.

## Fase 3: Upload dan dokumen

- [ ] Ekstrak seluruh teks, chunk sekitar 1500 karakter dengan overlap 200.
- [ ] S-14 Hanya pengguna bersesi sah yang bisa upload. Batas ukuran ditegakkan saat streaming.
- [ ] S-15 Cek magic bytes `%PDF`; batas halaman dan panjang teks.
- [ ] S-16 Parsing di proses terpisah dengan batas waktu dan memori.
- [ ] S-17 Abaikan nama file asli; file tidak pernah disajikan kembali; dihapus setelah ekstraksi, termasuk saat error.

## Fase 4: Pertanyaan dan penilaian

- [ ] 5 pertanyaan dari seluruh dokumen, dengan `referenceAnswer`, `keyPoints`, `chunkIds`, `evidence` yang diverifikasi ada di chunk.
- [ ] Penilaian terhadap dokumen; parafrase diterima; jawaban yang tidak menjawab pertanyaan salah.
- [ ] LLM gagal: tawarkan coba lagi, bar tidak berkurang.
- [ ] S-18 Isi PDF dan jawaban diperlakukan sebagai data, bukan instruksi. LLM tidak diberi tool atau akses apa pun.
- [ ] S-19 Uji injeksi dari jawaban dan dari dalam PDF. Mitigasi tidak sempurna; catat sisa risikonya.
- [ ] S-20 Output LLM divalidasi: panjang, skor 0-100, nama pose dari daftar.

## Fase 5: Game

- [ ] Layar token, input jawaban (di atas layar pada HP), loading, coba ulang, pesan kuota habis.
- [ ] Timer 120 detik. Lanjutkan sesi setelah refresh atau aplikasi ditutup.
- [ ] S-21 Escape semua teks dari AI, PDF, atau pemain sebelum ditampilkan (`[` menjadi `[[`, `{` menjadi `{{`), agar tidak diproses sebagai interpolasi atau tag Ren'Py.
- [ ] S-22 Build rilis: `config.developer = False`, konsol mati, tidak ada rahasia atau soal contoh.
- [ ] S-23 Kredensial sesi tidak masuk file save atau log; sediakan tombol keluar.

## Fase 6: Dashboard admin

Fitur: buat/cabut token, nama atau akun Instagram, sisa sesi, aktivitas, log, error, pemakaian token AI, kill switch, batas harian.

- [ ] S-24 Login terpisah: password di-hash (argon2id), 2FA TOTP, tanpa akun bawaan.
- [ ] S-25 Cookie `HttpOnly`, `Secure`, `SameSite=Strict`; proteksi CSRF; rate limit login; sesi kedaluwarsa.
- [ ] S-26 Semua data di dashboard di-escape (cegah XSS dari nama file, jawaban, pesan error).
- [ ] S-27 Setiap endpoint admin memeriksa otorisasi di server. Aksi admin dicatat.
- [ ] S-28 Log tidak memuat token, header Authorization, API key, atau isi dokumen. Detail error tidak dikirim ke pemain.
- [ ] S-29 Kill switch dan batas harian diperiksa sebelum setiap panggilan LLM; beri peringatan saat mendekati batas.

## Fase 7: Deployment

- [ ] S-30 HTTPS saja, HSTS, header keamanan (`helmet`). Uji CSP terhadap game web (WebAssembly).
- [ ] S-31 CORS tidak dibuka (same-origin untuk web).
- [ ] S-32 Rahasia di variabel environment platform. Akun Railway, GitHub, domain, dan provider memakai 2FA.
- [ ] S-33 Container non-root; `npm ci`, lockfile, `npm audit`.
- [ ] S-34 Volume permanen untuk SQLite; backup terjadwal dan **uji pemulihan**.
- [ ] S-35 Job penghapusan data setelah 24 jam, termasuk kebijakan untuk backup.
- [ ] S-36 Pemberitahuan privasi sebelum upload: data apa disimpan, dikirim ke penyedia AI, dicatat admin, dan cara minta hapus. Minta persetujuan. Cek kewajiban UU PDP (UU 27/2022).

## Fase 8: APK dan desktop

- [ ] S-37 Keystore Android dibuat sendiri, di-backup di dua tempat, tidak di-commit.
- [ ] S-38 Hanya HTTPS; verifikasi sertifikat tidak dimatikan. Izin Android seminimal mungkin (INTERNET).
- [ ] S-39 Bagikan dari satu sumber resmi dengan checksum SHA-256.
- [ ] Uji `renpy.fetch`, keyboard, dan pindah ke browser lalu kembali di perangkat asli.

## Fase 9: Pemeriksaan akhir

- [ ] Uji otomatis: token salah, dicabut, kedaluwarsa, kuota habis, request paralel, akses sesi orang lain, endpoint admin tanpa login, upload bukan PDF atau terlalu besar.
- [ ] Jalankan security review di Claude Code, lalu minta satu orang lain meninjau.
- [ ] Siapkan langkah insiden: matikan AI, cabut semua token, ganti key, periksa log.
- [ ] Uji coba 1-2 pemain sebelum membagikan ke semua.

Checklist ini mengurangi risiko, tetapi tidak menjamin tidak ada celah. Tinjau ulang setiap ada fitur baru.
