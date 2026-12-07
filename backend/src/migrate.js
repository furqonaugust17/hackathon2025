import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../migrations", import.meta.url));

// Menjalankan file migrations/*.sql yang belum tercatat, urut nama, masing-masing dalam satu transaksi.
export async function migrate(db) {
  await db.sql.unsafe("CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())");
  const applied = [];
  await db.sql.begin(async (t) => {
    await t.unsafe("SELECT pg_advisory_xact_lock(7000)"); // dua proses tidak boleh bermigrasi bersamaan
    const done = new Set((await t.unsafe("SELECT name FROM schema_migrations")).map((r) => r.name));
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      await t.unsafe(readFileSync(`${dir}/${name}`, "utf8"));
      await t.unsafe("INSERT INTO schema_migrations(name) VALUES($1)", [name]);
      applied.push(name);
    }
  });
  return applied;
}
