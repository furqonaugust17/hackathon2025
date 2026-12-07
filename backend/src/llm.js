import OpenAI from "openai";
import { dayStart, LIMITS } from "./config.js";
import { ts } from "./db.js";

export class LlmError extends Error {
  constructor(code) { super(code); this.code = code; }
}

export function openaiClient({ baseURL, apiKey }) {
  // missing config surfaces as LLM_FAIL on first use instead of blocking the dashboard
  return new OpenAI({ baseURL, apiKey: apiKey || "unset", maxRetries: 0 });
}

// q: db atau transaksi
export async function dailyUsage(q) {
  const midnight = ts(dayStart());
  return {
    calls: (await q.get("SELECT COUNT(*) n FROM events WHERE type='llm' AND at>=?", midnight)).n,
    aiTokens: (await q.get("SELECT COALESCE(SUM(ai_tokens),0) n FROM events WHERE at>=?", midnight)).n,
    limit: Number(await q.setting("daily_tokens", LIMITS.dailyAiTokens)),
    killed: (await q.setting("kill_switch", "0")) === "1",
  };
}

// Model kadang menambah kurung penutup berlebih setelah JSON yang lengkap; yang dipakai hanya nilai JSON pertama.
// Hasilnya tetap divalidasi skema (S-20).
function parseJson(text) {
  const body = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try { return JSON.parse(body); } catch (e) {
    const at = /after JSON at position (\d+)/.exec(e.message)?.[1];
    if (at) return JSON.parse(body.slice(0, Number(at)));
    throw e;
  }
}

// S-29, S-48: memeriksa saklar dan batas lalu MENCADANGKAN pemakaian dalam satu transaksi berkunci,
// sehingga permintaan paralel tidak bisa sama-sama lolos. Cadangan diganti pemakaian nyata setelah panggilan.
async function reserve(db, tokenId) {
  return db.tx(async (t) => {
    await t.get("SELECT pg_advisory_xact_lock(7001)");
    const u = await dailyUsage(t);
    if (u.killed) throw new LlmError("AI_OFF");
    if (u.aiTokens >= u.limit || u.calls >= LIMITS.dailyLlmCalls) throw new LlmError("DAILY_LIMIT");
    const { id } = await t.get("INSERT INTO events(type,token_id,ai_tokens) VALUES('llm',?,?) RETURNING id", tokenId, LIMITS.reserveTokens);
    return { id, before: u };
  });
}

export function createLlm({ db, client, model }) {
  // One call plus one retry. `schema` is a zod schema (S-20).
  return async function ask({ tokenId, system, user, schema, timeout, meter }) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const { id, before } = await reserve(db, tokenId);
      let used = 0;
      try {
        const res = await client.chat.completions.create(
          { model, stream: false, temperature: 0.4, messages: [{ role: "system", content: system }, { role: "user", content: user }] },
          { timeout },
        );
        used = res.usage?.total_tokens ?? 0;
        if (meter) meter.aiTokens = (meter.aiTokens ?? 0) + used;
        if (before.aiTokens < before.limit * 0.8 && before.aiTokens + used >= before.limit * 0.8) await db.log("AI_LIMIT_NEAR", null, "Pemakaian token AI mencapai 80% batas harian");
        return schema.parse(parseJson(res.choices[0].message.content));
      } catch (e) {
        if (e instanceof LlmError) throw e;
        // S-28: error class and status only, never prompt or response text
        const [code, message] = /timeout/i.test(e.name) ? ["LLM_TIMEOUT", "AI melewati batas waktu"]
          : e.name === "SyntaxError" || e.name === "ZodError" ? ["LLM_BAD_JSON", "Jawaban AI tidak valid"]
          : ["LLM_ERROR", `Panggilan AI gagal (${e.name} ${e.status ?? ""})`];
        await db.log(code, tokenId, `${message}, percobaan ${attempt} dari 2`);
      } finally {
        await db.run("UPDATE events SET ai_tokens=? WHERE id=?", used, id);
      }
    }
    throw new LlmError("LLM_FAIL");
  };
}
