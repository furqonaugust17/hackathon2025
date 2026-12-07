import express from "express";
import { z } from "zod";
import { HOUR, DAY, MINUTE, LIMITS } from "./config.js";
import { ts } from "./db.js";
import { limiter } from "./limit.js";
import { purge, purgeIfDue } from "./maintenance.js";
import { cookies, randomSecret, sha256 } from "./security.js";
import { extractText, hasPdfMagic } from "./pdf.js";
import { chunk, docTypeSchema, generateQuestions, gradeAnswer } from "./quiz.js";
import { platformSchema, versionSource, versionStatus } from "./version.js";

const MESSAGES = {
  TOKEN_INVALID: "Token tidak dikenal.", TOKEN_REVOKED: "Token sudah dicabut.", TOKEN_EXPIRED: "Token sudah kedaluwarsa.",
  RATE_LIMIT: "Terlalu banyak percobaan. Tunggu beberapa menit.", AUTH: "Sesi masuk berakhir. Masukkan token lagi.",
  TICKET_INVALID: "Tautan upload sudah dipakai atau kedaluwarsa.", QUOTA: "Kuota sidang untuk token ini sudah habis.",
  SESSION_OPEN: "Masih ada sidang yang berjalan.", BUSY: "Permintaan sebelumnya masih diproses.",
  CONSENT: "Setujui pemberitahuan privasi dulu.", NO_FILE: "Pilih file PDF.", NOT_PDF: "File bukan PDF.",
  FILE_TOO_BIG: "Ukuran PDF maksimal 10 MB.", TOO_MANY_PAGES: "PDF maksimal 100 halaman.", TEXT_TOO_LONG: "Teks dokumen terlalu panjang.",
  NO_TEXT: "PDF tidak berisi teks yang cukup (hasil scan tidak didukung).", BAD_PDF: "PDF tidak bisa dibaca.",
  GEN_LIMIT: "Terlalu banyak kegagalan pembuatan soal hari ini. Coba lagi besok.", LLM_FAIL: "AI sedang bermasalah. Coba lagi.",
  AI_OFF: "Layanan AI sedang dimatikan admin.", DAILY_LIMIT: "Batas pemakaian AI harian tercapai. Coba lagi besok.",
  NOT_FOUND: "Pertanyaan tidak ditemukan.", BAD_ANSWER: "Jawaban harus 1-400 karakter.", TIME_UP: "Waktu habis.",
  BAD_REQUEST: "Permintaan tidak valid.", SERVER: "Terjadi kesalahan di server.",
  BAD_DOC_TYPE: "Jenis dokumen harus skripsi atau proposal.", UPLOAD_INVALID: "Unggahan tidak ditemukan atau sudah kedaluwarsa. Mulai lagi.", NO_DOCUMENT: "Belum ada dokumen. Unggah PDF dulu.",
  DB_DOWN: "Layanan sedang tidak bisa dihubungi. Kuota Anda tidak berkurang. Coba lagi beberapa menit lagi.",
  BAD_PLATFORM: "Platform tidak dikenal.", UPDATE_REQUIRED: "Versi game ini sudah tidak didukung. Perbarui game untuk melanjutkan.",
};

