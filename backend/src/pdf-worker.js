// Runs in a child process with no environment variables (S-16).
import { readFile } from "node:fs/promises";
import { PDFParse } from "pdf-parse";
import { LIMITS } from "./config.js";

async function main(path) {
  const parser = new PDFParse({ data: await readFile(path), isEvalSupported: false });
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

main(process.argv[2]).catch(() => ({ code: "BAD_PDF" })).then((r) => process.send(r, () => process.exit(0)));
