// Usage: npm run create-admin -- <username>   (password typed at the prompt; re-running resets password and 2FA)
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import readline from "node:readline";
import { Writable } from "node:stream";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { hashPassword, newTotpSecret } from "../src/security.js";

const username = process.argv[2];
if (!username) { console.error("Pakai: npm run create-admin -- <username>"); process.exit(1); }
let muted = false;
const out = new Writable({ write(c, _e, cb) { if (!muted) process.stdout.write(c); cb(); } });
const rl = readline.createInterface({ input: process.stdin, output: out, terminal: process.stdin.isTTY });
const password = await new Promise((r) => { rl.question("Password (min 12 karakter): ", r); muted = true; });
rl.close();
if (password.length < 12) { console.error("\nPassword terlalu pendek."); process.exit(1); }

const { dataDir } = loadConfig();
mkdirSync(dataDir, { recursive: true });
const db = openDb(join(dataDir, "app.db"));
const totp = newTotpSecret();
db.run(`INSERT INTO admins(username,password,totp) VALUES(?,?,?)
  ON CONFLICT(username) DO UPDATE SET password=excluded.password, totp=excluded.totp, totp_step=0`, username, await hashPassword(password), totp);
db.run("DELETE FROM admin_sessions WHERE admin_id=(SELECT id FROM admins WHERE username=?)", username);
console.log(`\nAdmin "${username}" tersimpan.\nTambahkan ke aplikasi authenticator (hanya tampil sekali):\n  Secret: ${totp}\n  otpauth://totp/Sidang:${encodeURIComponent(username)}?secret=${totp}&issuer=Sidang`);
