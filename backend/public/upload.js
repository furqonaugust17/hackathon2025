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
  const view = !s.ok ? "login" : s.status === "active" ? "ready" : "upload";
  for (const id of ["login", "upload", "ready"]) $(id).hidden = id !== view;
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
onSubmit("uploadForm", (f) => {
  if (f.file.files[0].size > 10 * 1024 * 1024) return { ok: false, message: "Ukuran PDF maksimal 10 MB." };
  say("Mengunggah dan membuat soal. Bisa makan waktu 1-3 menit...");
  const body = new FormData();
  body.append("consent", "yes"); // field before file so the server has it
  body.append("file", f.file.files[0]);
  return api("/session", { method: "POST", body });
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
