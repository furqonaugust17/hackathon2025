// Menyalin huruf dari node_modules ke public/fonts agar dilayani sebagai berkas statis (CDN di Vercel, express.static lokal).
import { cpSync, mkdirSync } from "node:fs";

for (const f of ["inter", "space-grotesk"]) {
  mkdirSync(`public/fonts/${f}`, { recursive: true });
  cpSync(`node_modules/@fontsource/${f}/files`, `public/fonts/${f}`, { recursive: true });
}
