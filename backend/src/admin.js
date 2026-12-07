// Server-rendered dashboard following docs/design/admin-panel.dc.html. Works without JavaScript; admin-ui.js only adds comfort.
import express from "express";
import { DAY, HOUR, MINUTE, LIMITS, TZ_MS, dayStart } from "./config.js";
import { dailyUsage } from "./llm.js";
import { deletePlayer } from "./maintenance.js";
import { ts } from "./db.js";
import { limiter } from "./limit.js";
import { cookies, randomSecret, safeEqual, sha256, verifyPassword, verifyTotp, hashPassword } from "./security.js";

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
<link rel="stylesheet" href="/admin.css"><script src="/admin-ui.js" defer></script></head><body>${body}</body></html>`;

const loginPage = (msg = "", username = "") => document("Login", `<main class="login"><form class="card stack" method="post" action="/admin/login">
<h1>Sidang Skripsi</h1><div class="muted">Panel admin</div>${msg ? `<p class="flash bad" role="alert">${esc(msg)}</p>` : ""}
<label class="field">Nama pengguna<input name="username" autocomplete="username" value="${esc(username)}" required${username ? "" : " autofocus"}></label>
<label class="field">Password<input name="password" type="password" autocomplete="current-password" required${username ? " autofocus" : ""}></label>
<label class="field">Kode 2FA<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" aria-describedby="code-help" required><small id="code-help" class="muted">6 angka dari aplikasi authenticator.</small></label>
<button class="primary">Masuk</button></form></main>`);

const messagePage = (title, text) => document(title, `<main class="login"><div class="card stack"><h1>${title}</h1><p>${text}</p><a class="button primary" href="/admin">Ke dashboard</a></div></main>`);

const table = (heads, rows, empty) => `<div class="card scroll"><table><thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${
  rows.length ? rows.map((r) => `<tr>${r.map((c, i) => `<td data-label="${heads[i]}">${c}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${heads.length}" class="muted empty">${empty}</td></tr>`}</tbody></table></div>`;

// only these keys can be shown after a redirect, so a crafted link cannot put its own text on the page
const FLASH = {
  revoked: ["good", "Token dicabut."], deleted: ["good", "Pemain dan datanya dihapus."], all: ["good", "Semua token dicabut."],
  aion: ["good", "AI dinyalakan."], aioff: ["good", "AI dimatikan."], limit: ["good", "Batas harian disimpan."],
  badlimit: ["bad", "Batas harus angka bulat 0 sampai 100.000.000. Tidak ada yang diubah."],
};

// a bar drawn with SVG attributes: the admin CSP allows no inline style
const bar = (cls, w, h, rw, rh) => `<svg class="${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="${h - rh}" width="${rw}" height="${rh}" rx="3"/></svg>`;

export function adminRouter({ db, cfg }) {
  const router = express.Router();
  const attempts = limiter(db, "adminlogin", 10, 15 * MINUTE);
  const cookie = { httpOnly: true, sameSite: "strict", secure: cfg.production, path: "/admin" };
  const dummy = hashPassword(randomSecret());
  // wrong 2FA codes after a correct password: lock the account, whatever IP they come from
  const codeFails = limiter(db, "admin2fa", 5, 15 * MINUTE);
  let verifying = 0; // per instance: melindungi memori instance ini, bukan state keamanan
  router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  // browsers say where a form was sent from; refuse other sites even before the CSRF check
  router.use((req, res, next) => (req.method !== "GET" && !["same-origin", "none", undefined].includes(req.headers["sec-fetch-site"])
    ? res.status(403).send(messagePage("Ditolak", "Permintaan datang dari situs lain.")) : next()));
  router.use(express.urlencoded({ extended: false, limit: "4kb" }));

  router.get("/login", (_req, res) => res.send(loginPage()));
  router.post("/login", async (req, res) => {
    if (!(await attempts.hit(req.ip))) return res.status(429).send(loginPage("Terlalu banyak percobaan. Tunggu 15 menit."));
    // each argon2id check costs 19 MB: cap how many run at once
    if (verifying >= 4) return res.status(429).send(loginPage("Server sibuk. Coba lagi sebentar."));
    const { username, password, code } = req.body ?? {};
    const name = String(username ?? "").slice(0, 60);
    const a = await db.get("SELECT * FROM admins WHERE username=?", name);
    let passOk;
    verifying++;
    try { passOk = await verifyPassword(String(password ?? "").slice(0, 200), a?.password ?? (await dummy)); }
    finally { verifying--; }
    const locked = a && passOk && (await codeFails.blocked(a.id));
    const step = a && passOk && !locked ? verifyTotp(a.totp, String(code ?? ""), a.totp_step) : null;
    // the conditional update makes a code single-use even under parallel requests
    if (!step || !(await db.run("UPDATE admins SET totp_step=? WHERE id=? AND totp_step<?", step, a.id, step)).changes) {
      if (a && passOk) await codeFails.hit(a.id);
      await db.log("admin_login_fail", null, a && passOk ? "Password benar tetapi kode 2FA salah atau akun terkunci" : "Login admin gagal");
      // same message for every cause, so nothing reveals which part was right
      return res.status(401).send(loginPage("Login gagal. Periksa nama, password, dan kode 2FA terbaru.", name));
    }
    const sid = randomSecret();
    await db.run("INSERT INTO admin_sessions VALUES(?,?,?,?)", sha256(sid), a.id, randomSecret(), ts(Date.now() + 2 * HOUR));
    await db.log("admin", null, `${a.username}: login`);
    res.cookie("asid", sid, { ...cookie, maxAge: 2 * HOUR }).redirect(303, "/admin");
  });

  // S-27: everything below requires a live admin session; S-25: every POST needs its CSRF token
  router.use(async (req, res, next) => {
    const sid = cookies(req).asid;
    const s = sid && (await db.get("SELECT s.*, a.username FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.hash=? AND s.expires>?", sha256(sid), ts(Date.now())));
    if (!s) return req.method === "GET" ? res.redirect(303, "/admin/login") : res.status(401).send(loginPage("Sesi berakhir. Masuk lagi, lalu ulangi tindakan Anda."));
    if (req.method !== "GET" && !safeEqual(req.body?._csrf ?? "", s.csrf)) return res.status(403).send(messagePage("Formulir kedaluwarsa", "Tidak ada yang diubah. Buka ulang halaman, lalu coba lagi."));
    req.admin = s;
    next();
  });

  const form = (req, action, inner, attrs = "") => `<form method="post" action="${action}" ${attrs}><input type="hidden" name="_csrf" value="${req.admin.csrf}">${inner}</form>`;
  const act = (req, what, tokenId = null) => db.log("admin", tokenId, `${req.admin.username}: ${what}`);
  // only the dashboard's own pages are accepted as a place to return to
  const back = (req) => (TABS.some(([href]) => href === req.body.back) ? req.body.back : "/admin");

  // S-25 plus UX: risky actions need a second, clearly worded step with a way out
  const confirmBox = (req, { title, text, action, button, cancel, fields = "" }) => `<section class="confirm" aria-labelledby="confirm-title"><h2 id="confirm-title">${title}</h2><p>${text}</p>
<div class="row">${form(req, action, `${fields}<button class="danger solid">${button}</button>`)}<a class="button" href="${cancel}" autofocus>Batal</a></div></section>`;

  async function layout(req, path, body) {
    const [, title] = TABS.find(([href]) => href === path);
    const { killed } = await dailyUsage(db);
    const toggle = killed
      ? form(req, "/admin/ai", `<input type="hidden" name="back" value="${path}"><input type="hidden" name="on" value="1"><button class="danger">Nyalakan AI</button>`)
      : `<a class="button danger" href="${path}?askAi=1">Matikan AI</a>`;
    const ask = !killed && req.query.askAi ? confirmBox(req, {
      title: "Matikan AI untuk semua pemain?", text: "Tidak ada soal yang bisa dibuat atau dinilai sampai AI dinyalakan lagi.",
      action: "/admin/ai", fields: `<input type="hidden" name="back" value="${path}"><input type="hidden" name="on" value="0">`, button: "Yakin matikan semua?", cancel: path }) : "";
    const [look, message] = (Object.hasOwn(FLASH, req.query.ok) && FLASH[req.query.ok]) || [];
    return document(title, `<a class="skip" href="#isi">Lewati menu</a><div class="shell"><nav aria-label="Menu admin"><div class="brand">Sidang Skripsi</div><div class="sub">Panel admin</div>
<div class="tabs">${TABS.map(([href, name]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ""}>${name}</a>`).join("")}</div>
<div class="who">Masuk sebagai ${esc(req.admin.username)}${form(req, "/admin/logout", "<button>Keluar</button>")}</div></nav>
<main id="isi" tabindex="-1"><header><h1>${title}</h1><div class="row"><span class="pill ${killed ? "bad" : "good"}">${killed ? "AI dimatikan" : "AI menyala"}</span>${toggle}</div></header>
${message ? `<div class="flash ${look}" role="status">${message}</div>` : ""}${ask}${body}</main></div>`);
  }

  const activeTokens = () => db.all("SELECT * FROM tokens WHERE revoked=false AND expires>?", ts(Date.now()));
  const playing = async () => (await activeTokens()).filter((t) => t.used < t.quota);

  async function attention(u) {
    const since = Date.now() - DAY, items = [];
    const count = async (where) => (await db.get(`SELECT COUNT(*) n FROM events WHERE at>? AND ${where}`, ts(since))).n;
    if (u.killed) items.push("<strong>AI dimatikan.</strong> Pemain tidak bisa membuat soal atau dinilai.");
    if (u.aiTokens >= u.limit * 0.8) items.push("<strong>Pemakaian token AI</strong> mendekati batas harian.");
    for (const t of (await playing()).filter((t) => t.expires < Date.now() + 2 * DAY))
      items.push(`<strong>Token ${esc(t.label)}</strong> berakhir ${day(t.expires)} ${clock(t.expires)}, sisa ${t.quota - t.used} sesi.`);
    const blocked = await count("type='AUTH_BLOCKED'");
    if (blocked) items.push(`<strong>${blocked} alamat IP diblokir sementara</strong> karena token salah berulang.`);
    const rejected = await count("type LIKE 'PDF\\_%' ESCAPE '\\'");
    if (rejected) items.push(`<strong>${rejected} PDF ditolak</strong> dalam 24 jam.`);
    return (items.length ? items : ["Tidak ada yang perlu ditindaklanjuti."]).map((i) => `<p class="note">${i}</p>`).join("");
  }

  router.get("/", async (req, res) => {
    const u = await dailyUsage(db);
    const tokens = await activeTokens();
    const sum = (key) => tokens.reduce((n, t) => n + t[key], 0);
    const errors = Object.keys(LEVELS).filter((t) => LEVELS[t] === "Error");
    const errorCount = (await db.get(`SELECT COUNT(*) n FROM events WHERE at>? AND type IN (${marks(errors)})`, ts(Date.now() - DAY), ...errors)).n;
    const percent = u.limit ? Math.min(100, Math.round((u.aiTokens / u.limit) * 100)) : 100;
    const days = await Promise.all(Array.from({ length: 7 }, async (_, i) => {
      const from = dayStart() - (6 - i) * DAY;
      return { name: wib(from, { weekday: "short" }), n: (await db.get("SELECT COALESCE(SUM(ai_tokens),0) n FROM events WHERE at>=? AND at<?", ts(from), ts(from + DAY))).n };
    }));
    const top = Math.max(1, ...days.map((d) => d.n));
    const stat = (name, value, extra = "") => `<div class="card"><div class="muted">${name}</div><div class="big">${value}</div>${extra}</div>`;
    res.send(await layout(req, "/admin", `<div class="grid">
${stat("Token aktif", `${(await playing()).length} <small>dari ${LIMITS.maxPlayers}</small>`)}
${stat("Sesi terpakai", `${sum("used")} <small>dari ${sum("quota")}</small>`)}
${stat("Token AI hari ini", `${short(u.aiTokens)} <small>batas ${short(u.limit)}</small>`, `<div role="img" aria-label="${percent} persen dari batas harian">${bar("meter", 100, 8, percent, 8)}</div>`)}
${stat("Error 24 jam", `<span class="${errorCount ? "error" : ""}">${errorCount}</span>`, `<a href="/admin/logs?level=Error">Lihat log error</a>`)}
</div><div class="row stretch">
<section class="card wide"><h2>Pemakaian token AI, 7 hari</h2><div class="chart">${days.map((d) => `<div><span>${short(d.n)}</span><svg class="bar" width="44" height="${Math.round((d.n / top) * 126)}" aria-hidden="true"><rect width="100%" height="100%" rx="4"/></svg><span>${d.name}</span></div>`).join("")}</div></section>
<section class="card side"><h2>Perlu perhatian</h2>${await attention(u)}</section></div>
<section class="card"><h2>Batas harian</h2>${form(req, "/admin/settings", `<label class="field">Batas token AI per hari (reset 00.00 WIB)<input name="daily_tokens" type="number" inputmode="numeric" min="0" max="100000000" value="${u.limit}" required></label><button class="primary">Simpan</button>`, 'class="row end"')}
<div class="muted">Panggilan AI hari ini: ${u.calls} dari ${LIMITS.dailyLlmCalls} (pengaman bila penyedia tidak melaporkan token).</div></section>`));
  });

  async function tokensPage(req, { token = "", error = "", label = "", instagram = "" } = {}) {
    const now = Date.now();
    const all = await db.all("SELECT * FROM tokens ORDER BY id DESC");
    const rows = all.map((t) => {
      const [status, look] = t.revoked ? ["Dicabut", "bad"] : t.expires < now ? ["Kedaluwarsa", "off"] : t.used >= t.quota ? ["Kuota habis", "off"] : ["Aktif", "good"];
      const link = (kind, text) => `<a class="button" href="/admin/tokens?${kind}=${t.id}" aria-label="${text} ${esc(t.label)}">${text}</a>`;
      return [`<strong>${esc(t.label)}</strong>`, esc(t.instagram) || "-", `${t.quota - t.used} dari ${t.quota}`, `${day(t.expires)} ${clock(t.expires)}`, `<span class="pill ${look}">${status}</span>`,
        `<div class="row">${t.revoked ? "" : link("ask", "Cabut")}${link("wipe", "Hapus pemain")}</div>`];
    });
    const pick = (kind) => all.find((t) => String(t.id) === req.query[kind]);
    const revoking = pick("ask"), wiping = pick("wipe"), cancel = "/admin/tokens";
    const ask = revoking ? confirmBox(req, { title: `Cabut token ${esc(revoking.label)}?`, text: "Pemain langsung tidak bisa masuk. Tindakan ini tidak bisa dibatalkan.", action: `/admin/tokens/${revoking.id}/revoke`, button: "Ya, cabut token", cancel })
      : wiping ? confirmBox(req, { title: `Hapus pemain ${esc(wiping.label)}?`, text: "Token, nama, Instagram, sidang, dokumen, jawaban, dan riwayatnya dihapus permanen.", action: `/admin/tokens/${wiping.id}/delete`, button: "Ya, hapus pemain", cancel })
      : req.query.askAll ? confirmBox(req, { title: "Cabut semua token?", text: `${all.filter((t) => !t.revoked).length} token akan mati sekaligus. Dipakai saat keadaan darurat.`, action: "/admin/revoke-all", button: "Ya, cabut semua", cancel }) : "";
    return await layout(req, "/admin/tokens", `${ask}${token ? `<div class="fresh" role="status"><div>Salin sekarang, token hanya ditampilkan sekali.<br><code id="token-baru">${token}</code></div><div class="row"><button type="button" class="primary" data-copy="token-baru" hidden>Salin token</button><a class="button" href="${cancel}">Sudah saya salin</a></div></div>` : ""}
<section class="card">${form(req, "/admin/tokens", `<input type="hidden" name="once" value="${randomSecret(9)}">
<label class="field">Nama pemain<input name="label" maxlength="60" value="${esc(label)}" autocomplete="off" required${error ? ' aria-invalid="true" aria-describedby="galat"' : ""}></label>
<label class="field">Akun Instagram (opsional)<input name="instagram" maxlength="60" value="${esc(instagram)}" autocomplete="off"></label>
<button class="primary">Buat token (${LIMITS.sessionsPerToken} sesi, ${LIMITS.tokenDays} hari)</button>`, 'class="row end"')}${error ? `<p id="galat" class="error" role="alert">${esc(error)}</p>` : ""}</section>
${table(["Pemain", "Instagram", "Sisa sesi", "Berlaku sampai", "Status", "Aksi"], rows, "Belum ada pemain. Isi nama di atas, lalu buat token pertama.")}
${all.some((t) => !t.revoked) ? `<div class="row"><a class="button danger" href="${cancel}?askAll=1">Cabut semua token</a></div>` : ""}`);
  }

  router.get("/tokens", async (req, res) => res.send(await tokensPage(req)));

  router.post("/tokens", async (req, res) => {
    const label = String(req.body.label ?? "").trim().slice(0, 60);
    const instagram = String(req.body.instagram ?? "").trim().slice(0, 60);
    const once = String(req.body.once ?? "");
    const refuse = async (status, error) => res.status(status).send(await tokensPage(req, { error, label, instagram }));
    // reloading the result page would resend the form and silently make a second token
    // kode formulir sekali pakai disimpan di database: berlaku antar instance
    if (once && !(await db.run("INSERT INTO once_keys(key) VALUES(?) ON CONFLICT DO NOTHING", once.slice(0, 40))).changes) return refuse(409, "Formulir ini sudah dipakai. Kalau token tadi belum disalin, hapus pemainnya lalu buat lagi.");
    if (!label) return refuse(400, "Isi nama pemain dulu.");
    if ((await playing()).length >= LIMITS.maxPlayers) return refuse(409, `Sudah ${LIMITS.maxPlayers} pemain aktif. Cabut atau hapus salah satu dulu.`);
    const token = randomSecret(24); // S-06: 192 bit, shown once, stored hashed
    const { id } = await db.get("INSERT INTO tokens(hash,label,instagram,quota,expires) VALUES(?,?,?,?,?) RETURNING id",
      sha256(token), label, instagram, LIMITS.sessionsPerToken, ts(Date.now() + LIMITS.tokenDays * DAY));
    await act(req, "buat token", id);
    res.send(await tokensPage(req, { token }));
  });

  function events(types, limit = 100) {
    return db.all(`SELECT e.*, t.label FROM events e LEFT JOIN tokens t ON t.id=e.token_id WHERE e.type IN (${marks(types)}) ORDER BY e.id DESC LIMIT ${limit}`, ...types);
  }

  router.get("/activity", async (req, res) => {
    const rows = (await events(ACTIVITY)).map((e) => [when(e.at), `<strong>${esc(e.label ?? "-")}</strong>`, esc(e.type === "login" ? "Masuk dengan token" : e.detail), esc(e.step) || "-", short(e.cost)]);
    res.send(await layout(req, "/admin/activity", table(["Waktu", "Pemain", "Kegiatan", "Progres", "Token AI"], rows, "Belum ada aktivitas.")));
  });

  router.get("/logs", async (req, res) => {
    const level = ["Error", "Peringatan"].includes(req.query.level) ? req.query.level : "Semua";
    const types = Object.keys(LEVELS).filter((t) => level === "Semua" || LEVELS[t] === level);
    const rows = (await events(types)).map((e) => [when(e.at), `<span class="level ${LEVELS[e.type]}">${LEVELS[e.type]}</span>`, `<code>${esc(e.type.toUpperCase())}</code>`,
      esc([e.label, e.detail].filter(Boolean).join(": "))]);
    const chips = ["Semua", "Error", "Peringatan"].map((l) => `<a class="chip" href="/admin/logs?level=${l}"${l === level ? ' aria-current="true"' : ""}>${l}</a>`).join("");
    res.send(await layout(req, "/admin/logs", `<div class="row">${chips}</div>${table(["Waktu", "Level", "Kode", "Pesan"], rows, "Belum ada catatan.")}<div class="muted">Log tidak menyimpan token, API key, atau isi dokumen.</div>`));
  });

  const revoke = (where, ...args) => db.tx(async (t) => {
    await t.run(`UPDATE tokens SET revoked=true WHERE ${where}`, ...args);
    await t.run(`DELETE FROM credentials WHERE token_id IN (SELECT id FROM tokens WHERE ${where})`, ...args);
  });
  const done = (res, flash) => res.redirect(303, `/admin/tokens?ok=${flash}`);
  const idOf = (req) => (/^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : 0);
  router.post("/tokens/:id/revoke", async (req, res) => { await revoke("id=?", idOf(req)); await act(req, "cabut token", idOf(req)); done(res, "revoked"); });
  router.post("/tokens/:id/delete", async (req, res) => { await deletePlayer(db, idOf(req)); await act(req, "hapus pemain"); done(res, "deleted"); });
  router.post("/revoke-all", async (req, res) => { await revoke("1=1"); await act(req, "cabut semua token"); done(res, "all"); });
  router.post("/ai", async (req, res) => {
    const on = req.body.on === "1";
    await db.setSetting("kill_switch", on ? "0" : "1");
    await act(req, on ? "AI dinyalakan" : "AI dimatikan");
    res.redirect(303, `${back(req)}?ok=${on ? "aion" : "aioff"}`);
  });
  router.post("/settings", async (req, res) => {
    const text = String(req.body.daily_tokens ?? "");
    const ok = /^\d{1,9}$/.test(text) && Number(text) <= 100_000_000;
    if (ok) {
      await db.setSetting("daily_tokens", Number(text));
      await act(req, `batas token AI harian ${Number(text)}`);
    }
    res.redirect(303, `/admin?ok=${ok ? "limit" : "badlimit"}`);
  });
  router.post("/logout", async (req, res) => {
    await db.run("DELETE FROM admin_sessions WHERE hash=?", req.admin.hash);
    res.clearCookie("asid", cookie).redirect(303, "/admin/login");
  });

  router.use((_req, res) => res.status(404).send(messagePage("Halaman tidak ada", "Alamat itu tidak dikenal.")));
  router.use(async (err, _req, res, _next) => {
    const bad = err.status >= 400 && err.status < 500;
    if (!bad) await db.log("SERVER_ERROR", null, `admin ${err.name} ${err.code ?? ""}`).catch(() => {});
    res.status(bad ? err.status : 500).send(messagePage("Gagal", bad ? "Permintaan tidak valid." : "Terjadi kesalahan di server. Cek halaman log."));
  });
  return router;
}
