import postgres from "postgres";

// Waktu di database adalah timestamptz. Kode aplikasi memakai milidetik: hasil query otomatis menjadi angka,
// dan nilai yang dikirim ke query harus dibungkus ts().
export const ts = (ms) => new Date(ms);

const types = {
  bigint: { to: 20, from: [20], parse: Number, serialize: String },
  timestamptz: { to: 1184, from: [1184], parse: (x) => new Date(x).getTime(), serialize: (x) => new Date(x).toISOString() },
};

// '?' -> '$1', '$2', ...; SQL yang sudah memakai $n dibiarkan
const numbered = (text) => { let n = 0; return text.replace(/\?/g, () => `$${++n}`); };

const methods = (q) => {
  const run = (text, args) => q.unsafe(numbered(text), args);
  const api = {
    get: async (text, ...args) => (await run(text, args))[0],
    all: async (text, ...args) => [...(await run(text, args))],
    run: async (text, ...args) => ({ changes: (await run(text, args)).count }),
    // aiTokens ikut total harian; cost dan step hanya menjelaskan satu baris aktivitas
    log: (type, tokenId = null, detail = "", aiTokens = 0, { cost = 0, step = "" } = {}) =>
      run("INSERT INTO events(type,token_id,detail,ai_tokens,cost,step) VALUES(?,?,?,?,?,?)", [type, tokenId, String(detail).slice(0, 200), aiTokens, cost, step]),
    setting: async (key, fallback) => (await api.get("SELECT value FROM settings WHERE key=?", key))?.value ?? fallback,
    setSetting: (key, value) => api.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, String(value)),
  };
  return api;
};

// S-45/46: koneksi langsung lewat pooler transaksi: satu koneksi, tanpa prepared statement, SSL wajib
// (ssl:false hanya untuk Postgres lokal saat uji).
export function openDb(url, { max = 1, ssl = "require", schema } = {}) {
  const sql = postgres(url, {
    max, prepare: false, ssl, types, idle_timeout: 20, connect_timeout: 10,
    connection: schema ? { search_path: schema } : undefined, onnotice: () => {},
  });
  return {
    ...methods(sql),
    // fn menerima objek dengan get/all/run/log yang berjalan di dalam transaksi. Jangan memakai db di dalam fn:
    // dengan satu koneksi itu menunggu selamanya.
    tx: (fn) => sql.begin((t) => fn(methods(t))),
    close: () => sql.end({ timeout: 5 }),
    sql,
  };
}
