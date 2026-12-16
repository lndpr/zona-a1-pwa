// ai-performance-endpoint.js
// Performa Analis AI (Paper) — pencatatan paper trade dari sinyal zona
// BR1/BR2 MATARY AI Analyst, dilacak otomatis dari tabel candles.
// (Paper lama berlabel nama pola adalah sisa mesin pola sebelumnya;
// labelnya tetap diterima/ditampilkan agar riwayat tidak rusak.)
//
// Pasang di Worker:
//   1) import { handleAiPerformance, evaluateAiPaperTrades }
//        from './ai-performance-endpoint.js';
//   2) di fetch router, sebelum 404:
//        if (url.pathname === '/api/ai-performance' ||
//            url.pathname === '/api/ai-performance/record')
//          return handleAiPerformance(request, env);
//   3) (opsional, disarankan) di scheduled() cron tiap menit:
//        ctx.waitUntil(evaluateAiPaperTrades(env).catch(...));
//
// DINONAKTIFKAN (keputusan user 16 Des 2026): sinyal AI tidak lagi
// dicatat/ditampilkan di Trade Performance. POST record ditolak 410
// agar frontend lama tidak bisa mencatat paper baru. Data lama di D1
// TIDAK dihapus; GET tetap tersedia untuk riwayat internal, tapi
// frontend tidak lagi memakainya.
//
// Kontrak:
//   POST /api/ai-performance/record   (publik, dipanggil frontend web)
//        body: { symbol, tf, pattern, score, bias, entry, stop, target }
//        -> { ok, recorded, id?, reason? }
//        Endpoint publik, jadi SEMUA divalidasi server terhadap tabel
//        candles: entry harus dekat close candle terakhir yang masih
//        segar, arah stop/target benar, R:R wajar, pola dikenal, dan
//        hanya SATU paper trade terbuka per symbol+tf (plus cooldown
//        1x durasi tf setelah close). entry_t diambil server dari
//        candle terakhir, bukan dari klien.
//   GET  /api/ai-performance?symbol=XAUUSD   (publik)
//        -> { ok, symbol, overall, by_tf, recent, open_trades,
//             backtest_note }
//        Evaluasi hasil trade terbuka dijalankan dulu sebelum statistik
//        dihitung, jadi angka selalu mutakhir walau cron tidak jalan.
//
// Aturan hasil SAMA PERSIS dengan backtest 15 Des 2026 agar sebanding:
//   TP/SL pertama yang tersentuh candle setelah entry; keduanya di bar
//   yang sama = SL dulu (konservatif); timeout 96 bar keluar di close;
//   biaya spread $0,35 per trade dikurangkan (dalam R: 0,35/risk).
//   result_r yang disimpan adalah NET setelah biaya.
//
// Ini paper trading edukasi, BUKAN trade asli dan bukan sinyal. Datanya
// tetap terpisah dari tabel signals (trade EA asli). Atas keputusan user
// 15 Des 2026 hasilnya DITAMPILKAN gabung di kalender Trade Performance,
// dengan guardrail kejujuran yang tidak bisa ditawar: baris AI selalu
// ditandai "AI PAPER" per hari + subtotal terpisah (Asli / AI Paper /
// Gabungan), tidak pernah disamarkan sebagai P/L EA asli — backtest
// mesin pola ekspektansinya negatif di semua timeframe.
//
// Binding D1: env.DB (sama seperti candles-endpoint.js). Tabel dibuat
// otomatis saat pertama dipanggil; migrasi eksplisit tersedia di
// worker/migration-ai-performance.sql.

import { TF_MS, normalizeSymbol } from './candles-endpoint.js';

const DB_BINDING = 'DB';

const COST_USD = 0.35;          // spread per trade, sama dengan backtest
const TIMEOUT_BARS = 96;        // batas waktu posisi, sama dengan backtest
const MAX_EVAL_PER_CALL = 50;   // batas kerja evaluasi per request/cron
const MAX_BODY_BYTES = 16 * 1024;
const MIN_RISK = 0.5;           // anti-abuse: risk < $0,50 membuat biaya
                                // 0,35/risk meledak dan mengotori statistik;
                                // stop asli mesin pola >= 1,05xATR, jauh
                                // di atas ini untuk XAUUSD.

