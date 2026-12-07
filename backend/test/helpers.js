import postgres from "postgres";
import { createApp } from "../src/app.js";
import { openDb, ts } from "../src/db.js";
import { migrate } from "../src/migrate.js";
import { memoryStorage } from "../src/storage.js";
import { randomSecret, sha256 } from "../src/security.js";

export const SENTENCE = "Sistem informasi pengelolaan gadai berbasis web mengurangi kesalahan pencatatan transaksi manual.";

export function makePdf(lines = Array(30).fill(SENTENCE), pages = 1) {
  const objs = [];
  const content = `BT /F1 8 Tf 10 780 Td 10 TL ${lines.map((l) => `(${l}) '`).join(" ")} ET`;
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[2] = `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${5 + i} 0 R`).join(" ")}] >>`;
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  objs[4] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  for (let i = 0; i < pages; i++) objs[5 + i] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>";
  let out = "%PDF-1.4\n";
  const offsets = [];
  for (let i = 1; i < objs.length; i++) { offsets.push(out.length); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

export const goodQuestions = () => ({ questions: Array.from({ length: 5 }, (_, i) => ({ question: `Pertanyaan ${i + 1}?`, referenceAnswer: "Acuan rahasia", keyPoints: ["poin"], chunkIds: [0], evidence: SENTENCE })) });
export const grade = (score) => ({ score, dosen: [{ who: "dosen1", pose: "santai", text: "Baik." }], mahasiswa: { pose: "santai", text: "Siap." } });

export const TEST_DB = process.env.TEST_DATABASE_URL || "postgres://postgres:test@127.0.0.1:54329/postgres";

// Setiap uji memakai skema Postgres sendiri (search_path), dibuang setelah selesai. Perlu: npm run test:db
export async function freshDb(t, max = 4) {
  const schema = `t_${randomSecret(6).replace(/[^a-z0-9]/gi, "x").toLowerCase()}`;
  const admin = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE SCHEMA ${schema}`);
  const db = openDb(TEST_DB, { max, ssl: false, schema });
  await migrate(db);
  t.after(async () => { await db.close(); await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });
  return db;
}

export async function setup(t, cfgExtra = {}, { db: shared } = {}) {
  const db = shared ?? (await freshDb(t));
  const storage = memoryStorage();
  const llm = { calls: [], score: 90, fail: false, delay: 0, reply: null, raw: null };
  const client = { chat: { completions: { create: async (body) => {
    llm.calls.push(body);
    if (llm.delay) await new Promise((r) => setTimeout(r, llm.delay));
    if (llm.fail) throw new Error("provider down");
    const isGrading = body.messages[0].content.startsWith("Kamu menilai");
    const data = llm.reply ?? (isGrading ? grade(llm.score) : goodQuestions());
    return { choices: [{ message: { content: llm.raw ?? JSON.stringify(data) } }], usage: { total_tokens: 10 } };
  } } } };
  const cfg = { production: false, trustProxy: 1, llm: { model: "uji" }, cronSecret: "rahasia-cron-uji", ...cfgExtra };
  const server = createApp({ db, cfg, client, storage }).listen(0);
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  async function addToken(over = {}) {
    const token = randomSecret(24);
    const row = { quota: 3, expires: Date.now() + 1e8, revoked: false, ...over };
    const r = await db.get("INSERT INTO tokens(hash,label,quota,expires,revoked) VALUES(?,?,?,?,?) RETURNING id", sha256(token), "uji", row.quota, ts(row.expires), row.revoked);
    return { token, id: r.id };
  }
  let ip = 1;
  // seperti game versi terbaru; uji versi mengirim header sendiri (null = tanpa header)
  async function call(path, { cred, json, headers = {}, ...opt } = {}) {
    if (!("x-client-version" in headers)) headers["x-client-version"] = "1.0.0";
    if (headers["x-client-version"] === null) delete headers["x-client-version"];
    if (cred) headers.authorization = `Bearer ${cred}`;
    if (json) { headers["content-type"] = "application/json"; opt.body = JSON.stringify(json); opt.method ??= "POST"; }
    const res = await fetch(base + path, { redirect: "manual", ...opt, headers });
    const body = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, body };
  }
  async function login(token) {
    token ??= (await addToken()).token;
    const r = await call("/api/login", { json: { token }, headers: { "x-forwarded-for": `10.0.0.${ip++}` } });
    return r.body.credential;
  }
  const post = async (cred, path, json = {}) => (await call(path, { cred, json })).body;
  // seperti browser: minta URL, PUT ke R2, lalu selesaikan (tanpa membuat soal)
  async function extract(cred, buf = makePdf(), consent = "yes", { put = true, docType } = {}) {
    const init = await post(cred, "/api/uploads/init", { size: buf.length, consent, ...(docType !== undefined && { docType }) });
    if (!init.ok) return init;
    if (put) storage.put(init.uploadId, buf);
    return { ...(await post(cred, "/api/uploads/complete", { uploadId: init.uploadId })), uploadId: init.uploadId };
  }
  // unggah + buat soal; mengembalikan {ok:true} atau kode gagal pertama
  async function upload(cred, buf, consent, opt) {
    const r = await extract(cred, buf, consent, opt);
    return r.ok ? post(cred, "/api/session/generate") : r;
  }
  const session = async (cred) => (await call("/api/session", { cred })).body;
  const answer = async (cred, questionId, text) => (await call("/api/answer", { cred, json: { questionId, answer: text } })).body;
  return { db, storage, llm, base, call, addToken, login, upload, extract, post, session, answer };
}
