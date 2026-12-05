# Pengembangan

Butuh Node.js >= 24.7 (`node:sqlite`, `crypto.argon2`). Game: Ren'Py 8.4.1.

```bash
cd backend
npm ci
cp .env.example .env     # isi LLM_BASE_URL, LLM_API_KEY, LLM_MODEL
npm start                # http://localhost:3000
npm test                 # 18 uji, LLM dipalsukan
npm run create-admin -- nama
```

LLM: endpoint apa pun yang kompatibel dengan OpenAI (`/v1/chat/completions`), termasuk 9router.

Uji game: `bash renpy/uji/uji.sh` (lihat `GAME.md`).

Game desktop saat pengembangan: ubah `server_url` di `renpy/hackathon/game/sidang.rpy` menjadi `http://localhost:3000`, dan kembalikan sebelum build rilis.

Jika masih ada `game/backend.rpyc` lama di komputer lain, hapus: Ren'Py tetap memuat `.rpyc` tanpa sumbernya.

## Branch

- `main`, `demo`, `hackathonfinal`: kondisi hackathon.
- `backup/demo-lokal`: cadangan lokal sebelum pengerjaan (hanya beda akhir baris CRLF/LF).
- `feat/rilis-web`: hasil pengerjaan rencana ini, berbasis `hackathonfinal`.