// Label sumber sinyal yang diterima: "ZONA BR1"/"ZONA BR2" (sinyal
// sekarang, score null) + nama pola lama (PATTERN_NAMES di ai-analyst.js,
// termasuk varian Wolfe) untuk kompatibilitas paper lama. Di luar daftar
// ini ditolak.
export const AI_PATTERN_NAMES = [
  'ZONA BR1',
  'ZONA BR2',
  'Falling Wedge',
  'Rising Wedge',
  'Ascending Triangle',
  'Descending Triangle',
  'Symmetric Triangle',
  'Rising Channel',
  'Falling Channel',
  'Range / Sideways',
  'Wolfe Wave Bullish',
  'Wolfe Wave Bearish',
];

// Baseline backtest walk-forward MESIN POLA LAMA 15 Des 2026 (Dukascopy,
// biaya $0,35, timeout 96 bar, SL dulu di bar yang sama). M1 hanya data
// 2026. Sumber: backtest/LAPORAN-BACKTEST.md. Ini pembanding historis
// paper berlabel pola; paper zona BR1/BR2 belum punya backtest sebanding
// dan tidak boleh diklaim positif dari angka ini.
export const BACKTEST_NOTE = {
  label: 'Backtest 2025–2026 (M1: 2026 saja)',
  method: 'walk-forward Dukascopy, sudah termasuk biaya spread, timeout 96 bar, SL dulu bila TP+SL satu bar',
  expectancy_r: { M1: -0.130, M5: -0.057, M15: -0.066, M30: -0.135, H1: -0.062 },
  trades: { M1: 22072, M5: 8761, M15: 2892, M30: 1443, H1: 780 },
  note: 'Backtest mesin pola lama ekspektansinya negatif di semua timeframe. Paper zona BR1/BR2 adalah uji forward live terpisah — bukan bukti edge dan bukan sinyal.',
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS, ...extraHeaders },
  });
}

const validSymbol = (s) => /^[A-Z0-9]{3,12}$/.test(s);
const round4 = (v) => Math.round(v * 10000) / 10000;

async function ensureTable(db) {
  await db.batch([
    // Tabel candles dibuat bila belum ada (skema sama dengan
    // candles-endpoint.js) agar evaluasi tidak meledak di database yang
    // endpoint candle-nya belum pernah dipanggil.
    db.prepare(
      'CREATE TABLE IF NOT EXISTS candles (' +
        'symbol TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL, ' +
        'o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, ' +
        'updated_at INTEGER NOT NULL, PRIMARY KEY (symbol, tf, t))'
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS ai_paper_trades (' +
        'id INTEGER PRIMARY KEY AUTOINCREMENT, ' +
        'symbol TEXT NOT NULL, tf TEXT NOT NULL, pattern TEXT NOT NULL, ' +
        'score INTEGER, bias TEXT NOT NULL, ' +
        'entry REAL NOT NULL, stop REAL NOT NULL, target REAL NOT NULL, ' +
        'rr REAL NOT NULL, entry_t INTEGER NOT NULL, ' +
        "status TEXT NOT NULL DEFAULT 'OPEN', " +
        'result TEXT, result_r REAL, closed_t INTEGER, ' +
        'created_at INTEGER NOT NULL, ' +
        'UNIQUE (symbol, tf, entry_t, pattern))'
    ),
    db.prepare(
      'CREATE INDEX IF NOT EXISTS idx_ai_paper_symbol_tf_status ' +
        'ON ai_paper_trades (symbol, tf, status)'
    ),
    db.prepare(
      'CREATE INDEX IF NOT EXISTS idx_ai_paper_symbol_entry ' +
        'ON ai_paper_trades (symbol, entry_t DESC)'
    ),
  ]);
  // Self-migration seperti candles: tabel lama ber-skema lebih tua
  // ditambal kolom yang kurang, bukan dibiarkan error "no such column".
  const { results } = await db.prepare('PRAGMA table_info(ai_paper_trades)').all();
  const existing = new Set((results || []).map((r) => r.name));
  const expected = {
    symbol: 'TEXT', tf: 'TEXT', pattern: 'TEXT', score: 'INTEGER',
    bias: 'TEXT', entry: 'REAL', stop: 'REAL', target: 'REAL',
    rr: 'REAL', entry_t: 'INTEGER', status: "TEXT DEFAULT 'OPEN'",
    result: 'TEXT', result_r: 'REAL', closed_t: 'INTEGER',
    created_at: 'INTEGER DEFAULT 0',
  };
  for (const [col, type] of Object.entries(expected)) {
    if (!existing.has(col)) {
      await db.prepare(`ALTER TABLE ai_paper_trades ADD COLUMN ${col} ${type}`).run();
    }
  }
}

// Hasil satu paper trade dari candle-candle SETELAH entry_t (urut naik).
// Mengembalikan null bila belum kena TP/SL dan belum 96 bar (masih OPEN).
// Aturan identik backtest: SL dicek sebelum TP dalam bar yang sama.
export function evaluateTradeOutcome(trade, candlesAfterEntry) {
  const risk = Math.abs(trade.entry - trade.stop);
  if (!(risk > 0)) return null;
  const costR = COST_USD / risk;
  const bars = (candlesAfterEntry || []).slice(0, TIMEOUT_BARS);
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    let result = null;
    let grossR = null;
    if (trade.bias === 'BUY') {
      if (bar.l <= trade.stop) { result = 'SL'; grossR = -1; }
      else if (bar.h >= trade.target) { result = 'TP'; grossR = trade.rr; }
    } else {
      if (bar.h >= trade.stop) { result = 'SL'; grossR = -1; }
      else if (bar.l <= trade.target) { result = 'TP'; grossR = trade.rr; }
    }
    if (!result && i === TIMEOUT_BARS - 1) {
      result = 'TIMEOUT';
      grossR = (trade.bias === 'BUY' ? bar.c - trade.entry : trade.entry - bar.c) / risk;
    }
    if (result) {
      return {
        result,
        result_r: round4(grossR - costR),
        gross_r: round4(grossR),
        closed_t: bar.t,
        bars_held: i + 1,
      };
    }
  }
  return null;
}

