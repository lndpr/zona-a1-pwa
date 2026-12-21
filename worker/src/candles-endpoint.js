// candles-endpoint.js
// Riwayat candle untuk MATARY AI Analyst (Cloudflare Workers + D1).
//
// Pasang di Worker:
//   1) import { handleCandles } from './candles-endpoint.js';
//   2) di fetch router, sebelum 404:
//        if (url.pathname === '/api/candles') return handleCandles(request, env);
//
// Simbol (v27): whitelist HANYA XAUUSD + BTCUSD. Suffix broker
// dinormalisasi (BTCUSDm/BTCUSDc/BTCUSD.pro -> BTCUSD, XAUUSDm ->
// XAUUSD) di GET dan POST; simbol lain = 400. Data D1 terpisah per
// simbol (PK symbol+tf+t).
// Kontrak:
//   GET  /api/candles?symbol=XAUUSD&tf=M30&limit=240   (publik, tanpa key)
//        -> { ok, symbol, tf, count, updated_at, age_sec, stale,
//             candles: [{t(epoch ms), o, h, l, c}] urut naik }
//        Data kosong tetap HTTP 200 dengan count 0 + candles [] agar
//        frontend AI Analyst fallback ke data demo berlabel (bukan error).
//        tf=H4/D1 di-resample server-side dari candle H1 tersimpan
//        (H4 bucket 4 jam UTC, D1 tengah malam UTC): bar close +
//        bar berjalan bucket saat ini berlabel running:true (v35,
//        harga chart update; analisa/plan/paper hanya bar close).
//        EA tidak mengirim H4/D1 (POST tetap M1..H1).
//        Riwayat ideal: 240 bar H4 = 960 candle H1, 240 bar D1 =
//        5.760 candle H1; bila H1 tersimpan kurang, count apa adanya
//        + flag limited (frontend menyebut data terbatas).
//   POST /api/candles                                  (EA MT5, wajib key)
//        header: X-API-Key: <secret>
//        body:   { symbol, tf, candles: [{t, o, h, l, c}, ...] }
//        -> { ok, stored, symbol, tf, latest_t }
//        v21 hemat: atau satu kiriman semua TF sekaligus
//        body:   { symbol, batches: [{ tf, candles: [...] }, ...] }
//        -> { ok, stored, symbol, results: [{ tf, stored, latest_t }] }
//        Format lama tetap diterima (EA lama tidak rusak).
//
// Secret yang diterima (urutan prioritas):
//   env.CANDLES_API_KEY || env.ZONES_API_KEY || env.API_SECRET || env.API_KEY
// Kalau tidak ada satu pun yang terkonfigurasi, POST ditolak 500 (tidak pernah
// terbuka tanpa key). Samakan nilai key dengan input InpApiKey di EA feeder.
//
// Hemat rows WRITTEN (v30, 20 Des 2026): limit gratis D1 100rb
// rows written/hari kena sesudah BTCUSD ditambah (19 Des 109,92rb;
// rows read aman 1,02jt/5jt). Akar: EA rutin POST 3 bar x 5 TF tiap
// 30 dtk/simbol dan SEMUA di-upsert walau bar close tidak berubah
// (15 tulis/30 dtk/simbol = 43.200/hari/simbol, dua simbol 86.400,
// termasuk akhir pekan market tutup). Sekarang POST membandingkan
// dengan baris tersimpan: bar tidak berubah dilewati, bar close yang
// berubah selalu ditulis (final tidak hilang), bar berjalan berubah
// ditulis maks 1x/50 dtk (M1) atau 1x/110 dtk (TF lain)
// per TF (analisa hanya candle close, jadi keputusan tidak berubah;
// candle berjalan di chart bisa telat ~1-2 menit). EA lama tidak perlu diubah.
//
// Binding D1: env.DB (sama seperti zones-endpoint.js).
// Tabel dibuat otomatis saat pertama kali dipanggil; migrasi eksplisit juga
// tersedia di worker/migration-candles.sql.

const DB_BINDING = 'DB';

