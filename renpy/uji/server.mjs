// Server uji dengan AI palsu. Pakai: node server.mjs <folder-kerja>
const B = new URL("../../backend", import.meta.url).pathname;
const { createApp } = await import(B + "/src/app.js");
const { openDb } = await import(B + "/src/db.js");
const { sha256 } = await import(B + "/src/security.js");
const { makePdf, goodQuestions } = await import(B + "/test/helpers.js");
import { mkdtempSync, writeFileSync } from "node:fs";
const S = process.argv[2];
const dir = mkdtempSync(S + "/data-");
const db = openDb(dir + "/app.db");
db.run("INSERT INTO tokens(hash,label,quota,created,expires) VALUES(?,?,3,?,?)", sha256("token-uji"), "uji", Date.now(), Date.now() + 1e8);
writeFileSync(S + "/skripsi.pdf", makePdf());
let fails = 0;
const nasty = "[config] {b}x{/b} 【a|b】 %s";
const client = { chat: { completions: { create: async ({ messages }) => {
  await new Promise((r) => setTimeout(r, 700));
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
createApp({ db, client, cfg: { dataDir: dir, production: false, trustProxy: 0, llm: { model: "palsu" } } })
  .listen(3777, "127.0.0.1", () => console.log("siap", dir));