// Evaluasi semua paper trade OPEN (maks 50 per panggilan) terhadap tabel
// candles. Dipanggil dari GET, POST record, dan cron scheduled().
// envOrDb: env Worker atau langsung binding D1 (untuk tes).
export async function evaluateAiPaperTrades(envOrDb) {
  const db = envOrDb && envOrDb.prepare ? envOrDb : envOrDb && envOrDb[DB_BINDING];
  if (!db) return { evaluated: 0, closed: 0 };
  await ensureTable(db);
  const { results } = await db
    .prepare(
      "SELECT * FROM ai_paper_trades WHERE status = 'OPEN' " +
        'ORDER BY entry_t ASC, id ASC LIMIT ?1'
    )
    .bind(MAX_EVAL_PER_CALL)
    .all();
  const open = results || [];
  let closed = 0;
  for (const trade of open) {
    const { results: bars } = await db
      .prepare(
        'SELECT t, o, h, l, c FROM candles ' +
          'WHERE symbol = ?1 AND tf = ?2 AND t > ?3 ORDER BY t ASC LIMIT ?4'
      )
      .bind(trade.symbol, trade.tf, trade.entry_t, TIMEOUT_BARS)
      .all();
    const outcome = evaluateTradeOutcome(trade, bars || []);
    if (!outcome) continue;
    await db
      .prepare(
        "UPDATE ai_paper_trades SET status = 'CLOSED', result = ?1, " +
          "result_r = ?2, closed_t = ?3 WHERE id = ?4 AND status = 'OPEN'"
      )
      .bind(outcome.result, outcome.result_r, outcome.closed_t, trade.id)
      .run();
    closed++;
  }
  return { evaluated: open.length, closed };
}

