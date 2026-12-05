// Comfort only: every action also works without this file.
addEventListener("submit", (e) => {
  const form = e.target, button = e.submitter;
  if (form.dataset.busy) return e.preventDefault(); // no double submit
  form.dataset.busy = "1";
  if (button) button.setAttribute("aria-busy", "true");
});
addEventListener("pageshow", () => {
  for (const f of document.forms) delete f.dataset.busy;
  for (const b of document.querySelectorAll("[aria-busy]")) b.removeAttribute("aria-busy");
});
for (const button of document.querySelectorAll("[data-copy]")) {
  if (!navigator.clipboard) continue;
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);
      button.textContent = "Tersalin";
    } catch {
      button.textContent = "Gagal menyalin, salin manual";
    }
  });
}
