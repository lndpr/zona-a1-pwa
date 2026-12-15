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
}
