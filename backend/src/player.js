import { mkdirSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import express from "express";
import multer from "multer";
import { HOUR, DAY, MINUTE, LIMITS } from "./config.js";
import { cookies, limiter, randomSecret, sha256 } from "./security.js";
import { extractText, hasPdfMagic } from "./pdf.js";
import { chunk, generateQuestions, gradeAnswer } from "./quiz.js";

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
};

const REJECTED = { NO_TEXT: "hasil scan atau teks kurang", TOO_MANY_PAGES: "lebih dari 100 halaman", TEXT_TOO_LONG: "teks terlalu panjang" };

// Business failures are HTTP 200 + {ok:false, code}: renpy.fetch does not expose status codes.
export const fail = (res, code) => res.json({ ok: false, code, message: MESSAGES[code] ?? MESSAGES.SERVER });

export function playerRouter({ db, ask, cfg }) {
  const router = express.Router();
  const uploadDir = join(cfg.dataDir, "uploads");
  rmSync(uploadDir, { recursive: true, force: true }); // S-17: leftovers from a crash
  mkdirSync(uploadDir, { recursive: true });
  db.run("UPDATE sessions SET status='failed' WHERE status='generating'");

  const perIp = limiter(300, MINUTE), perToken = limiter(120, MINUTE), loginFails = limiter(5, 15 * MINUTE), uploads = limiter(10, 10 * MINUTE);
  const uploading = new Set(), grading = new Map();

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    perIp.hit(req.ip) ? next() : fail(res, "RATE_LIMIT");
  });
  router.use(express.json({ limit: "4kb" }));

  const tokenProblem = (t) => (!t ? "TOKEN_INVALID" : t.revoked ? "TOKEN_REVOKED" : t.expires < Date.now() ? "TOKEN_EXPIRED" : null);

  function issue(res, tokenId, web) {
    const credential = randomSecret();
    db.run("INSERT INTO credentials VALUES(?,?,?)", sha256(credential), tokenId, Date.now() + LIMITS.credentialMs);
    if (!web) return { credential };
    res.cookie("sid", credential, { httpOnly: true, sameSite: "strict", secure: cfg.production, maxAge: LIMITS.credentialMs, path: "/" });
    return {}; // S-23: the web client never sees the credential
  }

  router.post("/login", (req, res) => {
    if (loginFails.blocked(req.ip)) return fail(res, "RATE_LIMIT");
    const { token, web } = req.body ?? {};
    const row = typeof token === "string" && db.get("SELECT * FROM tokens WHERE hash=?", sha256(token.trim()));
    const problem = tokenProblem(row || null);
    if (problem) {
      loginFails.hit(req.ip);
      db.log("login_fail", row?.id ?? null, problem);
      if (loginFails.blocked(req.ip)) db.log("AUTH_BLOCKED", null, "5 percobaan token salah dari satu IP, diblokir sementara");
      return fail(res, problem);
    }
    if (!perToken.hit(row.id)) return fail(res, "RATE_LIMIT");
    db.log("login", row.id);
    res.json({ ok: true, ...issue(res, row.id, web === true) });
  });

  router.post("/ticket/redeem", (req, res) => {
    if (loginFails.blocked(req.ip)) return fail(res, "RATE_LIMIT");
    const hash = sha256(String(req.body?.ticket ?? ""));
    const used = db.run("UPDATE tickets SET used=1 WHERE hash=? AND used=0 AND expires>?", hash, Date.now());
    if (!used.changes) { loginFails.hit(req.ip); return fail(res, "TICKET_INVALID"); }
    const { token_id } = db.get("SELECT token_id FROM tickets WHERE hash=?", hash);
    if (tokenProblem(db.get("SELECT * FROM tokens WHERE id=?", token_id) ?? null)) return fail(res, "TICKET_INVALID");
    res.json({ ok: true, ...issue(res, token_id, true) });
  });

  // S-07, S-11: every route below acts only on the caller's token
  router.use((req, res, next) => {
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    // a cookie request that changes state needs a header another origin cannot send without CORS
    const credential = bearer ?? (req.method === "GET" || req.headers["x-sidang"] ? cookies(req).sid : undefined);
    const row = credential && db.get("SELECT t.* FROM credentials c JOIN tokens t ON t.id=c.token_id WHERE c.hash=? AND c.expires>?", sha256(credential), Date.now());
    if (!row) return fail(res, "AUTH");
    const problem = tokenProblem(row);
    if (problem) return fail(res, problem);
    if (!perToken.hit(row.id)) return fail(res, "RATE_LIMIT");
    req.token = row;
    req.credential = credential;
    next();
  });

  router.post("/logout", (req, res) => {
    db.run("DELETE FROM credentials WHERE hash=?", sha256(req.credential));
    res.clearCookie("sid", { path: "/" }).json({ ok: true });
  });

  router.post("/ticket", (req, res) => {
    const ticket = randomSecret();
    db.run("INSERT INTO tickets(hash,token_id,expires) VALUES(?,?,?)", sha256(ticket), req.token.id, Date.now() + LIMITS.ticketMs);
    res.json({ ok: true, ticket });
  });

  const openSession = (tokenId) => db.get("SELECT * FROM sessions WHERE token_id=? AND status IN ('generating','active')", tokenId);
  const questionsOf = (sid) => db.all("SELECT * FROM questions WHERE session_id=? ORDER BY idx", sid);

  function progress(sessionId) {
    const qs = questionsOf(sessionId);
    return `${qs.filter((q) => q.done).length} dari ${qs.length}`;
  }
  function finishIfDone(sessionId) {
    const qs = questionsOf(sessionId);
    if (!qs.length || qs.some((q) => !q.done)) return;
    const average = qs.reduce((s, q) => s + q.best, 0) / qs.length;
    const passed = average >= LIMITS.passAverage;
    if (!db.run("UPDATE sessions SET status='done', average=?, passed=? WHERE id=? AND status='active'", average, passed ? 1 : 0, sessionId).changes) return;
    const s = db.get("SELECT token_id, created FROM sessions WHERE id=?", sessionId);
    const cost = db.get("SELECT COALESCE(SUM(cost),0) n FROM events WHERE token_id=? AND at>=? AND type IN ('session','answer')", s.token_id, s.created).n;
    db.log("SESSION_DONE", s.token_id, `Sidang selesai, ${passed ? "lulus" : "revisi"} (rata-rata ${Math.round(average)})`, 0, { cost, step: progress(sessionId) });
  }
  function close(q) {
    db.run("UPDATE questions SET done=1, shown_at=NULL WHERE id=?", q.id);
    finishIfDone(q.session_id);
  }
  const expired = (q) => q.shown_at && Date.now() > q.shown_at + (LIMITS.answerSeconds + LIMITS.graceSeconds) * 1000;

  // Reading the state starts the 120 s timer of the current question.
  function state(tokenId) {
    let s = openSession(tokenId);
    if (s?.status === "active") {
      const q = questionsOf(s.id).find((x) => !x.done);
      if (q && expired(q) && !grading.has(q.id)) close(q);
    }
    s = db.get("SELECT * FROM sessions WHERE token_id=? ORDER BY created DESC, rowid DESC LIMIT 1", tokenId);
    const t = db.get("SELECT quota, used FROM tokens WHERE id=?", tokenId);
    const base = { ok: true, remaining: t.quota - t.used, status: s?.status ?? "none" };
    if (s?.status !== "active" && s?.status !== "done") return base;
    const qs = questionsOf(s.id);
    Object.assign(base, { total: qs.length, results: qs.filter((q) => q.done).map((q) => q.best) });
    if (s.status === "done") return { ...base, average: Math.round(s.average), passed: !!s.passed };
    const q = qs.find((x) => !x.done);
    if (!q.shown_at) db.run("UPDATE questions SET shown_at=? WHERE id=?", (q.shown_at = Date.now()), q.id);
    base.question = {
      id: q.id, number: q.idx + 1, text: JSON.parse(q.data).question, attemptsLeft: 1 + LIMITS.retries - q.attempts,
      secondsLeft: Math.max(0, Math.ceil(LIMITS.answerSeconds - (Date.now() - q.shown_at) / 1000)),
    };
    return base;
  }

  router.get("/session", (req, res) => res.json(state(req.token.id)));

  router.post("/session/abandon", (req, res) => {
    db.run("UPDATE sessions SET status='abandoned' WHERE token_id=? AND status='active'", req.token.id);
    res.json({ ok: true });
  });

  function uploadBlocker(tokenId) {
    const t = db.get("SELECT quota, used FROM tokens WHERE id=?", tokenId);
    if (openSession(tokenId)) return "SESSION_OPEN";
    if (t.used >= t.quota) return "QUOTA";
    const fails = db.get("SELECT COUNT(*) n FROM events WHERE type='gen_fail' AND token_id=? AND at>?", tokenId, Date.now() - DAY).n;
    return fails >= LIMITS.genFailsPerDay ? "GEN_LIMIT" : null; // S-10
  }

  const receive = multer({
    storage: multer.diskStorage({ destination: uploadDir, filename: (_req, _file, cb) => cb(null, randomSecret(16)) }), // S-17
    limits: { fileSize: LIMITS.fileBytes, files: 1, fields: 3, parts: 4, fieldSize: 100 },
  }).single("file");

  router.post("/session", (req, res) => {
    const id = req.token.id;
    const blocker = uploadBlocker(id) ?? (uploading.has(id) ? "BUSY" : uploads.hit(id) ? null : "RATE_LIMIT");
    if (blocker) { req.resume(); return fail(res, blocker); }
    uploading.add(id);
    receive(req, res, async (err) => {
      let code;
      try {
        code = await handleUpload(req, id, err);
      } catch (e) {
        db.log("SERVER_ERROR", id, `upload ${e.name} ${e.code ?? ""}`);
        code = "SERVER";
      }
      // clean up and unlock before replying, so an immediate retry is not refused
      if (req.file) await rm(req.file.path, { force: true });
      uploading.delete(id);
      code ? fail(res, code) : res.json({ ok: true });
    });
  });

  // returns a failure code, or nothing on success
  async function handleUpload(req, tokenId, err) {
    if (err) return err.code === "LIMIT_FILE_SIZE" ? "FILE_TOO_BIG" : "BAD_REQUEST";
    if (req.body?.consent !== "yes") return "CONSENT";
    if (!req.file) return "NO_FILE";
    if (!(await hasPdfMagic(req.file.path))) return "NOT_PDF";
    const parsed = await extractText(req.file.path);
    await rm(req.file.path, { force: true });
    if (parsed.text) return create(tokenId, chunk(parsed.text));
    db.log(`PDF_${parsed.code}`, tokenId, `Upload PDF ditolak: ${REJECTED[parsed.code] ?? "tidak bisa dibaca"}`, 0, { step: "Belum mulai" });
    return parsed.code;
  }

  async function create(tokenId, chunks) {
    const blocker = uploadBlocker(tokenId);
    if (blocker) return blocker;
    const sid = randomSecret(16);
    db.run("INSERT INTO sessions(id,token_id,status,created) VALUES(?,?,'generating',?)", sid, tokenId, Date.now());
    try {
      const meter = {};
      const questions = await generateQuestions(ask, tokenId, chunks, meter);
      db.tx(() => { // S-09: quota is spent only together with stored questions
        if (!db.run("UPDATE tokens SET used=used+1 WHERE id=? AND used<quota AND revoked=0", tokenId).changes) throw Object.assign(new Error(), { code: "QUOTA" });
        if (!db.run("UPDATE sessions SET status='active' WHERE id=? AND status='generating'", sid).changes) throw Object.assign(new Error(), { code: "BAD_REQUEST" });
        db.run("INSERT INTO documents VALUES(?,?,?)", sid, JSON.stringify(chunks), Date.now());
        questions.forEach((q, i) => db.run("INSERT INTO questions(id,session_id,idx,data) VALUES(?,?,?,?)", randomSecret(16), sid, i, JSON.stringify(q)));
      });
      db.log("session", tokenId, "Pertanyaan selesai dibuat", 0, { cost: meter.aiTokens, step: `0 dari ${questions.length}` });
    } catch (e) {
      db.run("UPDATE sessions SET status='failed' WHERE id=? AND status='generating'", sid);
      if (!MESSAGES[e.code]) throw e;
      if (e.code === "LLM_FAIL") db.log("gen_fail", tokenId, "Pembuatan pertanyaan gagal, kuota tidak dipotong", 0, { step: "Belum mulai" });
      return e.code;
    }
  }

  const ownQuestion = (tokenId, qid) => db.get(
    "SELECT q.*, s.status FROM questions q JOIN sessions s ON s.id=q.session_id WHERE q.id=? AND s.token_id=?", String(qid ?? ""), tokenId);
  const isCurrent = (q) => q.status === "active" && !q.done && questionsOf(q.session_id).find((x) => !x.done).id === q.id;

  function reply(tokenId, qid, result) {
    const q = ownQuestion(tokenId, qid);
    return { ok: true, ...result, best: q.best, done: !!q.done, attemptsLeft: q.done ? 0 : 1 + LIMITS.retries - q.attempts, finished: q.status === "done" };
  }

  async function grade(tokenId, q, answer) {
    const chunks = JSON.parse(db.get("SELECT chunks FROM documents WHERE session_id=?", q.session_id).chunks);
    let result;
    const meter = {};
    try {
      result = await gradeAnswer(ask, tokenId, JSON.parse(q.data), chunks, answer, meter);
    } catch (e) {
      // an AI failure costs neither an attempt nor time
      db.run("UPDATE questions SET shown_at=? WHERE id=? AND done=0", Date.now(), q.id);
      throw e;
    }
    db.tx(() => {
      if (!ownQuestion(tokenId, q.id)) return; // data was deleted while grading
      db.run("INSERT INTO answers VALUES(?,?,?,?)", q.id, answer, JSON.stringify(result), Date.now());
      db.run("UPDATE questions SET attempts=attempts+1, best=MAX(best,?), shown_at=NULL, done=(? >= ? OR attempts+1 >= ?) WHERE id=?",
        result.score, result.score, LIMITS.correct, 1 + LIMITS.retries, q.id);
      db.log("answer", tokenId, `Menjawab pertanyaan, hasil ${result.verdict}`, 0, { cost: meter.aiTokens, step: progress(q.session_id) });
      finishIfDone(q.session_id);
    });
    return result;
  }

  router.post("/answer", async (req, res, next) => {
    try {
      const q = ownQuestion(req.token.id, req.body?.questionId);
      if (!q) return fail(res, "NOT_FOUND");
      const answer = typeof req.body.answer === "string" ? req.body.answer.trim() : "";
      if (!answer || answer.length > LIMITS.answerChars) return fail(res, "BAD_ANSWER");
      // S-12: a repeated submission never reaches the LLM twice
      const stored = db.get("SELECT result FROM answers WHERE question_id=? AND answer=?", q.id, answer);
      if (stored) return res.json(reply(req.token.id, q.id, JSON.parse(stored.result)));
      let job = grading.get(q.id);
      if (job && job.answer !== answer) return fail(res, "BUSY");
      if (!job) {
        if (!isCurrent(q) || !q.shown_at) return fail(res, "NOT_FOUND");
        if (expired(q)) { close(q); return fail(res, "TIME_UP"); }
        job = { answer, promise: grade(req.token.id, q, answer).finally(() => grading.delete(q.id)) };
        grading.set(q.id, job);
      }
      const result = await job.promise;
      if (!ownQuestion(req.token.id, q.id)) return fail(res, "NOT_FOUND");
      res.json(reply(req.token.id, q.id, result));
    } catch (e) {
      MESSAGES[e.code] ? fail(res, e.code) : next(e);
    }
  });

  // give up the remaining retries, or the question itself when time ran out
  router.post("/next", (req, res) => {
    const q = ownQuestion(req.token.id, req.body?.questionId);
    if (!q) return fail(res, "NOT_FOUND");
    if (grading.has(q.id)) return fail(res, "BUSY");
    if (!q.done && isCurrent(q)) close(q);
    res.json({ ok: true });
  });

  router.use((_req, res) => fail(res, "BAD_REQUEST"));
  router.use((err, req, res, _next) => {
    db.log("SERVER_ERROR", req.token?.id ?? null, `api ${err.name} ${err.code ?? err.status ?? ""}`);
    fail(res, err.status && err.status < 500 ? "BAD_REQUEST" : "SERVER");
  });
  return router;
}
