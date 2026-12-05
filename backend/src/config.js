export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3000),
    dataDir: env.DATA_DIR || "./data",
    production: env.NODE_ENV === "production",
    trustProxy: Number(env.TRUST_PROXY || 0),
    llm: { baseURL: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL },
  };
}

export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

export const LIMITS = {
  sessionsPerToken: 3, tokenDays: 7, credentialMs: DAY, ticketMs: 10 * MINUTE,
  fileBytes: 10 * 1024 * 1024, pages: 100, textChars: 600_000, minTextChars: 1000,
  questions: 5, answerChars: 400, retries: 2, answerSeconds: 120, graceSeconds: 15,
  passAverage: 70, correct: 75, partial: 40,
  genFailsPerDay: 5, retentionMs: DAY, dailyLlmCalls: 300,
};
