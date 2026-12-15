// indicator-access.js — verifikasi kode akun untuk akses indikator ZONA A1 V1 & V2
//
// Alur: user input kode -> Worker tanya Partnership API broker ->
//   (1) akun ada di daftar akun klien partner ZONA A1      (Client accounts report)
//   (2) akun punya order tertutup dalam 7 hari terakhir    (Client transactions + laporan pending)
// Kalau lolos dua-duanya, Worker balikin link indikator. Link TIDAK ada di HTML, hanya di secret Worker.
//
// Secret / var (wrangler secret put ...):
//   EXN_PARTNER_API_KEY      API key dengan scope Partnership (Read-only cukup). Kalau kosong -> pakai EXN_API_KEY
//   EXN_PARTNER_PRIVATE_KEY  private key key di atas.                           Kalau kosong -> pakai EXN_PRIVATE_KEY
//   EXN_PARTNER_HOST         host API (default https://api.exness.com; ambil dari DNS widget Key Management)
//   INDICATOR_V1_URL         link akses indikator ZONA A1 V1 (TradingView invite-only)
//   INDICATOR_V2_URL         link akses indikator ZONA A1 V2
//   ADMIN_SECRET             (sudah ada) dipakai untuk /api/admin/partner-probe

const enc = new TextEncoder();
const EMPTY_BODY_HASH = "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU"; // SHA-256 body kosong, base64url
const PKCS8_PREFIX = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);

const ACTIVE_DAYS = 7;
const PAGE = 500;
const MAX_PAGES = 20;
const CACHE_TTL = 300;          // daftar akun/aktivitas di-cache 5 menit (limit 600 req / 60 dtk / partner)
const RATE_MAX = 10;            // maks percobaan per IP per jam
const RATE_WINDOW_MS = 3600 * 1000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Admin-Key",
};
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });

/* ---------------- signing (Ed25519, sama persis dengan tick-watcher) ---------------- */

const b64u = (bytes) => {
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const hexToBytes = (h) => {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
};
const creds = (env) => ({
  key: env.EXN_PARTNER_API_KEY || env.EXN_API_KEY,
  priv: env.EXN_PARTNER_PRIVATE_KEY || env.EXN_PRIVATE_KEY,
});
const host = (env) => String(env.EXN_PARTNER_HOST || "https://api.exness.com").replace(/\/+$/, "");

let keyPromise = null;
async function importKey(raw) {
  raw = String(raw || "").trim();
  let der;
  if (raw.includes("BEGIN")) {
    const b64 = raw.replace(/\\n/g, "\n").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    der = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } else if (/^[0-9a-fA-F]{128}$/.test(raw) || /^[0-9a-fA-F]{64}$/.test(raw)) {
    der = new Uint8Array(PKCS8_PREFIX.length + 32);
    der.set(PKCS8_PREFIX);
    der.set(hexToBytes(raw.slice(0, 64)), PKCS8_PREFIX.length);
  } else {
    throw new Error("EXN_PARTNER_PRIVATE_KEY format tidak dikenal");
  }
  try {
    return await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
  } catch {
    return crypto.subtle.importKey("pkcs8", der, { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }, false, ["sign"]);
  }
}

async function signedGet(env, pathWithQuery) {
  const { key, priv } = creds(env);
  if (!key || !priv) throw new Error("partner API key belum diset");
  if (!keyPromise) keyPromise = importKey(priv).catch((e) => { keyPromise = null; throw e; });
  const k = await keyPromise;
  const ts = Date.now();
  const bytes = enc.encode(JSON.stringify({
    api_key: key, idempotency_key: "", timestamp: ts, sign_version: 1,
    method: "GET", path: pathWithQuery, body_hash: EMPTY_BODY_HASH,
  }));
  const sig = await crypto.subtle.sign(k.algorithm.name, k, bytes);
  const res = await fetch(host(env) + pathWithQuery, {
    method: "GET",
    headers: {
      "EXN-API-KEY": key,
      "EXN-IDEMPOTENCY-KEY": "",
      "EXN-TIMESTAMP": String(ts),
      "EXN-SIGN-VERSION": "1",
      "EXN-DATA": b64u(bytes),
      "EXN-SIGN": b64u(new Uint8Array(sig)),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* biarkan null */ }
  if (!res.ok) {
    const err = new Error(`partner API ${res.status}: ${(body && (body.error_message || body.message || body.code)) || text.slice(0, 120)}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

/* ---------------- baca laporan (paginasi) ---------------- */

const rowsOf = (b) => (Array.isArray(b) ? b : Array.isArray(b && b.data) ? b.data : []);
const acctOf = (r) => String(r.client_account ?? r.account ?? r.account_id ?? r.trading_account ?? r.login ?? "").replace(/\D/g, "");

async function readAll(env, path, params) {
  const out = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ ...params, limit: String(PAGE), offset: String(page * PAGE) });
    const rows = rowsOf(await signedGet(env, `${path}?${q.toString()}`));
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

const ymd = (d) => d.toISOString().slice(0, 10);

// Set akun milik partner + set akun yang trading dalam 7 hari. Di-cache supaya tidak membebani limit API.
async function loadAccountSets(env, ctx) {
  const cache = caches.default;
  const ck = new Request("https://cache.zona-a1.internal/partner-account-sets");
  const hit = await cache.match(ck);
  if (hit) return hit.json();

  const now = new Date();
  const from = new Date(now.getTime() - ACTIVE_DAYS * 86400000);
  const cutoff = from.getTime();

  const accounts = await readAll(env, "/v1/partnership/reports/clients/accounts", {});
  const orders = await readAll(env, "/v1/partnership/reports/orders", { date_from: ymd(from), date_to: ymd(now) });

  // Trade yang baru ditutup belum masuk /reports/orders sampai reward harian dihitung.
  // Laporan pending memuat aktivitas itu. Gagal baca = diabaikan (tidak menggagalkan verifikasi).
  let pending = [];
  try { pending = await readAll(env, "/v1/partnership/reports/orders/pending", {}); } catch { pending = []; }

  const owned = new Set();
  const active = new Set();
  for (const r of accounts) {
    const a = acctOf(r);
    if (!a) continue;
    owned.add(a);
    // cadangan: kalau laporan akun memuat tanggal trade terakhir, pakai juga
    const last = r.trade_ln ?? r.last_trade_date ?? r.last_trade ?? r.last_trade_at ?? null;
    if (last && Date.parse(last) >= cutoff) active.add(a);
  }
  for (const r of orders) {
    const a = acctOf(r);
    if (a) active.add(a);
  }
  for (const r of pending) {
    const a = acctOf(r);
    if (a) active.add(a);
  }

  const sets = { owned: [...owned], active: [...active], at: now.toISOString() };
  const res = new Response(JSON.stringify(sets), { headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${CACHE_TTL}` } });
  ctx.waitUntil(cache.put(ck, res.clone()));
  return sets;
}

/* ---------------- rate limit ---------------- */

async function rateLimited(env, ip) {
  if (!env.DB) return false;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS indicator_access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT, account TEXT, result TEXT, ts INTEGER)"
  ).run();
  const since = Date.now() - RATE_WINDOW_MS;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM indicator_access_log WHERE ip = ? AND ts > ?").bind(ip, since).first();
  return (row && row.n) >= RATE_MAX;
}
async function logAttempt(env, ip, account, result) {
  if (!env.DB) return;
  try {
    await env.DB.prepare("INSERT INTO indicator_access_log (ip, account, result, ts) VALUES (?, ?, ?, ?)").bind(ip, account, result, Date.now()).run();
  } catch { /* log best-effort */ }
}

