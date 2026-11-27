// ai-analysis.js — analisa AI terbaru per symbol untuk kartu "ZONA A1 • ANALISA AI" di website
//
//   GET  /api/ai-analysis?symbol=XAUUSD   publik, balikin analisa terbaru
//   POST /api/ai-analysis                 header X-Admin-Key = ADMIN_SECRET, body JSON (di bawah)
//
// Body POST (semua angka = harga):
// {
//   "symbol": "XAUUSD",
//   "bias": "bullish" | "bearish" | "netral",
//   "summary": "ringkasan analisa (maks 900 karakter)",
//   "price": 3345.5,                       // harga saat analisa dibuat (opsional)
//   "support": [3320, 3300],               // maks 4
//   "resistance": [3360, 3385],            // maks 4
//   "scenarios": [{"label":"Skenario naik","text":"..."}],   // maks 4
//   "idea": {"side":"BUY","entry":3330,"sl":3318,"tp":[3345,3360,3385]},   // opsional, digambar di Chart AI
//   "model": "nama model/agent",           // opsional
//   "generated_at": 1765432100000          // ms epoch, opsional (default: sekarang)
// }

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Admin-Key",
};
const json = (o, status = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...CORS, ...extra } });

const BIAS = { bullish: "bullish", buy: "bullish", naik: "bullish", bearish: "bearish", sell: "bearish", turun: "bearish", netral: "netral", neutral: "netral", wait: "netral" };

const cut = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const nums = (arr, max) =>
  (Array.isArray(arr) ? arr : [])
    .map(Number)
    .filter((x) => Number.isFinite(x) && x > 0)
    .slice(0, max);

export function sanitizeAnalysis(body) {
  const symbol = String(body.symbol || "XAUUSD").toUpperCase();
  if (!/^[A-Z0-9._-]{3,12}$/.test(symbol)) return { error: "invalid symbol" };
  const bias = BIAS[String(body.bias || "netral").toLowerCase()];
  if (!bias) return { error: "invalid bias" };
  const summary = cut(body.summary, 900);
  if (!summary) return { error: "summary kosong" };

  const scenarios = (Array.isArray(body.scenarios) ? body.scenarios : [])
    .map((s) => (typeof s === "string" ? { label: "", text: cut(s, 280) } : { label: cut(s && s.label, 30), text: cut(s && s.text, 280) }))
    .filter((s) => s.text)
    .slice(0, 4);

  // ide trade opsional: {side:"BUY"|"SELL", entry, sl, tp:[maks 3]}
  let idea = null;
  const bi = body.idea;
  if (bi && typeof bi === "object") {
    const side = String(bi.side || "").toUpperCase();
    const entry = Number(bi.entry), sl = Number(bi.sl);
    if ((side === "BUY" || side === "SELL") && Number.isFinite(entry) && entry > 0 && Number.isFinite(sl) && sl > 0) {
      idea = { side, entry, sl, tp: nums(bi.tp, 3) };
    }
  }

  const price = Number(body.price);
  const gen = Number(body.generated_at);
  return {
    symbol,
    analysis: {
      bias,
      summary,
      price: Number.isFinite(price) && price > 0 ? price : null,
      support: nums(body.support, 4),
      resistance: nums(body.resistance, 4),
      scenarios,
      idea,
      model: cut(body.model, 40),
      generated_at: Number.isFinite(gen) && gen > 0 && gen <= Date.now() + 60000 ? gen : Date.now(),
    },
  };
}

async function ensureTable(env) {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS ai_analysis (symbol TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL)"
  ).run();
}

export async function handleAiAnalysis(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/ai-analysis") return null;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!env.DB) return json({ ok: false, error: "D1 binding not found" }, 500);

  if (request.method === "GET") {
    const symbol = String(url.searchParams.get("symbol") || "XAUUSD").toUpperCase();
    if (!/^[A-Z0-9._-]{3,12}$/.test(symbol)) return json({ ok: false, error: "invalid symbol" }, 400);
    await ensureTable(env);
    const row = await env.DB.prepare("SELECT payload, updated_at FROM ai_analysis WHERE symbol = ?1").bind(symbol).first();
    if (!row) return json({ ok: true, symbol, analysis: null, updated_at: null }, 200, { "Cache-Control": "public, max-age=30" });
    let analysis = null;
    try { analysis = JSON.parse(row.payload); } catch { /* payload rusak -> dianggap kosong */ }
    return json({ ok: true, symbol, analysis, updated_at: row.updated_at }, 200, { "Cache-Control": "public, max-age=30" });
  }

  if (request.method === "POST") {
    const key = request.headers.get("X-Admin-Key");
    if (!env.ADMIN_SECRET || key !== env.ADMIN_SECRET) return json({ ok: false, error: "unauthorized" }, 401);
    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: "invalid json" }, 400); }
    const clean = sanitizeAnalysis(body || {});
    if (clean.error) return json({ ok: false, error: clean.error }, 400);
    await ensureTable(env);
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO ai_analysis (symbol, payload, updated_at) VALUES (?1, ?2, ?3) " +
        "ON CONFLICT(symbol) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at"
    ).bind(clean.symbol, JSON.stringify(clean.analysis), now).run();
    return json({ ok: true, symbol: clean.symbol, updated_at: now });
  }

  return json({ ok: false, error: "method not allowed" }, 405);
}
