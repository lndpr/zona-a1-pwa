<<<<<<< HEAD
// indicator-access.js
// Verifikasi nomor akun pada laporan Client Accounts Exness Partnership API.
// API key/private key hanya dibaca dari Cloudflare Worker Secrets.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
  });
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64(value) {
  const body = String(value || "").replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = body + "=".repeat((4 - (body.length % 4)) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

async function importSigningKey(value) {
  const raw = String(value || "").trim();
  if (!raw) throw new Error("Private key belum dikonfigurasi");

  let pkcs8;
  if (raw.startsWith("-----BEGIN PRIVATE KEY-----")) {
    const body = raw
      .replace("-----BEGIN PRIVATE KEY-----", "")
      .replace("-----END PRIVATE KEY-----", "")
      .replace(/\s/g, "");
    pkcs8 = decodeBase64(body);
  } else if (/^[0-9a-fA-F]{128}$/.test(raw)) {
    // Exness-generated Ed25519 private_key = 64 bytes:
    // 32-byte seed followed by 32-byte public key. WebCrypto imports PKCS#8,
    // so wrap the seed using the RFC 8410 Ed25519 PKCS#8 DER prefix.
    const hex = raw.slice(0, 64);
    const seed = new Uint8Array(32);
    for (let i = 0; i < 32; i++) seed[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    const prefix = Uint8Array.from([0x30,0x2e,0x02,0x01,0x00,0x30,0x05,0x06,0x03,0x2b,0x65,0x70,0x04,0x22,0x04,0x20]);
    pkcs8 = new Uint8Array(prefix.length + seed.length);
    pkcs8.set(prefix, 0);
    pkcs8.set(seed, prefix.length);
  } else {
    throw new Error("Format private key tidak dikenali: gunakan 128 karakter hexadecimal Exness atau PKCS#8 PEM");
  }

  return crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
}

async function signedGet(env, pathAndQuery) {
  const apiKey = env.EXN_PARTNER_API_KEY;
  const privateKey = env.EXN_PARTNER_PRIVATE_KEY;
  const base = String(env.EXN_PARTNER_API_BASE_URL || "https://api.exness-api.com").replace(/\/+$/, "");
  if (!apiKey || !privateKey || !base) throw new Error("Partnership API secrets belum lengkap");

  const timestamp = Date.now();
  const signVersion = 1;
  const emptyHash = await crypto.subtle.digest("SHA-256", new Uint8Array());
  const payload = {
    api_key: apiKey,
    idempotency_key: "",
    timestamp,
    sign_version: signVersion,
    method: "GET",
    path: pathAndQuery,
    body_hash: b64url(new Uint8Array(emptyHash)),
  };
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const dataHeader = b64url(encoded);
  const key = await importSigningKey(privateKey);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, encoded));

  const response = await fetch(base + pathAndQuery, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "EXN-API-KEY": apiKey,
      "EXN-IDEMPOTENCY-KEY": "",
      "EXN-TIMESTAMP": String(timestamp),
      "EXN-SIGN-VERSION": String(signVersion),
      "EXN-DATA": dataHeader,
      "EXN-SIGN": b64url(signature),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error("Exness Partnership API menolak permintaan");
    err.status = response.status;
    err.api = data;
    throw err;
  }
  return data;
}

function normalizeAccount(v) {
  return String(v ?? "").replace(/\s+/g, "").replace(/[^\d]/g, "");
}

function dateWithinSevenDays(value, now = new Date()) {
  if (value === null || value === undefined || value === "") return false;

  // API dapat mengirim timestamp Unix (detik/milidetik) atau tanggal berbentuk string.
  let time;
  if (typeof value === "number" || (typeof value === "string" && /^\d{10,13}$/.test(value.trim()))) {
    const numeric = Number(value);
    time = numeric < 1e12 ? numeric * 1000 : numeric;
  } else {
    const text = String(value).trim();
    const normalized = /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : text;
    time = Date.parse(normalized);
  }

  if (!Number.isFinite(time)) return false;
  const age = now.getTime() - time;
  return age >= 0 && age <= 7 * 24 * 60 * 60 * 1000;
}

async function findAccount(env, account) {
  // Cukup pastikan akun tercatat di laporan Client Accounts (under IB).
  // Tidak memvalidasi partner_code karena IB dapat memiliki beberapa kode referral.
  // Maksimal 10.000 baris per verifikasi, per halaman 1.000 baris.
  for (let offset = 0; offset < 10000; offset += 1000) {
    const path = `/v1/partnership/reports/clients/accounts?limit=1000&offset=${offset}`;
    const result = await signedGet(env, path);
    const rows = Array.isArray(result?.data) ? result.data : [];

    const match = rows.find(row => normalizeAccount(row?.client_account) === account);
    if (match) return match;
    if (rows.length < 1000) break;
  }
  return null;
}

// ── Pencatatan analitik Akses Indikator (dibaca agent "Indikator" di dashboard MATARY) ──
// Nomor akun TIDAK disimpan utuh: hanya hash SHA-256 (untuk hitung unik) + 4 digit terakhir.
const EVENT_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Indicator-Token",
  "Cache-Control": "no-store",
};
const eventReply = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", ...EVENT_CORS },
});