// Statistik dari trade CLOSED urut kronologis (entry_t naik).
// win = kena TP; win_rate/ekspektansi/PF null bila belum ada data cukup
// (frontend menampilkan "—", bukan 0 yang menyesatkan).
export function computeStats(closedTrades, openCount) {
  const closed = closedTrades || [];
  const wins = closed.filter((t) => t.result === 'TP').length;
  const losses = closed.filter((t) => t.result === 'SL').length;
  const timeouts = closed.filter((t) => t.result === 'TIMEOUT').length;
  const totalR = closed.reduce((s, t) => s + (Number(t.result_r) || 0), 0);
  const posR = closed.reduce((s, t) => s + Math.max(0, Number(t.result_r) || 0), 0);
  const negR = closed.reduce((s, t) => s + Math.min(0, Number(t.result_r) || 0), 0);
  let cum = 0, peak = 0, maxDd = 0;
  for (const t of closed) {
    cum += Number(t.result_r) || 0;
    if (cum > peak) peak = cum;
    if (peak - cum > maxDd) maxDd = peak - cum;
  }
  return {
    total: closed.length + (openCount || 0),
    closed: closed.length,
    open: openCount || 0,
    wins,
    losses,
    timeouts,
    win_rate: closed.length ? round4(wins / closed.length) : null,
    expectancy_r: closed.length ? round4(totalR / closed.length) : null,
    // PF tak terdefinisi bila belum ada R negatif (bukan Infinity —
    // JSON tidak bisa membawanya; frontend menampilkan "—").
    profit_factor: negR < 0 ? round4(posR / Math.abs(negR)) : null,
    total_r: round4(totalR),
    max_drawdown_r: round4(maxDd),
  };
}

function shapeTrade(r) {
  const risk = Math.abs(r.entry - r.stop);
  return {
    id: r.id,
    symbol: r.symbol,
    tf: r.tf,
    pattern: r.pattern,
    score: r.score,
    bias: r.bias,
    entry: r.entry,
    stop: r.stop,
    target: r.target,
    rr: r.rr,
    entry_t: r.entry_t,
    status: r.status,
    result: r.result || null,
    result_r: r.result_r == null ? null : r.result_r,
    // R kotor sebelum biaya, dihitung ulang dari result_r net.
    gross_r: r.result_r == null || !(risk > 0)
      ? null
      : round4(r.result_r + COST_USD / risk),
    closed_t: r.closed_t || null,
    created_at: r.created_at,
  };
}

