// Uji halaman unggah di Chrome sungguhan (playwright-core memakai Chrome yang terpasang, tanpa mengunduh browser).
// Dilewati bila playwright-core atau Chrome tidak ada. Chrome lain: CHROME_PATH=/path/chrome npm test
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { setup, makePdf } from "./helpers.js";

const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const pw = await import("playwright-core").catch(() => null);
const skip = !pw ? "playwright-core belum terpasang (npm i -D playwright-core)" : !existsSync(CHROME) ? `Chrome tidak ada di ${CHROME}` : false;
const R2 = "https://akun-uji.r2.cloudflarestorage.com/bucket/"; // cocok dengan connect-src CSP, dicegat sebelum ke jaringan

let browser;
test.before(async () => { if (!skip) browser = await pw.chromium.launch({ executablePath: CHROME, headless: true }); });
test.after(async () => { await browser?.close(); });

// Membuka halaman seperti dari game APK/desktop: tiket sekali pakai di fragment URL.
async function open(t, { width = 1280, height = 900, reducedMotion, token } = {}) {
  const s = await setup(t, { r2: { accountId: "akun-uji" } }); // origin R2 masuk connect-src CSP seperti di produksi
  const presign = s.storage.presignPut;
  s.storage.presignPut = async (key, size) => { await presign(key, size); return R2 + key; };
  const r2 = { mode: "ok", puts: 0 };
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion });
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (process.env.UJI_DEBUG) page.on("console", (m) => console.log("KONSOL", m.text())), page.on("requestfailed", (r) => console.log("GAGAL", r.method(), r.url().slice(0, 60), r.failure()?.errorText));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.route(R2 + "**", async (route) => {
    const req = route.request();
    if (process.env.UJI_DEBUG) console.log("R2", req.method(), req.headers()["content-type"], req.postDataBuffer()?.length);
    const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "PUT", "access-control-allow-headers": "content-type" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    r2.puts++;
    if (r2.mode === "abort") return route.abort("connectionreset");
    if (r2.mode === "expired") return route.fulfill({ status: 403, headers: cors, body: "" });
    try { s.storage.put(req.url().slice(R2.length), req.postDataBuffer(), req.headers()["content-type"]); }
    catch { return route.fulfill({ status: 403, headers: cors, body: "" }); }
    return route.fulfill({ status: 200, headers: cors, body: "" });
  });
  if (token) { // dibuka langsung di browser, masuk dengan token
    await page.goto(s.base);
    await page.locator("#token").fill((await s.addToken()).token);
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.locator("#idle").waitFor();
    return { s, page, r2, errors };
  }
  const cred = await s.login();
  const { ticket } = await s.post(cred, "/api/ticket");
  await page.goto(`${s.base}/#ticket=${ticket}`);
  await page.locator("#idle").waitFor();
  assert.equal(new URL(page.url()).hash, "", "tiket dihapus dari URL");
  return { s, page, r2, errors, cred };
}
const pdfFile = (name = "skripsi.pdf", buffer = makePdf()) => ({ name, mimeType: "application/pdf", buffer });
const pick = (page, file) => page.locator("#file").setInputFiles(file);
async function startUpload(page) {
  await page.locator("#consent").check();
  await page.locator("#start").click();
}

test("alur penuh dari aplikasi: proposal, progres, tiga tahap nyata, siap, kembali ke aplikasi", { skip }, async (t) => {
  const { s, page, errors } = await open(t);
  s.llm.delay = 1500;
  await page.getByRole("button", { name: "Proposal" }).click();
  assert.equal(await page.getByRole("button", { name: "Proposal" }).getAttribute("aria-pressed"), "true");
  await pick(page, pdfFile());
  await page.locator("#selected").waitFor();
  assert.match(await page.locator("#selected").innerText(), /KB, PDF/);
  await startUpload(page);
  await page.locator(".stages li.active", { hasText: "Menyusun pertanyaan" }).waitFor();
  const states = await page.locator(".stages .state").allInnerTexts();
  assert.deepEqual(states, ["selesai", "selesai", "sedang berjalan"]);
  await page.locator("#ready").waitFor();
  assert.match(await page.locator("#backToApp").innerText(), /^Kembali ke aplikasi/);
  assert.equal((await s.db.get("SELECT status, doc_type FROM sessions")).doc_type, "proposal");
  assert.equal((await s.session((await s.login()))).status, "none"); // token lain tidak terpengaruh
  assert.equal(s.storage.objects.size, 0, "PDF sudah dihapus dari penyimpanan");
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.deepEqual(errors, []);
});

