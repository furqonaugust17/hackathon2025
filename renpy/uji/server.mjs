// Server uji dengan AI dan R2 palsu, Postgres lokal. Pakai: node server.mjs <folder-kerja>   (butuh: bash backend/scripts/test-db.sh start)
const B = new URL("../../backend", import.meta.url).pathname;
const { createApp } = await import(B + "/src/app.js");
const { openDb } = await import(B + "/src/db.js");
const { migrate } = await import(B + "/src/migrate.js");
const { memoryStorage } = await import(B + "/src/storage.js");
const { sha256, randomSecret } = await import(B + "/src/security.js");
const { makePdf, goodQuestions, TEST_DB } = await import(B + "/test/helpers.js");
const { default: postgres } = await import(B + "/node_modules/postgres/src/index.js");
const { default: express } = await import(B + "/node_modules/express/index.js");
import { writeFileSync } from "node:fs";
const S = process.argv[2];
const schema = `uji_${Date.now()}_${randomSecret(3).replace(/[^a-z0-9]/gi, "x").toLowerCase()}`;
const admin = postgres(TEST_DB, { max: 1, onnotice: () => {} });
await admin.unsafe(`CREATE SCHEMA ${schema}`);
await admin.end();
const db = openDb(TEST_DB, { max: 4, ssl: false, schema });
await migrate(db);
await db.run("INSERT INTO tokens(hash,label,quota,expires) VALUES(?,?,3,?)", sha256("token-uji"), "uji", new Date(Date.now() + 1e8));
writeFileSync(S + "/skripsi.pdf", makePdf());
// R2 palsu: URL unggah menunjuk ke server ini, yang meniru aturan R2 (tipe dan ukuran harus sama dengan yang ditandatangani)
const raw = memoryStorage();
const storage = { ...raw, presignPut: async (key, size) => { await raw.presignPut(key, size); return `http://127.0.0.1:3777/uji-r2/${key}`; } };
let fails = 0;
const nasty = "[config] {b}x{/b} 【a|b】 %s";
const client = { chat: { completions: { create: async ({ messages }) => {
  // penilaian dibuat lebih lama supaya layar "menilai" sempat terfoto
  await new Promise((r) => setTimeout(r, messages[0].content.startsWith("Kamu menilai") ? 2500 : 700));
  let data;
  if (!messages[0].content.startsWith("Kamu menilai")) {
    data = goodQuestions();
    data.questions.forEach((q, i) => (q.question = `Pertanyaan ${i + 1} ${nasty}?`));
  } else {
    const a = /nama="jawaban_mahasiswa">\n([\s\S]*?)\n<\/data/.exec(messages[1].content)[1];
    if (a === "gagal-sekali" && fails++ < 2) throw new Error("palsu");
    const score = a === "salah" ? 10 : a === "sebagian" ? 50 : 90;
    data = { score, dosen: [{ who: "dosen1", pose: "marah-besar", text: nasty }, { who: "dosen3", pose: "puas", text: "Baik." }], mahasiswa: { pose: "percaya-diri", text: nasty } };
  }
  return { choices: [{ message: { content: JSON.stringify(data) } }], usage: { total_tokens: 1 } };
} } } };
// UJI_MANIFEST: isi latest.json palsu untuk skenario pembaruan
const manifestUji = process.env.UJI_MANIFEST ? { manifestUrl: "https://uji.invalid/latest.json", fetch: async () => ({ ok: true, json: async () => JSON.parse(process.env.UJI_MANIFEST) }) } : undefined;
const outer = express();
outer.put("/uji-r2/:key", express.raw({ type: "*/*", limit: "11mb" }), (req, res) => {
  try { raw.put(req.params.key, req.body, req.headers["content-type"]); res.sendStatus(200); } catch { res.sendStatus(403); }
});
outer.use(createApp({ db, client, storage, cfg: { production: false, trustProxy: 0, llm: { model: "palsu" }, update: manifestUji } }));
outer.listen(3777, "127.0.0.1", () => console.log("siap", schema));
