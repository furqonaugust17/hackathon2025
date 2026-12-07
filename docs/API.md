# API

Semua endpoint pemain membalas HTTP 200. Kegagalan: `{ "ok": false, "code": "...", "message": "..." }`
(`renpy.fetch` tidak menyediakan cara terdokumentasi untuk membaca status).
Satu pengecualian: versi klien terlalu lama dibalas **HTTP 426** `{ok:false, code:"UPDATE_REQUIRED", message}`
(game membacanya dari `FetchError.status_code`).

Versi: setiap request ke `/api/*` (kecuali `GET /api/version` dan cron) wajib membawa `X-Client-Version: MAJOR.MINOR.PATCH`.
Header hilang atau tidak valid, atau versi di bawah `min` dari `latest.json`, dibalas 426. Tanpa `UPDATE_MANIFEST_URL`
hanya format header yang diperiksa. Header ini penjaga kompatibilitas, bukan kontrol keamanan.

Autentikasi: `Authorization: Bearer <kredensial>`, atau cookie `sid` (web). Permintaan non-GET dengan cookie wajib menyertakan header `x-sidang: 1`.

| Endpoint | Body | Balasan |
|---|---|---|
| `POST /api/login` | `{token, web?}` | `{ok, credential?}` (web: cookie, tanpa `credential`) |
| `POST /api/ticket/redeem` | `{ticket}` | cookie web |
| `POST /api/logout` | | `{ok}` |
| `POST /api/ticket` | | `{ok, ticket}` berlaku 10 menit, sekali pakai |
| `GET /api/session` | | lihat di bawah; **memulai timer** |
| `POST /api/uploads/init` | `{size, consent:"yes", docType?}` (`docType`: `thesis` (bawaan) atau `proposal`; kill switch aktif: `AI_OFF` sebelum URL terbit; nilai lain ditolak `BAD_DOC_TYPE`; disimpan di sesi, tidak bisa diubah setelah init) | `{ok, uploadId, url, headers, expiresIn}`; browser `PUT` PDF ke `url` dengan `headers` |
| `POST /api/uploads/complete` | `{uploadId}` | `{ok, status:"extracted"}` setelah teks diambil dan objek R2 dihapus |
| `POST /api/session/generate` | | `{ok}` setelah soal jadi (bisa 1-3 menit). Aman dipanggil ulang: hanya satu yang jalan |
| `POST /api/session/abandon` | | membatalkan sidang aktif, kuota tidak kembali |
| `POST /api/answer` | `{questionId, answer}` | `{ok, score, verdict, dosen[], mahasiswa, best, done, attemptsLeft, finished}` |
| `POST /api/next` | `{questionId}` | menyerahkan sisa percobaan atau soal yang waktunya habis |
| `GET /api/version?platform=` | `platform`: `web android windows linux macos` (lainnya `BAD_PLATFORM`) | `{ok, platform, latest, min, status, url, sha256}`; `status` = `ok | update_available | update_required` untuk versi di header. Dari `latest.json` (cache 60 detik); tanpa manifest `latest`, `min`, `url` = `null` |
| `GET /healthz` | | `ok` |

`GET /api/session`: `{ok, remaining, status}` dengan `status` = `none | extracted | generating | active | done | failed | abandoned | expired`. Pada `failed` ada `canRetry`.
Saat `active`: `total`, `results[]`, `question{id, number, text, attemptsLeft, secondsLeft}`. Saat `done`: `total`, `results[]`, `average`, `passed`.

Jawaban yang persis sama untuk soal yang sama mengembalikan hasil tersimpan tanpa memanggil AI lagi.

## Kode kegagalan

`UPDATE_REQUIRED BAD_PLATFORM BAD_DOC_TYPE UPLOAD_INVALID NO_DOCUMENT DB_DOWN TOKEN_INVALID TOKEN_REVOKED TOKEN_EXPIRED RATE_LIMIT AUTH TICKET_INVALID QUOTA SESSION_OPEN BUSY CONSENT NO_FILE NOT_PDF FILE_TOO_BIG TOO_MANY_PAGES TEXT_TOO_LONG NO_TEXT BAD_PDF GEN_LIMIT LLM_FAIL AI_OFF DAILY_LIMIT NOT_FOUND BAD_ANSWER TIME_UP BAD_REQUEST SERVER`

`GET /api/cron/purge` hanya menerima `Authorization: Bearer <CRON_SECRET>` (dipanggil cron Vercel).

## Admin

`/admin` (HTML). Login: nama, password, kode TOTP. Semua POST selain login membawa `_csrf`.
