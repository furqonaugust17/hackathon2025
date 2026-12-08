"use strict";
// Halaman unggah. Alur: 1) /uploads/init memberi URL bertanda tangan, 2) PUT langsung ke R2 (progres nyata),
// 3) /uploads/complete memeriksa dan mengambil teks, 4) /session/generate menyusun soal.
// Pemeriksaan di sini hanya kenyamanan; server memeriksa ulang semuanya. Token, URL unggah, dan isi dokumen
// tidak disimpan di URL, log, atau penyimpanan lokal. Teks ditulis dengan textContent, tidak pernah sebagai HTML.
const $ = (id) => document.getElementById(id);
const MAX_BYTES = 10 * 1024 * 1024;

const FILE_ERRORS = new Set(["NOT_PDF", "FILE_TOO_BIG", "TOO_MANY_PAGES", "NO_TEXT", "BAD_PDF", "TEXT_TOO_LONG"]);
const ERRORS = {
  NOT_PDF: "File ini bukan PDF. Simpan dokumenmu sebagai PDF, lalu coba lagi.",
  FILE_TOO_BIG: "Ukuran file melebihi batas 10 MB. Kecilkan ukurannya (misalnya dengan kompres PDF) atau pilih file lain.",
  TOO_MANY_PAGES: "Dokumen ini lebih dari 100 halaman. Unggah bagian yang ingin dilatih saja, misalnya bab 1 sampai 3.",
  NO_TEXT: "Teks di PDF ini tidak bisa dibaca, kemungkinan hasil scan. Ekspor ulang dari Word atau Google Docs sebagai PDF.",
  BAD_PDF: "PDF ini rusak atau terkunci. Buka lalu simpan ulang sebagai PDF, kemudian coba lagi.",
  TEXT_TOO_LONG: "Isi dokumen terlalu panjang. Unggah bagian yang ingin dilatih saja.",
  PUT_FAIL: "Unggahan gagal atau terputus. Periksa koneksi internet, lalu coba lagi.",
  EXPIRED: "Tautan unggah sudah kedaluwarsa. Coba lagi untuk mendapat tautan baru.",
  QUOTA: "Kuota sidang untuk token ini sudah habis. Minta token baru ke orang yang memberimu token.",
  AI_OFF: "Layanan sedang dimatikan sementara oleh admin. Coba lagi nanti. Kuotamu tidak berkurang.",
  DAILY_LIMIT: "Batas pemakaian hari ini sudah tercapai. Coba lagi besok. Kuotamu tidak berkurang.",
  LLM_FAIL: "Penguji gagal menyusun pertanyaan. Kuotamu tidak berkurang. Coba lagi.",
  GEN_LIMIT: "Terlalu banyak percobaan yang gagal hari ini. Coba lagi besok.",
  RATE_LIMIT: "Terlalu banyak percobaan. Tunggu beberapa menit, lalu coba lagi.",
  SESSION_OPEN: "Masih ada sidang yang berjalan. Selesaikan dulu di aplikasi.",
  CONSENT: "Centang persetujuan privasi dulu.",
  BAD_DOC_TYPE: "Pilih jenis dokumen: Skripsi atau Proposal.",
  AUTH: "Waktu masuk halaman ini habis. Masukkan token lagi, atau buka halaman unggah dari aplikasi.",
  UPDATE_REQUIRED: "Halaman ini versi lama. Muat ulang halaman, lalu coba lagi.",
  OTHER: "Server sedang bermasalah. Tunggu sebentar, lalu coba lagi.",
};
const LOGIN_ERRORS = {
  TOKEN_INVALID: "Token tidak dikenal. Periksa lagi penulisannya.",
  TOKEN_REVOKED: "Token ini sudah dicabut. Minta token baru.",
  TOKEN_EXPIRED: "Token ini sudah kedaluwarsa. Minta token baru.",
  TICKET_INVALID: "Tautan ini sudah dipakai atau kedaluwarsa. Buka halaman unggah lagi dari aplikasi, atau masuk dengan token.",
  RATE_LIMIT: ERRORS.RATE_LIMIT,
  UPDATE_REQUIRED: ERRORS.UPDATE_REQUIRED,
};
const BUBBLES = {
  login: "Halo! Masukkan token dulu, ya.",
  idle: "Aku sudah siap. Dokumen mana yang mau dibahas penguji?",
  selected: "Filenya sudah ada. Mulai kapan saja kamu siap.",
  uploading: "Tunggu sebentar ya. Jangan ke mana-mana.",
  reading: "Penguji sedang membaca. Aku gugup sekali...",
  ready: "Sudah dibaca! Waktunya masuk ruang sidang.",
  error: "Hmm, file ini belum bisa dipakai.",
};
const STAR = ["/img/louisa-bintang.webp", "Louisa tersenyum penuh tekad di antara kilau bintang", ""];
const SHADOW = ["/img/hero-bayangan-penguji.webp", "Louisa gugup di depan tiga bayangan penguji", "shadow"];
const ART = { login: STAR, idle: STAR, selected: STAR, ready: STAR, uploading: SHADOW, reading: SHADOW,
  error: ["/img/mata-louisa.webp", "Close-up mata Louisa yang terbelalak", "eyes"] };
