import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { createApp } from "../src/app.js";
import { ts } from "../src/db.js";
import { SENTENCE, TEST_DB, freshDb, goodQuestions, makePdf, setup } from "./helpers.js";

const big = (n) => Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(n)]);

test("dua permintaan paralel pada token dengan sisa 1 sesi: hanya satu lolos", async (t) => {
  const s = await setup(t);
  const { token, id } = await s.addToken({ quota: 1 });
  const cred = await s.login(token);
  s.llm.delay = 50;
  const results = await Promise.all(Array.from({ length: 4 }, () => s.upload(cred)));
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal((await s.db.get("SELECT used FROM tokens WHERE id=?", id)).used, 1);
});

test("generate ganda memanggil LLM sekali; kuota tidak berkurang bila gagal; percobaan ulang dibatasi", async (t) => {
  const s = await setup(t);
  const cred = await s.login();
  assert.equal((await s.extract(cred)).ok, true);
  s.llm.delay = 80;
  const r = await Promise.all(Array.from({ length: 5 }, () => s.post(cred, "/api/session/generate")));
  assert.equal(r.filter((x) => x.ok).length, 1);
  assert.equal(s.llm.calls.length, 1);
  assert.deepEqual(r.filter((x) => !x.ok).map((x) => x.code).sort(), ["BUSY", "BUSY", "BUSY", "BUSY"]);

  const b = await setup(t);
  const c2 = await b.login();
  b.llm.fail = true;
  await b.extract(c2);
  for (let i = 0; i < 3; i++) assert.equal((await b.post(c2, "/api/session/generate")).code, "LLM_FAIL");
  assert.equal((await b.session(c2)).canRetry, false);
  assert.equal((await b.post(c2, "/api/session/generate")).code, "LLM_FAIL"); // sudah habis: LLM tidak dipanggil lagi
  assert.equal(b.llm.calls.length, 6); // 3 percobaan x (1 + 1 ulang)
  assert.equal((await b.session(c2)).remaining, 3);
});

test("sesi 'generating' yang macet dianggap gagal dan bisa dicoba lagi", async (t) => {
  const s = await setup(t);
  const cred = await s.login();
  await s.extract(cred);
  await s.db.run("UPDATE sessions SET status='generating', gen_attempts=1, gen_started = now() - interval '10 minutes'");
  const state = await s.session(cred);
  assert.deepEqual([state.status, state.canRetry], ["failed", true]);
  assert.equal((await s.post(cred, "/api/session/generate")).ok, true);
});

test("unggah R2: ukuran dan isi tidak dipercaya dari browser; objek selalu dihapus", async (t) => {
  const s = await setup(t);
  const cred = await s.login();
  const attempt = async (declared, actual) => {
    const init = await s.post(cred, "/api/uploads/init", { size: declared, consent: "yes" });
    assert.equal(init.ok, true);
    s.storage.putUnchecked(init.uploadId, actual); // R2 ternyata tidak menegakkan tanda tangan
    return s.post(cred, "/api/uploads/complete", { uploadId: init.uploadId });
  };
  assert.equal((await attempt(100, big(11 * 1024 * 1024))).code, "FILE_TOO_BIG"); // melewati batas: ditolak sebelum diunduh
  assert.equal((await attempt(5000, makePdf())).code, "BAD_REQUEST"); // beda dari yang diumumkan
  assert.equal((await attempt(14, Buffer.from("bukan pdf ok!!"))).code, "NOT_PDF");
  assert.equal(s.storage.objects.size, 0);
  // browser mengumumkan terlalu besar sejak awal, atau tipe selain PDF: tidak ada URL
  assert.equal((await s.post(cred, "/api/uploads/init", { size: 11 * 1024 * 1024, consent: "yes" })).code, "FILE_TOO_BIG");
  assert.equal((await s.post(cred, "/api/uploads/init", { size: "1", consent: "yes" })).code, "BAD_REQUEST");
  assert.equal((await s.post(cred, "/api/uploads/init", { size: 10 })).code, "CONSENT");
  // URL bertanda tangan hanya sah untuk PDF dengan ukuran yang diumumkan
  const init = await s.post(cred, "/api/uploads/init", { size: 10, consent: "yes" });
  assert.throws(() => s.storage.put(init.uploadId, Buffer.alloc(10), "text/html"));
  assert.throws(() => s.storage.put(init.uploadId, Buffer.alloc(11)));
  assert.equal((await s.post(cred, "/api/uploads/complete", { uploadId: init.uploadId })).code, "NO_FILE");
  assert.equal(s.llm.calls.length, 0);
});

