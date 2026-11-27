// candles-endpoint.js — candle dari EA ke Worker (D1) untuk "Chart AI" di website
//
//   POST /api/candles   header X-API-Key (= ZONES_API_KEY, fallback API_KEY), body:
//        { "symbol":"XAUUSD", "tf":"M15", "bars":[{"t":1765432800,"o":..,"h":..,"l":..,"c":..}, ...] }
//        t = detik UTC waktu buka bar. Maks 500 bar per request. Bar yang sama (t sama) ditimpa.
//   GET  /api/candles?symbol=XAUUSD&tf=M15&limit=300   publik
//   GET  /api/candles?symbol=XAUUSD&tfs=1              daftar TF yang punya data

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
};
const json = (o, status = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...CORS, ...extra } });

const TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800, MN1: 2592000 };
const KEEP_BARS = 1500;
const MAX_BARS_PER_POST = 500;

let _tableOk = false;
async function ensureTable(env) {
  if (_tableOk) return;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS candles (symbol TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL, " +
      "o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, PRIMARY KEY (symbol, tf, t))"
  ).run();
  _tableOk = true;
}

const validSymbol = (s) => /^[A-Z0-9._-]{3,12}$/.test(s);

export async function handleCandles(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/candles") return null;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!env.DB) return json({ ok: false, error: "D1 binding not found" }, 500);

  if (request.method === "GET") {
    const symbol = String(url.searchParams.get("symbol") || "XAUUSD").toUpperCase();
    if (!validSymbol(symbol)) return json({ ok: false, error: "invalid symbol" }, 400);
    await ensureTable(env);

    if (url.searchParams.get("tfs")) {
      const res = await env.DB.prepare("SELECT tf, MAX(t) AS last_t FROM candles WHERE symbol = ?1 GROUP BY tf").bind(symbol).all();
      const order = Object.keys(TF_SEC);
      const tfs = (res.results || []).sort((a, b) => order.indexOf(a.tf) - order.indexOf(b.tf));
      return json({ ok: true, symbol, tfs }, 200, { "Cache-Control": "public, max-age=10" });
    }

    const tf = String(url.searchParams.get("tf") || "M15").toUpperCase();
    if (!TF_SEC[tf]) return json({ ok: false, error: "invalid tf" }, 400);
    const limit = Math.min(1000, Math.max(10, parseInt(url.searchParams.get("limit") || "300", 10) || 300));
    const res = await env.DB.prepare(
      "SELECT t, o, h, l, c FROM candles WHERE symbol = ?1 AND tf = ?2 ORDER BY t DESC LIMIT ?3"
    ).bind(symbol, tf, limit).all();
    const bars = (res.results || []).reverse().map((r) => ({ time: r.t, open: r.o, high: r.h, low: r.l, close: r.c }));
    return json({ ok: true, symbol, tf, bars, server_time: Math.floor(Date.now() / 1000) }, 200, { "Cache-Control": "public, max-age=2" });
  }

  if (request.method === "POST") {
    const key = request.headers.get("X-API-Key");
    const expected = env.ZONES_API_KEY || env.API_KEY;
    if (!expected || key !== expected) return json({ ok: false, error: "unauthorized" }, 401);
    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: "invalid json" }, 400); }

    const symbol = String((body && body.symbol) || "").toUpperCase();
    const tf = String((body && body.tf) || "").toUpperCase();
    if (!validSymbol(symbol)) return json({ ok: false, error: "invalid symbol" }, 400);
    if (!TF_SEC[tf]) return json({ ok: false, error: "invalid tf" }, 400);
    const raw = Array.isArray(body.bars) ? body.bars.slice(0, MAX_BARS_PER_POST) : [];
    const bars = [];
    for (const b of raw) {
      const t = Math.floor(Number(b && b.t));
      const o = Number(b && b.o), h = Number(b && b.h), l = Number(b && b.l), c = Number(b && b.c);
      if (![t, o, h, l, c].every(Number.isFinite) || t <= 0 || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      bars.push({ t, o, h: Math.max(h, o, c), l: Math.min(l, o, c), c });
    }
    if (!bars.length) return json({ ok: false, error: "no valid bars" }, 400);

    await ensureTable(env);
    const sql =
      "INSERT INTO candles (symbol, tf, t, o, h, l, c) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) " +
      "ON CONFLICT(symbol, tf, t) DO UPDATE SET o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c";
    const stmts = bars.map((b) => env.DB.prepare(sql).bind(symbol, tf, b.t, b.o, b.h, b.l, b.c));
    if (typeof env.DB.batch === "function") await env.DB.batch(stmts);
    else for (const s of stmts) await s.run();

    // rapikan data lama hanya saat kirim banyak bar (backfill / bar baru), bukan tiap update live
    if (bars.length > 1) {
      const maxT = Math.max(...bars.map((b) => b.t));
      await env.DB.prepare("DELETE FROM candles WHERE symbol = ?1 AND tf = ?2 AND t < ?3")
        .bind(symbol, tf, maxT - KEEP_BARS * TF_SEC[tf]).run();
    }
    return json({ ok: true, symbol, tf, saved: bars.length });
  }

  return json({ ok: false, error: "method not allowed" }, 405);
}
