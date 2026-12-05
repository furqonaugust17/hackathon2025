import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tokens(id INTEGER PRIMARY KEY, hash TEXT UNIQUE NOT NULL, label TEXT NOT NULL,
  instagram TEXT NOT NULL DEFAULT '', quota INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS credentials(hash TEXT PRIMARY KEY, token_id INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tickets(hash TEXT PRIMARY KEY, token_id INTEGER NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, token_id INTEGER NOT NULL, status TEXT NOT NULL,
  created INTEGER NOT NULL, average REAL, passed INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_session ON sessions(token_id) WHERE status IN ('generating','active');
CREATE TABLE IF NOT EXISTS documents(session_id TEXT PRIMARY KEY, chunks TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS questions(id TEXT PRIMARY KEY, session_id TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, shown_at INTEGER);
CREATE TABLE IF NOT EXISTS answers(question_id TEXT NOT NULL, answer TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL,
  PRIMARY KEY(question_id, answer));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, type TEXT NOT NULL, token_id INTEGER,
  detail TEXT NOT NULL DEFAULT '', ai_tokens INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
  totp TEXT NOT NULL, totp_step INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS admin_sessions(hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=5000;");
  db.exec(SCHEMA);
  const columns = db.prepare("PRAGMA table_info(events)").all().map((c) => c.name);
  if (!columns.includes("cost")) db.exec("ALTER TABLE events ADD COLUMN cost INTEGER NOT NULL DEFAULT 0");
  if (!columns.includes("step")) db.exec("ALTER TABLE events ADD COLUMN step TEXT NOT NULL DEFAULT ''");
  const q = (sql) => db.prepare(sql);
  return {
    raw: db,
    get: (sql, ...a) => q(sql).get(...a),
    all: (sql, ...a) => q(sql).all(...a),
    run: (sql, ...a) => q(sql).run(...a),
    // fn must be synchronous
    tx(fn) {
      db.exec("BEGIN IMMEDIATE");
      try { const r = fn(); db.exec("COMMIT"); return r; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    // aiTokens counts towards the daily total; cost and step only describe one activity row
    log(type, tokenId = null, detail = "", aiTokens = 0, { cost = 0, step = "" } = {}) {
      q("INSERT INTO events(at,type,token_id,detail,ai_tokens,cost,step) VALUES(?,?,?,?,?,?,?)").run(Date.now(), type, tokenId, String(detail).slice(0, 200), aiTokens, cost, step);
    },
    setting: (key, fallback) => q("SELECT value FROM settings WHERE key=?").get(key)?.value ?? fallback,
    setSetting: (key, value) => q("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value)),
  };
}
