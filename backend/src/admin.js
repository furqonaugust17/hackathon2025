// Server-rendered dashboard following docs/design/admin-panel.dc.html. No JavaScript: confirmations are a second click.
import express from "express";
import { DAY, HOUR, MINUTE, LIMITS, TZ_MS, dayStart } from "./config.js";
import { dailyUsage } from "./llm.js";
import { deleteTokenData } from "./maintenance.js";
import { cookies, limiter, randomSecret, safeEqual, sha256, verifyPassword, verifyTotp, hashPassword } from "./security.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const wib = (ms, options) => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", ...options }).format(ms);
const day = (ms) => wib(ms, { day: "numeric", month: "short" });
const clock = (ms) => wib(ms, { hour: "2-digit", minute: "2-digit" });
const when = (ms) => (ms >= dayStart() ? clock(ms) : `${day(ms)} ${clock(ms)}`);
const short = (n) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace(/\.0$/, "").replace(".", ",")}k`);

// event type -> level shown on the log page; types not listed are not log entries
const LEVELS = {
  LLM_TIMEOUT: "Error", LLM_BAD_JSON: "Error", LLM_ERROR: "Error", SERVER_ERROR: "Error", gen_fail: "Error", error: "Error",
  AUTH_BLOCKED: "Peringatan", AI_LIMIT_NEAR: "Peringatan", login_fail: "Peringatan", admin_login_fail: "Peringatan", warning: "Peringatan",
  PDF_NO_TEXT: "Peringatan", PDF_BAD_PDF: "Peringatan", PDF_TOO_MANY_PAGES: "Peringatan", PDF_TEXT_TOO_LONG: "Peringatan",
  SESSION_DONE: "Info", admin: "Info",
};
const ACTIVITY = ["login", "session", "answer", "SESSION_DONE", "gen_fail", ...Object.keys(LEVELS).filter((t) => t.startsWith("PDF_"))];
const marks = (list) => list.map(() => "?").join(",");

const TABS = [["/admin", "Ringkasan"], ["/admin/tokens", "Token pemain"], ["/admin/activity", "Aktivitas"], ["/admin/logs", "Log dan error"]];

const document = (title, body) => `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} - Panel admin</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@600;700&display=swap"><link rel="stylesheet" href="/admin.css"></head><body>${body}</body></html>`;

const loginPage = (msg = "") => document("Login", `<main class="login"><form class="card stack" method="post" action="/admin/login">
<h1>Sidang Skripsi</h1><div class="muted">Panel admin</div><p class="error" role="alert">${esc(msg)}</p>
<label class="field">Nama pengguna<input name="username" autocomplete="username" required></label>
<label class="field">Password<input name="password" type="password" autocomplete="current-password" required></label>
<label class="field">Kode 2FA<input name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required></label>
<button class="primary">Masuk</button></form></main>`);

const table = (heads, rows, empty) => `<div class="card scroll"><table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${
  rows.length ? rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${heads.length}" class="muted">${empty}</td></tr>`}</tbody></table></div>`;

export function adminRouter({ db, cfg }) {
  const router = express.Router();
  const attempts = limiter(10, 15 * MINUTE);
  const cookie = { httpOnly: true, sameSite: "strict", secure: cfg.production, path: "/admin" };
  const dummy = hashPassword(randomSecret());
  router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  router.use(express.urlencoded({ extended: false, limit: "4kb" }));

  router.get("/login", (_req, res) => res.send(loginPage()));
  router.post("/login", async (req, res) => {
    if (!attempts.hit(req.ip)) return res.status(429).send(loginPage("Terlalu banyak percobaan. Tunggu 15 menit."));
    const { username, password, code } = req.body ?? {};
    const a = db.get("SELECT * FROM admins WHERE username=?", String(username ?? ""));
    const passOk = await verifyPassword(String(password ?? ""), a?.password ?? (await dummy));
    const step = a && passOk ? verifyTotp(a.totp, String(code ?? ""), a.totp_step) : null;
    // the conditional update makes a code single-use even under parallel requests
    if (!step || !db.run("UPDATE admins SET totp_step=? WHERE id=? AND totp_step<?", step, a.id, step).changes) {
      db.log("admin_login_fail", null, "Login admin gagal");
      return res.status(401).send(loginPage("Login gagal."));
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

  const form = (req, action, inner, attrs = "") => `<form method="post" action="${action}" ${attrs}><input type="hidden" name="_csrf" value="${req.admin.csrf}">${inner}</form>`;
  const act = (req, what, tokenId = null) => db.log("admin", tokenId, `${req.admin.username}: ${what}`);
  // only the dashboard's own pages are accepted as a place to return to
  const back = (req) => (TABS.some(([href]) => href === req.body.back) ? req.body.back : "/admin");

  function layout(req, path, body) {
    const [, title] = TABS.find(([href]) => href === path);
    const { killed } = dailyUsage(db);
    const toggle = killed
      ? form(req, "/admin/ai", `<input type="hidden" name="back" value="${path}"><input type="hidden" name="on" value="1"><button class="danger">Nyalakan AI</button>`)
      : req.query.askAi
        ? form(req, "/admin/ai", `<input type="hidden" name="back" value="${path}"><input type="hidden" name="on" value="0"><button class="danger solid">Yakin matikan semua?</button>`)
        : `<a class="button danger" href="${path}?askAi=1">Matikan AI</a>`;
    return document(title, `<div class="shell"><nav aria-label="Menu admin"><div class="brand">Sidang Skripsi</div><div class="sub">Panel admin</div>