// Modul AI Analyst memakai M1/M5/M15/M30/H1/H4/D1. Stale = 2x TF
// (M1 basi > 2 menit). H4/D1 hanya GET (resample dari H1).
export const TF_MS = {
  M1: 1 * 60 * 1000,
  M5: 5 * 60 * 1000,
  M15: 15 * 60 * 1000,
  M30: 30 * 60 * 1000,
  H1: 60 * 60 * 1000,
  H4: 240 * 60 * 1000,
  D1: 1440 * 60 * 1000,
};
// TF yang boleh ditulis EA lewat POST.
const POST_TFS = ['M1', 'M5', 'M15', 'M30', 'H1'];

const MAX_BATCH = 500;
// v30: bar berjalan (belum close) yang berubah ditulis maks sekali
// per interval ini per TF. M1 50 dtk (kiriman EA 30 dtk menulis lagi
// di +60, sejalan refresh web 60 dtk); TF lebih besar 110 dtk (tulis
// di +120) — candle berjalan TF besar di chart bisa telat ~2 menit,
// analisa/plan/paper hanya candle close jadi tidak terpengaruh.
export const RUNNING_CANDLE_WRITE_MS = {
  M1: 50 * 1000, M5: 110 * 1000, M15: 110 * 1000,
  M30: 110 * 1000, H1: 110 * 1000,
};
const MAX_BODY_BYTES = 256 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
// Retensi: TF kecil 14 hari (M1 maks ~20 ribu baris/simbol). H1 jauh
// lebih lama karena jadi bahan resample H4/D1/W1: 240 D1 butuh 5.760
// candle H1 dan konteks W1 butuh 500 D1 = 12.000 candle H1 (~520 hari
// trading), jadi H1 disimpan 600 hari (~14 ribu baris, tetap ringan).
const RETENTION_MS = {
  M1: 14 * DAY_MS, M5: 14 * DAY_MS, M15: 14 * DAY_MS,
  M30: 14 * DAY_MS, H1: 600 * DAY_MS,
};
// Candle lebih tua dari ini ditolak. H1 longgar agar EA bisa backfill
// riwayat panjang sekali jalan; TF lain tetap 30 hari.
const MAX_AGE_MS = {
  M1: 30 * DAY_MS, M5: 30 * DAY_MS, M15: 30 * DAY_MS,
  M30: 30 * DAY_MS, H1: 600 * DAY_MS,
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS, ...extraHeaders },
  });
}

// Normalisasi simbol broker -> simbol dasar:
//   XAUUSDm / XAUUSDc (suffix akun Exness) -> XAUUSD
//   XAUUSD.pro / XAUUSD.raw                -> XAUUSD
// Aturan yang sama dipakai GET dan POST agar EA dan web selalu bertemu
// di baris yang sama, apa pun suffix simbol di chart MT5.
export function normalizeSymbol(raw) {
  let s = String(raw || '').trim().toUpperCase();
  if (s.includes('.')) s = s.split('.')[0];
  const m = s.match(/^([A-Z0-9]{6})[MC]$/);
  if (m) s = m[1];
  return s;
}

export const SUPPORTED_SYMBOLS = ['XAUUSD', 'BTCUSD'];
export const isSupportedSymbol = (s) => SUPPORTED_SYMBOLS.includes(s);
const validSymbol = isSupportedSymbol;
const SYMBOL_ERROR =
  'symbol tidak didukung (hanya XAUUSD/BTCUSD; suffix m/c/.pro dinormalisasi)';

// Perbandingan key constant-time (tidak bocor lewat timing).
function safeEqual(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i++) {
    diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  }
  return diff === 0 && x.length > 0;
}

const readyByDb = new WeakMap();
function ensureTable(db) {
  // v22: migrasi/PRAGMA hanya sekali per isolate, bukan tiap request
  // (sebelumnya tiap GET/POST candle membaca skema dari D1).
  let ready = readyByDb.get(db);
  if (!ready) {
    ready = migrateTable(db).catch((e) => {
      readyByDb.delete(db);
      throw e;
    });
    readyByDb.set(db, ready);
  }
  return ready;
}

