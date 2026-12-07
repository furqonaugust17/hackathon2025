import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { openaiClient } from "./llm.js";
import { r2Storage } from "./storage.js";

// Dipakai bersama oleh server lokal (src/server.js) dan fungsi Vercel (api/index.js).
export function build(env = process.env) {
  const cfg = loadConfig(env);
  if (!cfg.databaseUrl) throw new Error("DATABASE_URL belum diisi");
  const db = openDb(cfg.databaseUrl, { max: Number(env.DB_POOL_MAX || 1), ssl: cfg.databaseSsl });
  const r2 = cfg.r2;
  const storage = r2.accountId && r2.accessKeyId && r2.secretAccessKey && r2.bucket ? r2Storage(r2)
    : new Proxy({}, { get: () => async () => { throw Object.assign(new Error("R2 belum dikonfigurasi"), { code: "R2_OFF" }); } });
  if (!cfg.llm.baseURL || !cfg.llm.model) console.warn("LLM_BASE_URL / LLM_MODEL belum diisi: pembuatan soal akan gagal.");
  if (cfg.production && cfg.llm.baseURL && !cfg.llm.baseURL.startsWith("https://")) console.warn("LLM_BASE_URL bukan HTTPS: API key dan isi dokumen lewat jaringan tanpa enkripsi (S-52).");
  return { cfg, db, app: createApp({ db, cfg, client: openaiClient(cfg.llm), storage }) };
}
