import { fileURLToPath } from "node:url";
import express from "express";
import helmet from "helmet";
import { adminRouter } from "./admin.js";
import { createLlm } from "./llm.js";
import { purge } from "./maintenance.js";
import { playerRouter } from "./player.js";
import { safeEqual } from "./security.js";

const publicDir = fileURLToPath(new URL("../public", import.meta.url));

export function createApp({ db, cfg, client, storage }) {
  const app = express();
  app.set("trust proxy", cfg.trustProxy); // S-08
  app.get("/healthz", (_req, res) => res.send("ok"));
  app.get("/favicon.ico", (_req, res) => res.status(204).end());
  if (cfg.production) app.use((req, res, next) => (req.secure ? next() : res.redirect(308, `https://${req.headers.host}${req.originalUrl}`)));

  // S-30. No CORS headers anywhere (S-31).
  const csp = (extra = {}) => helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: cfg.production ? [] : null, ...extra } } });
  // halaman unggah mengirim PDF langsung ke R2 (S-43): hanya origin R2 yang ditambahkan ke connect-src
  const r2Origin = cfg.r2?.accountId ? [`https://${cfg.r2.accountId}.r2.cloudflarestorage.com`] : [];
  const strict = csp({ connectSrc: ["'self'", ...r2Origin] });
  // Ren'Py web needs WebAssembly, eval, inline script and blob URLs; scoped to /game only.
  const game = csp({
    scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'", "blob:"],
    workerSrc: ["'self'", "blob:"], connectSrc: ["'self'", "blob:", "data:"],
    imgSrc: ["'self'", "blob:", "data:"], mediaSrc: ["'self'", "blob:", "data:"],
  });
  // the dashboard loads nothing from other origins, runs no inline code, and cannot be framed
  const admin = helmet({
    contentSecurityPolicy: { useDefaults: false, directives: {
      defaultSrc: ["'none'"], styleSrc: ["'self'"], scriptSrc: ["'self'"], fontSrc: ["'self'"], imgSrc: ["'self'"],
      formAction: ["'self'"], baseUri: ["'none'"], frameAncestors: ["'none'"], upgradeInsecureRequests: cfg.production ? [] : null,
    } },
    xFrameOptions: { action: "deny" },
  });
  app.use((req, res, next) => (/^\/game(\/|$)/i.test(req.path) ? game : /^\/admin(\/|$)/i.test(req.path) ? admin : strict)(req, res, next));

  const ask = createLlm({ db, client, model: cfg.llm.model });
  // S-49: pekerjaan terjadwal hanya menerima rahasia cron. Tanpa CRON_SECRET di server, selalu ditolak.
  app.get("/api/cron/purge", async (req, res) => {
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (!cfg.cronSecret || !given || !safeEqual(given, cfg.cronSecret)) return res.status(401).json({ ok: false });
    await purge(db, { storage }); // sekaligus satu query ringan, supaya proyek Supabase Free tidak dijeda
    res.json({ ok: true });
  });
  app.use("/api", playerRouter({ db, ask, cfg, storage }));
  app.use("/admin", adminRouter({ db, cfg }));
  app.use(express.static(publicDir));
  // kesalahan yang lolos dari semua router: tanpa detail ke pemain (S-28)
  app.use((err, _req, res, _next) => res.status(err.status >= 400 && err.status < 500 ? err.status : 500).json({ ok: false, code: "SERVER" }));
  return app;
}
