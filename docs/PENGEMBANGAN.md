# Pengembangan

Butuh Node.js >= 24.7 (`crypto.argon2`), Docker (hanya untuk Postgres uji), Ren'Py 8.4.1 untuk game.

```bash
cd backend
npm ci
bash scripts/test-db.sh start        # Postgres 17 sekali pakai di 127.0.0.1:54329
npm test                             # 41 uji; LLM dan R2 dipalsukan; tiap uji memakai skema Postgres sendiri
cp .env.example .env                 # isi DATABASE_URL, LLM_*, R2_* (lihat DEPLOYMENT.md)
npm run migrate                      # buat tabel
npm run create-admin -- nama
npm start                            # http://localhost:3000
bash scripts/test-db.sh stop
```

Uji memakai `TEST_DATABASE_URL` bila ada (default `postgres://postgres:test@127.0.0.1:54329/postgres`).
Untuk Postgres lokal tanpa SSL isi `DATABASE_SSL=off`.

LLM: endpoint apa pun yang kompatibel dengan OpenAI (`/v1/chat/completions`), termasuk 9router.

Uji game: `bash renpy/uji/uji.sh` (lihat `GAME.md`). Server palsu di sana tidak memakai backend ini.

Game desktop saat pengembangan: ubah `server_url` di `renpy/hackathon/game/sidang.rpy` menjadi `http://localhost:3000`, dan kembalikan sebelum build rilis.

Jika masih ada `game/backend.rpyc` lama di komputer lain, hapus: Ren'Py tetap memuat `.rpyc` tanpa sumbernya.

## Branch

- `main`, `demo`, `hackathonfinal`: kondisi hackathon.
- `backup/demo-lokal`: cadangan lokal sebelum pengerjaan (hanya beda akhir baris CRLF/LF).
- `feat/rilis-web`: rencana versi 2 (SQLite, server tunggal).
- `feat/migrasi-vercel`: migrasi ke Vercel, Supabase, dan R2 (cabang dari `feat/rilis-web`).