let logTableReady = false;
async function ensureLogTable(env) {
  if (logTableReady) return;
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS indicator_access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      event TEXT NOT NULL,
      visitor_hash TEXT NOT NULL DEFAULT '',
      account_hash TEXT NOT NULL DEFAULT '',
      account_last4 TEXT NOT NULL DEFAULT ''
    )
  `).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_ial_ts ON indicator_access_log(ts)").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_ial_event ON indicator_access_log(event, ts)").run();
  logTableReady = true;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

const VISITOR_RE = /^[a-f0-9-]{30,40}$/i;
const PUBLIC_EVENTS = new Set(["view", "click_v1", "click_v2"]);

// Gagal mencatat tidak boleh mengganggu verifikasi member.
async function logIndicatorEvent(env, event, { visitorId = "", account = "" } = {}) {
  try {
    if (!env.DB) return;
    await ensureLogTable(env);
    const visitorHash = VISITOR_RE.test(String(visitorId)) ? await sha256Hex("v:" + visitorId) : "";
    const accountHash = account ? await sha256Hex("a1ia:" + account) : "";
    await env.DB.prepare(
      "INSERT INTO indicator_access_log (ts, event, visitor_hash, account_hash, account_last4) VALUES (?, ?, ?, ?, ?)"
    ).bind(Date.now(), event, visitorHash, accountHash, account ? account.slice(-4) : "").run();
  } catch (error) {
    console.error("INDICATOR LOG ERROR", String(error?.message || error));
  }
}

// POST /api/indicator-event  {visitorId, event: "view" | "click_v1" | "click_v2"}
export async function handleIndicatorEvent(request, env, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: EVENT_CORS });
  if (request.method !== "POST") return eventReply({ ok: false, code: "method_not_allowed" }, 405);
  let body;
  try { body = await request.json(); } catch { return eventReply({ ok: false, code: "invalid_json" }, 400); }
  const event = String(body?.event || "");
  if (!PUBLIC_EVENTS.has(event)) return eventReply({ ok: false, code: "invalid_event" }, 400);
  if (!VISITOR_RE.test(String(body?.visitorId || ""))) return eventReply({ ok: false, code: "invalid_visitor_id" }, 400);
  const job = logIndicatorEvent(env, event, { visitorId: body.visitorId });
  if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
  return eventReply({ ok: true });
}

// Hari berganti pukul 00:00 WIB (UTC+7), sama seperti kebiasaan dashboard.
const WIB_MS = 7 * 3600 * 1000;
const wibDayStart = (now) => Math.floor((now + WIB_MS) / 86400000) * 86400000 - WIB_MS;

// GET /api/indicator-stats  (header X-Indicator-Token) — dipanggil Worker Command Center, bukan browser publik.
export async function handleIndicatorStats(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: EVENT_CORS });
  if (request.method !== "GET") return eventReply({ ok: false, code: "method_not_allowed" }, 405);
  const expected = env.INDICATOR_STATS_TOKEN || "";
  const given = request.headers.get("X-Indicator-Token") || "";
  let diff = expected.length ^ given.length;
  for (let i = 0; i < Math.min(expected.length, given.length); i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  if (!expected || diff !== 0) return eventReply({ ok: false, code: "unauthorized" }, 401);

  try {
    await ensureLogTable(env);
    const now = Date.now();
    const today = wibDayStart(now);
    const weekStart = today - 6 * 86400000;

    const agg = await env.DB.prepare(`
      SELECT
        SUM(CASE WHEN event='view' THEN 1 ELSE 0 END) AS views,
        COUNT(DISTINCT CASE WHEN event='view' THEN visitor_hash END) AS views_unique,
        SUM(CASE WHEN event='view' AND ts>=?1 THEN 1 ELSE 0 END) AS views_today,
        COUNT(DISTINCT CASE WHEN event='view' AND ts>=?1 THEN visitor_hash END) AS views_today_unique,
        SUM(CASE WHEN event IN ('ok','not_linked','inactive','invalid','error') THEN 1 ELSE 0 END) AS attempts,
        SUM(CASE WHEN event IN ('ok','not_linked','inactive','invalid','error') AND ts>=?1 THEN 1 ELSE 0 END) AS attempts_today,
        COUNT(DISTINCT CASE WHEN event IN ('ok','not_linked','inactive') THEN account_hash END) AS accounts_tried,
        SUM(CASE WHEN event='ok' THEN 1 ELSE 0 END) AS ok,
        SUM(CASE WHEN event='ok' AND ts>=?1 THEN 1 ELSE 0 END) AS ok_today,
        COUNT(DISTINCT CASE WHEN event='ok' THEN account_hash END) AS ok_accounts,
        COUNT(DISTINCT CASE WHEN event='ok' AND ts>=?1 THEN account_hash END) AS ok_accounts_today,
        SUM(CASE WHEN event='not_linked' THEN 1 ELSE 0 END) AS not_linked,
        SUM(CASE WHEN event='not_linked' AND ts>=?1 THEN 1 ELSE 0 END) AS not_linked_today,
        SUM(CASE WHEN event='inactive' THEN 1 ELSE 0 END) AS inactive,
        SUM(CASE WHEN event='inactive' AND ts>=?1 THEN 1 ELSE 0 END) AS inactive_today,
        SUM(CASE WHEN event='invalid' THEN 1 ELSE 0 END) AS invalid,
        SUM(CASE WHEN event='invalid' AND ts>=?1 THEN 1 ELSE 0 END) AS invalid_today,
        SUM(CASE WHEN event='error' THEN 1 ELSE 0 END) AS error,
        SUM(CASE WHEN event='error' AND ts>=?1 THEN 1 ELSE 0 END) AS error_today,
        SUM(CASE WHEN event='click_v1' THEN 1 ELSE 0 END) AS click_v1,
        SUM(CASE WHEN event='click_v1' AND ts>=?1 THEN 1 ELSE 0 END) AS click_v1_today,
        SUM(CASE WHEN event='click_v2' THEN 1 ELSE 0 END) AS click_v2,
        SUM(CASE WHEN event='click_v2' AND ts>=?1 THEN 1 ELSE 0 END) AS click_v2_today,
        MIN(ts) AS since,
        MAX(ts) AS last_ts
      FROM indicator_access_log
    `).bind(today).first();

    const daily = await env.DB.prepare(`
      SELECT date((ts + ?1) / 1000, 'unixepoch') AS day,
             SUM(CASE WHEN event='view' THEN 1 ELSE 0 END) AS views,
             SUM(CASE WHEN event IN ('ok','not_linked','inactive','invalid','error') THEN 1 ELSE 0 END) AS attempts,
             SUM(CASE WHEN event='ok' THEN 1 ELSE 0 END) AS claims
      FROM indicator_access_log WHERE ts >= ?2
      GROUP BY day ORDER BY day ASC
    `).bind(WIB_MS, weekStart).all();

    const recent = await env.DB.prepare(`
      SELECT ts, event, account_last4 FROM indicator_access_log
      WHERE event != 'view' ORDER BY id DESC LIMIT 10
    `).all();

    // Pengunjung web (tabel milik site-analytics.js; belum tentu ada).
    let web = null;
    try {
      web = await env.DB.prepare(`
        SELECT COUNT(*) AS visits,
               COUNT(DISTINCT visitor_hash) AS unique_visitors,
               SUM(CASE WHEN ts >= ?1 THEN 1 ELSE 0 END) AS today_visits,
               COUNT(DISTINCT CASE WHEN ts >= ?1 THEN visitor_hash END) AS today_unique
        FROM site_visit_log
      `).bind(today).first();
    } catch { web = null; }

    const n = (v) => Number(v || 0);
    return eventReply({
      ok: true,
      generated_at: now,
      tracking_since: agg?.since ? n(agg.since) : null,
      last_event_ts: agg?.last_ts ? n(agg.last_ts) : null,
      web: web ? {
        visits: n(web.visits), unique: n(web.unique_visitors),
        today_visits: n(web.today_visits), today_unique: n(web.today_unique),
      } : null,
      views: { total: n(agg?.views), unique: n(agg?.views_unique), today: n(agg?.views_today), today_unique: n(agg?.views_today_unique) },
      attempts: { total: n(agg?.attempts), today: n(agg?.attempts_today), accounts: n(agg?.accounts_tried) },
      claims: { total: n(agg?.ok), today: n(agg?.ok_today), accounts: n(agg?.ok_accounts), accounts_today: n(agg?.ok_accounts_today) },
      failed: {
        not_linked: { total: n(agg?.not_linked), today: n(agg?.not_linked_today) },
        inactive: { total: n(agg?.inactive), today: n(agg?.inactive_today) },
        invalid: { total: n(agg?.invalid), today: n(agg?.invalid_today) },
        error: { total: n(agg?.error), today: n(agg?.error_today) },
      },
      clicks: {
        v1: { total: n(agg?.click_v1), today: n(agg?.click_v1_today) },
        v2: { total: n(agg?.click_v2), today: n(agg?.click_v2_today) },
      },
      daily: (daily.results || []).map(r => ({ day: r.day, views: n(r.views), attempts: n(r.attempts), claims: n(r.claims) })),
      recent: (recent.results || []).map(r => ({ ts: n(r.ts), event: r.event, last4: r.account_last4 || "" })),
    });
  } catch (error) {
    console.error("INDICATOR STATS ERROR", String(error?.message || error));
    return eventReply({ ok: false, code: "stats_unavailable" }, 500);
  }
}

export async function handleIndicatorAccess(request, env, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return reply({ ok: false, code: "method_not_allowed" }, 405);

  // Catat hasil percobaan tanpa menunda respons ke member.
  const track = (event, visitorId, account) => {
    const job = logIndicatorEvent(env, event, { visitorId, account });
    if (ctx && ctx.waitUntil) ctx.waitUntil(job);
    return job;
  };

  let visitorId = "";
  try {
    const body = await request.json();
    visitorId = String(body?.visitorId || "");
    const account = normalizeAccount(body?.account);
    if (!/^\d{6,15}$/.test(account)) {
      track("invalid", visitorId, "");
      return reply({ ok: false, code: "invalid_format" }, 400);
    }

    const matched = await findAccount(env, account);
    if (!matched) {
      track("not_linked", visitorId, account);
      return reply({ ok: false, code: "not_linked" }, 200);
    }

    // Field resmi dari Client Accounts report untuk aktivitas terakhir.
    const lastTrade = matched.client_account_last_trade ?? null;
    if (!dateWithinSevenDays(lastTrade)) {
      track("inactive", visitorId, account);
      return reply({ ok: false, code: "inactive" }, 200);
    }

    const commonUrl = env.INDICATOR_V1_URL || "https://www.tradingview.com/script/dEJ92Rwd-ZONA-MataryClub/";
    const v1 = env.INDICATOR_V1_URL || commonUrl;
    const v2 = env.INDICATOR_V2_URL || commonUrl;
    track("ok", visitorId, account);
    return reply({
      ok: true,
      links: [
        { name: "Indikator V1", url: v1 },
        { name: "Indikator V2", url: v2 },
      ],
    });
  } catch (error) {
    console.error("INDICATOR ACCESS ERROR", {
      message: String(error?.message || error),
      status: error?.status || null,
      api: error?.api || null,
    });
    track("error", visitorId, "");
    return reply({ ok: false, code: "verify_unavailable" }, 503);
  }
=======
// indicator-access.js — verifikasi nomor akun Exness untuk akses indikator ZONA A1 V1 & V2
//
// Alur: user input nomor akun -> Worker tanya Exness Partnership API ->
//   (1) akun ada di daftar akun klien partner ZONA A1  (Client accounts report)
//   (2) akun punya order tertutup dalam 7 hari terakhir (Client transactions report)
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
const CACHE_TTL = 300;          // daftar akun/aktivitas di-cache 5 menit (limit Exness 600 req / 60 dtk / partner)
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
  if (!key || !priv) throw new Error("Exness partner API key belum diset");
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
    const err = new Error(`Exness ${res.status}: ${(body && (body.error_message || body.message || body.code)) || text.slice(0, 120)}`);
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

// Set akun milik partner + set akun yang trading dalam 7 hari. Di-cache supaya tidak membebani limit Exness.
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

  const sets = { owned: [...owned], active: [...active], at: now.toISOString() };
  const res = new Response(JSON.stringify(sets), { headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${CACHE_TTL}` } });
  ctx.waitUntil(cache.put(ck, res.clone()));
  return sets;
}