const PANELS = ["idle", "selected", "uploading", "reading", "ready", "error"];

const st = { doc: "thesis", file: null, xhr: null, run: 0, poll: 0, fromApp: false };

// Halaman ini di-deploy bersama backend, jadi selalu versi web terbaru menurut manifest.
let webVersion;
const clientVersion = () => (webVersion ??= fetch("/api/version?platform=web").then((r) => r.json()).then((b) => b.latest || "0.0.0").catch(() => "0.0.0"));

async function api(path, options = {}) {
  try {
    const res = await fetch("/api" + path, { ...options, headers: { "x-sidang": "1", "x-client-version": await clientVersion(), ...options.headers } });
    return await res.json();
  } catch {
    return { ok: false, code: "NET" };
  }
}
const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });

const fmt = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");

// Tombol yang sedang memproses: tidak bisa diklik ulang, teks menjelaskan yang terjadi, dan ada putaran kecil.
async function busy(button, label, work) {
  if (button.disabled) return;
  const text = button.textContent;
  button.disabled = true;
  button.classList.add("busy");
  button.setAttribute("aria-busy", "true");
  button.textContent = label;
  try { return await work(); } finally {
    button.disabled = false;
    button.classList.remove("busy");
    button.removeAttribute("aria-busy");
    button.textContent = text;
  }
}

function show(phase) {
  const login = phase === "login";
  $("loading").hidden = true;
  $("login").hidden = !login;
  $("app").hidden = login;
  for (const p of PANELS) $(p).hidden = p !== phase;
  $("bubble").textContent = BUBBLES[phase];
  const [src, alt, cls] = ART[phase];
  const img = $("art");
  if (img.getAttribute("src") !== src) img.src = src;
  img.alt = alt;
  img.className = cls;
  for (const el of document.querySelectorAll("[data-name]")) el.textContent = st.file ? st.file.name : "Dokumenmu";
  for (const b of document.querySelectorAll(".pill")) b.disabled = phase === "uploading" || phase === "reading";
  step($("stepToken"), login ? "now" : "done");
  step($("stepDoc"), login ? "" : phase === "ready" ? "done" : "now");
}
function step(li, s) {
  li.classList.toggle("done", s === "done");
  if (s === "now") li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
  li.querySelector(".note").textContent = s === "done" ? "(selesai)" : s === "now" ? "(sekarang)" : "";
}

function setProgress(p) {
  $("bar").style.width = p + "%";
  $("pct").textContent = p + "%";
  $("barWrap").setAttribute("aria-valuenow", String(p));
}

// tahap 1 dan 2 terjadi dalam satu permintaan (complete), jadi berjalan bersama; tahap 3 adalah generate
function reading(generating) {
  show("reading");
  [...document.querySelectorAll(".stages li")].forEach((li, i) => {
    const done = generating && i < 2, active = generating ? i === 2 : i < 2;
    li.className = done ? "done" : active ? "active" : "";
    li.querySelector(".state").textContent = done ? "selesai" : active ? "sedang berjalan" : "menunggu";
  });
}