/* ---------------- handler ---------------- */

export async function handleIndicatorAccess(request, env, ctx) {
  const url = new URL(request.url);
  const isAccess = url.pathname === "/api/indicator-access";
  const isProbe = url.pathname === "/api/admin/partner-probe";
  if (!isAccess && !isProbe) return null;

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  // Diagnostik admin: lihat NAMA field asli dari API (bukan datanya) supaya mapping bisa dicek.
  if (isProbe) {
    const k = request.headers.get("X-Admin-Key");
    if (!env.ADMIN_SECRET || k !== env.ADMIN_SECRET) return json({ ok: false, error: "unauthorized" }, 401);
    try {
      const to = new Date();
      const from = new Date(to.getTime() - ACTIVE_DAYS * 86400000);
      const acc = rowsOf(await signedGet(env, "/v1/partnership/reports/clients/accounts?limit=3&offset=0"));
      const ord = rowsOf(await signedGet(env, `/v1/partnership/reports/orders?limit=3&offset=0&date_from=${ymd(from)}&date_to=${ymd(to)}`));
      let pen = [], penErr = null;
      try { pen = rowsOf(await signedGet(env, "/v1/partnership/reports/orders/pending?limit=3&offset=0")); } catch (e) { penErr = String(e.message || e); }
      return json({
        ok: true,
        pending_fields: pen[0] ? Object.keys(pen[0]) : [],
        pending_sample_account: pen[0] ? acctOf(pen[0]) : null,
        pending_error: penErr,
        accounts_fields: acc[0] ? Object.keys(acc[0]) : [],
        accounts_sample_account: acc[0] ? acctOf(acc[0]) : null,
        orders_fields: ord[0] ? Object.keys(ord[0]) : [],
        orders_sample_account: ord[0] ? acctOf(ord[0]) : null,
        note: "sample_account kosong = nama field akun belum dikenali parser; kirim daftar fields ke dev.",
      });
    } catch (e) {
      return json({ ok: false, error: String(e.message || e) }, 502);
    }
  }

  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  let body = {};
  try { body = await request.json(); } catch { /* body kosong */ }
  const account = String(body.account || "").replace(/\s+/g, "");
  if (!/^\d{6,12}$/.test(account)) {
    return json({ ok: false, code: "invalid_format", message: "Kode harus berupa angka (6–12 digit)." }, 400);
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (await rateLimited(env, ip)) {
    return json({ ok: false, code: "rate_limited", message: "Terlalu banyak percobaan. Coba lagi sekitar 1 jam lagi." }, 429);
  }

  let sets;
  try {
    sets = await loadAccountSets(env, ctx);
  } catch (e) {
    await logAttempt(env, ip, account, "api_error");
    return json({ ok: false, code: "verify_unavailable", message: "Verifikasi sedang tidak tersedia. Coba lagi beberapa menit lagi." }, 503);
  }

  if (!sets.owned.includes(account)) {
    await logAttempt(env, ip, account, "not_linked");
    return json({
      ok: false,
      code: "not_linked",
      message: "Kode ini belum terdaftar lewat tautan partner ZONA A1, jadi belum bisa diverifikasi.",
    }, 200);
  }
  if (!sets.active.includes(account)) {
    await logAttempt(env, ip, account, "inactive");
    return json({
      ok: false,
      code: "inactive",
      message: `Kode terdaftar, tapi belum ada aktivitas trading dalam ${ACTIVE_DAYS} hari terakhir. Data bisa tertunda; coba lagi setelah ada trade yang ditutup.`,
    }, 200);
  }

  await logAttempt(env, ip, account, "ok");
  return json({
    ok: true,
    checked_at: sets.at,
    links: [
      { id: "v1", name: "ZONA A1 V1", url: env.INDICATOR_V1_URL || null },
      { id: "v2", name: "ZONA A1 V2", url: env.INDICATOR_V2_URL || null },
    ],
  });
}