async function handleRecord(request, env, db) {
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
  body = body || {};

  const symbol = normalizeSymbol(body.symbol || 'XAUUSD');
  if (!validSymbol(symbol)) return json({ ok: false, error: 'invalid symbol' }, 400);
  const tf = String(body.tf || '').toUpperCase();
  if (!TF_MS[tf]) {
    return json({ ok: false, error: 'tf tidak didukung (pakai M1/M5/M15/M30/H1)' }, 400);
  }
  // Entry M1 dimatikan: M1 hanya timeframe pantau di frontend, dan
  // server menolak pencatatan paper baru M1 sebagai pertahanan kedua.
  // Evaluasi paper M1 lama + GET status tidak terpengaruh.
  if (tf === 'M1') {
    return json({
      ok: false, recorded: false,
      error: 'entry timeframe M1 dimatikan — paper baru M1 tidak dicatat (M1 hanya pantau)',
    }, 400);
  }
  const bias = String(body.bias || '').toUpperCase();
  if (bias !== 'BUY' && bias !== 'SELL') {
    return json({ ok: false, error: 'bias harus BUY atau SELL' }, 400);
  }
  const pattern = String(body.pattern || '');
  if (!AI_PATTERN_NAMES.includes(pattern)) {
    return json({ ok: false, error: 'pola tidak dikenal' }, 400);
  }
  // Gerbang skor: label zona wajib score sinyal aktual 71-100 (sinyal
  // hanya muncul bila skor > 70 di frontend; server menegakkan ulang).
  // Score <=70/kosong/bukan bilangan bulat untuk zona ditolak. Label
  // pola lama: score opsional 0-100 seperti sebelumnya.
  const isZona = pattern === 'ZONA BR1' || pattern === 'ZONA BR2';
  let score = null;
  if (isZona) {
    score = Number(body.score);
    if (body.score == null || body.score === '' || !Number.isInteger(score) ||
        score <= 70 || score > 100) {
      return json({
        ok: false, recorded: false,
        error: 'score sinyal zona harus 71-100 (sinyal hanya bila skor di atas 70)',
      }, 400);
    }
  } else if (body.score != null && body.score !== '') {
    score = Math.round(Number(body.score));
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      return json({ ok: false, error: 'score harus 0-100' }, 400);
    }
  }
  const entry = Number(body.entry);
  const stop = Number(body.stop);
  const target = Number(body.target);
  if (![entry, stop, target].every((v) => Number.isFinite(v) && v > 0)) {
    return json({ ok: false, error: 'entry/stop/target harus angka > 0' }, 400);
  }
  const directionOk = bias === 'BUY'
    ? stop < entry && entry < target
    : target < entry && entry < stop;
  if (!directionOk) {
    return json({ ok: false, error: 'arah stop/target tidak sesuai bias' }, 400);
  }
  const risk = Math.abs(entry - stop);
  const rr = Math.abs(target - entry) / risk;
  if (!(rr >= 0.8 && rr <= 5.5)) {
    return json({ ok: false, error: 'R:R di luar rentang wajar 0,8-5,5' }, 400);
  }
  if (risk < MIN_RISK) {
    return json({ ok: false, error: 'jarak stop terlalu kecil' }, 400);
  }

  // Validasi terhadap pasar sungguhan di tabel candles: tanpa candle
  // segar tidak ada pencatatan (data demo/basi tidak boleh masuk), dan
  // entry harus dekat close terakhir — klien tidak bisa mengarang harga.
  const now = Date.now();
  const latest = await db
    .prepare(
      'SELECT t, c FROM candles WHERE symbol = ?1 AND tf = ?2 ' +
        'ORDER BY t DESC LIMIT 1'
    )
    .bind(symbol, tf)
    .first();
  if (!latest || now - latest.t > 2 * TF_MS[tf]) {
    return json(
      { ok: false, recorded: false, error: 'data candle basi/kosong, tidak dicatat' },
      409
    );
  }
  const tolerance = Math.max(COST_USD, 0.005 * latest.c);
  if (Math.abs(entry - latest.c) > tolerance) {
    return json(
      { ok: false, recorded: false, error: 'entry jauh dari harga pasar terakhir' },
      422
    );
  }

  // Tutup dulu yang sudah kena TP/SL/timeout supaya slot tf bebas.
  await evaluateAiPaperTrades(db);

  // Satu paper trade terbuka per symbol+tf (sama seperti backtest).
  const open = await db
    .prepare(
      "SELECT id FROM ai_paper_trades WHERE symbol = ?1 AND tf = ?2 " +
        "AND status = 'OPEN' LIMIT 1"
    )
    .bind(symbol, tf)
    .first();
  if (open) {
    return json({ ok: true, recorded: false, reason: 'open_exists', id: open.id });
  }

  // Cooldown 1x durasi tf setelah close terakhir di tf yang sama,
  // diukur dalam waktu pasar (entry_t candle terakhir vs closed_t).
  const lastClosed = await db
    .prepare(
      "SELECT closed_t FROM ai_paper_trades WHERE symbol = ?1 AND tf = ?2 " +
        "AND status = 'CLOSED' ORDER BY closed_t DESC LIMIT 1"
    )
    .bind(symbol, tf)
    .first();
  if (lastClosed && lastClosed.closed_t != null &&
      latest.t - lastClosed.closed_t < TF_MS[tf]) {
    return json({ ok: true, recorded: false, reason: 'cooldown' });
  }

  let inserted;
  try {
    inserted = await db
      .prepare(
        'INSERT INTO ai_paper_trades ' +
          '(symbol, tf, pattern, score, bias, entry, stop, target, rr, ' +
          "entry_t, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, " +
          "?7, ?8, ?9, ?10, 'OPEN', ?11) RETURNING id"
      )
      .bind(symbol, tf, pattern, score, bias, entry, stop, target,
        round4(rr), latest.t, now)
      .first();
  } catch (e) {
    // UNIQUE (symbol, tf, entry_t, pattern): ide yang sama di candle
    // yang sama sudah tercatat — bukan error untuk frontend.
    if (/UNIQUE|constraint/i.test(String(e && e.message || e))) {
      return json({ ok: true, recorded: false, reason: 'duplicate' });
    }
    throw e;
  }
  return json({
    ok: true,
    recorded: true,
    id: inserted && inserted.id,
    symbol,
    tf,
    entry_t: latest.t,
  });
}