/* ---------------- rate limit ---------------- */

async function ensureIndicatorLog(env) {
  if (!env.DB) return;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS indicator_access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT, account TEXT, result TEXT, ts INTEGER)"
  ).run();
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_indicator_access_log_ts ON indicator_access_log(ts)"
  ).run();
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_indicator_access_log_ip_ts ON indicator_access_log(ip, ts)"
  ).run();
}
async function rateLimited(env, ip) {
  if (!env.DB) return false;
  await ensureIndicatorLog(env);
  const since = Date.now() - RATE_WINDOW_MS;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM indicator_access_log WHERE ip = ? AND ts > ?").bind(ip, since).first();
  return (row && row.n) >= RATE_MAX;
}
async function logAttempt(env, ip, account, result) {
  if (!env.DB) return;
  try {
    await ensureIndicatorLog(env);
    // Tidak menyimpan nomor akun mentah; cukup penanda anonim untuk kebutuhan statistik.
    const safeAccount = account ? ("***" + String(account).slice(-2)) : "";
    await env.DB.prepare("INSERT INTO indicator_access_log (ip, account, result, ts) VALUES (?, ?, ?, ?)").bind(ip, safeAccount, result, Date.now()).run();
  } catch { /* log best-effort agar kegagalan pencatatan tidak memblokir verifikasi */ }
}

