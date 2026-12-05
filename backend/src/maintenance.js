import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DAY, LIMITS } from "./config.js";
import { openDb } from "./db.js";

// S-35: PDF text, questions and answers live at most 24 hours.
export function purge(db, now = Date.now()) {
  const old = "SELECT id FROM sessions WHERE created < ?";
  const cut = now - LIMITS.retentionMs;
  db.tx(() => {
    db.run(`DELETE FROM answers WHERE question_id IN (SELECT id FROM questions WHERE session_id IN (${old}))`, cut);
    db.run(`DELETE FROM questions WHERE session_id IN (${old})`, cut);
    db.run(`DELETE FROM documents WHERE session_id IN (${old})`, cut);
    db.run("UPDATE sessions SET status='expired' WHERE status IN ('generating','active') AND created < ?", cut);
    for (const t of ["credentials", "tickets", "admin_sessions"]) db.run(`DELETE FROM ${t} WHERE expires < ?`, now);
    db.run("DELETE FROM events WHERE at < ?", now - 30 * DAY);
  });
}

export function deleteTokenData(db, tokenId) {
  const own = "SELECT id FROM sessions WHERE token_id = ?";
  db.tx(() => {
    db.run(`DELETE FROM answers WHERE question_id IN (SELECT id FROM questions WHERE session_id IN (${own}))`, tokenId);
    db.run(`DELETE FROM questions WHERE session_id IN (${own})`, tokenId);
    db.run(`DELETE FROM documents WHERE session_id IN (${own})`, tokenId);
    db.run("UPDATE sessions SET status='abandoned' WHERE token_id=? AND status IN ('generating','active')", tokenId);
  });
}

// S-34/S-35: backups never contain documents, answers or live credentials.
export function backup(db, dir, keep = 7) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `db-${new Date().toISOString().slice(0, 10)}.sqlite`);
  rmSync(file, { force: true });
  const tmp = file + ".tmp";
  rmSync(tmp, { force: true });
  db.run("VACUUM INTO ?", tmp);
  const copy = openDb(tmp);
  for (const t of ["answers", "questions", "documents", "credentials", "tickets", "admin_sessions"]) copy.run(`DELETE FROM ${t}`);
  copy.run("VACUUM INTO ?", file);
  copy.raw.close();
  for (const f of [tmp, tmp + "-wal", tmp + "-shm"]) rmSync(f, { force: true });
  const files = readdirSync(dir).filter((f) => /^db-.*\.sqlite$/.test(f)).sort();
  for (const f of files.slice(0, -keep)) rmSync(join(dir, f));
  return file;
}