test("unggah R2: satu unggahan aktif, kedaluwarsa, milik orang lain, tanpa token", async (t) => {
  const s = await setup(t);
  const a = await s.login(), b = await s.login();
  // PUT browser gagal (mis. CORS): init berikutnya mengganti unggahan 'pending', URL lama tidak sah lagi
  const lost = await s.post(a, "/api/uploads/init", { size: makePdf().length, consent: "yes" });
  s.storage.putUnchecked(lost.uploadId, makePdf()); // objek yang sempat masuk ikut dibuang saat diganti
  const init = await s.post(a, "/api/uploads/init", { size: makePdf().length, consent: "yes" });
  assert.equal(init.ok, true);
  assert.equal(s.storage.objects.size, 0);
  assert.equal((await s.post(a, "/api/uploads/complete", { uploadId: lost.uploadId })).code, "UPLOAD_INVALID");
  // yang sedang diproses server tetap menahan unggahan baru
  await s.db.run("UPDATE uploads SET status='processing' WHERE id=?", init.uploadId);
  assert.equal((await s.post(a, "/api/uploads/init", { size: 10, consent: "yes" })).code, "BUSY");
  await s.db.run("UPDATE uploads SET status='pending' WHERE id=?", init.uploadId);
  assert.equal((await s.post(b, "/api/uploads/complete", { uploadId: init.uploadId })).code, "UPLOAD_INVALID");
  assert.equal((await s.call("/api/uploads/init", { json: { size: 10, consent: "yes" } })).body.code, "AUTH");
  await s.db.run("UPDATE uploads SET expires = now() - interval '1 minute'");
  s.storage.put(init.uploadId, makePdf());
  assert.equal((await s.post(a, "/api/uploads/complete", { uploadId: init.uploadId })).code, "UPLOAD_INVALID");
  // unggahan kedaluwarsa tidak menahan yang baru, dan objek yatimnya ikut dibuang
  const again = await s.extract(a);
  assert.equal(again.ok, true);
  assert.equal(s.storage.objects.size, 0);
});

test("pekerjaan terjadwal: tanpa rahasia ditolak; dengan rahasia membersihkan", async (t) => {
  const s = await setup(t);
  for (const headers of [{}, { authorization: "Bearer salah" }, { authorization: "rahasia-cron-uji" }])
    assert.equal((await s.call("/api/cron/purge", { headers })).status, 401);
  const none = await setup(t, { cronSecret: undefined });
  assert.equal((await none.call("/api/cron/purge", { headers: { authorization: "Bearer undefined" } })).status, 401);
  const cred = await s.login();
  await s.upload(cred);
  await s.db.run("UPDATE sessions SET created = now() - interval '25 hours'");
  assert.equal((await s.call("/api/cron/purge", { headers: { authorization: "Bearer rahasia-cron-uji" } })).status, 200);
  assert.equal((await s.db.get("SELECT COUNT(*) n FROM documents")).n, 0);
});

test("pembersihan lazy: permintaan pemain lain menghapus data kedaluwarsa tanpa cron", async (t) => {
  const s = await setup(t);
  const a = await s.login();
  await s.upload(a);
  await s.db.run("UPDATE sessions SET created = now() - interval '25 hours'");
  await s.db.run("DELETE FROM settings WHERE key='last_purge'"); // pembersih berjalan paling sering tiap 15 menit
  const other = await setup(t, {}, { db: s.db }); // instance lain, batas per-instance masih kosong
  await other.session(await other.login());
  assert.equal((await s.db.get("SELECT COUNT(*) n FROM documents")).n, 0);
});

