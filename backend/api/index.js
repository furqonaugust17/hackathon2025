// Fungsi Vercel. Dibuat sekali per instance; tidak ada state di memori yang diandalkan (lihat docs/ARSITEKTUR.md).
import { build } from "../src/boot.js";

export default build().app;