const DB_DOWN = new Set(["CONNECT_TIMEOUT", "CONNECTION_CLOSED", "CONNECTION_DESTROYED", "CONNECTION_ENDED", "ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "57P01", "53300", "08006"]);
const REJECTED = { NO_TEXT: "hasil scan atau teks kurang", TOO_MANY_PAGES: "lebih dari 100 halaman", TEXT_TOO_LONG: "teks terlalu panjang" };

// Business failures are HTTP 200 + {ok:false, code}: renpy.fetch does not expose status codes.
export const fail = (res, code) => res.json({ ok: false, code, message: MESSAGES[code] ?? MESSAGES.SERVER });

export function playerRouter({ db, ask, cfg, storage }) {
  const router = express.Router();
  const perIp = limiter(db, "ip", 300, MINUTE), perToken = limiter(db, "token", 120, MINUTE);
  const loginFails = limiter(db, "loginfail", 5, 15 * MINUTE), uploads = limiter(db, "upload", 10, 10 * MINUTE);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  router.use(async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    (await perIp.hit(req.ip)) ? next() : fail(res, "RATE_LIMIT");
  });
  router.use(express.json({ limit: "4kb" }));

  // Versi: GET /version terbuka untuk semua; endpoint lain butuh X-Client-Version >= min (HTTP 426 bila kurang)
  const manifest = versionSource({ url: cfg.update?.manifestUrl, fetchImpl: cfg.update?.fetch });
  router.get("/version", async (req, res) => {
    const platform = platformSchema.safeParse(req.query.platform);
    if (!platform.success) return fail(res, "BAD_PLATFORM");
    const m = await manifest();
    const target = m?.platforms[platform.data] ?? {};
    res.json({ ok: true, platform: platform.data, latest: m?.latest ?? null, min: m?.min ?? null,
      status: versionStatus(req.get("x-client-version"), m), url: target.url ?? null, sha256: target.sha256 ?? null });
  });
  router.use(async (req, res, next) => {
    if (versionStatus(req.get("x-client-version"), await manifest()) !== "update_required") return next();
    res.status(426).json({ ok: false, code: "UPDATE_REQUIRED", message: MESSAGES.UPDATE_REQUIRED });
  });

  const tokenProblem = (t) => (!t ? "TOKEN_INVALID" : t.revoked ? "TOKEN_REVOKED" : t.expires < Date.now() ? "TOKEN_EXPIRED" : null);

  async function issue(res, tokenId, web) {
    const credential = randomSecret();
    await db.run("INSERT INTO credentials VALUES(?,?,?)", sha256(credential), tokenId, ts(Date.now() + LIMITS.credentialMs));
    if (!web) return { credential };
    res.cookie("sid", credential, { httpOnly: true, sameSite: "strict", secure: cfg.production, maxAge: LIMITS.credentialMs, path: "/" });
    return {}; // S-23: the web client never sees the credential
  }

  router.post("/login", async (req, res) => {
    if (await loginFails.blocked(req.ip)) return fail(res, "RATE_LIMIT");
    const { token, web } = req.body ?? {};
    const row = typeof token === "string" && (await db.get("SELECT * FROM tokens WHERE hash=?", sha256(token.trim())));
    const problem = tokenProblem(row || null);
    if (problem) {
      await loginFails.hit(req.ip);
      await db.log("login_fail", row?.id ?? null, problem);
      if (await loginFails.blocked(req.ip)) await db.log("AUTH_BLOCKED", null, "5 percobaan token salah dari satu IP, diblokir sementara");
      return fail(res, problem);
    }
    if (!(await perToken.hit(row.id))) return fail(res, "RATE_LIMIT");
    await db.log("login", row.id);
    res.json({ ok: true, ...(await issue(res, row.id, web === true)) });
  });

  router.post("/ticket/redeem", async (req, res) => {
    if (await loginFails.blocked(req.ip)) return fail(res, "RATE_LIMIT");
    const used = await db.get("UPDATE tickets SET used=true WHERE hash=? AND used=false AND expires>? RETURNING token_id", sha256(String(req.body?.ticket ?? "")), ts(Date.now()));
    if (!used) { await loginFails.hit(req.ip); return fail(res, "TICKET_INVALID"); }
    if (tokenProblem((await db.get("SELECT * FROM tokens WHERE id=?", used.token_id)) ?? null)) return fail(res, "TICKET_INVALID");
    res.json({ ok: true, ...(await issue(res, used.token_id, true)) });
  });

  // S-35: pembersihan lazy. Paling sering sekali per menit per instance; klaim atomik di database memastikan satu pelaksana.
  let nextPurgeCheck = 0;
  const lazyPurge = async () => {
    if (Date.now() < nextPurgeCheck) return;
    nextPurgeCheck = Date.now() + MINUTE;
    await purgeIfDue(db, storage).catch(() => {});
  };

  // S-07, S-11: every route below acts only on the caller's token
  router.use(async (req, res, next) => {
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    // a cookie request that changes state needs a header another origin cannot send without CORS
    const credential = bearer ?? (req.method === "GET" || req.headers["x-sidang"] ? cookies(req).sid : undefined);
    const row = credential && (await db.get("SELECT t.* FROM credentials c JOIN tokens t ON t.id=c.token_id WHERE c.hash=? AND c.expires>?", sha256(credential), ts(Date.now())));
    if (!row) return fail(res, "AUTH");
    const problem = tokenProblem(row);
    if (problem) return fail(res, problem);
    if (!(await perToken.hit(row.id))) return fail(res, "RATE_LIMIT");
    req.token = row;
    req.credential = credential;
    await lazyPurge();
    next();
  });

  router.post("/logout", async (req, res) => {
    await db.run("DELETE FROM credentials WHERE hash=?", sha256(req.credential));
    res.clearCookie("sid", { path: "/" }).json({ ok: true });
  });

  router.post("/ticket", async (req, res) => {
    const ticket = randomSecret();
    await db.run("INSERT INTO tickets(hash,token_id,expires) VALUES(?,?,?)", sha256(ticket), req.token.id, ts(Date.now() + LIMITS.ticketMs));
    res.json({ ok: true, ticket });
  });

  const OPEN = "('extracted','generating','active')";
  const openSession = (tokenId) => db.get(`SELECT * FROM sessions WHERE token_id=? AND status IN ${OPEN}`, tokenId);
  const questionsOf = (q, sid) => q.all("SELECT * FROM questions WHERE session_id=? ORDER BY idx", sid);
  const grading = (q) => q.grading_at && Date.now() < q.grading_at + LIMITS.gradingClaimMs; // sebuah permintaan sedang menilai

  async function progress(x, sessionId) {
    const qs = await questionsOf(x, sessionId);
    return `${qs.filter((q) => q.done).length} dari ${qs.length}`;
  }
  async function finishIfDone(x, sessionId) {
    const qs = await questionsOf(x, sessionId);
    if (!qs.length || qs.some((q) => !q.done)) return;
    const average = qs.reduce((s, q) => s + q.best, 0) / qs.length;
    const passed = average >= LIMITS.passAverage;
    if (!(await x.run("UPDATE sessions SET status='done', average=?, passed=? WHERE id=? AND status='active'", average, passed, sessionId)).changes) return;
    const s = await x.get("SELECT token_id, created FROM sessions WHERE id=?", sessionId);
    const { n: cost } = await x.get("SELECT COALESCE(SUM(cost),0) n FROM events WHERE token_id=? AND at>=? AND type IN ('session','answer')", s.token_id, ts(s.created));
    await x.log("SESSION_DONE", s.token_id, `Sidang selesai, ${passed ? "lulus" : "revisi"} (rata-rata ${Math.round(average)})`, 0, { cost, step: await progress(x, sessionId) });
  }
  const close = (q) => db.tx(async (t) => {
    await t.run("UPDATE questions SET done=true, shown_at=NULL, grading_at=NULL, grading_hash=NULL WHERE id=?", q.id);
    await finishIfDone(t, q.session_id);
  });
  const expired = (q) => q.shown_at && Date.now() > q.shown_at + (LIMITS.answerSeconds + LIMITS.graceSeconds) * 1000;

  // Reading the state starts the 120 s timer of the current question.
  async function state(tokenId) {
    await db.run("UPDATE sessions SET status='failed' WHERE token_id=? AND status='generating' AND gen_started<?", tokenId, ts(Date.now() - LIMITS.genStaleMs));
    let s = await openSession(tokenId);
    if (s?.status === "active") {
      const q = (await questionsOf(db, s.id)).find((x) => !x.done);
      if (q && expired(q) && !grading(q)) await close(q);
    }
    s = await db.get("SELECT * FROM sessions WHERE token_id=? ORDER BY seq DESC LIMIT 1", tokenId);
    const t = await db.get("SELECT quota, used FROM tokens WHERE id=?", tokenId);
    const base = { ok: true, remaining: t.quota - t.used, status: s?.status ?? "none" };
    if (s?.status === "failed") base.canRetry = s.gen_attempts < LIMITS.genTries && !!(await db.get("SELECT 1 x FROM documents WHERE session_id=?", s.id));
    if (s?.status !== "active" && s?.status !== "done") return base;
    const qs = await questionsOf(db, s.id);
    Object.assign(base, { total: qs.length, results: qs.filter((q) => q.done).map((q) => q.best) });
    if (s.status === "done") return { ...base, average: Math.round(s.average), passed: !!s.passed };
    const q = qs.find((x) => !x.done);
    q.shown_at = (await db.get("UPDATE questions SET shown_at=COALESCE(shown_at, now()) WHERE id=? RETURNING shown_at", q.id)).shown_at;
    base.question = {
      id: q.id, number: q.idx + 1, text: JSON.parse(q.data).question, attemptsLeft: 1 + LIMITS.retries - q.attempts,
      secondsLeft: Math.max(0, Math.ceil(LIMITS.answerSeconds - (Date.now() - q.shown_at) / 1000)),
    };
    return base;
  }

  router.get("/session", async (req, res) => {
    // S-35: data pemain ini yang sudah lewat 24 jam dihapus saat ia kembali, tanpa menunggu pembersih terjadwal
    if (await db.get("SELECT 1 x FROM sessions WHERE token_id=? AND created<? AND status<>'expired' LIMIT 1", req.token.id, ts(Date.now() - LIMITS.retentionMs)))
      await purge(db, { tokenId: req.token.id });
    res.json(await state(req.token.id));
  });

  router.post("/session/abandon", async (req, res) => {
    await db.run("UPDATE sessions SET status='abandoned' WHERE token_id=? AND status IN ('extracted','active')", req.token.id);
    res.json({ ok: true });
  });

  // pemblokir yang berlaku sebelum unggah (open=true) dan sebelum membuat soal (open=false)
  async function blocker(tokenId, open) {
    const t = await db.get("SELECT quota, used FROM tokens WHERE id=?", tokenId);
    if (open && (await openSession(tokenId))) return "SESSION_OPEN";
    if (t.used >= t.quota) return "QUOTA";
    const { n } = await db.get("SELECT COUNT(*) n FROM events WHERE type='gen_fail' AND token_id=? AND at>?", tokenId, ts(Date.now() - DAY));
    return n >= LIMITS.genFailsPerDay ? "GEN_LIMIT" : null; // S-10
  }

  // M3, langkah 1: server memeriksa token, kuota, sesi, dan laju, lalu menerbitkan URL tulis pendek ke R2 (S-42)
  router.post("/uploads/init", async (req, res) => {
    const id = req.token.id;
    if (!(await uploads.hit(id))) return fail(res, "RATE_LIMIT");
    if (req.body?.consent !== "yes") return fail(res, "CONSENT");
    // jenis dokumen divalidasi server; tidak ada nilai lain yang diterima (kosong berarti skripsi)
    const kind = z.object({ docType: docTypeSchema.default("thesis") }).safeParse({ docType: req.body?.docType });
    if (!kind.success) return fail(res, "BAD_DOC_TYPE");
    const size = req.body?.size;
    if (!Number.isInteger(size) || size <= 0) return fail(res, "BAD_REQUEST");
    if (size > LIMITS.fileBytes) return fail(res, "FILE_TOO_BIG");
    const blocked = await blocker(id, true);
    if (blocked) return fail(res, blocked);
    // kill switch diperiksa sebelum unggah, supaya pemain tidak mengunggah PDF yang pasti ditolak saat membuat soal
    if ((await db.setting("kill_switch", "0")) === "1") return fail(res, "AI_OFF");
    // unggahan lama yang tidak selesai tidak boleh menahan yang baru: 'pending' berarti PUT browser gagal atau
    // ditinggalkan, jadi diganti; 'processing' (sedang dibaca server) tetap menahan sampai kedaluwarsa
    for (const u of await db.all("UPDATE uploads SET status='failed' WHERE token_id=? AND (status='pending' OR (status='processing' AND expires<?)) RETURNING id", id, ts(Date.now())))
      await storage.del(u.id).catch(() => {});
    const key = randomSecret(16); // S-42: kunci acak, nama file asli tidak dipakai (S-17)
    try {
      await db.run("INSERT INTO uploads(id,token_id,status,size,expires,doc_type) VALUES(?,?,'pending',?,?,?)", key, id, size, ts(Date.now() + LIMITS.uploadUrlMs), kind.data.docType);
    } catch (e) {
      if (e.code === "23505") return fail(res, "BUSY"); // satu unggahan aktif per token
      throw e;
    }
    res.json({ ok: true, uploadId: key, url: await storage.presignPut(key, size), headers: { "content-type": "application/pdf" }, expiresIn: LIMITS.uploadUrlMs / 1000 });
  });

  // M3, langkah 3: periksa ukuran, unduh, periksa isi, ekstrak, simpan teks, lalu SELALU hapus objek di R2 (S-44, S-17)
  router.post("/uploads/complete", async (req, res) => {
    const id = req.token.id;
    const up = await db.get("UPDATE uploads SET status='processing' WHERE id=? AND token_id=? AND status='pending' AND expires>? RETURNING id, size, doc_type", String(req.body?.uploadId ?? ""), id, ts(Date.now()));
    if (!up) return fail(res, "UPLOAD_INVALID");
    let code;
    try {
      code = await ingest(id, up);
    } catch (e) {
      await db.log("SERVER_ERROR", id, `upload ${e.name} ${e.code ?? ""}`).catch(() => {});
      code = e.code && DB_DOWN.has(e.code) ? "DB_DOWN" : "SERVER";
    }
    await storage.del(up.id).catch((e) => db.log("SERVER_ERROR", id, `hapus objek ${e.name}`).catch(() => {}));
    await db.run("UPDATE uploads SET status=? WHERE id=?", code ? "failed" : "done", up.id).catch(() => {});
    code ? fail(res, code) : res.json({ ok: true, status: "extracted" });
  });

  // returns a failure code, or nothing on success
  async function ingest(tokenId, up) {
    const head = await storage.head(up.id);
    if (!head) return "NO_FILE";
    if (head.size > LIMITS.fileBytes) return "FILE_TOO_BIG"; // diperiksa sebelum mengunduh
    if (head.size !== up.size) return "BAD_REQUEST";
    let buffer;
    try { buffer = await storage.get(up.id, LIMITS.fileBytes); } catch (e) { if (e.code === "TOO_BIG") return "FILE_TOO_BIG"; throw e; }
    if (!hasPdfMagic(buffer)) return "NOT_PDF";
    const parsed = await extractText(buffer);
    if (!parsed.text) {
      await db.log(`PDF_${parsed.code}`, tokenId, `Upload PDF ditolak: ${REJECTED[parsed.code] ?? "tidak bisa dibaca"}`, 0, { step: "Belum mulai" });
      return parsed.code;
    }
    const blocked = await blocker(tokenId, true);
    if (blocked) return blocked;
    const sid = randomSecret(16);
    try {
      await db.tx(async (t) => {
        await t.run("INSERT INTO sessions(id,token_id,status,doc_type) VALUES(?,?,'extracted',?)", sid, tokenId, up.doc_type);
        await t.run("INSERT INTO documents(session_id,chunks) VALUES(?,?)", sid, JSON.stringify(chunk(parsed.text)));
      });
    } catch (e) {
      if (e.code === "23505") return "SESSION_OPEN";
      throw e;
    }
  }

  // M4: membuat soal terpisah dari unggah. Peralihan status dijaga database (S-48): klik ganda atau permintaan paralel
  // hanya satu yang berhasil mengklaim sesi, jadi LLM tidak dipanggil dua kali.
  router.post("/session/generate", async (req, res) => {
    const tokenId = req.token.id;
    const blocked = await blocker(tokenId, false);
    if (blocked) return fail(res, blocked);
    let claimed;
    try {
      claimed = await db.get(
        `UPDATE sessions SET status='generating', gen_started=?, gen_attempts=gen_attempts+1
         WHERE id=(SELECT id FROM sessions WHERE token_id=? AND status IN ('extracted','failed') ORDER BY seq DESC LIMIT 1)
           AND status IN ('extracted','failed') AND gen_attempts<? AND EXISTS(SELECT 1 FROM documents d WHERE d.session_id=sessions.id)
         RETURNING id, doc_type`, ts(Date.now()), tokenId, LIMITS.genTries);
    } catch (e) {
      if (e.code === "23505") return fail(res, "SESSION_OPEN");
      throw e;
    }
    if (!claimed) {
      const s = await db.get("SELECT status FROM sessions WHERE token_id=? ORDER BY seq DESC LIMIT 1", tokenId);
      return fail(res, s?.status === "generating" ? "BUSY" : s?.status === "failed" ? "LLM_FAIL" : "NO_DOCUMENT");
    }
    const sid = claimed.id;
    try {
      const meter = {};
      const chunks = JSON.parse((await db.get("SELECT chunks FROM documents WHERE session_id=?", sid)).chunks);
      const questions = await generateQuestions(ask, tokenId, chunks, meter, claimed.doc_type);
      await db.tx(async (t) => { // S-09: quota is spent only together with stored questions
        if (!(await t.run("UPDATE tokens SET used=used+1 WHERE id=? AND used<quota AND revoked=false", tokenId)).changes) throw Object.assign(new Error(), { code: "QUOTA" });
        if (!(await t.run("UPDATE sessions SET status='active' WHERE id=? AND status='generating'", sid)).changes) throw Object.assign(new Error(), { code: "BAD_REQUEST" });
        for (const [i, q] of questions.entries()) await t.run("INSERT INTO questions(id,session_id,idx,data) VALUES(?,?,?,?)", randomSecret(16), sid, i, JSON.stringify(q));
      });
      await db.log("session", tokenId, "Pertanyaan selesai dibuat", 0, { cost: meter.aiTokens, step: `0 dari ${questions.length}` });
      res.json({ ok: true });
    } catch (e) {
      await db.run("UPDATE sessions SET status='failed' WHERE id=? AND status='generating'", sid).catch(() => {});
      if (!MESSAGES[e.code]) throw e;
      if (e.code === "LLM_FAIL") await db.log("gen_fail", tokenId, "Pembuatan pertanyaan gagal, kuota tidak dipotong", 0, { step: "Belum mulai" });
      fail(res, e.code);
    }
  });

  const ownQuestion = (tokenId, qid) => db.get(
    "SELECT q.*, s.status, s.doc_type FROM questions q JOIN sessions s ON s.id=q.session_id WHERE q.id=? AND s.token_id=?", String(qid ?? ""), tokenId);
  const isCurrent = async (q) => q.status === "active" && !q.done && (await questionsOf(db, q.session_id)).find((x) => !x.done).id === q.id;

  async function reply(tokenId, qid, result) {
    const q = await ownQuestion(tokenId, qid);
    return { ok: true, ...result, best: q.best, done: q.done, attemptsLeft: q.done ? 0 : 1 + LIMITS.retries - q.attempts, finished: q.status === "done" };
  }

  async function grade(tokenId, q, answer) {
    const chunks = JSON.parse((await db.get("SELECT chunks FROM documents WHERE session_id=?", q.session_id)).chunks);
    let result;
    const meter = {};
    try {
      result = await gradeAnswer(ask, tokenId, JSON.parse(q.data), chunks, answer, meter, q.doc_type);
    } catch (e) {
      // an AI failure costs neither an attempt nor time
      await db.run("UPDATE questions SET shown_at=now(), grading_at=NULL, grading_hash=NULL WHERE id=? AND done=false", q.id);
      throw e;
    }
    await db.tx(async (t) => {
      if (!(await t.get("SELECT 1 x FROM questions q JOIN sessions s ON s.id=q.session_id WHERE q.id=? AND s.token_id=?", q.id, tokenId))) return; // data was deleted while grading
      await t.run("INSERT INTO answers(question_id,answer,result) VALUES(?,?,?) ON CONFLICT DO NOTHING", q.id, answer, JSON.stringify(result));
      await t.run("UPDATE questions SET attempts=attempts+1, best=GREATEST(best,?::int), shown_at=NULL, grading_at=NULL, grading_hash=NULL, done=(?::int >= ?::int OR attempts+1 >= ?::int) WHERE id=?",
        result.score, result.score, LIMITS.correct, 1 + LIMITS.retries, q.id);
      await t.log("answer", tokenId, `Menjawab pertanyaan, hasil ${result.verdict}`, 0, { cost: meter.aiTokens, step: await progress(t, q.session_id) });
      await finishIfDone(t, q.session_id);
    });
    return result;
  }

  // permintaan lain dengan jawaban yang sama sedang dinilai: tunggu hasilnya, jangan memanggil LLM lagi
  async function followGrading(qid, answer) {
    for (let i = 0; i < 200; i++) {
      await sleep(250);
      const stored = await db.get("SELECT result FROM answers WHERE question_id=? AND answer=?", qid, answer);
      if (stored) return JSON.parse(stored.result);
      const cur = await db.get("SELECT grading_hash FROM questions WHERE id=?", qid);
      if (!cur?.grading_hash) return null; // penilaian itu gagal atau datanya hilang
    }
    return null;
  }

  router.post("/answer", async (req, res) => {
    const tokenId = req.token.id;
    const q = await ownQuestion(tokenId, req.body?.questionId);
    if (!q) return fail(res, "NOT_FOUND");
    const answer = typeof req.body.answer === "string" ? req.body.answer.trim() : "";
    if (!answer || answer.length > LIMITS.answerChars) return fail(res, "BAD_ANSWER");
    // S-12: a repeated submission never reaches the LLM twice
    const stored = await db.get("SELECT result FROM answers WHERE question_id=? AND answer=?", q.id, answer);
    if (stored) return res.json(await reply(tokenId, q.id, JSON.parse(stored.result)));
    if (q.done || q.status !== "active") return fail(res, "NOT_FOUND");
    // S-48: hanya satu permintaan yang boleh menilai pertanyaan ini
    const hash = sha256(answer);
    const claim = await db.get("UPDATE questions SET grading_hash=?, grading_at=now() WHERE id=? AND done=false AND (grading_at IS NULL OR grading_at<?) RETURNING id",
      hash, q.id, ts(Date.now() - LIMITS.gradingClaimMs));
    let result;
    if (!claim) {
      const cur = await db.get("SELECT grading_hash FROM questions WHERE id=?", q.id);
      if (cur?.grading_hash !== hash) return fail(res, "BUSY");
      result = await followGrading(q.id, answer);
      if (!result) return fail(res, "LLM_FAIL");
    } else {
      const release = () => db.run("UPDATE questions SET grading_at=NULL, grading_hash=NULL WHERE id=?", q.id);
      if (!(await isCurrent(q)) || !q.shown_at) { await release(); return fail(res, "NOT_FOUND"); }
      if (expired(q)) { await close(q); return fail(res, "TIME_UP"); }
      try { result = await grade(tokenId, q, answer); } catch (e) { await release().catch(() => {}); if (MESSAGES[e.code]) return fail(res, e.code); throw e; }
    }
    if (!(await ownQuestion(tokenId, q.id))) return fail(res, "NOT_FOUND");
    res.json(await reply(tokenId, q.id, result));
  });

  // give up the remaining retries, or the question itself when time ran out
  router.post("/next", async (req, res) => {
    const q = await ownQuestion(req.token.id, req.body?.questionId);
    if (!q) return fail(res, "NOT_FOUND");
    if (grading(q)) return fail(res, "BUSY");
    if (!q.done && (await isCurrent(q))) await close(q);
    res.json({ ok: true });
  });

  router.use((_req, res) => fail(res, "BAD_REQUEST"));
  router.use(async (err, req, res, _next) => {
    if (DB_DOWN.has(err.code)) return fail(res, "DB_DOWN");
    await db.log("SERVER_ERROR", req.token?.id ?? null, `api ${err.name} ${err.code ?? err.status ?? ""}`).catch(() => {});
    fail(res, err.status && err.status < 500 ? "BAD_REQUEST" : "SERVER");
  });
  return router;
}