test("tanpa state di memori: dua instance berbagi sesi dan blokir", async (t) => {
  const a = await setup(t);
  const b = await setup(t, {}, { db: a.db });
  const { token } = await a.addToken();
  const r = await a.call("/api/login", { json: { token }, headers: { "x-forwarded-for": "9.9.9.9" } });
  const cred = r.body.credential;
  assert.equal((await b.session(cred)).status, "none"); // kredensial dari instance A sah di instance B
  assert.equal((await a.extract(cred)).ok, true);
  assert.equal((await b.upload(cred)).code, "SESSION_OPEN");
  for (let i = 0; i < 3; i++) await a.call("/api/login", { json: { token: "salah" }, headers: { "x-forwarded-for": "7.7.7.7" } });
  for (let i = 0; i < 2; i++) await b.call("/api/login", { json: { token: "salah" }, headers: { "x-forwarded-for": "7.7.7.7" } });
  assert.equal((await a.call("/api/login", { json: { token }, headers: { "x-forwarded-for": "7.7.7.7" } })).body.code, "RATE_LIMIT");
  assert.equal((await b.call("/api/login", { json: { token }, headers: { "x-forwarded-for": "7.7.7.7" } })).body.code, "RATE_LIMIT");
});

test("batas token AI dicadangkan atomik: panggilan paralel tidak menembus batas", async (t) => {
  const s = await setup(t);
  await s.db.setSetting("daily_tokens", "7000"); // satu cadangan 6000: paling banyak dua panggilan sekaligus
  const creds = [];
  for (let i = 0; i < 4; i++) { const c = await s.login(); await s.extract(c); creds.push(c); }
  s.llm.delay = 150;
  const r = await Promise.all(creds.map((c) => s.post(c, "/api/session/generate")));
  assert.equal(r.filter((x) => x.ok).length, 2);
  assert.equal(r.filter((x) => x.code === "DAILY_LIMIT").length, 2);
  assert.equal(s.llm.calls.length, 2);
  assert.equal((await s.db.get("SELECT COALESCE(SUM(ai_tokens),0) n FROM events")).n, 20); // cadangan diganti pemakaian nyata
});

test("database tidak terjangkau: pesan jelas ke pemain, tanpa detail", async (t) => {
  const down = async () => { throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432 password=hunter2"), { code: "CONNECT_TIMEOUT" }); };
  const server = createApp({ db: { get: down, all: down, run: down, log: down, setting: down, tx: down }, cfg: { trustProxy: 1, llm: {} }, client: {}, storage: {} }).listen(0);
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "x" }) });
  const body = await res.json();
  assert.equal(body.code, "DB_DOWN");
  assert.ok(!JSON.stringify(body).includes("hunter2"));
});

test("RLS aktif dan role aplikasi berhak minimal (S-45, S-46)", async (t) => {
  const db = await freshDb(t);
  const schema = (await db.get("SELECT current_schema() s")).s;
  const owner = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  t.after(async () => {
    for (const r of ["sidang_app", "anon_uji"]) await owner.unsafe(`DROP OWNED BY ${r}`).then(() => owner.unsafe(`DROP ROLE ${r}`)).catch(() => {});
    await owner.end();
  });
  for (const r of ["sidang_app", "anon_uji"]) await owner.unsafe(`DROP OWNED BY ${r}`).then(() => owner.unsafe(`DROP ROLE ${r}`)).catch(() => {});
  assert.equal((await db.all("SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind='r' AND NOT c.relrowsecurity AND c.relname <> 'schema_migrations'")).length, 0, "semua tabel punya RLS");
  await db.run("INSERT INTO tokens(hash,label,quota,expires) VALUES('h','x',1,now())");

  // seperti role anon Supabase: boleh membaca tabel, tetapi tanpa policy tidak melihat apa pun
  await owner.unsafe(`CREATE ROLE anon_uji NOLOGIN; GRANT USAGE ON SCHEMA ${schema} TO anon_uji; GRANT ALL ON ALL TABLES IN SCHEMA ${schema} TO anon_uji`);
  const asAnon = (fn) => owner.begin(async (tx) => { await tx.unsafe(`SET LOCAL search_path=${schema}`); await tx.unsafe("SET LOCAL ROLE anon_uji"); return fn(tx); });
  assert.equal((await asAnon((tx) => tx.unsafe("SELECT COUNT(*)::int n FROM tokens")))[0].n, 0);
  await assert.rejects(asAnon((tx) => tx.unsafe("INSERT INTO tokens(hash,label,quota,expires) VALUES('h2','x',1,now())")), /row-level security/);

  // role aplikasi dibuat dari skrip di repo
  const sql = readFileSync(new URL("../scripts/create-app-role.sql", import.meta.url), "utf8").replace(":pw", "'pw-uji-sidang'");
  await owner.begin(async (tx) => { await tx.unsafe(`SET LOCAL search_path=${schema}`); await tx.unsafe(sql); });
  const url = new URL(TEST_DB); url.username = "sidang_app"; url.password = "pw-uji-sidang";
  const app = postgres(url.href, { max: 1, prepare: false, onnotice: () => {}, connection: { search_path: schema } });
  t.after(() => app.end());
  assert.equal((await app.unsafe("SELECT COUNT(*)::int n FROM tokens"))[0].n, 1);
  await app.unsafe("UPDATE tokens SET used=0");
  await assert.rejects(app.unsafe("SELECT * FROM schema_migrations"), /permission denied/);
  await assert.rejects(app.unsafe("CREATE TABLE ulah(x int)"), /permission denied/);
  await assert.rejects(app.unsafe("DROP TABLE tokens"), /must be owner/);
  await assert.rejects(app.unsafe("ALTER TABLE tokens DISABLE ROW LEVEL SECURITY"), /must be owner/);
});

