import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";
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

export async function setup(t, cfgExtra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sidang-"));
  const db = openDb(join(dir, "app.db"));
  const llm = { calls: [], score: 90, fail: false, delay: 0, reply: null };
  const client = { chat: { completions: { create: async (body) => {
    llm.calls.push(body);
    if (llm.delay) await new Promise((r) => setTimeout(r, llm.delay));
    if (llm.fail) throw new Error("provider down");
    const isGrading = body.messages[0].content.startsWith("Kamu menilai");
    const data = llm.reply ?? (isGrading ? grade(llm.score) : goodQuestions());
    return { choices: [{ message: { content: JSON.stringify(data) } }], usage: { total_tokens: 10 } };
  } } } };
  const cfg = { dataDir: dir, production: false, trustProxy: 1, llm: { model: "uji" }, ...cfgExtra };
  const server = createApp({ db, cfg, client }).listen(0);
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  function addToken(over = {}) {
    const token = randomSecret(24);
    const row = { quota: 3, expires: Date.now() + 1e8, revoked: 0, ...over };
    const r = db.run("INSERT INTO tokens(hash,label,quota,created,expires,revoked) VALUES(?,?,?,?,?,?)", sha256(token), "uji", row.quota, Date.now(), row.expires, row.revoked);
    return { token, id: Number(r.lastInsertRowid) };
  }
  let ip = 1;
  async function call(path, { cred, json, headers = {}, ...opt } = {}) {
    if (cred) headers.authorization = `Bearer ${cred}`;
    if (json) { headers["content-type"] = "application/json"; opt.body = JSON.stringify(json); opt.method ??= "POST"; }
    const res = await fetch(base + path, { redirect: "manual", ...opt, headers });
    const body = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, body };
  }
  async function login(token = addToken().token) {
    const r = await call("/api/login", { json: { token }, headers: { "x-forwarded-for": `10.0.0.${ip++}` } });
    return r.body.credential;
  }
  async function upload(cred, buf = makePdf(), consent = "yes") {
    const body = new FormData();
    body.append("consent", consent);
    body.append("file", new Blob([buf]), "../../evil.pdf");
    return (await call("/api/session", { cred, method: "POST", body })).body;
  }
  const session = async (cred) => (await call("/api/session", { cred })).body;
  const answer = async (cred, questionId, text) => (await call("/api/answer", { cred, json: { questionId, answer: text } })).body;
  return { db, dir, llm, base, call, addToken, login, upload, session, answer };
}