${TABS.map(([href, name]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ""}>${name}</a>`).join("")}
<div class="who">Masuk sebagai ${esc(req.admin.username)}${form(req, "/admin/logout", "<button>Keluar</button>")}</div></nav>
<main><header><h1>${title}</h1><div class="row"><span class="pill ${killed ? "bad" : "good"}">${killed ? "AI dimatikan" : "AI menyala"}</span>${toggle}</div></header>${body}</main></div>`);
  }

  const activeTokens = () => db.all("SELECT * FROM tokens WHERE revoked=0 AND expires>?", Date.now());
  const playing = () => activeTokens().filter((t) => t.used < t.quota);

  function attention(u) {
    const since = Date.now() - DAY, items = [];
    const count = (where) => db.get(`SELECT COUNT(*) n FROM events WHERE at>? AND ${where}`, since).n;
    if (u.killed) items.push("<strong>AI dimatikan.</strong> Pemain tidak bisa membuat soal atau dinilai.");
    if (u.aiTokens >= u.limit * 0.8) items.push("<strong>Pemakaian token AI</strong> mendekati batas harian.");
    for (const t of playing().filter((t) => t.expires < Date.now() + 2 * DAY))
      items.push(`<strong>Token ${esc(t.label)}</strong> berakhir ${day(t.expires)} ${clock(t.expires)}, sisa ${t.quota - t.used} sesi.`);
    const blocked = count("type='AUTH_BLOCKED'");
    if (blocked) items.push(`<strong>${blocked} alamat IP diblokir sementara</strong> karena token salah berulang.`);
    const rejected = count("type LIKE 'PDF\\_%' ESCAPE '\\'");
    if (rejected) items.push(`<strong>${rejected} PDF ditolak</strong> dalam 24 jam.`);
    return (items.length ? items : ["Tidak ada yang perlu ditindaklanjuti."]).map((i) => `<p class="note">${i}</p>`).join("");
  }

  router.get("/", (req, res) => {
    const u = dailyUsage(db);
    const tokens = activeTokens();
    const sum = (key) => tokens.reduce((n, t) => n + t[key], 0);
    const errors = Object.keys(LEVELS).filter((t) => LEVELS[t] === "Error");
    const errorCount = db.get(`SELECT COUNT(*) n FROM events WHERE at>? AND type IN (${marks(errors)})`, Date.now() - DAY, ...errors).n;
    const percent = u.limit ? Math.min(100, Math.round((u.aiTokens / u.limit) * 100)) : 100;
    const days = Array.from({ length: 7 }, (_, i) => {
      const from = dayStart() - (6 - i) * DAY;
      return { name: wib(from, { weekday: "short" }), n: db.get("SELECT COALESCE(SUM(ai_tokens),0) n FROM events WHERE at>=? AND at<?", from, from + DAY).n };
    });
    const top = Math.max(1, ...days.map((d) => d.n));
    const stat = (name, value, extra = "") => `<div class="card"><div class="muted">${name}</div><div class="big">${value}</div>${extra}</div>`;
    res.send(layout(req, "/admin", `<div class="grid">
${stat("Token aktif", `${playing().length} <small>dari ${LIMITS.maxPlayers}</small>`)}
${stat("Sesi terpakai", `${sum("used")} <small>dari ${sum("quota")}</small>`)}
${stat("Token AI hari ini", `${short(u.aiTokens)} <small>batas ${short(u.limit)}</small>`, `<div class="meter" role="img" aria-label="${percent} persen dari batas harian"><div style="width:${percent}%"></div></div>`)}
${stat("Error 24 jam", `<span class="${errorCount ? "error" : ""}">${errorCount}</span>`, `<a href="/admin/logs?level=Error">Lihat log error</a>`)}
</div><div class="row stretch">
<section class="card wide"><h2>Pemakaian token AI, 7 hari</h2><div class="chart">${days.map((d) => `<div><span>${short(d.n)}</span><div class="bar" style="height:${Math.round((d.n / top) * 126)}px"></div><span>${d.name}</span></div>`).join("")}</div></section>
<section class="card side"><h2>Perlu perhatian</h2>${attention(u)}</section></div>
<section class="card"><h2>Batas harian</h2>${form(req, "/admin/settings", `<label class="field">Batas token AI per hari (reset 00.00 WIB)<input name="daily_tokens" type="number" min="0" max="100000000" value="${u.limit}" required></label><button class="primary">Simpan</button>`, 'class="row end"')}
<div class="muted">Panggilan AI hari ini: ${u.calls} dari ${LIMITS.dailyLlmCalls} (pengaman bila penyedia tidak melaporkan token).</div></section>`));
  });

  function tokensPage(req, { token = "", error = "" } = {}) {
    const now = Date.now();
    const rows = db.all("SELECT * FROM tokens ORDER BY id DESC").map((t) => {
      const [status, look] = t.revoked ? ["Dicabut", "bad"] : t.expires < now ? ["Kedaluwarsa", "off"] : t.used >= t.quota ? ["Kuota habis", "off"] : ["Aktif", "good"];
      const confirm = (kind, label, action) => req.query[kind] === String(t.id)
        ? form(req, `/admin/tokens/${t.id}/${action}`, `<button class="danger solid">Yakin ${label.toLowerCase()}?</button>`)
        : `<a class="button" href="/admin/tokens?${kind}=${t.id}">${label}</a>`;
      return [`<strong>${esc(t.label)}</strong>`, esc(t.instagram) || "-", `${t.quota - t.used} dari ${t.quota}`, `${day(t.expires)} ${clock(t.expires)}`, `<span class="pill ${look}">${status}</span>`,
        `<div class="row">${t.revoked ? `<button disabled>Dicabut</button>` : confirm("ask", "Cabut", "revoke")}${confirm("wipe", "Hapus data", "delete-data")}</div>`];
    });
    return layout(req, "/admin/tokens", `<section class="card">${form(req, "/admin/tokens", `
<label class="field">Nama pemain<input name="label" maxlength="60" required></label>
<label class="field">Akun Instagram (opsional)<input name="instagram" maxlength="60"></label>
<button class="primary">Buat token (${LIMITS.sessionsPerToken} sesi, ${LIMITS.tokenDays} hari)</button>`, 'class="row end"')}<div class="error" role="status">${esc(error)}</div></section>
${token ? `<div class="fresh" role="status"><div>Salin sekarang, token hanya ditampilkan sekali.<br><code>${token}</code></div><a class="button" href="/admin/tokens">Sudah saya salin</a></div>` : ""}
${table(["Pemain", "Instagram", "Sisa sesi", "Berlaku sampai", "Status", "Aksi"], rows, "Belum ada token.")}
<section class="card">${form(req, "/admin/revoke-all", `<label><input type="checkbox" required> Saya yakin ingin mencabut semua token</label><button class="danger">Cabut semua token</button>`, 'class="row"')}</section>`);
  }

  router.get("/tokens", (req, res) => res.send(tokensPage(req)));

  router.post("/tokens", (req, res) => {
    const label = String(req.body.label ?? "").trim().slice(0, 60);
    if (!label) return res.status(400).send(tokensPage(req, { error: "Isi nama pemain dulu." }));
    if (playing().length >= LIMITS.maxPlayers) return res.status(409).send(tokensPage(req, { error: `Sudah ${LIMITS.maxPlayers} pemain aktif.` }));
    const token = randomSecret(24); // S-06: 192 bit, shown once, stored hashed
    const { lastInsertRowid } = db.run("INSERT INTO tokens(hash,label,instagram,quota,created,expires) VALUES(?,?,?,?,?,?)",
      sha256(token), label, String(req.body.instagram ?? "").trim().slice(0, 60), LIMITS.sessionsPerToken, Date.now(), Date.now() + LIMITS.tokenDays * DAY);
    act(req, "buat token", Number(lastInsertRowid));
    res.send(tokensPage(req, { token }));
  });

  function events(types, limit = 100) {
    return db.all(`SELECT e.*, t.label FROM events e LEFT JOIN tokens t ON t.id=e.token_id WHERE e.type IN (${marks(types)}) ORDER BY e.id DESC LIMIT ${limit}`, ...types);
  }

  router.get("/activity", (req, res) => {
    const rows = events(ACTIVITY).map((e) => [when(e.at), `<strong>${esc(e.label ?? "-")}</strong>`, esc(e.type === "login" ? "Masuk dengan token" : e.detail), esc(e.step) || "-", short(e.cost)]);
    res.send(layout(req, "/admin/activity", table(["Waktu", "Pemain", "Kegiatan", "Progres", "Token AI"], rows, "Belum ada aktivitas.")));
  });

  router.get("/logs", (req, res) => {
    const level = ["Error", "Peringatan"].includes(req.query.level) ? req.query.level : "Semua";
    const types = Object.keys(LEVELS).filter((t) => level === "Semua" || LEVELS[t] === level);
    const rows = events(types).map((e) => [when(e.at), `<span class="level ${LEVELS[e.type]}">${LEVELS[e.type]}</span>`, `<code>${esc(e.type.toUpperCase())}</code>`,
      esc([e.label, e.detail].filter(Boolean).join(": "))]);
    const chips = ["Semua", "Error", "Peringatan"].map((l) => `<a class="chip" href="/admin/logs?level=${l}"${l === level ? ' aria-current="true"' : ""}>${l}</a>`).join("");
    res.send(layout(req, "/admin/logs", `<div class="row">${chips}</div>${table(["Waktu", "Level", "Kode", "Pesan"], rows, "Belum ada catatan.")}<div class="muted">Log tidak menyimpan token, API key, atau isi dokumen.</div>`));
  });

  function revoke(where, ...args) {
    db.run(`UPDATE tokens SET revoked=1 WHERE ${where}`, ...args);
    db.run(`DELETE FROM credentials WHERE token_id IN (SELECT id FROM tokens WHERE ${where})`, ...args);
  }
  const done = (res) => res.redirect(303, "/admin/tokens");
  router.post("/tokens/:id/revoke", (req, res) => { revoke("id=?", Number(req.params.id)); act(req, "cabut token", Number(req.params.id)); done(res); });
  router.post("/tokens/:id/delete-data", (req, res) => { deleteTokenData(db, Number(req.params.id)); act(req, "hapus data", Number(req.params.id)); done(res); });
  router.post("/revoke-all", (req, res) => { revoke("1=1"); act(req, "cabut semua token"); done(res); });
  router.post("/ai", (req, res) => {
    const on = req.body.on === "1";
    db.setSetting("kill_switch", on ? "0" : "1");
    act(req, on ? "AI dinyalakan" : "AI dimatikan");
    res.redirect(303, back(req));
  });
  router.post("/settings", (req, res) => {
    const limit = Number(req.body.daily_tokens);
    if (req.body.daily_tokens && Number.isInteger(limit) && limit >= 0 && limit <= 100_000_000) {
      db.setSetting("daily_tokens", limit);
      act(req, `batas token AI harian ${limit}`);
    }
    res.redirect(303, "/admin");
  });
  router.post("/logout", (req, res) => {
    db.run("DELETE FROM admin_sessions WHERE hash=?", req.admin.hash);
    res.clearCookie("asid", cookie).redirect(303, "/admin/login");
  });

  router.use((err, _req, res, _next) => { db.log("SERVER_ERROR", null, `admin ${err.name}`); res.status(500).send("Kesalahan server"); });
  return router;
}
