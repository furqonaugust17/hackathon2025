import express from "express";
import { DAY, HOUR, MINUTE, LIMITS } from "./config.js";
import { dailyUsage } from "./llm.js";
import { deleteTokenData } from "./maintenance.js";
import { cookies, limiter, randomSecret, safeEqual, sha256, verifyPassword, verifyTotp, hashPassword } from "./security.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const date = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const page = (title, body) => `<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/style.css"><main class="wide"><h1>${esc(title)}</h1>${body}</main></html>`;
const table = (heads, rows) => `<div class="scroll"><table><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></div>`;
const loginForm = (msg = "") => page("Login admin", `<p role="alert">${esc(msg)}</p><form method="post" action="/admin/login">
<label>Nama pengguna <input name="username" autocomplete="username" required></label>
<label>Password <input name="password" type="password" autocomplete="current-password" required></label>
<label>Kode 2FA <input name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required></label>
<button>Masuk</button></form>`);

export function adminRouter({ db, cfg }) {
  const router = express.Router();
  const attempts = limiter(10, 15 * MINUTE);
  const cookie = { httpOnly: true, sameSite: "strict", secure: cfg.production, path: "/admin" };
  const dummy = hashPassword(randomSecret());
  router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  router.use(express.urlencoded({ extended: false, limit: "4kb" }));

  router.get("/login", (_req, res) => res.send(loginForm()));
  router.post("/login", async (req, res) => {
    if (!attempts.hit(req.ip)) return res.status(429).send(loginForm("Terlalu banyak percobaan. Tunggu 15 menit."));
    const { username, password, code } = req.body ?? {};
    const a = db.get("SELECT * FROM admins WHERE username=?", String(username ?? ""));
    const passOk = await verifyPassword(String(password ?? ""), a?.password ?? (await dummy));
    const step = a && passOk ? verifyTotp(a.totp, String(code ?? ""), a.totp_step) : null;
    // the conditional update makes a code single-use even under parallel requests
    if (!step || !db.run("UPDATE admins SET totp_step=? WHERE id=? AND totp_step<?", step, a.id, step).changes) {
      db.log("admin_login_fail");
      return res.status(401).send(loginForm("Login gagal."));
    }
    const sid = randomSecret();
    db.run("INSERT INTO admin_sessions VALUES(?,?,?,?)", sha256(sid), a.id, randomSecret(), Date.now() + 2 * HOUR);
    db.log("admin", null, `${a.username}: login`);
    res.cookie("asid", sid, { ...cookie, maxAge: 2 * HOUR }).redirect(303, "/admin");
  });

  // S-27: everything below requires a live admin session; S-25: every POST needs its CSRF token
  router.use((req, res, next) => {
    const sid = cookies(req).asid;
    const s = sid && db.get("SELECT s.*, a.username FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.hash=? AND s.expires>?", sha256(sid), Date.now());
    if (!s) return req.method === "GET" ? res.redirect(303, "/admin/login") : res.status(401).send("Belum login");
    if (req.method !== "GET" && !safeEqual(req.body?._csrf ?? "", s.csrf)) return res.status(403).send("CSRF ditolak");
    req.admin = s;
    next();
  });

  const form = (req, action, inner, button) => `<form method="post" action="${action}"><input type="hidden" name="_csrf" value="${req.admin.csrf}">${inner}<button>${button}</button></form>`;
  const act = (req, what, tokenId = null) => db.log("admin", tokenId, `${req.admin.username}: ${what}`);

  function dashboard(req, notice = "") {
    const u = dailyUsage(db);
    const tokens = db.all("SELECT t.*, (SELECT COALESCE(SUM(ai_tokens),0) FROM events e WHERE e.token_id=t.id) ai FROM tokens t ORDER BY id DESC");
    const events = (where) => table(["Waktu", "Jenis", "Token", "Detail"], db.all(`SELECT * FROM events WHERE ${where} ORDER BY id DESC LIMIT 50`).map((e) => [date(e.at), esc(e.type), e.token_id ?? "-", esc(e.detail)]));
    return page("Dashboard admin", `${notice}
