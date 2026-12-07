# Laporan pengerjaan (5 Desember 2026)

## Status fase

Sesuai aturan rencana, fase baru "selesai" bila item S-nya sudah diuji.

| Fase | Kode | Selesai? | Yang kurang |
|---|---|---|---|
| 0 Repo | ya | belum | S-02 riwayat, S-03 gitleaks dan ganti key |
| 1 LLM | ya | belum | S-05, uji dengan provider asli |
| 2 Token/sesi | ya | hampir | S-08 di hosting asli |
| 3 Upload | ya | hampir | S-16 PDF jahat |
| 4 Soal/nilai | ya | belum | S-19 dengan model asli |
| 5 Game | ya | desktop (uji otomatis) | uji manual, web, Android |
| 6 Dashboard | ya | ya (uji otomatis) | coba manual di browser |
| 7 Deployment | disiapkan | belum | S-30 CSP game, S-32, S-34, S-36 |
| 8 APK/desktop | panduan | belum | seluruhnya |
| 9 Pemeriksaan akhir | uji otomatis + dokumen insiden | belum | security review, peninjau kedua, uji 1-2 pemain |

## Bug yang ditemukan saat uji Ren'Py (sudah diperbaiki)

- `config.backend_url` ditolak Ren'Py (game crash saat dibuka) → diganti `server_url`.
- Format `%` lama membuat teks AI berisi `%s` menampilkan objek internal → `config.old_substitutions = False`.

## Perbedaan rencana dan kode lokal

- Perubahan lokal di `demo` ternyata hanya akhir baris (CRLF/LF); dicadangkan di `backup/demo-lokal`.
- Basis kerja `origin/hackathonfinal`.
- `script.rpy` memutar `sfx/start.mp3` yang tidak ada di branch itu; barisnya dihapus.
- `backend/main.py` dan `game/backend.rpy` (helper `requests`) dihapus; `backend.rpyc` lokal ikut dihapus.
- Panggilan dialog terpisah digabung ke panggilan penilaian.

## Tafsiran yang perlu dikonfirmasi

- "Maks 2 coba ulang" = per soal, jika belum benar (total 3 percobaan), skor terbaik dipakai.
- Kegagalan AI saat menilai tidak mengurangi percobaan dan mereset timer.
- Gagal membuat soal: maksimal 5 per token per 24 jam.
- Batas harian bawaan 200.000 token AI (pengaman 300 panggilan).
- Dashboard mengikuti desain; "Hapus pemain", "Cabut semua", pengaturan batas, dan login 2FA dipertahankan walau tidak ada di desain.
- Tambahan di luar daftar tabel: `credentials`, `tickets`, `admin_sessions`, `settings`.
- Tambahan fitur: tombol "Batalkan sidang" dan "Hapus pemain" (dashboard).

## Urutan pekerjaan berikutnya

1. Cabut dan ganti key lama (S-03).
2. Uji manual desktop dan prototipe web (`GAME.md`). Lint dan uji otomatis sudah lulus.
3. Jalankan 9router + model asli; satu sidang penuh; uji injeksi (S-19).
4. Putuskan hosting dan pembersihan riwayat git (S-02).
5. Deploy, uji pemulihan backup, APK/desktop, `/security-review`, peninjau kedua.

## Migrasi Vercel + Supabase + R2 (7 Desember 2026)

Dikerjakan di `feat/migrasi-vercel`: lihat `MIGRASI_VERCEL.md` (status per fase, penyimpangan, yang belum diverifikasi) dan bagian migrasi di `SECURITY_CHECKLIST.md`. Hasil: 35 uji lulus di Postgres lokal; belum ada yang diuji di Vercel, Supabase, atau R2 asli.
