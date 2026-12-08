import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("./pdf-worker.js", import.meta.url));

// tidak pernah dipanggil: membuat bundler (Vercel) menyertakan pdf-worker.js dan pdf-parse, karena worker dijalankan lewat fork()
// Worker pdfjs (dimuat dinamis) dan @napi-rs/canvas (native) tidak terlacak bundler: disertakan lewat includeFiles di vercel.json.
export const _bundleHint = () => import("./pdf-worker.js");

export const hasPdfMagic = (buffer) => buffer.subarray(0, 5).toString("latin1") === "%PDF-";

// S-16: parsing di proses terpisah tanpa environment, lewat stdin (tidak ada file di disk), dengan batas waktu.
// shortcut: the memory cap covers the V8 heap only; the platform memory limit is the outer bound.
export function extractText(buffer, timeout = 30_000) {
  return new Promise((resolve) => {
    const child = fork(worker, [], { env: {}, execArgv: ["--max-old-space-size=256"], stdio: ["pipe", "ignore", "ignore", "ipc"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    let result = { code: "BAD_PDF" };
    child.on("message", (m) => (result = m));
    child.on("error", () => {});
    child.stdin.on("error", () => {});
    child.on("close", () => { clearTimeout(timer); resolve(result); });
    child.stdin.end(buffer);
  });
}