test("kuota atomik dan satu sesi terbuka dijamin database, bukan hanya kode", async (t) => {
  const db = await freshDb(t);
  const { id } = await db.get("INSERT INTO tokens(hash,label,quota,expires) VALUES('h','x',1,?) RETURNING id", ts(Date.now() + 1e6));
  await assert.rejects(db.run("UPDATE tokens SET used=2 WHERE id=?", id), /check constraint/);
  await db.run("INSERT INTO sessions(id,token_id,status) VALUES('a',?,'active')", id);
  await assert.rejects(db.run("INSERT INTO sessions(id,token_id,status) VALUES('b',?,'extracted')", id), /one_open_session/);
  await db.run("INSERT INTO sessions(id,token_id,status) VALUES('c',?,'failed')", id); // sesi yang sudah selesai tidak dihitung
  await db.run("DELETE FROM tokens WHERE id=?", id);
  assert.equal((await db.get("SELECT COUNT(*) n FROM sessions")).n, 0); // hapus pemain menghapus turunannya
});

test("log tidak memuat isi dokumen, jawaban, atau URL bertanda tangan (S-28, S-55)", async (t) => {
  const s = await setup(t);
  const cred = await s.login();
  const init = await s.post(cred, "/api/uploads/init", { size: makePdf().length, consent: "yes" });
  s.storage.put(init.uploadId, makePdf());
  await s.post(cred, "/api/uploads/complete", { uploadId: init.uploadId });
  await s.post(cred, "/api/session/generate");
  const q = (await s.session(cred)).question;
  s.llm.fail = true;
  await s.answer(cred, q.id, "jawaban-rahasia-pemain");
  const dump = JSON.stringify(await s.db.all("SELECT * FROM events"));
  for (const secret of ["jawaban-rahasia-pemain", SENTENCE.slice(0, 30), init.uploadId, cred, "provider down"]) assert.ok(!dump.includes(secret), secret);
});

test("halaman unggah mengizinkan PUT hanya ke origin R2 milik proyek", async (t) => {
  const s = await setup(t, { r2: { accountId: "abc123" } });
  const csp = (await s.call("/")).headers.get("content-security-policy");
  assert.match(csp, /connect-src 'self' https:\/\/abc123\.r2\.cloudflarestorage\.com(;|$)/);
  assert.ok(!(await s.call("/admin/login")).headers.get("content-security-policy").includes("r2.cloudflarestorage"));
});

test("URL unggah R2: tipe dan ukuran ikut ditandatangani, berlaku 5 menit, gaya path (S-42)", async () => {
  const { r2Storage } = await import("../src/storage.js");
  const url = new URL(await r2Storage({ accountId: "acc123", accessKeyId: "AKIAUJI", secretAccessKey: "rahasia-uji", bucket: "sidang-pdf" }).presignPut("kunci-acak", 12345));
  assert.equal(url.origin + url.pathname, "https://acc123.r2.cloudflarestorage.com/sidang-pdf/kunci-acak");
  assert.deepEqual(url.searchParams.get("X-Amz-SignedHeaders").split(";"), ["content-length", "content-type", "host"]);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
});

