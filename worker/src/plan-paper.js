// plan-paper.js — paper plan terfilter M30/H1/H4 (kandidat edge).
//
// Statistik agregat ditampilkan publik di panel terpisah Trade
// Performance lewat GET /api/plan-paper/public-stats (hanya agregat,
// tanpa detail trade/level/harga; tidak masuk kalender/equity P/L
// asli). Statistik internal lengkap tetap GET /api/plan-paper/stats
// dengan header X-API-Key (secret pola admin/EA yang ada).
//
// Aturan PERSIS backtest LAPORAN-CARI-EDGE-PLAN.md:
// - M30: target 1,5R dari jarak harga plan ke invalidasi swing awal,
//   invalidasi swing, hanya keputusan 15:00-23:59 WIB, entry sesudah
//   candle konfirmasi <=3 bar.
// - H1: invalidasi 1xATR14, target 1,5R, konfirmasi <=3 bar, konteks
//   H4 selaras (candle H4 yang sudah close, resample dari H1).
// - H4: invalidasi swing awal, target 1,5R, konfirmasi <=3 bar, tanpa
//   filter sesi/konteks (LAPORAN-PLAN-H4-D1.md; n backtest tepat 100).
//   Bar H4 di-resample dari candle H1 tersimpan, hanya yang sudah
//   close. D1 TIDAK dicatat: sampel backtest terlalu kecil.
// - Konfirmasi: body >=50% range, close searah melewati close
//   sebelumnya; batal bila target/invalidasi tersentuh duluan.
// - Satu paper aktif per TF, timeout 96 bar, biaya spread $0,35 dalam R,
//   bar menyentuh dua level = kalah (invalidasi dihitung duluan).
// Mesin analisa: ai-analyst-engine.js (salinan frontend/js/ai-analyst.js,
// satu sumber kebenaran — lihat header file itu).

import './ai-analyst-engine.js';

const DB_BINDING = 'DB';
const SYMBOL = 'XAUUSD';
const TFS = ['M30', 'H1', 'H4'];
const TF_MS = {
  M30: 30 * 60 * 1000, H1: 60 * 60 * 1000,
  H4: 240 * 60 * 1000, D1: 1440 * 60 * 1000,
};
// Konteks TF besar per TF paper (untuk analisa dalam; filter H4
// sendiri tidak memakai konteks, definisi backtest).
const HIGHER = {
  M30: { tf: 'H1', minutes: 60 },
  H1: { tf: 'H4', minutes: 240 },
  H4: { tf: 'D1', minutes: 1440 },
};
const WINDOW = 240;
const TIMEOUT_BARS = 96;
const CONFIRM_WAIT_BARS = 3;
const COST = 0.35;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-API-Key, X-Admin-Key',
  'Cache-Control': 'no-store',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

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

function analyst() {
  const a = globalThis.MATARY_AI_ANALYST;
  if (!a || typeof a.analyze !== 'function') {
    throw new Error('mesin analisa worker tidak termuat');
  }
  return a;
}

