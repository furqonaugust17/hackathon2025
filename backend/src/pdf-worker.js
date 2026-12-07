// Runs in a child process with no environment variables (S-16).
import { PDFParse } from "pdf-parse";
import { LIMITS } from "./config.js";

async function main() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c); // PDF datang lewat stdin: tidak menyentuh disk
  const parser = new PDFParse({ data: Buffer.concat(chunks), isEvalSupported: false });
  try {
    if ((await parser.getInfo()).total > LIMITS.pages) return { code: "TOO_MANY_PAGES" };
    const text = (await parser.getText()).text.replace(/-- \d+ of \d+ --/g, " ").replace(/\s+/g, " ").trim();
    if (text.length > LIMITS.textChars) return { code: "TEXT_TOO_LONG" };
    if (text.length < LIMITS.minTextChars) return { code: "NO_TEXT" };
    return { text };
  } finally {
    await parser.destroy();
  }
}

main().catch(() => ({ code: "BAD_PDF" })).then((r) => process.send(r, () => process.exit(0)));