test("kutipan benar tetapi nomor chunk salah dari model: diterima dan nomornya dikoreksi server", async (t) => {
  const s = await setup(t);
  const lines = Array.from({ length: 60 }, (_, i) => `Bagian nomor ${i} membahas topik khusus nomor ${i} secara rinci dan lengkap`);
  const reply = goodQuestions();
  reply.questions.forEach((q) => { q.evidence = lines[1]; q.chunkIds = [2]; }); // kutipan ada di chunk 0, model menyebut chunk 2
  s.llm.reply = reply;
  const cred = await s.login();
  await s.extract(cred, makePdf(lines));
  assert.equal((await s.post(cred, "/api/session/generate")).ok, true);
  const q = JSON.parse((await s.db.get("SELECT data FROM questions ORDER BY idx LIMIT 1")).data);
  assert.deepEqual(q.chunkIds, [0]);
  // kutipan yang berbeda satu kata dari dokumen tetap ditolak
  const bad = goodQuestions();
  bad.questions[0].evidence = lines[1].replace("khusus", "umum");
  s.llm.reply = bad;
  const c2 = await s.login();
  await s.extract(c2, makePdf(lines));
  assert.equal((await s.post(c2, "/api/session/generate")).code, "LLM_FAIL");
});

test("rubrik penilaian: berdasarkan makna dokumen, bukan kata-kata, dengan ambang yang sama", async (t) => {
  const s = await setup(t);
  const cred = await s.login();
  await s.upload(cred);
  await s.answer(cred, (await s.session(cred)).question.id, "jawaban");
  const system = s.llm.calls.at(-1).messages[0].content;
  for (const text of ["MAKNA, bukan kata-kata", "kutipan_dokumen adalah sumber kebenaran", "75 atau lebih", "40 sampai 74", "di bawah 40", "tidak perlu lengkap"]) assert.ok(system.includes(text), text);
});

// ---- jenis dokumen: skripsi atau proposal ----
import { TOPICS } from "../src/quiz.js";

const proposalLines = [
  "Latar belakang penelitian ini adalah rendahnya minat belajar anak terhadap materi hewan di sekolah dasar",
  "Rumusan masalah penelitian ini adalah bagaimana merancang game edukasi yang menarik bagi anak usia dini",
  "Tujuan penelitian ini adalah membangun aplikasi klasifikasi sketsa hewan berbasis perangkat Android",
  "Tinjauan pustaka membahas convolutional neural network dan arsitektur MobileNetV2 untuk perangkat mobile",
  "Metode yang dipilih adalah transfer learning karena data penelitian yang tersedia relatif terbatas jumlahnya",
  "Rencana penelitian dibagi menjadi empat tahap dengan jadwal enam bulan dari pengumpulan data sampai pengujian",
];
const proposalQuestions = () => ({ questions: proposalLines.concat(proposalLines[0]).slice(0, 5).map((line, i) => ({
  question: ["Mengapa penelitian ini perlu dilakukan?", "Apa rumusan masalahnya?", "Apa tujuan penelitian?", "Mengapa memilih MobileNetV2?", "Bagaimana rencana dan jadwal penelitian?"][i],
  referenceAnswer: "Acuan rahasia", keyPoints: ["poin"], chunkIds: [0], evidence: line })) });

test("docType: hanya thesis atau proposal; selain itu ditolak sebelum URL unggah terbit", async (t) => {
  const s = await setup(t);
  const cred = await s.login();
  for (const bad of ["skripsi", "", "THESIS", "Proposal", null, 5, ["thesis"], { x: 1 }, true]) {
    const r = await s.post(cred, "/api/uploads/init", { size: 100, consent: "yes", docType: bad });
    assert.equal(r.code, "BAD_DOC_TYPE", JSON.stringify(bad));
  }
  assert.equal((await s.db.get("SELECT COUNT(*) n FROM uploads")).n, 0);
  const ok = await s.login(); // token lain: percobaan tidak valid di atas ikut menghabiskan batas unggah token pertama
  for (const [value, saved] of [[undefined, "thesis"], ["thesis", "thesis"], ["proposal", "proposal"]]) {
    const r = await s.extract(ok, makePdf(), "yes", { docType: value });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await s.db.get("SELECT doc_type FROM sessions ORDER BY seq DESC LIMIT 1")).doc_type, saved, String(value));
    await s.post(ok, "/api/session/abandon");
  }
});