export async function ensurePlanPaperTables(db) {
  await db.batch([
    db.prepare(
      'CREATE TABLE IF NOT EXISTS plan_paper (' +
        'id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL, ' +
        'tf TEXT NOT NULL, decision_t INTEGER NOT NULL, ' +
        'decision_close INTEGER NOT NULL, direction TEXT NOT NULL, ' +
        'status TEXT NOT NULL, plan_price REAL NOT NULL, ' +
        'target REAL NOT NULL, invalidation REAL NOT NULL, ' +
        'swing_invalidation REAL, atr REAL, entry_t INTEGER, ' +
        'entry_price REAL, exit_t INTEGER, exit_price REAL, ' +
        'outcome TEXT, gross_r REAL, net_r REAL, ' +
        'created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ' +
        'UNIQUE(symbol, tf, decision_t))'
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS plan_paper_state (' +
        'symbol TEXT NOT NULL, tf TEXT NOT NULL, ' +
        'last_processed_t INTEGER NOT NULL, updated_at INTEGER NOT NULL, ' +
        'PRIMARY KEY (symbol, tf))'
    ),
  ]);
  // Self-migration: tambahkan kolom yang kurang bila tabel lama ada.
  const { results } = await db.prepare('PRAGMA table_info(plan_paper)').all();
  const existing = new Set((results || []).map((r) => r.name));
  const expected = {
    symbol: 'TEXT', tf: 'TEXT', decision_t: 'INTEGER',
    decision_close: 'INTEGER', direction: 'TEXT', status: 'TEXT',
    plan_price: 'REAL', target: 'REAL', invalidation: 'REAL',
    swing_invalidation: 'REAL', atr: 'REAL', entry_t: 'INTEGER',
    entry_price: 'REAL', exit_t: 'INTEGER', exit_price: 'REAL',
    outcome: 'TEXT', gross_r: 'REAL', net_r: 'REAL',
    created_at: 'INTEGER DEFAULT 0', updated_at: 'INTEGER DEFAULT 0',
  };
  for (const [col, type] of Object.entries(expected)) {
    if (!existing.has(col)) {
      await db.prepare(`ALTER TABLE plan_paper ADD COLUMN ${col} ${type}`).run();
    }
  }
}

async function fetchCandles(db, tf, limit = 1000) {
  const { results } = await db
    .prepare(
      'SELECT t, o, h, l, c FROM candles WHERE symbol = ?1 AND tf = ?2 ' +
        'ORDER BY t DESC LIMIT ?3'
    )
    .bind(SYMBOL, tf, limit)
    .all();
  return (results || []).slice().reverse()
    .map((r) => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c }));
}

function resample(bars, minutes) {
  const ms = minutes * 60000;
  const out = [];
  let cur = null;
  for (const c of bars) {
    const bucket = Math.floor(c.t / ms) * ms;
    if (!cur || cur.t !== bucket) {
      cur = { t: bucket, o: c.o, h: c.h, l: c.l, c: c.c };
      out.push(cur);
    } else {
      cur.h = Math.max(cur.h, c.h);
      cur.l = Math.min(cur.l, c.l);
      cur.c = c.c;
    }
  }
  return out;
}

/* Jendela TF besar: hanya candle yang sudah close saat keputusan. */
function higherWindow(bars, minutes, decisionClose) {
  const dur = minutes * 60000;
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].t + dur <= decisionClose) lo = mid + 1;
    else hi = mid;
  }
  if (lo < 60) return null;
  return bars.slice(Math.max(0, lo - WINDOW), lo);
}

async function getState(db, tf) {
  return db
    .prepare(
      'SELECT last_processed_t FROM plan_paper_state ' +
        'WHERE symbol = ?1 AND tf = ?2'
    )
    .bind(SYMBOL, tf)
    .first();
}

async function setState(db, tf, lastProcessedT, now) {
  await db
    .prepare(
      'INSERT INTO plan_paper_state (symbol, tf, last_processed_t, updated_at) ' +
        'VALUES (?1, ?2, ?3, ?4) ON CONFLICT(symbol, tf) DO UPDATE SET ' +
        'last_processed_t = excluded.last_processed_t, ' +
        'updated_at = excluded.updated_at'
    )
    .bind(SYMBOL, tf, lastProcessedT, now)
    .run();
}

async function getActive(db, tf) {
  return db
    .prepare(
      'SELECT * FROM plan_paper WHERE symbol = ?1 AND tf = ?2 ' +
        "AND status IN ('WAITING_CONFIRM', 'OPEN') " +
        'ORDER BY decision_t ASC LIMIT 1'
    )
    .bind(SYMBOL, tf)
    .first();
}

