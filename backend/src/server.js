import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "./app.js";
import { DAY, HOUR, loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { openaiClient } from "./llm.js";
import { backup, purge } from "./maintenance.js";

const cfg = loadConfig();
mkdirSync(cfg.dataDir, { recursive: true });
const db = openDb(join(cfg.dataDir, "app.db"));

const every = (ms, name, job) => {
  const run = () => { try { job(); } catch (e) { db.log("SERVER_ERROR", null, `${name} ${e.name}`); } };
  run();
  setInterval(run, ms).unref();
};
every(HOUR / 4, "purge", () => purge(db));
every(DAY, "backup", () => backup(db, join(cfg.dataDir, "backups")));

if (!cfg.llm.baseURL || !cfg.llm.model) console.warn("LLM_BASE_URL / LLM_MODEL belum diisi: pembuatan soal akan gagal.");
createApp({ db, cfg, client: openaiClient(cfg.llm) }).listen(cfg.port, () => console.log(`Server di port ${cfg.port}`));
