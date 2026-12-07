import { test } from "node:test";
import assert from "node:assert/strict";
import { compareSemver, manifestSchema, parseSemver, versionSource, versionStatus } from "../src/version.js";
import { setup } from "./helpers.js";

const SHA = "a".repeat(64);
const MANIFEST = {
  latest: "1.10.0", min: "1.9.0",
  platforms: { android: { url: "https://unduh.example/android/sidang-1.10.0.apk", sha256: SHA }, web: { url: null } },
};
const fakeFetch = (body, counter = { n: 0 }) => async () => { counter.n++; return { ok: true, json: async () => body }; };

test("semver dibandingkan sebagai angka, bukan string", () => {
  assert.equal(compareSemver("1.9.0", "1.10.0"), -1);
  assert.equal(compareSemver("1.10.0", "1.9.0"), 1);
  assert.equal(compareSemver("2.0.0", "1.99.99"), 1);
  assert.equal(compareSemver("1.0.0", "1.0.0"), 0);
  assert.equal(compareSemver("1.0.10", "1.0.9"), 1);
  for (const bad of ["1.0", "v1.0.0", "1.0.0-beta", "01.0.0", "1.0.0 ", "", null, undefined, 1, "1..0", "a.b.c"]) assert.equal(parseSemver(bad), null, String(bad));
  assert.throws(() => compareSemver("1.0", "1.0.0"));
});

test("status versi: header hilang atau rusak dianggap terlalu lama", () => {
  const m = manifestSchema.parse(MANIFEST);
  assert.equal(versionStatus(undefined, m), "update_required");
  assert.equal(versionStatus("1.10", m), "update_required");
  assert.equal(versionStatus("1.8.9", m), "update_required");
  assert.equal(versionStatus("1.9.0", m), "update_available");
  assert.equal(versionStatus("1.10.0", m), "ok");
  assert.equal(versionStatus("1.11.0", m), "ok");
  assert.equal(versionStatus("1.0.0", null), "ok"); // tanpa manifest hanya format yang diperiksa
  assert.equal(versionStatus(undefined, null), "update_required");
});

test("manifest ditolak bila tautan bukan https, sha256 rusak, atau min > latest", () => {
  assert.equal(manifestSchema.safeParse({ ...MANIFEST, platforms: { android: { url: "http://unduh.example/a.apk" } } }).success, false);
  assert.equal(manifestSchema.safeParse({ ...MANIFEST, platforms: { android: { url: "https://x.example/a.apk", sha256: "zz" } } }).success, false);
  assert.equal(manifestSchema.safeParse({ ...MANIFEST, min: "2.0.0" }).success, false);
  assert.equal(manifestSchema.safeParse({ ...MANIFEST, latest: "1.10" }).success, false);
});

test("manifest di-cache, dan manifest valid terakhir dipakai saat baca gagal", async () => {
  let t = 0, mode = "ok";
  const counter = { n: 0 };
  const fetchImpl = async () => {
    counter.n++;
    if (mode === "down") throw new Error("putus");
    return { ok: true, json: async () => (mode === "rusak" ? { latest: "x" } : MANIFEST) };
  };
  const src = versionSource({ url: "https://unduh.example/latest.json", fetchImpl, ttlMs: 1000, now: () => t });
  assert.equal((await src()).latest, "1.10.0");
  await src();
  assert.equal(counter.n, 1);
  t = 2000; mode = "down";
  assert.equal((await src()).latest, "1.10.0");
  t = 4000; mode = "rusak";
  assert.equal((await src()).latest, "1.10.0");
  assert.equal(await versionSource({})(), null);
});

test("/api/version per platform, tanpa rahasia, dan platform dikenali dengan zod", async (t) => {
  const s = await setup(t, { update: { manifestUrl: "https://unduh.example/latest.json", fetch: fakeFetch(MANIFEST) } });
  const android = (await s.call("/api/version?platform=android", { headers: { "x-client-version": "1.9.5" } })).body;
  assert.deepEqual(android, { ok: true, platform: "android", latest: "1.10.0", min: "1.9.0", status: "update_available", url: MANIFEST.platforms.android.url, sha256: SHA });
  const web = (await s.call("/api/version?platform=web", { headers: { "x-client-version": "1.10.0" } })).body;
  assert.equal(web.status, "ok");
  assert.equal(web.url, null);
  const windows = (await s.call("/api/version?platform=windows", { headers: { "x-client-version": "1.0.0" } })).body;
  assert.equal(windows.status, "update_required");
  assert.equal(windows.url, null);
  for (const p of ["ios", "WEB", "", "android&x=1", "__proto__"]) {
    const r = await s.call("/api/version?platform=" + encodeURIComponent(p));
    assert.equal(r.body.ok, false, p);
    assert.equal(r.body.code, "BAD_PLATFORM");
  }
  assert.equal((await s.call("/api/version")).body.code, "BAD_PLATFORM");
  // middleware versi tidak memblokir /api/version itu sendiri, walau tanpa header
  const bare = await s.call("/api/version?platform=linux", { headers: { "x-client-version": null } });
  assert.equal(bare.status, 200);
  assert.equal(bare.body.status, "update_required");
  assert.equal(bare.headers.get("cache-control"), "no-store");
});

test("endpoint game menolak versi di bawah minimum dengan 426, tanpa detail teknis", async (t) => {
  const s = await setup(t, { update: { manifestUrl: "https://unduh.example/latest.json", fetch: fakeFetch(MANIFEST) } });
  const { token } = await s.addToken();
  const cases = [
    ["/api/login", { json: { token } }],
    ["/api/uploads/init", { json: { size: 10, consent: "yes" } }],
    ["/api/uploads/complete", { json: { uploadId: "x" } }],
    ["/api/session/generate", { json: {} }],
    ["/api/answer", { json: { questionId: 1, answer: "a" } }],
    ["/api/session", {}],
  ];
  for (const [path, opt] of cases) {
    for (const v of ["1.8.0", null, "1.9", "x"]) {
      const r = await s.call(path, { ...opt, headers: { "x-client-version": v } });
      assert.equal(r.status, 426, `${path} ${v}`);
      assert.deepEqual(r.body, { ok: false, code: "UPDATE_REQUIRED", message: "Versi game ini sudah tidak didukung. Perbarui game untuk melanjutkan." });
    }
  }
  // versi minimum dan di atasnya tetap jalan; alur token tidak berubah
  const ok = await s.call("/api/login", { json: { token }, headers: { "x-client-version": "1.9.0" } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.credential);
});

test("tanpa manifest: header tetap wajib, versi apa pun yang valid diterima", async (t) => {
  const s = await setup(t);
  assert.equal((await s.call("/api/session", { headers: { "x-client-version": null } })).status, 426);
  assert.equal((await s.call("/api/session", { headers: { "x-client-version": "0.0.1" } })).body.code, "AUTH");
  const v = (await s.call("/api/version?platform=android")).body;
  assert.deepEqual([v.latest, v.min, v.status, v.url], [null, null, "ok", null]);
});