async function updateRow(db, id, fields, now) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = ?${i + 1}`).join(', ');
  await db
    .prepare(
      `UPDATE plan_paper SET ${sets}, updated_at = ?${keys.length + 1} ` +
        `WHERE id = ?${keys.length + 2}`
    )
    .bind(...keys.map((k) => fields[k]), now, id)
    .run();
}

/* Majukan satu paper aktif memakai bar yang sudah close.
   Mengembalikan { done, cursorT }: cursorT = t bar terakhir yang
   dikonsumsi (keputusan berikutnya harus sesudah bar ini), persis
   lompatan indeks backtest (resume = exitIdx + 1). */
async function advanceActive(db, row, bars, now) {
  const A = analyst();
  const buy = row.direction === 'BUY';
  const idxByT = new Map(bars.map((b, i) => [b.t, i]));
  let status = row.status;
  let entryT = row.entry_t;
  let entryPrice = row.entry_price;

  if (status === 'WAITING_CONFIRM') {
    const decisionIdx = idxByT.get(row.decision_t);
    if (decisionIdx == null) return { done: false, cursorT: row.decision_t };
    for (let j = decisionIdx + 1;
      j <= Math.min(decisionIdx + CONFIRM_WAIT_BARS, bars.length - 1); j++) {
      const b = bars[j];
      const hitInv = buy ? b.l <= row.invalidation : b.h >= row.invalidation;
      const hitTgt = buy ? b.h >= row.target : b.l <= row.target;
      if (hitInv || hitTgt) {
        await updateRow(db, row.id, {
          status: 'CANCELLED', outcome: 'CANCELLED_BEFORE_CONFIRM',
          exit_t: b.t, exit_price: b.c,
        }, now);
        return { done: true, cursorT: b.t };
      }
      if (A.isConfirmationCandle(b, bars[j - 1], row.direction)) {
        const validSide = buy
          ? (row.invalidation < b.c && b.c < row.target)
          : (row.invalidation > b.c && b.c > row.target);
        if (!validSide) {
          await updateRow(db, row.id, {
            status: 'CANCELLED', outcome: 'CANCELLED_ENTRY_OUT_OF_RANGE',
            exit_t: b.t, exit_price: b.c,
          }, now);
          return { done: true, cursorT: b.t };
        }
        status = 'OPEN';
        entryT = b.t;
        entryPrice = b.c;
        await updateRow(db, row.id, {
          status: 'OPEN', entry_t: entryT, entry_price: entryPrice,
        }, now);
        break;
      }
      if (j === decisionIdx + CONFIRM_WAIT_BARS) {
        await updateRow(db, row.id, {
          status: 'CANCELLED', outcome: 'NO_CONFIRM',
          exit_t: b.t, exit_price: b.c,
        }, now);
        return { done: true, cursorT: b.t };
      }
    }
    if (status === 'WAITING_CONFIRM') {
      return { done: false, cursorT: row.decision_t };
    }
  }

  // OPEN: evaluasi target/invalidasi/timeout dari bar sesudah entry.
  const entryIdx = idxByT.get(entryT);
  if (entryIdx == null) return { done: false, cursorT: row.decision_t };
  const risk = Math.abs(entryPrice - row.invalidation);
  const last = Math.min(entryIdx + TIMEOUT_BARS, bars.length - 1);
  for (let i = entryIdx + 1; i <= last; i++) {
    const b = bars[i];
    const hitInv = buy ? b.l <= row.invalidation : b.h >= row.invalidation;
    const hitTgt = buy ? b.h >= row.target : b.l <= row.target;
    // Bar menyentuh dua level = kalah (invalidasi dihitung duluan).
    if (hitInv || hitTgt) {
      const outcome = hitInv ? 'INVALID' : 'TARGET';
      const grossR = hitInv ? -1 : Math.abs(row.target - entryPrice) / risk;
      await updateRow(db, row.id, {
        status: 'CLOSED', outcome, exit_t: b.t,
        exit_price: hitInv ? row.invalidation : row.target,
        gross_r: grossR, net_r: grossR - COST / risk,
      }, now);
      return { done: true, cursorT: b.t };
    }
    if (i === entryIdx + TIMEOUT_BARS) {
      const grossR = (buy ? b.c - entryPrice : entryPrice - b.c) / risk;
      await updateRow(db, row.id, {
        status: 'CLOSED', outcome: 'TIMEOUT', exit_t: b.t,
        exit_price: b.c, gross_r: grossR, net_r: grossR - COST / risk,
      }, now);
      return { done: true, cursorT: b.t };
    }
  }
  return { done: false, cursorT: row.decision_t };
}

async function processTf(db, tf, now) {
  const dur = TF_MS[tf];
  // H4 di-resample dari H1 (EA tidak mengirim H4); butuh 240 bar H4
  // = 960 candle H1 + ruang timeout, ambil 2.000. Konteks D1 dari
  // H1 yang sama (2.000 H1 = ~83 D1, cukup untuk bacaan >=60).
  const h1 = tf === 'M30' ? null : await fetchCandles(db, 'H1', 2000);
  const all = tf === 'H4' ? resample(h1, 240) : await fetchCandles(db, tf);
  const bars = all.filter((b) => b.t + dur <= now); // hanya bar close
  if (bars.length < WINDOW) return { tf, skipped: 'candle kurang' };

  let higherBars = null;
  if (tf === 'M30') higherBars = await fetchCandles(db, 'H1');
  else if (tf === 'H1') higherBars = resample(h1, 240);
  else higherBars = resample(h1, 1440);

  const state = await getState(db, tf);
  let cursor;
  if (!state) {
    // Mulai dari bar close terakhir saja; jangan backfill riwayat.
    cursor = bars.length >= 2 ? bars[bars.length - 2].t : 0;
    await setState(db, tf, cursor, now);
  } else {
    cursor = state.last_processed_t;
  }

  let created = 0;
  for (let guard = 0; guard < 200; guard++) {
    const active = await getActive(db, tf);
    if (active) {
      const adv = await advanceActive(db, active, bars, now);
      if (!adv.done) break;
      cursor = Math.max(cursor, adv.cursorT);
      await setState(db, tf, cursor, now);
      continue;
    }
    const idx = bars.findIndex((b) => b.t > cursor);
    if (idx < 0) break;
    const bar = bars[idx];
    if (idx < WINDOW - 1) {
      cursor = bar.t;
      await setState(db, tf, cursor, now);
      continue;
    }
    const decisionClose = bar.t + dur;
    const higherCandles = {};
    const hw = higherWindow(higherBars, HIGHER[tf].minutes, decisionClose);
    if (hw) higherCandles[HIGHER[tf].tf] = hw;
    const win = bars.slice(idx - WINDOW + 1, idx + 1);
    const res = analyst().analyze(win, {
      tf, zona: null, higherCandles, decisionClose,
    });
    const fp = res && res.filteredPlan;
    if (!fp || !fp.eligible) {
      cursor = bar.t;
      await setState(db, tf, cursor, now);
      continue;
    }
    await db
      .prepare(
        'INSERT OR IGNORE INTO plan_paper (symbol, tf, decision_t, ' +
          'decision_close, direction, status, plan_price, target, ' +
          'invalidation, swing_invalidation, atr, created_at, updated_at) ' +
          'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)'
      )
      .bind(SYMBOL, tf, bar.t, decisionClose, fp.direction,
        'WAITING_CONFIRM', fp.planPrice, fp.target, fp.invalidation,
        fp.swingInvalidation, res.atr, now, now)
      .run();
    created++;
    cursor = bar.t;
    await setState(db, tf, cursor, now);
    // Loop berikutnya memajukan paper yang baru dibuat bila bar
    // konfirmasi sudah tersedia (catch-up sesudah cron tertinggal).
  }
  return { tf, created, cursor };
}

/* Dipanggil cron tiap menit; kegagalan diisolasi pemanggil agar push
   alerts tidak terganggu. */
export async function runPlanPaper(env, nowMs) {
  const db = env[DB_BINDING];
  if (!db) throw new Error('D1 binding not found');
  const now = nowMs || Date.now();
  await ensurePlanPaperTables(db);
  const out = [];
  for (const tf of TFS) out.push(await processTf(db, tf, now));
  return out;
}

export function computePlanPaperStats(rows) {
  function summarize(list) {
    const closed = list.filter((r) => r.status === 'CLOSED');
    const rs = closed.map((r) => r.net_r).filter((v) => Number.isFinite(v));
    const n = closed.length;
    const wins = closed.filter((r) => r.outcome === 'TARGET').length;
    const total = rs.reduce((a, b) => a + b, 0);
    const gw = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0);
    const gl = -rs.filter((r) => r <= 0).reduce((a, b) => a + b, 0);
    let cum = 0;
    let peak = 0;
    let dd = 0;
    for (const r of rs) {
      cum += r;
      peak = Math.max(peak, cum);
      dd = Math.min(dd, cum - peak);
    }
    return {
      n,
      wr: n ? +(100 * wins / n).toFixed(1) : null,
      expectancy_r: n ? +(total / n).toFixed(4) : null,
      pf: gl > 0 ? +(gw / gl).toFixed(3) : null,
      total_r: +total.toFixed(2),
      max_dd_r: +dd.toFixed(2),
      waiting_confirm: list.filter((r) => r.status === 'WAITING_CONFIRM').length,
      open: list.filter((r) => r.status === 'OPEN').length,
      cancelled: list.filter((r) => r.status === 'CANCELLED').length,
    };
  }
  const sorted = (rows || []).slice()
    .sort((a, b) => a.decision_t - b.decision_t);
  return {
    label: 'Plan terfilter — kandidat edge, sedang diuji paper',
    total: summarize(sorted),
    per_tf: {
      M30: summarize(sorted.filter((r) => r.tf === 'M30')),
      H1: summarize(sorted.filter((r) => r.tf === 'H1')),
      H4: summarize(sorted.filter((r) => r.tf === 'H4')),
    },
  };
}

export async function handlePlanPaperStats(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== 'GET') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }
  // Internal: X-API-Key dengan secret EA/admin yang sudah ada, atau
  // X-Admin-Key pola admin. Tanpa secret terkonfigurasi = tertutup.
  const apiKey = request.headers.get('X-API-Key');
  const adminKey = request.headers.get('X-Admin-Key');
  const authorized =
    (env.API_SECRET && safeEqual(apiKey, env.API_SECRET)) ||
    (env.ADMIN_SECRET && (safeEqual(apiKey, env.ADMIN_SECRET) ||
      safeEqual(adminKey, env.ADMIN_SECRET)));
  if (!authorized) return json({ ok: false, error: 'unauthorized' }, 401);

  const db = env[DB_BINDING];
  if (!db) return json({ ok: false, error: 'D1 binding not found' }, 500);
  await ensurePlanPaperTables(db);
  const { results } = await db
    .prepare(
      'SELECT * FROM plan_paper WHERE symbol = ?1 ORDER BY decision_t ASC'
    )
    .bind(SYMBOL)
    .all();
  return json({ ok: true, symbol: SYMBOL, ...computePlanPaperStats(results || []) });
}

/* Agregat publik untuk panel Statistik Plan Terfilter (Paper).
   Hanya angka agregat satuan R — tanpa detail trade, level, atau
   harga. Tabel belum ada (Worker paper belum pernah jalan) = agregat
   kosong, bukan error. */
function publicAggregate(stats) {
  const pick = (x) => ({
    n: x.n,
    wr: x.wr,
    total_r: x.total_r,
    expectancy_r: x.expectancy_r,
    pf: x.pf,
    max_dd_r: x.max_dd_r,
    waiting_confirm: x.waiting_confirm,
    open: x.open,
  });
  return {
    label: 'Statistik Plan Terfilter (Paper)',
    sublabel: 'Kandidat edge M30/H1/H4 — hasil paper, bukan P/L asli',
    unit: 'R',
    total: pick(stats.total),
    per_tf: {
      M30: pick(stats.per_tf.M30),
      H1: pick(stats.per_tf.H1),
      H4: pick(stats.per_tf.H4),
    },
  };
}

export async function handlePlanPaperPublicStats(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== 'GET') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }
  const empty = () => json({
    ok: true, symbol: SYMBOL,
    ...publicAggregate(computePlanPaperStats([])),
  });
  const db = env[DB_BINDING];
  if (!db) return empty();
  let results;
  try {
    ({ results } = await db
      .prepare(
        'SELECT * FROM plan_paper WHERE symbol = ?1 ORDER BY decision_t ASC'
      )
      .bind(SYMBOL)
      .all());
  } catch (e) {
    if (/no such table/i.test(String(e && e.message || e))) return empty();
    throw e;
  }
  return json({
    ok: true, symbol: SYMBOL,
    ...publicAggregate(computePlanPaperStats(results || [])),
  });
}