async function indicatorAccessStats(env) {
  if (!env.DB) return json({ ok: false, error: "database_unavailable" }, 503);
  await ensureIndicatorLog(env);
  const total = await env.DB.prepare(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN result='ok' THEN 1 ELSE 0 END) AS success, SUM(CASE WHEN result!='ok' THEN 1 ELSE 0 END) AS failed FROM indicator_access_log"
  ).first();
  const reasons = await env.DB.prepare(
    "SELECT result AS reason, COUNT(*) AS count FROM indicator_access_log GROUP BY result ORDER BY count DESC"
  ).all();
  const daily = await env.DB.prepare(
    "SELECT date(ts / 1000, 'unixepoch') AS day, COUNT(*) AS total, SUM(CASE WHEN result='ok' THEN 1 ELSE 0 END) AS success, SUM(CASE WHEN result!='ok' THEN 1 ELSE 0 END) AS failed FROM indicator_access_log WHERE ts >= ? GROUP BY date(ts / 1000, 'unixepoch') ORDER BY day ASC"
  ).bind(Date.now() - 6 * 86400000).all();
  const t = Number(total && total.total || 0);
  const ok = Number(total && total.success || 0);
  return json({
    ok: true,
    total: t,
    success: ok,
    failed: Number(total && total.failed || 0),
    success_rate: t ? Math.round(ok * 1000 / t) / 10 : 0,
    reasons: (reasons.results || []).map(x => ({ reason: x.reason, count: Number(x.count || 0) })),
    daily: (daily.results || []).map(x => ({ day: x.day, total: Number(x.total || 0), success: Number(x.success || 0), failed: Number(x.failed || 0) })),
    updated_at: new Date().toISOString()
  });
}