function fail(code, retry = "") {
  stopWork();
  const known = ERRORS[code] ? code : "OTHER";
  $("errTitle").textContent = FILE_ERRORS.has(code) || code === "PUT_FAIL" || code === "EXPIRED" ? "File belum bisa dipakai" : "Belum bisa melanjutkan";
  $("errText").textContent = code === "FILE_TOO_BIG" && st.file && st.file.size > MAX_BYTES
    ? `Ukuran file ${fmt(st.file.size)} melebihi batas 10 MB. Kecilkan ukurannya (misalnya dengan kompres PDF) atau pilih file lain.`
    : ERRORS[known];
  $("retry").hidden = !retry;
  $("retry").dataset.mode = retry;
  show("error");
  ($("retry").hidden ? document.querySelector("#error [data-reset]") : $("retry")).focus();
}

function stopWork() {
  if (st.xhr) { const x = st.xhr; st.xhr = null; x.abort(); }
  clearTimeout(st.poll);
}

function accept(f) {
  if (!f) return;
  stopWork();
  st.run++;
  st.file = f;
  $("file").value = "";
  $("consentMsg").textContent = "";
  if (!(f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""))) return fail("NOT_PDF");
  if (f.size > MAX_BYTES) return fail("FILE_TOO_BIG");
  $("fsize").textContent = fmt(f.size);
  show("selected");
  $("start").focus();
}

function putFile(init, file) {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    st.xhr = x;
    x.open("PUT", init.url);
    for (const [k, v] of Object.entries(init.headers || {})) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => resolve(x.status);
    x.onerror = x.onabort = x.ontimeout = () => resolve(0);
    x.send(file);
  }).finally(() => { st.xhr = null; });
}

async function upload() {
  const run = ++st.run, file = st.file;
  if (!file) return reset();
  setProgress(0);
  show("uploading");
  const init = await post("/uploads/init", { size: file.size, consent: "yes", docType: st.doc });
  if (run !== st.run) return;
  if (!init.ok) return failFrom(init.code, init.code === "NET" || init.code === "BUSY" ? "upload" : "");
  const status = await putFile(init, file);
  if (run !== st.run) return;
  // 403 dari R2: tanda tangan kedaluwarsa (atau isi tidak cocok); 0: koneksi terputus, dibatalkan, atau CORS
  if (status !== 200) return fail(status === 403 ? "EXPIRED" : "PUT_FAIL", "upload");
  setProgress(100);
  reading(false);
  const done = await post("/uploads/complete", { uploadId: init.uploadId });
  if (run !== st.run) return;
  if (!done.ok) return failFrom(done.code === "UPLOAD_INVALID" ? "EXPIRED" : done.code, FILE_ERRORS.has(done.code) ? "" : "upload");
  await generate(run);
}

async function generate(run = ++st.run) {
  reading(true);
  const r = await post("/session/generate");
  if (run !== st.run) return;
  if (r.ok) return refresh();
  // koneksi putus atau masih dikerjakan: tanya status ke server
  if (r.code === "NET" || r.code === "BUSY" || r.code === "SERVER" || r.code === "DB_DOWN") return watch(run);
  failFrom(r.code, "generate");
}

function watch(run) {
  clearTimeout(st.poll);
  st.poll = setTimeout(async () => {
    if (run !== st.run) return;
    const s = await api("/session");
    if (run !== st.run) return;
    if (!s.ok && s.code !== "NET") return failFrom(s.code);
    if (s.status === "generating" || s.code === "NET") return watch(run);
    if (s.status === "failed") return fail("LLM_FAIL", s.canRetry ? "generate" : "");
    refresh();
  }, 5000);
}

function failFrom(code, retry = "") {
  if (code === "AUTH") return refresh();
  fail(code, retry);
}

