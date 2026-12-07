import { test } from "node:test";
import assert from "node:assert/strict";
import { buatManifest, cacheControl, cekServerUrl, cekVersiBaru } from "../scripts/rilis.mjs";

const H = "b".repeat(64), P = "https://sidang-panic-update.furqonaugust.id";

test("cache: hanya berkas bernama hash atau berversi yang abadi", () => {
  assert.match(cacheControl(`desktop/rpu/${"c".repeat(64)}.rpu`), /immutable/);
  assert.match(cacheControl("unduh/1.1.0/sidang-panic-1.1.0-android.apk"), /immutable/);
  for (const k of ["latest.json", "desktop/updates.json", "desktop/updates.ecdsa", "desktop/rpu/linux.files.rpu", "desktop/rpu/win.files.rpu"]) assert.equal(cacheControl(k), "no-cache", k);
});

test("versi rilis harus naik, min tidak melebihi versi dan tidak turun", () => {
  const lama = { latest: "1.9.0", min: "1.2.0" };
  assert.equal(cekVersiBaru("1.10.0", lama), "1.2.0");
  assert.equal(cekVersiBaru("1.10.0", lama, "1.10.0"), "1.10.0");
  assert.equal(cekVersiBaru("1.0.0", null), "1.0.0"); // rilis pertama
  assert.throws(() => cekVersiBaru("1.9.0", lama));
  assert.throws(() => cekVersiBaru("1.8.5", lama));
  assert.throws(() => cekVersiBaru("1.10", lama));
  assert.throws(() => cekVersiBaru("1.10.0", lama, "1.11.0"));
  assert.throws(() => cekVersiBaru("1.10.0", lama, "1.1.0"));
});

test("manifest memakai tautan https dan sha256; platform tanpa berkas baru memakai rilis lama", () => {
  const lama = { latest: "1.0.0", min: "1.0.0", platforms: { android: { url: `${P}/unduh/1.0.0/a.apk`, sha256: H } } };
  const m = buatManifest({ versi: "1.1.0", min: "1.0.0", lama, publik: P, berkas: { linux: { key: "unduh/1.1.0/l.tar.bz2", sha256: H } } });
  assert.deepEqual(m.platforms.linux, { url: `${P}/unduh/1.1.0/l.tar.bz2`, sha256: H });
  assert.equal(m.platforms.android.url, `${P}/unduh/1.0.0/a.apk`);
  assert.equal(m.platforms.web.url, null);
  assert.throws(() => buatManifest({ versi: "1.1.0", min: "1.0.0", lama: null, publik: "http://x.example", berkas: { linux: { key: "k", sha256: H } } }));
});

test("rilis menolak server_url lokal atau bukan https", () => {
  assert.equal(cekServerUrl('x\ndefine server_url = "https://sidang-panic-app.furqonaugust.id"\n'), "https://sidang-panic-app.furqonaugust.id");
  for (const u of ["http://localhost:3000", "https://localhost:3000", "http://sidang-panic-app.furqonaugust.id", "https://127.0.0.1", "https://GANTI-DENGAN-DOMAIN-ANDA", "https://x.example/api"])
    assert.throws(() => cekServerUrl(`define server_url = "${u}"`), undefined, u);
  assert.throws(() => cekServerUrl("tidak ada"));
});
