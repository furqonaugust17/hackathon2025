// Rilis game dari laptop: naikkan versi, build desktop + APK, unggah ke bucket pembaruan, tulis latest.json TERAKHIR.
//   npm run rilis -- 1.1.0                 rilis baru (min tetap)
//   npm run rilis -- 1.1.0 --min 1.1.0     rilis baru dan versi lama wajib memperbarui
//   npm run rilis -- 1.1.0 --coba          build dan tampilkan manifest, tanpa mengunggah
//   npm run rilis -- 1.1.0 --tanpa-android
//   npm run rilis -- --cabut 1.1.0         hanya menaikkan min di latest.json (mencabut versi lama)
// Kredensial di backend/.env.rilis (tidak di-commit): token R2 KHUSUS bucket pembaruan, bukan milik backend.
// Lihat README bagian "Rilis dan pembaruan".
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compareSemver, manifestSchema, parseSemver } from "../src/version.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PROYEK = join(ROOT, "renpy/hackathon");
const OPTIONS = join(PROYEK, "game/options.rpy");
const ANDROID_JSON = join(PROYEK, "android.json");
const SIDANG = join(PROYEK, "game/sidang.rpy");

// Build memakai salinan kerja: tolak server_url lokal (http, localhost) supaya tidak ikut terilis.
export function cekServerUrl(isi) {
  const m = /^define server_url = "([^"]*)"$/m.exec(isi);
  if (!m) throw new Error("define server_url tidak ditemukan di sidang.rpy");
  const url = m[1];
  if (!/^https:\/\/[^/]+$/.test(url.replace(/\/+$/, "")) || /localhost|127\.0\.0\.1|GANTI-DENGAN/i.test(url))
    throw new Error(`server_url di sidang.rpy masih "${url}". Rilis butuh alamat https produksi (git stash atau kembalikan baris itu dulu).`);
  return url;
}

const ABADI = "public, max-age=31536000, immutable";
const SEGAR = "no-cache";