async function reset() {
  stopWork();
  const run = ++st.run;
  st.file = null;
  $("file").value = "";
  $("consentMsg").textContent = "";
  // dokumen yang sudah dibaca tapi belum jadi sidang dibuang (kuota belum terpakai), supaya bisa unggah yang baru
  const s = await api("/session");
  if (run !== st.run) return;
  if (s.ok && s.status === "extracted") await post("/session/abandon");
  if (run === st.run) refresh({ fresh: true });
}

async function refresh({ fresh = false } = {}) {
  const run = st.run;
  const s = await api("/session");
  if (run !== st.run) return;
  if (!s.ok) {
    show("login");
    if (s.code !== "AUTH") $("loginMsg").textContent = ERRORS.OTHER;
    return;
  }
  $("remaining").textContent = String(s.remaining);
  // shortcut: game web belum ada di /game, jadi pemain browser diarahkan ke aplikasi; tambahkan tautan lagi setelah build web tersedia
  $("backToApp").textContent = st.fromApp
    ? "Kembali ke aplikasi. Sidang dimulai otomatis dalam beberapa detik. Halaman ini boleh ditutup."
    : "Buka aplikasi Sidang Panic!! lalu masuk dengan token yang sama. Sidang dimulai otomatis. Halaman ini boleh ditutup.";
  if (s.status === "active") return show("ready");
  if (s.status === "extracted") return generate();
  if (s.status === "generating") { reading(true); return watch(++st.run); }
  if (s.status === "failed" && s.canRetry && !fresh) return fail("LLM_FAIL", "generate");
  show(st.file ? "selected" : "idle");
}

// --- kejadian ---
for (const b of document.querySelectorAll(".pill")) {
  b.addEventListener("click", () => {
    st.doc = b.dataset.doc;
    for (const o of document.querySelectorAll(".pill")) o.setAttribute("aria-pressed", String(o === b));
  });
}
$("file").addEventListener("change", (e) => accept(e.target.files && e.target.files[0]));
const drop = $("idle");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("drag"); });
drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("drag"); accept(e.dataTransfer && e.dataTransfer.files[0]); });
// file yang dilepas di luar kotak tidak membuat browser membuka PDF dan meninggalkan halaman
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

$("start").addEventListener("click", () => {
  if (!$("consent").checked) { $("consentMsg").textContent = ERRORS.CONSENT; return $("consent").focus(); }
  $("consentMsg").textContent = "";
  upload();
});
$("consent").addEventListener("change", () => { if ($("consent").checked) $("consentMsg").textContent = ""; });
for (const b of document.querySelectorAll("[data-reset]")) b.addEventListener("click", () => busy(b, "Menyiapkan", reset));
$("retry").addEventListener("click", () => ($("retry").dataset.mode === "generate" ? generate() : upload()));
$("abandon").addEventListener("click", () => {
  if (!confirm("Sidang yang sudah disiapkan akan dibatalkan dan kuotanya tidak kembali. Lanjutkan?")) return;
  busy($("abandon"), "Membatalkan", async () => { await post("/session/abandon"); await reset(); });
});
$("logout").addEventListener("click", () => busy($("logout"), "Keluar", async () => {
  stopWork(); st.run++; st.file = null;
  await post("/logout");
  await refresh();
}));
$("login").addEventListener("submit", (e) => {
  e.preventDefault();
  busy(e.target.querySelector("button"), "Memeriksa token", async () => {
    $("loginMsg").textContent = "";
    const r = await post("/login", { token: $("token").value, web: true });
    $("loginMsg").textContent = r.ok ? "" : LOGIN_ERRORS[r.code] || ERRORS.OTHER;
    if (r.ok) { $("token").value = ""; await refresh(); }
  });
});

// S-13: tiket sekali pakai dari game APK/desktop, di fragment supaya tidak sampai ke log server; langsung dihapus dari URL
const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket");
if (ticket) {
  history.replaceState(null, "", location.pathname);
  st.fromApp = true;
  post("/ticket/redeem", { ticket }).then((r) => {
    if (!r.ok) $("loginMsg").textContent = LOGIN_ERRORS[r.code] || ERRORS.OTHER;
    refresh();
  });
} else refresh();
