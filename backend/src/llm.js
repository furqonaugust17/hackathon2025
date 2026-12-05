import OpenAI from "openai";
import { LIMITS } from "./config.js";

export class LlmError extends Error {
  constructor(code) { super(code); this.code = code; }
}

export function openaiClient({ baseURL, apiKey }) {
  // missing config surfaces as LLM_FAIL on first use instead of blocking the dashboard
  return new OpenAI({ baseURL, apiKey: apiKey || "unset", maxRetries: 0 });
}

export function dailyUsage(db) {
  const midnight = new Date().setUTCHours(0, 0, 0, 0);
  return {
    calls: db.get("SELECT COUNT(*) n FROM events WHERE type='llm' AND at>=?", midnight).n,
    aiTokens: db.get("SELECT COALESCE(SUM(ai_tokens),0) n FROM events WHERE at>=?", midnight).n,
    limit: Number(db.setting("daily_limit", LIMITS.dailyLlmCalls)),
    killed: db.setting("kill_switch", "0") === "1",
  };
}

const parseJson = (text) => JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));

export function createLlm({ db, client, model }) {
  // One call plus one retry. `schema` is a zod schema (S-20).
  return async function ask({ tokenId, system, user, schema, timeout }) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const u = dailyUsage(db); // S-29: checked before every call
      if (u.killed) throw new LlmError("AI_OFF");
      if (u.calls >= u.limit) throw new LlmError("DAILY_LIMIT");
      if (u.calls + 1 === Math.ceil(u.limit * 0.8)) db.log("warning", null, "pemakaian AI mencapai 80% batas harian");
      db.log("llm", tokenId);
      try {
        const res = await client.chat.completions.create(
          { model, stream: false, temperature: 0.4, messages: [{ role: "system", content: system }, { role: "user", content: user }] },
          { timeout },
        );
        if (res.usage?.total_tokens) db.log("llm_usage", tokenId, "", res.usage.total_tokens);
        return schema.parse(parseJson(res.choices[0].message.content));
      } catch (e) {
        // S-28: error class and status only, never prompt or response text
        db.log("error", tokenId, `llm ${e.name} ${e.status ?? ""}`);
      }
    }
    throw new LlmError("LLM_FAIL");
  };
}