async function migrateTable(db) {
  await db.batch([
    db.prepare(
      'CREATE TABLE IF NOT EXISTS candles (' +
        'symbol TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL, ' +
        'o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, ' +
        'updated_at INTEGER NOT NULL, PRIMARY KEY (symbol, tf, t))'
    ),
    db.prepare(
      'CREATE INDEX IF NOT EXISTS idx_candles_symbol_tf_t ON candles (symbol, tf, t DESC)'
    ),
  ]);
  // Self-migration: tabel candles lama bisa sudah ada dengan skema lebih tua
  // (mis. tanpa updated_at) — CREATE IF NOT EXISTS tidak mengubahnya, lalu
  // query gagal "no such column". Tambahkan kolom yang kurang di tempat.
  const { results } = await db.prepare('PRAGMA table_info(candles)').all();
  const existing = new Set((results || []).map((r) => r.name));
  const expected = {
    symbol: 'TEXT', tf: 'TEXT', t: 'INTEGER',
    o: 'REAL', h: 'REAL', l: 'REAL', c: 'REAL',
    updated_at: 'INTEGER DEFAULT 0',
  };
  for (const [col, type] of Object.entries(expected)) {
    if (!existing.has(col)) {
      await db.prepare(`ALTER TABLE candles ADD COLUMN ${col} ${type}`).run();
    }
  }
  // Upsert ON CONFLICT (symbol, tf, t) butuh unique index/PK itu; tabel lama
  // mungkin belum punya. Kalau gagal karena duplikat lama, GET tetap jalan —
  // POST akan melaporkan errornya apa adanya.
  try {
    await db
      .prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_candles_unique ON candles (symbol, tf, t)')
      .run();
  } catch (_) { /* abaikan: lihat komentar di atas */ }
}

// Validasi satu candle. Mengembalikan {t,o,h,l,c} ternormalisasi atau
// {error} — batch ditolak utuh bila ada satu saja yang tidak valid,
// tidak ada candle yang dibuang diam-diam.
function cleanCandle(raw, tfMs, now, maxAgeMs) {
  if (!raw || typeof raw !== 'object') return { error: 'bukan objek' };
  let t = Number(raw.t);
  const o = Number(raw.o), h = Number(raw.h), l = Number(raw.l), c = Number(raw.c);
  if (![t, o, h, l, c].every(Number.isFinite)) return { error: 'angka tidak valid' };
  if (t > 0 && t < 1e12) t = t * 1000; // epoch detik -> milidetik
  t = Math.round(t);
  if (t <= 0) return { error: 't tidak valid' };
  if (t > now + tfMs) return { error: 't di masa depan' };
  if (t < now - maxAgeMs) return { error: 't terlalu tua untuk timeframe ini' };
  if (o <= 0 || h <= 0 || l <= 0 || c <= 0) return { error: 'harga harus > 0' };
  const eps = 1e-9;
  if (h < l - eps) return { error: 'h < l' };
  if (h < Math.max(o, c) - eps) return { error: 'h di bawah open/close' };
  if (l > Math.min(o, c) + eps) return { error: 'l di atas open/close' };
  return { t, o, h, l, c };
}

/* Resample baris H1 -> bucket TF besar (epoch UTC), bar close saja. */
export function resampleClosed(rows, bucketMs, now) {
  return resampleBuckets(rows, bucketMs)
    .filter((c) => c.t + bucketMs <= now)
    .map(({ running, ...c }) => c);
}

function resampleBuckets(rows, bucketMs) {
  const out = [];
  let cur = null;
  for (const r of rows || []) {
    const bucket = Math.floor(r.t / bucketMs) * bucketMs;
    if (!cur || cur.t !== bucket) {
      cur = { t: bucket, o: r.o, h: r.h, l: r.l, c: r.c };
      out.push(cur);
    } else {
      cur.h = Math.max(cur.h, r.h);
      cur.l = Math.min(cur.l, r.l);
      cur.c = r.c;
    }
  }
  return out;
}

