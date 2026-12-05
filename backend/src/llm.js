import OpenAI from "openai";
import { dayStart, LIMITS } from "./config.js";

export class LlmError extends Error {
  constructor(code) { super(code); this.code = code; }
}

export function openaiClient({ baseURL, apiKey }) {
  // missing config surfaces as LLM_FAIL on first use instead of blocking the dashboard
  return new OpenAI({ baseURL, apiKey: apiKey || "unset", maxRetries: 0 });
}

export function dailyUsage(db) {
  const midnight = dayStart();
  return {
    calls: db.get("SELECT COUNT(*) n FROM events WHERE type='llm' AND at>=?", midnight).n,
    aiTokens: db.get("SELECT COALESCE(SUM(ai_tokens),0) n FROM events WHERE at>=?", midnight).n,
    limit: Number(db.setting("daily_tokens", LIMITS.dailyAiTokens)),
    killed: db.setting("kill_switch", "0") === "1",
  };
}

const parseJson = (text) => JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));

export function createLlm({ db, client, model }) {
  // One call plus one retry. `schema` is a zod schema (S-20).
  return async function ask({ tokenId, system, user, schema, timeout, meter }) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const u = dailyUsage(db); // S-29: checked before every call
      if (u.killed) throw new LlmError("AI_OFF");
      if (u.aiTokens >= u.limit || u.calls >= LIMITS.dailyLlmCalls) throw new LlmError("DAILY_LIMIT");
      db.log("llm", tokenId);
      try {
        const res = await client.chat.completions.create(
          { model, stream: false, temperature: 0.4, messages: [{ role: "system", content: system }, { role: "user", content: user }] },
          { timeout },
        );
        const used = res.usage?.total_tokens ?? 0;
        if (used) db.log("llm_usage", tokenId, "", used);
        if (meter) meter.aiTokens = (meter.aiTokens ?? 0) + used;
        if (u.aiTokens < u.limit * 0.8 && u.aiTokens + used >= u.limit * 0.8) db.log("AI_LIMIT_NEAR", null, "Pemakaian token AI mencapai 80% batas harian");
        return schema.parse(parseJson(res.choices[0].message.content));
      } catch (e) {
        // S-28: error class and status only, never prompt or response text
        const [code, message] = /timeout/i.test(e.name) ? ["LLM_TIMEOUT", "AI melewati batas waktu"]
          : e.name === "SyntaxError" || e.name === "ZodError" ? ["LLM_BAD_JSON", "Jawaban AI tidak valid"]
          : ["LLM_ERROR", `Panggilan AI gagal (${e.name} ${e.status ?? ""})`];
        db.log(code, tokenId, `${message}, percobaan ${attempt} dari 2`);
      }
    }
    throw new LlmError("LLM_FAIL");
  };
}
