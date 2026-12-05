# API

Semua endpoint pemain membalas HTTP 200. Kegagalan: `{ "ok": false, "code": "...", "message": "..." }`
(`renpy.fetch` tidak menyediakan cara terdokumentasi untuk membaca status).

Autentikasi: `Authorization: Bearer <kredensial>`, atau cookie `sid` (web). Permintaan non-GET dengan cookie wajib menyertakan header `x-sidang: 1`.

| Endpoint | Body | Balasan |
|---|---|---|
| `POST /api/login` | `{token, web?}` | `{ok, credential?}` (web: cookie, tanpa `credential`) |
| `POST /api/ticket/redeem` | `{ticket}` | cookie web |
| `POST /api/logout` | | `{ok}` |
| `POST /api/ticket` | | `{ok, ticket}` berlaku 10 menit, sekali pakai |
| `GET /api/session` | | lihat di bawah; **memulai timer** |
| `POST /api/session` | multipart: `consent=yes`, `file` | `{ok}` setelah soal jadi (bisa 1-3 menit) |
| `POST /api/session/abandon` | | membatalkan sidang aktif, kuota tidak kembali |
| `POST /api/answer` | `{questionId, answer}` | `{ok, score, verdict, dosen[], mahasiswa, best, done, attemptsLeft, finished}` |
| `POST /api/next` | `{questionId}` | menyerahkan sisa percobaan atau soal yang waktunya habis |
| `GET /healthz` | | `ok` |

`GET /api/session`: `{ok, remaining, status}` dengan `status` = `none | generating | active | done | failed | abandoned | expired`.
Saat `active`: `total`, `results[]`, `question{id, number, text, attemptsLeft, secondsLeft}`. Saat `done`: `total`, `results[]`, `average`, `passed`.

Jawaban yang persis sama untuk soal yang sama mengembalikan hasil tersimpan tanpa memanggil AI lagi.

## Kode kegagalan

`TOKEN_INVALID TOKEN_REVOKED TOKEN_EXPIRED RATE_LIMIT AUTH TICKET_INVALID QUOTA SESSION_OPEN BUSY CONSENT NO_FILE NOT_PDF FILE_TOO_BIG TOO_MANY_PAGES TEXT_TOO_LONG NO_TEXT BAD_PDF GEN_LIMIT LLM_FAIL AI_OFF DAILY_LIMIT NOT_FOUND BAD_ANSWER TIME_UP BAD_REQUEST SERVER`

## Admin

`/admin` (HTML). Login: nama, password, kode TOTP. Semua POST selain login membawa `_csrf`.
