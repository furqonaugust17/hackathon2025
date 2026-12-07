import { ts } from "./db.js";

// S-47: pembatas laju disimpan di Postgres dan dipakai bersama semua instance serverless.
// hit() menaikkan hitungan; blocked() hanya membaca. Satu pernyataan atomik per hit().
export function limiter(db, name, max, windowMs) {
  const k = (key) => `${name}:${key}`;
  return {
    hit: async (key) => (await db.get(
      `INSERT INTO rate_limits(key,n,until) VALUES($1,1,$2)
       ON CONFLICT(key) DO UPDATE SET n = CASE WHEN rate_limits.until < now() THEN 1 ELSE rate_limits.n + 1 END,
         until = CASE WHEN rate_limits.until < now() THEN EXCLUDED.until ELSE rate_limits.until END
       RETURNING n`, k(key), ts(Date.now() + windowMs))).n <= max,
    blocked: async (key) => !!(await db.get("SELECT 1 AS x FROM rate_limits WHERE key=? AND until>now() AND n>=?", k(key), max)),
  };
}
