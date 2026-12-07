export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3000),
    databaseUrl: env.DATABASE_URL,
    databaseSsl: env.DATABASE_SSL === "off" ? false : "require", // "off" hanya untuk Postgres lokal
    cronSecret: env.CRON_SECRET,
    r2: { accountId: env.R2_ACCOUNT_ID, accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, bucket: env.R2_BUCKET },
    production: env.NODE_ENV === "production",
    trustProxy: Number(env.TRUST_PROXY || 0),
    llm: { baseURL: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL },
    // latest.json di bucket pembaruan (HTTPS); kosong = tanpa batas versi minimum
    update: { manifestUrl: env.UPDATE_MANIFEST_URL },
  };
}

export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

// days and times are shown and reset in WIB (UTC+7)
export const TZ_MS = 7 * HOUR;
export const dayStart = (now = Date.now()) => Math.floor((now + TZ_MS) / DAY) * DAY - TZ_MS;

export const LIMITS = {
  sessionsPerToken: 3, tokenDays: 7, credentialMs: DAY, ticketMs: 10 * MINUTE,
  fileBytes: 10 * 1024 * 1024, pages: 100, textChars: 600_000, minTextChars: 1000,
  questions: 5, answerChars: 400, retries: 2, answerSeconds: 120, graceSeconds: 15,
  passAverage: 70, correct: 75, partial: 40,
  genFailsPerDay: 5, retentionMs: DAY, maxPlayers: 8,
  // the dashboard limit is in AI tokens; the call cap still holds when a provider reports no usage
  dailyAiTokens: 200_000, dailyLlmCalls: 300, reserveTokens: 6000,
  uploadUrlMs: 5 * MINUTE, genStaleMs: 3 * MINUTE, genTries: 3, gradingClaimMs: 60_000, purgeEveryMs: 15 * MINUTE,
};