test("docType tersimpan di sesi dan menentukan prompt soal dan penilaian; client tidak bisa mengubahnya setelah init", async (t) => {
  const s = await setup(t);
  const cred = await s.login();
  const init = await s.post(cred, "/api/uploads/init", { size: makePdf().length, consent: "yes", docType: "proposal" });
  s.storage.put(init.uploadId, makePdf());
  await s.post(cred, "/api/uploads/complete", { uploadId: init.uploadId, docType: "thesis" }); // diabaikan
  assert.equal((await s.db.get("SELECT doc_type FROM sessions")).doc_type, "proposal");
  assert.equal((await s.post(cred, "/api/session/generate", { docType: "thesis" })).ok, true);
  const gen = s.llm.calls[0].messages[0].content;
  assert.ok(gen.includes(TOPICS.proposal) && gen.includes("DILARANG menanyakan hasil, temuan, atau kesimpulan"));
  assert.ok(!/hasil|temuan|kesimpulan/i.test(TOPICS.proposal), "daftar topik proposal tidak memuat hasil/temuan/kesimpulan");
  await s.answer(cred, (await s.session(cred)).question.id, "jawaban");
  assert.ok(s.llm.calls.at(-1).messages[0].content.includes("PROPOSAL penelitian: penelitian belum dilaksanakan"));

  // skripsi: perilaku seperti sebelumnya, tanpa larangan dan tanpa catatan proposal
  const b = await setup(t);
  const c2 = await b.login();
  assert.equal((await b.upload(c2, undefined, undefined, { docType: "thesis" })).ok, true);
  const thesis = b.llm.calls[0].messages[0].content;
  assert.ok(thesis.includes("latar belakang, metode, hasil, temuan, dan kesimpulan") && !thesis.includes("DILARANG"));
  await b.answer(c2, (await b.session(c2)).question.id, "jawaban");
  assert.ok(!b.llm.calls.at(-1).messages[0].content.includes("PROPOSAL"));
});

test("proposal: PDF contoh menghasilkan 5 pertanyaan valid; pertanyaan tentang hasil/kesimpulan ditolak", async (t) => {
  const s = await setup(t);
  s.llm.reply = proposalQuestions();
  const cred = await s.login();
  const first = await s.upload(cred, makePdf(proposalLines.concat(proposalLines, proposalLines)), "yes", { docType: "proposal" });
  assert.equal(first.ok, true, JSON.stringify(first));
  const qs = (await s.db.all("SELECT data FROM questions ORDER BY idx")).map((r) => JSON.parse(r.data));
  assert.equal(qs.length, 5);
  assert.ok(qs.every((q) => !/hasil|temuan|kesimpulan/i.test(q.question)));
  assert.equal((await s.session(cred)).question.number, 1);

  // model tetap bertanya soal kesimpulan: ditolak untuk proposal, diterima untuk skripsi
  const bad = proposalQuestions();
  bad.questions[2].question = "Apa kesimpulan penelitian ini?";
  const p = await setup(t);
  p.llm.reply = bad;
  assert.equal((await p.upload(await p.login(), makePdf(proposalLines.concat(proposalLines, proposalLines)), "yes", { docType: "proposal" })).code, "LLM_FAIL");
  const th = await setup(t);
  th.llm.reply = bad;
  assert.equal((await th.upload(await th.login(), makePdf(proposalLines.concat(proposalLines, proposalLines)), "yes", { docType: "thesis" })).ok, true);
});

test("JSON lengkap dengan kurung berlebih di belakangnya tetap dibaca; JSON rusak sungguhan ditolak", async (t) => {
  const s = await setup(t);
  s.llm.raw = `Berikut hasilnya:\n${JSON.stringify(goodQuestions())}]}`;
  assert.equal((await s.upload(await s.login())).ok, true);
  const b = await setup(t);
  b.llm.raw = `{"questions":[{"question":"rusak" "referenceAnswer":"x"}]}`;
  assert.equal((await b.upload(await b.login())).code, "LLM_FAIL");
});

test("kill switch menolak unggahan sebelum URL terbit; tetap menolak pembuatan soal", async (t) => {
  const s = await setup(t);
  const cred = await s.login();
  await s.db.setSetting("kill_switch", "1");
  assert.equal((await s.post(cred, "/api/uploads/init", { size: 100, consent: "yes" })).code, "AI_OFF");
  assert.equal((await s.db.get("SELECT COUNT(*) n FROM uploads")).n, 0);
  await s.db.setSetting("kill_switch", "0");
  assert.equal((await s.extract(cred)).ok, true);
  await s.db.setSetting("kill_switch", "1"); // dimatikan di tengah jalan
  assert.equal((await s.post(cred, "/api/session/generate")).code, "AI_OFF");
  assert.equal(s.llm.calls.length, 0);
});
