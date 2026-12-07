const $ = (id) => document.getElementById(id);
const say = (text) => ($("msg").textContent = text);

async function api(path, options = {}) {
  try {
    const res = await fetch("/api" + path, { ...options, headers: { "x-sidang": "1", ...options.headers } });
    return await res.json();
  } catch {
    return { ok: false, message: "Tidak bisa menghubungi server." };
  }
}
const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });

async function refresh() {
  const s = await api("/session");
  const resumable = s.ok && (s.status === "extracted" || (s.status === "failed" && s.canRetry));
  const view = !s.ok ? "login" : s.status === "active" ? "ready" : resumable || s.status === "generating" ? "resume" : "upload";
  for (const id of ["login", "upload", "resume", "ready"]) $(id).hidden = id !== view;
  $("generate").hidden = s.status === "generating";
  $("resumeText").textContent = s.status === "failed" ? "Pembuatan soal gagal. Kuota Anda tidak berkurang. Coba lagi." : s.status === "generating" ? "Soal sedang dibuat..." : "Dokumen Anda sudah dibaca. Lanjutkan membuat soal.";
  $("logout").hidden = !s.ok;
  if (!s.ok && s.code !== "AUTH") say(s.message);
  if (s.ok) $("remaining").textContent = s.remaining;
  if (s.ok && s.status === "generating") { say("Soal sedang dibuat..."); setTimeout(refresh, 5000); }
}

function onSubmit(id, handler) {
  $(id).addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = e.target.querySelector("button");
    button.disabled = true;
    const r = await handler(e.target);
    button.disabled = false;
    say(r.ok ? "" : r.message);
    if (r.ok) { e.target.reset(); await refresh(); }
  });
}
onSubmit("login", (f) => post("/login", { token: f.token.value, web: true }));

// M3/M4: 1) minta URL tulis, 2) PUT langsung ke R2, 3) server membaca dan menghapus objek, 4) buat soal.
// Tidak mengirim file lewat server aplikasi: fungsi serverless membatasi isi request.
async function generate() {
  say("Membuat soal. Bisa makan waktu 1-3 menit...");
  return post("/session/generate");
}
onSubmit("uploadForm", async (f) => {
  const file = f.file.files[0];
  if (file.size > 10 * 1024 * 1024) return { ok: false, message: "Ukuran PDF maksimal 10 MB." };
  say("Mengunggah...");
  const init = await post("/uploads/init", { size: file.size, consent: f.consent.checked ? "yes" : "no", docType: f.docType.value });
  if (!init.ok) return init;
  let put;
  try { put = await fetch(init.url, { method: "PUT", headers: init.headers, body: file }); } catch { put = null; }
  if (!put?.ok) return { ok: false, message: "Unggahan gagal. Periksa koneksi lalu coba lagi." };
  say("Membaca dokumen...");
  const done = await post("/uploads/complete", { uploadId: init.uploadId });
  return done.ok ? generate() : done;
});
$("generate").addEventListener("click", async () => {
  $("generate").disabled = true;
  const r = await generate();
  $("generate").disabled = false;
  say(r.ok ? "" : r.message);
  refresh();
});
$("abandon").addEventListener("click", async () => {
  if (confirm("Batalkan sidang yang berjalan?")) { await post("/session/abandon"); refresh(); }
});
$("logout").addEventListener("click", async () => { await post("/logout"); say(""); refresh(); });

// S-13: single-use ticket from the APK/desktop game, in the fragment so it never reaches server logs
const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket");
if (ticket) {
  history.replaceState(null, "", location.pathname);
  post("/ticket/redeem", { ticket }).then((r) => { if (!r.ok) say(r.message); refresh(); });
} else refresh();
