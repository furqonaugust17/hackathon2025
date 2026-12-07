// Menyalin huruf dari node_modules ke public/fonts agar dilayani sebagai berkas statis (CDN di Vercel, express.static lokal).
import { cpSync, mkdirSync } from "node:fs";

for (const f of ["inter", "space-grotesk"]) {
  mkdirSync(`public/fonts/${f}`, { recursive: true });
  cpSync(`node_modules/@fontsource/${f}/files`, `public/fonts/${f}`, { recursive: true });
}
// Figtree dan Lilita One (halaman unggah): hanya berkas yang dipakai style.css, disimpan di backend/fonts (lisensi OFL ikut)
cpSync("fonts", "public/fonts", { recursive: true });
