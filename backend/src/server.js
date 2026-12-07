// Server lokal / pengembangan. Di Vercel yang dipakai api/index.js.
import { build } from "./boot.js";

const { cfg, app } = build();
app.listen(cfg.port, () => console.log(`Server di port ${cfg.port}`));
