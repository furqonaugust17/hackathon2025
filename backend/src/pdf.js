import { fork } from "node:child_process";
import { open } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("./pdf-worker.js", import.meta.url));

export async function hasPdfMagic(path) {
  const f = await open(path);
  try {
    const { buffer } = await f.read(Buffer.alloc(5), 0, 5, 0);
    return buffer.toString("latin1") === "%PDF-";
  } finally {
    await f.close();
  }
}

// shortcut: the memory cap covers the V8 heap only; the container memory limit is the outer bound.
export function extractText(path, timeout = 30_000) {
  return new Promise((resolve) => {
    const child = fork(worker, [path], { env: {}, execArgv: ["--max-old-space-size=256"], stdio: ["ignore", "ignore", "ignore", "ipc"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    let result = { code: "BAD_PDF" };
    child.on("message", (m) => (result = m));
    child.on("error", () => {});
    child.on("close", () => { clearTimeout(timer); resolve(result); });
  });
}