/* ---------------- handler ---------------- */

export async function handleIndicatorAccess(request, env, ctx) {
  const url = new URL(request.url);
  const isAccess = url.pathname === "/api/indicator-access";
  const isStats = url.pathname === "/api/indicator-access-stats";
  const isProbe = url.pathname === "/api/admin/partner-probe";
  if (!isAccess && !isStats && !isProbe) return null;

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (isStats) {
    if (request.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405);
    return indicatorAccessStats(env);
  }

  // Diagnostik admin: lihat NAMA field asli dari Exness (bukan datanya) supaya mapping bisa dicek.
  if (isProbe) {
    const k = request.headers.get("X-Admin-Key");
    if (!env.ADMIN_SECRET || k !== env.ADMIN_SECRET) return json({ ok: false, error: "unauthorized" }, 401);
    try {
      const to = new Date();
      const from = new Date(to.getTime() - ACTIVE_DAYS * 86400000);
      const acc = rowsOf(await signedGet(env, "/v1/partnership/reports/clients/accounts?limit=3&offset=0"));
      const ord = rowsOf(await signedGet(env, `/v1/partnership/reports/orders?limit=3&offset=0&date_from=${ymd(from)}&date_to=${ymd(to)}`));
      return json({
        ok: true,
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
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!/^\d{6,12}$/.test(account)) {
    await logAttempt(env, ip, "", "invalid_format");
    return json({ ok: false, code: "invalid_format", message: "Kode harus berupa angka (6–12 digit)." }, 400);
  }

  if (await rateLimited(env, ip)) {
    await logAttempt(env, ip, account, "rate_limited");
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
      message: `Kode terdaftar, tapi belum ada aktivitas trading dalam ${ACTIVE_DAYS} hari terakhir. Data Exness bisa tertunda; coba lagi setelah ada trade yang ditutup.`,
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
>>>>>>> 490812c (update index)
}