test("file bukan PDF dan di atas 10 MB ditolak di browser tanpa meminta URL unggah", { skip }, async (t) => {
  const { s, page } = await open(t);
  await pick(page, { name: "catatan.txt", mimeType: "text/plain", buffer: Buffer.from("halo") });
  await page.locator("#error").waitFor();
  assert.match(await page.locator("#errText").innerText(), /bukan PDF/);
  await page.locator("#error [data-reset]").click();
  await page.locator("#idle").waitFor();
  await pick(page, pdfFile("besar.pdf", Buffer.alloc(10 * 1024 * 1024 + 1)));
  await page.locator("#error").waitFor();
  assert.match(await page.locator("#errText").innerText(), /10,0 MB melebihi batas 10 MB/);
  assert.equal(await page.locator("#retry").isVisible(), false);
  assert.equal((await s.db.get("SELECT COUNT(*) n FROM uploads")).n, 0);
});

test("server tetap menolak docType tidak valid dan file bukan PDF yang lolos dari browser", { skip }, async (t) => {
  const { s, page } = await open(t);
  const bad = await page.evaluate(() => fetch("/api/uploads/init", { method: "POST", headers: { "x-sidang": "1", "x-client-version": "1.0.0", "content-type": "application/json" },
    body: JSON.stringify({ size: 100, consent: "yes", docType: "skripsi" }) }).then((r) => r.json()));
  assert.equal(bad.code, "BAD_DOC_TYPE");
  // berkas bernama .pdf tapi isinya bukan PDF: browser meloloskan, server menolak
  await pick(page, pdfFile("palsu.pdf", Buffer.from("ini bukan pdf sama sekali")));
  await startUpload(page);
  await page.locator("#error").waitFor();
  assert.match(await page.locator("#errText").innerText(), /bukan PDF/);
  assert.equal(s.llm.calls.length, 0);
});

test("unggahan terputus menampilkan galat yang bisa dicoba ulang; tautan kedaluwarsa juga", { skip }, async (t) => {
  const { s, page, r2 } = await open(t);
  r2.mode = "abort";
  await pick(page, pdfFile());
  await startUpload(page);
  await page.locator("#error").waitFor();
  assert.match(await page.locator("#errText").innerText(), /terputus/);
  assert.equal(await page.locator("#retry").isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), "retry");
  r2.mode = "expired";
  await page.locator("#retry").click();
  await page.locator("#errText", { hasText: "kedaluwarsa" }).waitFor();
  r2.mode = "ok";
  await page.locator("#retry").click();
  await page.locator("#ready").waitFor();
  assert.equal(r2.puts, 3);
  assert.equal((await s.db.get("SELECT COUNT(*) n FROM sessions WHERE status='active'")).n, 1);
});

test("dibuka langsung di browser: diarahkan ke aplikasi, tanpa tautan ke game web yang belum ada", { skip }, async (t) => {
  const { page, errors } = await open(t, { token: true });
  await pick(page, pdfFile());
  await page.locator("#selected").waitFor();
  await startUpload(page);
  await page.locator("#ready").waitFor();
  assert.match(await page.locator("#backToApp").innerText(), /^Buka aplikasi Sidang Panic!! lalu masuk dengan token yang sama/);
  assert.equal(await page.locator('a[href*="/game"]').count(), 0);
  assert.deepEqual(errors, []);
});