// Berkas dengan nama yang memuat hash atau versi tidak pernah berubah isinya; sisanya wajib diperiksa ulang.
export function cacheControl(key) {
  if (/^desktop\/rpu\/[a-f0-9]{64}\.rpu$/.test(key)) return ABADI;
  if (/^unduh\/\d+\.\d+\.\d+\//.test(key)) return ABADI;
  return SEGAR; // latest.json, updates.json, updates.ecdsa, rpu/*.files.rpu
}

export function buatManifest({ versi, min, lama, publik, berkas }) {
  const target = (nama) => (berkas[nama] ? { url: `${publik}/${berkas[nama].key}`, sha256: berkas[nama].sha256 } : null);
  // platform tanpa berkas baru memakai tautan rilis sebelumnya, bila ada
  const dariLama = (p) => lama?.platforms?.[p] ?? undefined;
  return manifestSchema.parse({
    latest: versi,
    min,
    platforms: {
      windows: target("windows") ?? dariLama("windows"),
      linux: target("linux") ?? dariLama("linux"),
      android: target("android") ?? dariLama("android"),
      web: { url: null },
    },
  });
}

export function cekVersiBaru(versi, lama, min) {
  if (!parseSemver(versi)) throw new Error(`versi harus semver MAJOR.MINOR.PATCH: ${versi}`);
  if (lama && compareSemver(versi, lama.latest) <= 0) throw new Error(`versi ${versi} harus lebih baru dari ${lama.latest}`);
  const m = min ?? lama?.min ?? versi;
  if (!parseSemver(m) || compareSemver(m, versi) > 0) throw new Error(`min ${m} harus semver dan tidak melebihi ${versi}`);
  if (lama && compareSemver(m, lama.min) < 0) throw new Error(`min tidak boleh turun dari ${lama.min}`);
  return m;
}

function wajibEnv(...nama) {
  const kurang = nama.filter((n) => !process.env[n]);
  if (kurang.length) throw new Error(`isi di backend/.env.rilis: ${kurang.join(", ")}`);
}

const publikUrl = () => process.env.UPDATE_PUBLIC_URL.replace(/\/+$/, "");

async function manifestLama() {
  const res = await fetch(`${publikUrl()}/latest.json`, { cache: "no-store" });
  if (res.status === 404) return null; // rilis pertama
  if (!res.ok) throw new Error(`latest.json tidak terbaca: HTTP ${res.status}`);
  return manifestSchema.parse(await res.json());
}

function jalankan(cmd, args, opts = {}) {
  console.log("$", cmd, args.join(" "));
  const r = spawnSync(cmd, args, { stdio: ["ignore", "ignore", "inherit"], ...opts });
  if (r.status !== 0) throw new Error(`${cmd} gagal (kode ${r.status})`);
}

function aturVersi(versi) {
  const raw = readFileSync(OPTIONS, "utf8");
  const baru = raw.replace(/^define config\.version = "[^"]*"$/m, `define config.version = "${versi}"`);
  if (baru === raw && !raw.includes(`define config.version = "${versi}"`)) throw new Error("config.version tidak ditemukan di options.rpy");
  writeFileSync(OPTIONS, baru); // BOM ikut terbaca dan tertulis apa adanya
  if (existsSync(ANDROID_JSON)) {
    const a = JSON.parse(readFileSync(ANDROID_JSON, "utf8"));
    a.version = versi; // versionCode diisi RAPT dari waktu build (selalu naik), numeric_version tidak perlu diubah
    writeFileSync(ANDROID_JSON, JSON.stringify(a, null, 4) + "\n");
  }
}

const sha256 = (file) => new Promise((ok, gagal) => {
  const h = createHash("sha256");
  createReadStream(file).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", gagal);
});

async function bucket() {
  const { S3Client, PutObjectCommand, HeadObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({
    region: "auto",
    maxAttempts: 6, // koneksi rumah bisa putus sesaat di tengah unggahan ratusan MB
    endpoint: `https://${process.env.UPDATE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: process.env.UPDATE_R2_ACCESS_KEY_ID, secretAccessKey: process.env.UPDATE_R2_SECRET_ACCESS_KEY },
  });
  const Bucket = process.env.UPDATE_R2_BUCKET;
  const ada = async (Key) => client.send(new HeadObjectCommand({ Bucket, Key })).then(() => true, () => false);
  async function taruh(Key, sumber, ContentType = "application/octet-stream") {
    // Buffer, bukan stream: SDK hanya bisa mengulang (retry) unggahan yang isinya bisa dibaca ulang
    const Body = typeof sumber === "string" && existsSync(sumber) ? readFileSync(sumber) : sumber;
    const ContentLength = Buffer.byteLength(Body);
    await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentLength, ContentType, CacheControl: cacheControl(Key) }));
    console.log("  unggah", Key);
  }
  return { ada, taruh };
}

async function rilis(versi, { min, coba, tanpaAndroid }) {
  wajibEnv("RENPY_SDK", "UPDATE_PUBLIC_URL", ...(coba ? [] : ["UPDATE_R2_ACCOUNT_ID", "UPDATE_R2_ACCESS_KEY_ID", "UPDATE_R2_SECRET_ACCESS_KEY", "UPDATE_R2_BUCKET"]));
  if (!publikUrl().startsWith("https://")) throw new Error("UPDATE_PUBLIC_URL harus https");
  if (!existsSync(join(PROYEK, "update.pem"))) throw new Error("renpy/hackathon/update.pem belum ada. Buat sekali lewat launcher Ren'Py (Build Distributions), lalu cadangkan.");
  const android = !tanpaAndroid && existsSync(ANDROID_JSON);
  if (android && !existsSync(join(PROYEK, "android.keystore"))) throw new Error("android.keystore tidak ada di renpy/hackathon. Pulihkan dari cadangan; JANGAN membuat ulang.");

  console.log("server_url:", cekServerUrl(readFileSync(SIDANG, "utf8")));
  const lama = await manifestLama();
  const minBaru = cekVersiBaru(versi, lama, min);
  const out = join(ROOT, "dist-rilis", versi);
  rmSync(out, { recursive: true, force: true });

  aturVersi(versi);
  const sdk = process.env.RENPY_SDK, renpy = join(sdk, "renpy.sh");
  jalankan(renpy, ["launcher", "distribute", PROYEK, "--destination", join(out, "desktop"), "--package", "win", "--package", "linux"], { cwd: sdk });
  if (android) jalankan(renpy, ["launcher", "android_build", PROYEK, "--destination", join(out, "android")], { cwd: sdk });

  const desk = join(out, "desktop");
  const cari = (dir, re) => (existsSync(dir) ? readdirSync(dir).filter((f) => re.test(f)).map((f) => join(dir, f))[0] : undefined);
  const sumber = {
    windows: [cari(desk, /-win\.zip$/), `unduh/${versi}/sidang-panic-${versi}-windows.zip`],
    linux: [cari(desk, /-linux\.tar\.bz2$/), `unduh/${versi}/sidang-panic-${versi}-linux.tar.bz2`],
    android: [android ? cari(join(out, "android"), /\.apk$/) : undefined, `unduh/${versi}/sidang-panic-${versi}-android.apk`],
  };
  const berkas = {};
  for (const [p, [file, key]] of Object.entries(sumber)) if (file) berkas[p] = { file, key, sha256: await sha256(file) };
  const manifest = buatManifest({ versi, min: minBaru, lama, publik: publikUrl(), berkas });
  console.log(JSON.stringify(manifest, null, 2));
  if (coba) return console.log(`--coba: tidak ada yang diunggah. Hasil build di ${out}. config.version sudah diubah ke ${versi}.`);

  const b = await bucket();
  // 1) data pembaruan desktop dan berkas unduhan (nama unik); 2) indeks desktop; 3) latest.json paling akhir
  const rpu = readdirSync(join(desk, "rpu")).map((f) => [`desktop/rpu/${f}`, join(desk, "rpu", f)]);
  const abadi = ([key]) => cacheControl(key) === ABADI;
  for (const [key, file] of rpu.filter(abadi)) if (!(await b.ada(key))) await b.taruh(key, file); // potongan lama dipakai ulang
  for (const { file, key } of Object.values(berkas)) await b.taruh(key, file);
  for (const [key, file] of rpu.filter((x) => !abadi(x))) await b.taruh(key, file);
  await b.taruh("desktop/updates.ecdsa", join(desk, "updates.ecdsa"));
  await b.taruh("desktop/updates.json", join(desk, "updates.json"), "application/json");
  await b.taruh("latest.json", JSON.stringify(manifest), "application/json");
  console.log(`Rilis ${versi} selesai. Jangan lupa commit perubahan config.version dan android.json.`);
}

async function cabut(min) {
  wajibEnv("UPDATE_PUBLIC_URL", "UPDATE_R2_ACCOUNT_ID", "UPDATE_R2_ACCESS_KEY_ID", "UPDATE_R2_SECRET_ACCESS_KEY", "UPDATE_R2_BUCKET");
  const lama = await manifestLama();
  if (!lama) throw new Error("belum ada latest.json");
  if (!parseSemver(min) || compareSemver(min, lama.latest) > 0 || compareSemver(min, lama.min) <= 0)
    throw new Error(`min baru harus di atas ${lama.min} dan tidak melebihi ${lama.latest}`);
  await (await bucket()).taruh("latest.json", JSON.stringify(manifestSchema.parse({ ...lama, min })), "application/json");
  console.log(`Versi di bawah ${min} sekarang wajib memperbarui (berlaku paling lama 1 menit).`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opsi = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 && !!args.splice(i, 1); };
  const target = opsi("--cabut"), min = opsi("--min"), coba = flag("--coba"), tanpaAndroid = flag("--tanpa-android");
  (target ? cabut(target) : args.length === 1 ? rilis(args[0], { min, coba, tanpaAndroid }) : Promise.reject(new Error("pemakaian: npm run rilis -- <versi> [--min x.y.z] [--coba] [--tanpa-android] | --cabut x.y.z")))
    .catch((e) => { console.error("GAGAL:", e.message); process.exit(1); });
}