// Hari kalender WIB (UTC+7) dari epoch ms: geser lalu ambil tanggal UTC-nya.
export function wibDay(epochMs) {
  return new Date(epochMs + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// Agregasi harian hasil paper CLOSED untuk satu bulan (hari WIB, dari
// closed_t) — dipakai kalender Trade Performance sebagai sub-baris
// bertanda AI di sel hari. HANYA satuan R: user melarang angka dolar
// untuk hasil AI (15 Des 2026), jadi tidak ada konversi USD di sini.
export function dailyAggregation(closedTrades, year, month) {
  const prefix = `${year}-${String(month).padStart(2, '0')}-`;
  const byDay = new Map();
  for (const t of closedTrades || []) {
    if (t.closed_t == null) continue;
    const day = wibDay(t.closed_t);
    if (!day.startsWith(prefix)) continue;
    const cur = byDay.get(day) || { day, trades: 0, total_r: 0 };
    cur.trades++;
    cur.total_r += Number(t.result_r) || 0;
    byDay.set(day, cur);
  }
  const daily = [...byDay.values()]
    .sort((a, b) => (a.day < b.day ? -1 : 1))
    .map((d) => ({
      day: d.day,
      trades: d.trades,
      total_r: round4(d.total_r),
    }));
  return {
    year,
    month,
    trades: daily.reduce((sum, d) => sum + d.trades, 0),
    total_r: round4(daily.reduce((sum, d) => sum + d.total_r, 0)),
    daily,
  };
}

async function handleGet(request, env, db) {
  const url = new URL(request.url);
  const symbol = normalizeSymbol(url.searchParams.get('symbol') || 'XAUUSD');
  if (!validSymbol(symbol)) return json({ ok: false, error: 'invalid symbol' }, 400);
  // Bulan kalender yang diminta (hari WIB); default bulan WIB berjalan.
  const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000);
  let year = parseInt(url.searchParams.get('year') || '', 10);
  let month = parseInt(url.searchParams.get('month') || '', 10);
  if (!Number.isFinite(year) || year < 2000 || year > 2100) year = nowWib.getUTCFullYear();
  if (!Number.isFinite(month) || month < 1 || month > 12) month = nowWib.getUTCMonth() + 1;

  await evaluateAiPaperTrades(db);

  const { results } = await db
    .prepare(
      'SELECT * FROM ai_paper_trades WHERE symbol = ?1 ' +
        'ORDER BY entry_t ASC, id ASC LIMIT 5000'
    )
    .bind(symbol)
    .all();
  const trades = results || [];
  const closed = trades.filter((t) => t.status === 'CLOSED');
  const open = trades.filter((t) => t.status === 'OPEN');

  const byTf = {};
  for (const tf of Object.keys(TF_MS)) {
    byTf[tf] = computeStats(
      closed.filter((t) => t.tf === tf),
      open.filter((t) => t.tf === tf).length
    );
  }

  return json(
    {
      ok: true,
      symbol,
      overall: computeStats(closed, open.length),
      by_tf: byTf,
      recent: trades.slice(-20).reverse().map(shapeTrade),
      open_trades: open.map(shapeTrade),
      calendar: dailyAggregation(closed, year, month),
      backtest_note: BACKTEST_NOTE,
      rules: {
        timeout_bars: TIMEOUT_BARS,
        same_bar: 'SL dulu (konservatif)',
        one_open_per_tf: true,
        paper: true,
        unit: 'R (tanpa konversi dolar)',
      },
    },
    200,
    { 'Cache-Control': 'no-store' }
  );
}

export async function handleAiPerformance(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const isRecord = url.pathname === '/api/ai-performance/record';
  if (isRecord && request.method !== 'POST') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }
  if (!isRecord && request.method !== 'GET') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }
  if (isRecord) {
    return json(
      { ok: false, recorded: false, error: 'pencatatan paper Analis AI dinonaktifkan' },
      410
    );
  }
  const db = env[DB_BINDING];
  if (!db) return json({ ok: false, error: 'D1 binding not found' }, 500);
  await ensureTable(db);
  return handleGet(request, env, db);
}
