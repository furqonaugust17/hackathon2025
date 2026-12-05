import { fileURLToPath } from "node:url";
import express from "express";
import helmet from "helmet";
import { adminRouter } from "./admin.js";
import { createLlm } from "./llm.js";
import { playerRouter } from "./player.js";

const publicDir = fileURLToPath(new URL("../public", import.meta.url));

export function createApp({ db, cfg, client }) {
  const app = express();
  app.set("trust proxy", cfg.trustProxy); // S-08
  app.get("/healthz", (_req, res) => res.send("ok"));
  app.get("/favicon.ico", (_req, res) => res.status(204).end());
  if (cfg.production) app.use((req, res, next) => (req.secure ? next() : res.redirect(308, `https://${req.headers.host}${req.originalUrl}`)));

  // S-30. No CORS headers anywhere (S-31).
  const csp = (extra = {}) => helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: cfg.production ? [] : null, ...extra } } });
  const strict = csp();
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
  app.use("/api", playerRouter({ db, ask, cfg }));
  app.use("/admin", adminRouter({ db, cfg }));
  for (const font of ["inter", "space-grotesk"])
    app.use(`/fonts/${font}`, express.static(fileURLToPath(new URL(`../node_modules/@fontsource/${font}/files`, import.meta.url)), { maxAge: "30d" }));
  app.use(express.static(publicDir));
  return app;
}