<p>AI hari ini: <b>${u.calls}/${u.limit}</b> panggilan, ${u.aiTokens} token. Status: <b>${u.killed ? "DIMATIKAN" : "aktif"}</b>.</p>
${u.calls >= u.limit * 0.8 ? `<p role="alert">Peringatan: pemakaian mendekati batas harian.</p>` : ""}
${form(req, "/admin/settings", `<label>Batas panggilan harian <input name="daily_limit" type="number" min="0" max="100000" value="${u.limit}" required></label><label><input type="checkbox" name="kill" ${u.killed ? "checked" : ""}> Kill switch (matikan AI)</label>`, "Simpan")}
<h2>Buat token</h2>
${form(req, "/admin/tokens", `<label>Nama <input name="label" maxlength="60" required></label><label>Instagram <input name="instagram" maxlength="60"></label>`, "Buat")}
<h2>Token</h2>
${table(["#", "Nama", "Instagram", "Sisa sesi", "Berlaku sampai", "Token AI", "Status", "Aksi"], tokens.map((t) => [t.id, esc(t.label), esc(t.instagram), t.quota - t.used, date(t.expires), t.ai,
      t.revoked ? "dicabut" : t.expires < Date.now() ? "kedaluwarsa" : "aktif",
      form(req, `/admin/tokens/${t.id}/revoke`, "", "Cabut") + form(req, `/admin/tokens/${t.id}/delete-data`, "", "Hapus data")]))}
${form(req, "/admin/revoke-all", `<label><input type="checkbox" required> Saya yakin</label>`, "Cabut SEMUA token")}
<h2>Error dan peringatan</h2>${events("type IN ('error','warning','gen_fail','login_fail','admin_login_fail')")}
<h2>Aktivitas</h2>${events("type IN ('login','session','admin')")}
${form(req, "/admin/logout", "", "Keluar")}`);
  }

  router.get("/", (req, res) => res.send(dashboard(req)));

  router.post("/tokens", (req, res) => {
    const label = String(req.body.label ?? "").trim().slice(0, 60);
    if (!label) return res.status(400).send(dashboard(req, `<p role="alert">Nama wajib diisi.</p>`));
    const token = randomSecret(24); // S-06: 192 bit, shown once, stored hashed
    const { lastInsertRowid } = db.run("INSERT INTO tokens(hash,label,instagram,quota,created,expires) VALUES(?,?,?,?,?,?)",
      sha256(token), label, String(req.body.instagram ?? "").trim().slice(0, 60), LIMITS.sessionsPerToken, Date.now(), Date.now() + LIMITS.tokenDays * DAY);
    act(req, "buat token", Number(lastInsertRowid));
    res.send(dashboard(req, `<p role="status">Token baru (hanya tampil sekali): <code>${token}</code></p>`));
  });

  function revoke(where, ...args) {
    db.run(`UPDATE tokens SET revoked=1 WHERE ${where}`, ...args);
    db.run(`DELETE FROM credentials WHERE token_id IN (SELECT id FROM tokens WHERE ${where})`, ...args);
  }
  router.post("/tokens/:id/revoke", (req, res) => { revoke("id=?", Number(req.params.id)); act(req, "cabut token", Number(req.params.id)); res.redirect(303, "/admin"); });
  router.post("/tokens/:id/delete-data", (req, res) => { deleteTokenData(db, Number(req.params.id)); act(req, "hapus data", Number(req.params.id)); res.redirect(303, "/admin"); });
  router.post("/revoke-all", (req, res) => { revoke("1=1"); act(req, "cabut semua token"); res.redirect(303, "/admin"); });
  router.post("/settings", (req, res) => {
    const limit = Number(req.body.daily_limit);
    if (Number.isInteger(limit) && limit >= 0 && limit <= 100000) db.setSetting("daily_limit", limit);
    db.setSetting("kill_switch", req.body.kill ? "1" : "0");
    act(req, `pengaturan limit=${db.setting("daily_limit", "default")} kill=${db.setting("kill_switch")}`);
    res.redirect(303, "/admin");
  });
  router.post("/logout", (req, res) => {
    db.run("DELETE FROM admin_sessions WHERE hash=?", req.admin.hash);
    res.clearCookie("asid", cookie).redirect(303, "/admin/login");
  });

  router.use((err, _req, res, _next) => { db.log("error", null, `admin ${err.name}`); res.status(500).send("Kesalahan server"); });
  return router;
}