/* v35: resample H4/D1 untuk GET chart = bar close + SATU bar berjalan
   bucket saat ini (dari H1 di bucket itu, termasuk H1 berjalan),
   berlabel running:true. Dulu GET hanya bar close sehingga harga
   H4/D1 di chart membeku sampai bucket berikutnya close (bar terakhir
   H4 03:00 padahal harga live sudah jauh). Bar berjalan hanya untuk
   gambar redup + harga terakhir: analisa/plan/paper menyaringnya
   sendiri (frontend closedCandles t+dur<=now; paper resample sendiri
   dari H1 + closedCandles mesin). Bucket masa depan tidak ikut;
   bucket lama yang sudah lewat tetap bar close biasa. */
export function resampleWithRunning(rows, bucketMs, now) {
  return resampleBuckets(rows, bucketMs)
    .filter((c) => c.t <= now)
    .map((c) => (c.t + bucketMs > now ? { ...c, running: true } : c));
}

export async function handleCandles(request, env, nowMs) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET' && request.method !== 'POST') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }

  const db = env[DB_BINDING];
  if (!db) return json({ ok: false, error: 'D1 binding not found' }, 500);
  await ensureTable(db);
  const now = nowMs || Date.now(); // nowMs hanya untuk tes throttle/prune

  // ---- GET: publik, dibaca web AI Analyst ----
  if (request.method === 'GET') {
    const url = new URL(request.url);
    const symbol = normalizeSymbol(url.searchParams.get('symbol') || 'XAUUSD');
    if (!validSymbol(symbol)) return json({ ok: false, error: SYMBOL_ERROR }, 400);
    const tf = String(url.searchParams.get('tf') || 'M30').toUpperCase();
    if (!TF_MS[tf]) {
      return json({ ok: false, error: 'tf tidak didukung (pakai M1/M5/M15/M30/H1/H4/D1)' }, 400);
    }
    let limit = parseInt(url.searchParams.get('limit') || '240', 10);
    if (!Number.isFinite(limit)) limit = 240;
    limit = Math.min(500, Math.max(60, limit));
    // v22 hemat D1: ?since=<epoch ms> = ambil hanya candle t >= since
    // (refresh incremental frontend sesudah muatan pertama; biasanya
    // 1-3 bar, bukan 240). Tanpa since perilaku lama persis.
    let since = Number(url.searchParams.get('since'));
    if (!Number.isFinite(since) || since <= 0) since = null;
    if (since !== null && since < 1e12) since = since * 1000;

    // H4/D1: resample dari H1 tersimpan, bar close + bar berjalan
    // bucket saat ini berlabel running (v35; analisa menyaringnya).
    const resampled = tf === 'H4' || tf === 'D1';
    const sourceTf = resampled ? 'H1' : tf;
    const sourceLimit = resampled ? limit * (TF_MS[tf] / TF_MS.H1) : limit;
    let results;
    if (since !== null) {
      // H4/D1: mundur ke awal bucket agar resample bucket terakhir
      // utuh. Batas baris tetap sourceLimit sebagai pengaman.
      const sourceSince = resampled
        ? Math.floor(since / TF_MS[tf]) * TF_MS[tf] : since;
      ({ results } = await db
        .prepare(
          'SELECT t, o, h, l, c, updated_at FROM candles ' +
            'WHERE symbol = ?1 AND tf = ?2 AND t >= ?3 ' +
            'ORDER BY t ASC LIMIT ?4'
        )
        .bind(symbol, sourceTf, sourceSince, sourceLimit)
        .all());
    } else {
      ({ results } = await db
        .prepare(
          'SELECT t, o, h, l, c, updated_at FROM candles ' +
            'WHERE symbol = ?1 AND tf = ?2 ORDER BY t DESC LIMIT ?3'
        )
        .bind(symbol, sourceTf, sourceLimit)
        .all());
      results = (results || []).slice().reverse();
    }
    const rows = results || []; // urut naik untuk chart
    const candles = resampled
      ? resampleWithRunning(rows, TF_MS[tf], now).slice(-limit)
      : rows.map((r) => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c }));
    const latestT = candles.length ? candles[candles.length - 1].t : null;
    const updatedAt = rows.length ? Math.max(...rows.map((r) => r.updated_at || 0)) : null;
    // Basi = candle terakhir lebih tua dari 2x durasi timeframe.
    // (Akhir pekan / market tutup juga terbaca basi — itu jujur, frontend
    // menampilkannya sebagai label peringatan, bukan harga segar.)
    // v35: H4/D1 bar berjalan membuat latestT selalu bucket saat ini;
    // kebasian dinilai juga dari update H1 terakhir (>2 jam tanpa H1
    // baru = EA/market mati, harga bar berjalan bukan harga sekarang).
    const stale = !candles.length || now - latestT > 2 * TF_MS[tf] ||
      (resampled && updatedAt !== null && now - updatedAt > 2 * TF_MS.H1);
    const closedCount = resampled
      ? candles.filter((c) => !c.running).length : candles.length;
    return json(
      {
        ok: true,
        symbol,
        tf,
        count: candles.length,
        // H4/D1: asal resample + jujur bila riwayat belum ideal 240 bar.
        ...(resampled
          ? { resampled_from: 'H1', limited: since === null && closedCount < limit }
          : {}),
        ...(since !== null ? { since } : {}),
        updated_at: updatedAt,
        age_sec: updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null,
        stale,
        candles,
      },
      200,
      { 'Cache-Control': 'public, max-age=15' }
    );
  }

  // ---- POST: EA MT5 menulis candle, wajib key ----
  const expected =
    env.CANDLES_API_KEY || env.ZONES_API_KEY || env.API_SECRET || env.API_KEY;
  if (!expected) return json({ ok: false, error: 'API key not configured' }, 500);
  if (!safeEqual(request.headers.get('X-API-Key'), expected)) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }

  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > MAX_BODY_BYTES) return json({ ok: false, error: 'payload too large' }, 413);
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return json({ ok: false, error: 'payload too large' }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, error: 'invalid json' }, 400);
  }

  const symbol = normalizeSymbol(body && body.symbol);
  if (!validSymbol(symbol)) return json({ ok: false, error: SYMBOL_ERROR }, 400);

  // v21 hemat request: satu POST boleh membawa semua timeframe sekaligus
  //   { symbol, batches: [{ tf, candles: [...] }, ...] }
  // Format lama satu TF { symbol, tf, candles } tetap diterima persis
  // (EA lama tidak rusak). Semua batch divalidasi dulu; satu invalid =
  // seluruh kiriman ditolak, tidak ada yang tersimpan sebagian.
  const rawBatches = Array.isArray(body && body.batches)
    ? body.batches
    : [{ tf: body && body.tf, candles: body && body.candles }];
  if (!rawBatches.length || rawBatches.length > POST_TFS.length) {
    return json({ ok: false, error: `batches harus 1-${POST_TFS.length} timeframe` }, 400);
  }
  const seenTf = new Set();
  const batches = [];
  for (const raw of rawBatches) {
    const tf = String((raw && raw.tf) || '').toUpperCase();
    if (!POST_TFS.includes(tf)) {
      return json({ ok: false, error: 'tf POST tidak didukung (pakai M1/M5/M15/M30/H1; H4/D1 hasil resample GET)' }, 400);
    }
    if (seenTf.has(tf)) {
      return json({ ok: false, error: `tf ${tf} dobel dalam satu kiriman` }, 400);
    }
    seenTf.add(tf);
    if (!Array.isArray(raw.candles) || raw.candles.length === 0) {
      return json({ ok: false, error: `candles ${tf} harus array tidak kosong` }, 400);
    }
    if (raw.candles.length > MAX_BATCH) {
      return json({ ok: false, error: `maksimal ${MAX_BATCH} candle per batch` }, 400);
    }
    // Validasi semua dulu; satu invalid = seluruh kiriman ditolak.
    // Duplikat t dalam satu batch: yang terakhir menang.
    const byT = new Map();
    for (let i = 0; i < raw.candles.length; i++) {
      const cleaned = cleanCandle(raw.candles[i], TF_MS[tf], now, MAX_AGE_MS[tf]);
      if (cleaned.error) {
        return json({ ok: false, error: `candle ${tf}[${i}] tidak valid: ${cleaned.error}` }, 400);
      }
      byT.set(cleaned.t, cleaned);
    }
    batches.push({ tf, candles: [...byT.values()].sort((a, b) => a.t - b.t) });
  }

  const upsert =
    'INSERT INTO candles (symbol, tf, t, o, h, l, c, updated_at) ' +
    'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ' +
    'ON CONFLICT (symbol, tf, t) DO UPDATE SET ' +
    'o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c, ' +
    'updated_at = excluded.updated_at';
  // v30 hemat rows written: bandingkan dengan baris tersimpan dulu.
  // Baca per TF hanya rentang t kiriman (rutin 3 bar; kiriman pertama
  // 240/500 bar) — rows read murah, rows written yang dibatasi.
  const stmts = [];
  for (const batch of batches) {
    const minT = batch.candles[0].t;
    const maxT = batch.candles[batch.candles.length - 1].t;
    const { results: existingRows } = await db
      .prepare(
        'SELECT t, o, h, l, c, updated_at FROM candles ' +
          'WHERE symbol = ?1 AND tf = ?2 AND t >= ?3 AND t <= ?4'
      )
      .bind(symbol, batch.tf, minT, maxT)
      .all();
    const existing = new Map((existingRows || []).map((r) => [r.t, r]));
    let written = 0;
    for (const cd of batch.candles) {
      const old = existing.get(cd.t);
      if (old && old.o === cd.o && old.h === cd.h && old.l === cd.l && old.c === cd.c) {
        continue; // tidak berubah: jangan upsert (inti hemat writes)
      }
      const closed = cd.t + TF_MS[batch.tf] <= now;
      if (old && !closed && now - (old.updated_at || 0) < RUNNING_CANDLE_WRITE_MS[batch.tf]) {
        continue; // bar berjalan: maks 1 tulis/50 dtk per TF
      }
      // Bar baru, bar close berubah (final), atau bar berjalan yang
      // sudah lewat throttle: tulis. Candle close tidak pernah hilang.
      stmts.push(db.prepare(upsert).bind(symbol, batch.tf, cd.t, cd.o, cd.h, cd.l, cd.c, now));
      written++;
    }
    batch.written = written;
    batch.skipped = batch.candles.length - written;
    // Prune retensi cukup pada menit pertama tiap jam (retensi telat
    // <=1 jam tidak berpengaruh); DELETE tiap POST 30 dtk sia-sia.
    if (now % (60 * 60 * 1000) < 60 * 1000) {
      stmts.push(
        db
          .prepare('DELETE FROM candles WHERE symbol = ?1 AND tf = ?2 AND t < ?3')
          .bind(symbol, batch.tf, now - RETENTION_MS[batch.tf])
      );
    }
  }
  // D1 batch per 100 statement agar batch besar tetap aman.
  for (let i = 0; i < stmts.length; i += 100) {
    await db.batch(stmts.slice(i, i + 100));
  }

  // stored = baris yang benar-benar ditulis (v30 dedupe); skipped =
  // bar tidak berubah / bar berjalan kena throttle. EA hanya cek 200.
  const results = batches.map((batch) => ({
    tf: batch.tf,
    stored: batch.written,
    skipped: batch.skipped,
    latest_t: batch.candles[batch.candles.length - 1].t,
  }));
  if (!Array.isArray(body.batches)) {
    return json({ ok: true, stored: results[0].stored, skipped: results[0].skipped, symbol, tf: results[0].tf, latest_t: results[0].latest_t });
  }
  return json({
    ok: true,
    stored: results.reduce((n, r) => n + r.stored, 0),
    skipped: results.reduce((n, r) => n + r.skipped, 0),
    symbol,
    results,
  });
}
