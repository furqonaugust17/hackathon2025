// Usage: npm run migrate   (memakai DATABASE_URL; jalankan sebagai role pemilik, bukan role aplikasi)
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { migrate } from "../src/migrate.js";

const cfg = loadConfig();
const db = openDb(cfg.databaseUrl, { ssl: cfg.databaseSsl });
console.log("Migrasi baru:", (await migrate(db)).join(", ") || "tidak ada");
await db.close();
