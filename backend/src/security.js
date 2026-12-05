import crypto from "node:crypto";
import { promisify } from "node:util";

export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
export const randomSecret = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const safeEqual = (a, b) => crypto.timingSafeEqual(Buffer.from(sha256(String(a))), Buffer.from(sha256(String(b))));

// shortcut: in-memory counters reset on restart and assume one instance (SQLite volume already forces that).
export function limiter(max, windowMs) {
  const hits = new Map();
  const live = (key) => {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.until < now) {
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
      hits.set(key, (h = { n: 0, until: now + windowMs }));
    }
    return h;
  };
  return {
    hit: (key) => ++live(key).n <= max,
    blocked: (key) => live(key).n >= max,
    reset: () => hits.clear(),
  };
}

const argon2 = promisify(crypto.argon2);
const ARGON = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };

export async function hashPassword(password, salt = crypto.randomBytes(16)) {
  const key = await argon2("argon2id", { ...ARGON, message: password, nonce: salt });
  return `${salt.toString("base64")}$${key.toString("base64")}`;
}
export async function verifyPassword(password, stored) {
  return safeEqual(await hashPassword(password, Buffer.from(stored.split("$")[0], "base64")), stored);
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const newTotpSecret = () => Array.from(crypto.randomBytes(32), (b) => B32[b % 32]).join("");

// RFC 6238, SHA-1, 6 digits, 30 s
export function totpAt(secret, step) {
  const bits = [...secret].map((c) => B32.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac("sha1", key).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
// returns the matched step (> lastStep, so a code cannot be replayed) or null
export function verifyTotp(secret, code, lastStep = 0, now = Date.now()) {
  const step = Math.floor(now / 30_000);
  return [step - 1, step, step + 1].find((s) => s > lastStep && safeEqual(totpAt(secret, s), code)) ?? null;
}

export function cookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p.length === 2));
}
