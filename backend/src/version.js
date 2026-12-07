import { z } from "zod";

// Versi klien: semver MAJOR.MINOR.PATCH tanpa awalan "v" atau label tambahan.
const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

export const parseSemver = (v) => {
  const m = typeof v === "string" && SEMVER.exec(v);
  return m ? m.slice(1).map(Number) : null;
};

// -1, 0, 1 seperti sort; angka dibandingkan sebagai bilangan (1.10.0 > 1.9.0)
export function compareSemver(a, b) {
  const x = parseSemver(a), y = parseSemver(b);
  if (!x || !y) throw new Error("versi tidak valid");
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

export const PLATFORMS = ["web", "android", "windows", "linux", "macos"];
export const platformSchema = z.enum(PLATFORMS);

const semver = z.string().refine((v) => parseSemver(v), "semver");
const https = z.string().url().refine((u) => u.startsWith("https://"), "https saja");
const target = z.object({ url: https.nullable().optional(), sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional() });

// latest.json di bucket pembaruan: satu-satunya sumber versi untuk backend, game, dan landing page
export const manifestSchema = z
  .object({ latest: semver, min: semver, platforms: z.object(Object.fromEntries(PLATFORMS.map((p) => [p, target.optional()]))).default({}) })
  // zod tetap menjalankan refine walau field rusak, jadi periksa formatnya dulu
  .refine((m) => parseSemver(m.min) && parseSemver(m.latest) && compareSemver(m.min, m.latest) <= 0, "min melebihi latest");

// Membaca manifest dengan cache singkat. Gagal baca: pakai manifest terakhir yang valid; belum pernah: null.
export function versionSource({ url, fetchImpl = fetch, ttlMs = 60_000, now = Date.now } = {}) {
  let cached = null, fetchedAt = -Infinity, pending = null;
  async function load() {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(3000), headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      cached = manifestSchema.parse(await res.json());
    } catch (e) {
      console.warn("manifest versi tidak terbaca:", e.message);
    }
    fetchedAt = now();
    return cached;
  }
  return async () => {
    if (!url) return null;
    if (now() - fetchedAt < ttlMs) return cached;
    return (pending ??= load().finally(() => (pending = null)));
  };
}

export function versionStatus(client, manifest) {
  if (!parseSemver(client)) return "update_required"; // header hilang atau rusak = terlalu lama
  if (!manifest) return "ok";
  if (compareSemver(client, manifest.min) < 0) return "update_required";
  return compareSemver(client, manifest.latest) < 0 ? "update_available" : "ok";
}