test("loading terlihat saat halaman dibuka, masuk dengan token, dan keluar; tombol tidak bisa diklik ganda", { skip }, async (t) => {
  const s = await setup(t);
  const page = await (await browser.newContext()).newPage();
  t.after(() => page.context().close());
  // tahan permintaan pertama ke path itu sampai uji melepasnya; permintaan berikutnya langsung diteruskan
  const held = {};
  const hold = (path) => page.route(`**/api/${path}`, async (route) => {
    if (!held[path]) await new Promise((r) => (held[path] = r));
    await route.continue();
  });
  await hold("session");
  await page.goto(s.base);
  await page.locator("#loading", { hasText: "Memuat" }).waitFor();
  held.session();
  await page.locator("#token").waitFor();
  assert.equal(await page.locator("#loading").isVisible(), false);

  await hold("login");
  await page.locator("#token").fill((await s.addToken()).token);
  const masuk = page.locator("#login button");
  await masuk.click();
  await page.locator("#login button[aria-busy=true]", { hasText: "Memeriksa token" }).waitFor();
  assert.equal(await masuk.isDisabled(), true);
  let logins = 0;
  page.on("request", (r) => { if (r.url().endsWith("/api/login")) logins++; });
  await page.locator("#token").press("Enter"); // kirim ulang saat menunggu: diabaikan
  held.login();
  await page.locator("#idle").waitFor();
  assert.equal(logins, 0);
  assert.equal(await masuk.textContent(), "Masuk");

  await hold("logout");
  await page.locator("#logout").click();
  await page.locator("#logout[aria-busy=true]").waitFor();
  assert.equal(await page.locator("#logout").isDisabled(), true);
  held.logout();
  await page.locator("#token").waitFor();
  assert.equal(await page.locator("#logout").getAttribute("aria-busy"), null);
});

test("nama file berisi HTML ditampilkan sebagai teks biasa", { skip }, async (t) => {
  const { page, errors } = await open(t);
  const name = `<img src=x onerror="window.__xss=1"><b>tebal</b>.pdf`;
  await pick(page, pdfFile(name));
  await page.locator("#selected").waitFor();
  assert.equal(await page.locator("#selected .fname").textContent(), name);
  assert.equal(await page.locator(".card img, .card b:not(#remaining)").count(), 0);
  await startUpload(page);
  await page.locator("#ready").waitFor();
  assert.equal(await page.locator("#ready [data-name]").textContent(), name);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.deepEqual(errors, []);
});

test("kuota habis dan layanan dimatikan memberi pesan sendiri", { skip }, async (t) => {
  const { s, page } = await open(t);
  await s.db.setSetting("kill_switch", "1");
  await pick(page, pdfFile());
  await startUpload(page);
  await page.locator("#error").waitFor();
  assert.match(await page.locator("#errText").innerText(), /dimatikan sementara/);
  await s.db.setSetting("kill_switch", "0");
  await s.db.run("UPDATE tokens SET used=quota");
  await page.locator("#error [data-reset]").click();
  await pick(page, pdfFile());
  await startUpload(page);
  await page.locator("#errText", { hasText: "Kuota sidang" }).waitFor();
});

test("keyboard, target sentuh 44 px, tanpa geser mendatar di 375/768/1024/1440 px", { skip }, async (t) => {
  for (const width of [375, 768, 1024, 1440]) {
    const { page } = await open(t, { width, height: 900 });
    for (const phase of ["idle", "selected"]) {
      if (phase === "selected") await pick(page, pdfFile("dokumen-dengan-nama-yang-sangat-panjang-sekali-tanpa-spasi-untuk-uji.pdf"));
      await page.locator("#" + phase).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `geser mendatar di ${width}px (${phase})`);
      const small = await page.evaluate(() => [...document.querySelectorAll("button, .pick, summary, input[type=checkbox]")]
        .filter((el) => el.offsetParent && el.type !== "checkbox")
        .map((el) => [el.textContent.trim(), el.getBoundingClientRect().height]).filter(([, h]) => h < 44));
      assert.deepEqual(small, [], `target sentuh kecil di ${width}px`);
      if (process.env.UJI_SHOT) await page.screenshot({ path: `${process.env.UJI_SHOT}/unggah-${width}-${phase}.png`, fullPage: true });
    }
  }
  // keyboard: Tab sampai ke input file, cincin fokus terlihat; jenis dokumen bisa dipilih dengan Enter
  const { page } = await open(t);
  await page.getByRole("button", { name: "Skripsi" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await page.getByRole("button", { name: "Proposal" }).getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.id), "file");
  assert.equal(await page.locator(".pick").evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
});

test("prefers-reduced-motion mematikan animasi", { skip }, async (t) => {
  const { page } = await open(t, { reducedMotion: "reduce" });
  assert.equal(await page.locator("#bar").evaluate((el) => getComputedStyle(el).transitionDuration), "0s");
});
