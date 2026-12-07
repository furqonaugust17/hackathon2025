import { DAY, LIMITS } from "./config.js";
import { ts } from "./db.js";

// S-35: teks PDF, soal, dan jawaban hidup paling lama 24 jam.
// Tanpa tokenId: pembersihan menyeluruh (cron dan pemicu lazy). Dengan tokenId: hanya milik satu pemain,
// dipanggil setiap ia membuka sesi, jadi datanya tidak menunggu pembersih.
export async function purge(db, { now = Date.now(), tokenId = null, storage = null } = {}) {
  const cut = ts(now - LIMITS.retentionMs);
  const own = tokenId ? " AND s.token_id=?" : "";
  const args = tokenId ? [cut, tokenId] : [cut];
  const old = `SELECT s.id FROM sessions s WHERE s.created < ?${own}`;
  await db.tx(async (t) => {
    await t.run(`DELETE FROM answers WHERE question_id IN (SELECT q.id FROM questions q WHERE q.session_id IN (${old}))`, ...args);
    await t.run(`DELETE FROM questions WHERE session_id IN (${old})`, ...args);
    await t.run(`DELETE FROM documents WHERE session_id IN (${old})`, ...args);
    await t.run(`UPDATE sessions SET status='expired' WHERE status IN ('extracted','generating','active') AND created < ?${tokenId ? " AND token_id=?" : ""}`, ...args);
  });
  if (tokenId) return;
  const at = ts(now);
  for (const t of ["credentials", "tickets", "admin_sessions"]) await db.run(`DELETE FROM ${t} WHERE expires < ?`, at);
  await db.run("DELETE FROM rate_limits WHERE until < ?", at);
  await db.run("DELETE FROM once_keys WHERE at < ?", ts(now - DAY));
  await db.run("DELETE FROM events WHERE at < ?", ts(now - 30 * DAY));
  // unggahan yang tidak pernah diselesaikan: hapus objeknya di R2 (aturan siklus hidup bucket adalah lapis kedua)
  const stale = await db.all("UPDATE uploads SET status='failed' WHERE status IN ('pending','processing') AND expires < ? RETURNING id", at);
  for (const u of stale) await storage?.del(u.id).catch(() => {});
  await db.run("DELETE FROM uploads WHERE created < ?", ts(now - DAY));
  await reapStale(db, now);
}

// S-48: sesi yang macet di 'generating' dianggap gagal, supaya pemain bisa mencoba lagi
export const reapStale = (db, now = Date.now()) =>
  db.run("UPDATE sessions SET status='failed' WHERE status='generating' AND gen_started < ?", ts(now - LIMITS.genStaleMs));

// Pembersih lazy: dijalankan paling sering sekali per purgeEveryMs oleh request mana pun.
// Klaim atomik di tabel settings, sehingga hanya satu instance yang menjalankannya.
export async function purgeIfDue(db, storage) {
  const now = Date.now();
  const claimed = await db.run(
    `INSERT INTO settings VALUES('last_purge', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value
     WHERE settings.value::bigint < ?`, String(now), now - LIMITS.purgeEveryMs);
  if (claimed.changes) await purge(db, { now, storage });
}

// Permintaan penghapusan (S-36): menghapus pemain beserta seluruh datanya (cascade). Pemakaian AI dan jejak admin
// tetap, tidak lagi terhubung ke siapa pun, sehingga batas harian dan audit tetap utuh.
export async function deletePlayer(db, tokenId) {
  await db.tx(async (t) => {
    await t.run("UPDATE events SET token_id=NULL WHERE token_id=? AND type IN ('llm','llm_usage','admin')", tokenId);
    await t.run("DELETE FROM events WHERE token_id=?", tokenId);
    await t.run("DELETE FROM tokens WHERE id=?", tokenId);
  });
}
