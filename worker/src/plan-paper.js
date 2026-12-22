// plan-paper.js — paper plan terfilter M5/M15/M30/H1/H4 (kandidat edge).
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
// - M5 (LAPORAN-PLAN-M5-M15.md): target tetap 2R, invalidasi swing
//   awal, konfirmasi <=6 bar, tren EMA M5+M15+M30 searah plan; arah
//   dari struktur/tren, bukan zona BR1/BR2. Kandidat tipis
//   (+0,038R, gagal spread $0,70) — label kandidat wajib.
// - M15: target likuiditas terdekat, invalidasi swing awal,
//   konfirmasi <=3 bar, sesi London/NY 15:00-23:59 WIB, tren EMA
//   M15+M30+H1 searah plan. Kandidat tipis (+0,032R, SELL negatif
//   di backtest, gagal spread $0,70).
// - Konfirmasi: body >=50% range, close searah melewati close
//   sebelumnya; batal bila target/invalidasi tersentuh duluan.
// - Satu paper aktif per simbol+TF, timeout 96 bar, bar menyentuh
//   dua level = kalah (invalidasi dihitung duluan).
//
// v27 BTCUSD (19 Des 2026): paper diproses untuk XAUUSD DAN BTCUSD
// pada batas TF yang sama, aturan kandidat PERSIS sama. Aturan itu
// hasil backtest EMAS — belum teruji di BTC; label statistik BTC
// wajib menyebutnya. Biaya spread dalam R per simbol:
//   XAUUSD $0,35 (asumsi backtest emas, tidak berubah).
//   BTCUSD $15 ASUMSI biaya (bukan data spread broker terukur):
//   dipilih sebagai estimasi wajar spread BTCUSD retail (orde
//   belasan dolar, jauh di atas $0,35 emas) agar R BTC tidak
//   terlihat lebih bagus dari kenyataan. Statistik BTC = R sesudah
//   biaya asumsi $15 ini; ganti konstanta COST_BY_SYMBOL bila user
//   memberi angka spread BTC brokernya, lalu label ikut berubah.
// Estimasi D1 rows read dua simbol: per simbol ~378 rb/hari
// (M5 860x288 + M15 860x96 + M30 610x48 + H1 360x24 + H4 1.600x6),
// dua simbol ~756 rb/hari; + TickWatcher ~107 rb + cron push
// ~1,5 rb + frontend per jam-tab ~1 rb = total tetap server
// ~0,87 jt/hari, jauh di bawah limit gratis 5 jt/hari. BTC jalan
// 24/7 tidak menambah di luar hitungan ini (interval TF sudah
// dihitung 24 jam penuh).
// Mesin analisa: ai-analyst-engine.js (salinan frontend/js/ai-analyst.js,
// satu sumber kebenaran — lihat header file itu).
//
// v33 notifikasi sinyal (permintaan eksplisit user 21 Des 2026):
// transisi WAITING_CONFIRM -> OPEN (lolos filter + konfirmasi)
// mengirim push sekali per simbol+TF+decision_t ke subscriber yang
// sama dengan alert zona. Klaim atomik signal_notified_at sebelum
// kirim (at-most-once; cron ulang/restart tidak mengirim ulang),
// sinyal OPEN lama ditandai saat kolom ditambah (tidak retroaktif),
// menunggu saja tidak notif, sinyal yang sudah tertutup dalam
// catch-up yang sama tidak dinotif basi. Kegagalan push diisolasi,
// paper tidak gagal. Biaya D1 per sinyal: 1 update klaim + 1 upsert
// push_last + baca push_subs (sebesar jumlah subscriber, sama
// seperti alert zona); frekuensi sinyal kandidat ~20/bln/TF/simbol
// (M5 ~96/bln) = orde ratusan writes/bulan, bukan per menit.
// v37 cakupan notif (perintah user 21 Des 2026): BTCUSD hanya
// M15/M30/H1/H4 yang di-push, BTCUSD M5 TIDAK dinotif. XAUUSD tetap
// M5-M30/H1/H4 semua. Hanya gerbang push: sinyal BTC M5 tetap tampil
// panel/chart, paper + statistik tetap dicatat. Klaim dedupe tetap
// ditulis untuk BTC M5 agar tidak terkirim retroaktif belakangan.
//
// v22 hemat D1 row reads (17 Des 2026 D1 kena limit 5 jt rows/hari):
// cron tetap tiap menit (push), tetapi paper hanya diproses pada
// menit sesudah batas close TF-nya (M5 tiap 5 mnt, M15 15, M30 30,
// H1 60, H4 240; offset +1 menit agar candle close sempat terkirim
// EA). Aturan/keputusan paper tidak berubah — kursor catch-up tetap
// memproses semua bar yang belum diproses. Jendela candle yang dibaca
// dipangkas ke kebutuhan nyata (360 bar TF + 250 bar konteks).

import './ai-analyst-engine.js';
import { notifyFilteredSignals } from './push-alerts.js';

const DB_BINDING = 'DB';
export const PAPER_SYMBOLS = ['XAUUSD', 'BTCUSD'];
const SYMBOL = 'XAUUSD'; // default kompatibel mundur (tanpa ?symbol=)
// Asumsi biaya spread per simbol (lihat header): BTC $15 = asumsi,
// bukan data terukur; statistik R BTC sesudah biaya ini.
export const COST_BY_SYMBOL = { XAUUSD: 0.35, BTCUSD: 15 };
export function normalizePaperSymbol(raw) {
  let sym = String(raw || '').trim().toUpperCase();
  if (sym.includes('.')) sym = sym.split('.')[0];
  const m = sym.match(/^([A-Z0-9]{6})[MC]$/);
  if (m) sym = m[1];
  return sym;
}
// null = parameter tidak ada (default XAUUSD); simbol tak didukung
// dikembalikan apa adanya agar handler menjawab 400.
function symbolParam(request) {
  const raw = new URL(request.url).searchParams.get('symbol');
  if (raw == null || raw === '') return SYMBOL;
  const sym = normalizePaperSymbol(raw);
  return PAPER_SYMBOLS.includes(sym) ? sym : null;
}
const SYMBOL_ERROR =
  'symbol tidak didukung (hanya XAUUSD/BTCUSD; suffix m/c/.pro dinormalisasi)';
const TFS = ['M5', 'M15', 'M30', 'H1', 'H4'];
const TF_MS = {
  M5: 5 * 60 * 1000, M15: 15 * 60 * 1000, M30: 30 * 60 * 1000,
  H1: 60 * 60 * 1000, H4: 240 * 60 * 1000, D1: 1440 * 60 * 1000,
};
// Konteks TF besar per TF paper (filter H4 sendiri tidak memakai
// konteks, definisi backtest; M5/M15 memakainya untuk tren EMA).
const HIGHER = {
  M5: [{ tf: 'M15', minutes: 15 }, { tf: 'M30', minutes: 30 }],
  M15: [{ tf: 'M30', minutes: 30 }, { tf: 'H1', minutes: 60 }],
  M30: [{ tf: 'H1', minutes: 60 }],
  H1: [{ tf: 'H4', minutes: 240 }],
  H4: [{ tf: 'D1', minutes: 1440 }],
};
const CONFIRM_WAIT_BY_TF = { M5: 6, M15: 3, M30: 3, H1: 3, H4: 3 };
const WINDOW = 240;
const TIMEOUT_BARS = 96;
const COST = COST_BY_SYMBOL.XAUUSD; // kompat: biaya emas

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-API-Key, X-Admin-Key',
  'Cache-Control': 'no-store',
};

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS, ...extraHeaders },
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

const readyByDb = new WeakMap();
export function ensurePlanPaperTables(db) {
  let ready = readyByDb.get(db);
  if (!ready) {
    ready = migratePlanPaperTables(db).catch((e) => {
      readyByDb.delete(db);
      throw e;
    });
    readyByDb.set(db, ready);
  }
  return ready;
}

async function migratePlanPaperTables(db) {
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
        'signal_notified_at INTEGER, ' +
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
    signal_notified_at: 'INTEGER',
  };
  for (const [col, type] of Object.entries(expected)) {
    if (!existing.has(col)) {
      await db.prepare(`ALTER TABLE plan_paper ADD COLUMN ${col} ${type}`).run();
      if (col === 'signal_notified_at') {
        // v33: sinyal yang sudah OPEN sebelum fitur ini ada tidak
        // dinotif retroaktif — tandai seolah sudah dinotif.
        await db.prepare(
          "UPDATE plan_paper SET signal_notified_at = ?1 " +
          "WHERE status = 'OPEN' AND signal_notified_at IS NULL"
        ).bind(Date.now()).run();
      }
    }
  }
  // v22: index agar getActive + statistik tidak memindai seluruh tabel.
  for (const sql of [
    'CREATE INDEX IF NOT EXISTS idx_plan_paper_active ' +
      'ON plan_paper (symbol, tf, status, decision_t)',
    'CREATE INDEX IF NOT EXISTS idx_plan_paper_stats ' +
      'ON plan_paper (symbol, decision_t)',
    'CREATE INDEX IF NOT EXISTS idx_plan_paper_history ' +
      'ON plan_paper (symbol, status, exit_t)',
    // v39: card Sinyal Running — satu query status+TF semua simbol.
    'CREATE INDEX IF NOT EXISTS idx_plan_paper_running ' +
      'ON plan_paper (status, tf, decision_t)',
  ]) {
    try { await db.prepare(sql).run(); } catch (_) { /* jangan jatuhkan cron */ }
  }
}

// v22: batas baca candle per proses TF. Kebutuhan nyata: jendela
// analisa 240 bar + memajukan paper aktif (konfirmasi <=6 + timeout
// 96 bar) = 342; 360 memberi margin. Konteks TF besar cukup 250
// (jendela higherWindow 240 + margin).
const MAIN_BARS = 360;
const CONTEXT_BARS = 250;
const H1_FOR_H4_BARS = 1600; // 360 bar H4 = 1.440 H1 + konteks D1

async function fetchCandles(db, symbol, tf, limit = MAIN_BARS) {
  const { results } = await db
    .prepare(
      'SELECT t, o, h, l, c FROM candles WHERE symbol = ?1 AND tf = ?2 ' +
        'ORDER BY t DESC LIMIT ?3'
    )
    .bind(symbol, tf, limit)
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

async function getState(db, symbol, tf) {
  return db
    .prepare(
      'SELECT last_processed_t FROM plan_paper_state ' +
        'WHERE symbol = ?1 AND tf = ?2'
    )
    .bind(symbol, tf)
    .first();
}

async function setState(db, symbol, tf, lastProcessedT, now) {
  await db
    .prepare(
      'INSERT INTO plan_paper_state (symbol, tf, last_processed_t, updated_at) ' +
        'VALUES (?1, ?2, ?3, ?4) ON CONFLICT(symbol, tf) DO UPDATE SET ' +
        'last_processed_t = excluded.last_processed_t, ' +
        'updated_at = excluded.updated_at'
    )
    .bind(symbol, tf, lastProcessedT, now)
    .run();
}

async function getActive(db, symbol, tf) {
  return db
    .prepare(
      'SELECT id, symbol, tf, decision_t, direction, status, plan_price, ' +
        'target, invalidation, swing_invalidation, entry_t, entry_price, ' +
        'signal_notified_at ' +
        'FROM plan_paper ' +
        'WHERE symbol = ?1 AND tf = ?2 ' +
        "AND status IN ('WAITING_CONFIRM', 'OPEN') " +
        'ORDER BY decision_t ASC LIMIT 1'
    )
    .bind(symbol, tf)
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
  const cost = COST_BY_SYMBOL[normalizePaperSymbol(row.symbol)] ?? COST;
  const A = analyst();
  const buy = row.direction === 'BUY';
  const idxByT = new Map(bars.map((b, i) => [b.t, i]));
  let status = row.status;
  let entryT = row.entry_t;
  let entryPrice = row.entry_price;
  // v33: terisi hanya pada transisi menunggu -> OPEN di panggilan ini.
  let openedSignal = null;

  if (status === 'WAITING_CONFIRM') {
    const decisionIdx = idxByT.get(row.decision_t);
    if (decisionIdx == null) {
      // Bar keputusan sudah di luar jendela baca (cron lama mati):
      // jangan macet WAITING selamanya — batalkan no-confirm bila
      // jendela konfirmasi jelas sudah lewat menurut bar terakhir.
      const lastBar = bars[bars.length - 1];
      const wait = CONFIRM_WAIT_BY_TF[row.tf] || 3;
      if (lastBar && lastBar.t > row.decision_t + wait * TF_MS[row.tf]) {
        await updateRow(db, row.id, {
          status: 'CANCELLED', outcome: 'NO_CONFIRM',
          exit_t: lastBar.t, exit_price: lastBar.c,
        }, now);
        return { done: true, cursorT: lastBar.t, openedSignal };
      }
      return { done: false, cursorT: row.decision_t, openedSignal };
    }
    const confirmWait = CONFIRM_WAIT_BY_TF[row.tf] || 3;
    for (let j = decisionIdx + 1;
      j <= Math.min(decisionIdx + confirmWait, bars.length - 1); j++) {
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
        openedSignal = { id: row.id, symbol: row.symbol, tf: row.tf,
          decision_t: row.decision_t, direction: row.direction,
          entry_t: entryT, entry_price: entryPrice,
          target: row.target, invalidation: row.invalidation };
        await updateRow(db, row.id, {
          status: 'OPEN', entry_t: entryT, entry_price: entryPrice,
        }, now);
        break;
      }
      if (j === decisionIdx + confirmWait) {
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
  if (entryIdx == null) {
    // Entry di luar jendela baca + timeout 96 bar sudah lewat:
    // tutup TIMEOUT di close bar terakhir, jangan macet OPEN
    // selamanya di statistik (bug status terbuka basi).
    const lastBar = bars[bars.length - 1];
    if (lastBar && entryT != null &&
        lastBar.t >= entryT + TIMEOUT_BARS * TF_MS[row.tf]) {
      const risk0 = Math.abs(entryPrice - row.invalidation);
      const grossR = risk0 > 0
        ? (buy ? lastBar.c - entryPrice : entryPrice - lastBar.c) / risk0 : 0;
      await updateRow(db, row.id, {
        status: 'CLOSED', outcome: 'TIMEOUT', exit_t: lastBar.t,
        exit_price: lastBar.c, gross_r: grossR,
        net_r: grossR - (risk0 > 0 ? cost / risk0 : 0),
      }, now);
      return { done: true, cursorT: lastBar.t };
    }
    return { done: false, cursorT: row.decision_t };
  }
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
        gross_r: grossR, net_r: grossR - cost / risk,
      }, now);
      return { done: true, cursorT: b.t, openedSignal };
    }
    if (i === entryIdx + TIMEOUT_BARS) {
      const grossR = (buy ? b.c - entryPrice : entryPrice - b.c) / risk;
      await updateRow(db, row.id, {
        status: 'CLOSED', outcome: 'TIMEOUT', exit_t: b.t,
        exit_price: b.c, gross_r: grossR, net_r: grossR - cost / risk,
      }, now);
      return { done: true, cursorT: b.t, openedSignal };
    }
  }
  return { done: false, cursorT: row.decision_t, openedSignal };
}

/* v37 gerbang cakupan notif mapping: BTCUSD M5 tidak di-push
   (perintah user 21 Des 2026, BTC hanya M15 ke atas); XAUUSD semua
   TF M5-H4 tetap. Hanya push yang digerbang — paper/statistik/
   panel sinyal BTC M5 tidak berubah. */
export function filteredNotifyAllowed(symbol, tf) {
  return !(normalizePaperSymbol(symbol) === 'BTCUSD' && tf === 'M5');
}

/* v33 klaim notif sekali per sinyal: update hanya bila belum pernah
   diklaim. Mengembalikan true bila panggilan ini yang mengklaim. */
async function claimSignalNotification(db, signal, now) {
  const res = await db.prepare(
    'UPDATE plan_paper SET signal_notified_at = ?1 ' +
    'WHERE id = ?2 AND signal_notified_at IS NULL'
  ).bind(now, signal.id).run();
  return Boolean(res && res.meta && res.meta.changes === 1);
}

async function processTf(db, symbol, tf, now, notifyQueue) {
  const dur = TF_MS[tf];
  // H4 di-resample dari H1 (EA tidak mengirim H4); v22 ambil 1.600
  // candle H1 = 400 bar H4 (jendela 240 + timeout 96 + margin) dan
  // ~66 bar D1 untuk konteks. H1 memakai jendela utama 360.
  const needH1 = tf === 'H1' || tf === 'H4';
  // v32: H1 juga ambil 1.600 bar H1 agar konteks H4 = 240 bar sama
  // seperti frontend/backtest (dulu 360 H1 = konteks H4 hanya ~90
  // bar, keselarasan H4 bisa beda dari panel). Biaya +1.240 baris
  // baca/jam/simbol, jauh di bawah limit. Bar utama H1 tetap 360
  // terakhir dari fetch yang sama.
  const h1 = needH1
    ? await fetchCandles(db, symbol, 'H1', H1_FOR_H4_BARS)
    : null;
  const all = tf === 'H4' ? resample(h1, 240)
    : tf === 'H1' ? h1.slice(-MAIN_BARS)
    : await fetchCandles(db, symbol, tf);
  const bars = all.filter((b) => b.t + dur <= now); // hanya bar close
  if (bars.length < WINDOW) return { symbol, tf, skipped: 'candle kurang' };

  const higherBarsByTf = {};
  for (const h of HIGHER[tf]) {
    higherBarsByTf[h.tf] = h.tf === 'H4' ? resample(h1, 240)
      : h.tf === 'D1' ? resample(h1, 1440)
      : await fetchCandles(db, symbol, h.tf, CONTEXT_BARS);
  }

  const state = await getState(db, symbol, tf);
  let cursor;
  if (!state) {
    // Mulai dari bar close terakhir saja; jangan backfill riwayat.
    cursor = bars.length >= 2 ? bars[bars.length - 2].t : 0;
    await setState(db, symbol, tf, cursor, now);
  } else {
    cursor = state.last_processed_t;
  }

  let created = 0;
  for (let guard = 0; guard < 200; guard++) {
    const active = await getActive(db, symbol, tf);
    if (active) {
      const adv = await advanceActive(db, active, bars, now);
      if (adv.openedSignal) {
        // Klaim dulu (dedupe keras). Sinyal yang dalam catch-up yang
        // sama sudah tertutup tidak dinotif basi; yang masih OPEN
        // masuk antrean push runPlanPaper (digabung bila >1).
        // v37: BTCUSD M5 tetap diklaim (agar tidak retroaktif) tetapi
        // tidak masuk antrean push.
        try {
          const claimed = await claimSignalNotification(db, adv.openedSignal, now);
          if (claimed && !adv.done && notifyQueue &&
              filteredNotifyAllowed(symbol, tf)) {
            notifyQueue.push(adv.openedSignal);
          }
        } catch (e) {
          console.log('PLAN PAPER NOTIF CLAIM ERROR:', e && e.message);
        }
      }
      if (!adv.done) break;
      cursor = Math.max(cursor, adv.cursorT);
      await setState(db, symbol, tf, cursor, now);
      continue;
    }
    const idx = bars.findIndex((b) => b.t > cursor);
    if (idx < 0) break;
    const bar = bars[idx];
    if (idx < WINDOW - 1) {
      cursor = bar.t;
      await setState(db, symbol, tf, cursor, now);
      continue;
    }
    const decisionClose = bar.t + dur;
    const higherCandles = {};
    for (const h of HIGHER[tf]) {
      const hw = higherWindow(higherBarsByTf[h.tf], h.minutes, decisionClose);
      if (hw) higherCandles[h.tf] = hw;
    }
    const win = bars.slice(idx - WINDOW + 1, idx + 1);
    const res = analyst().analyze(win, {
      symbol, tf, zona: null, higherCandles, decisionClose,
      skipFilteredSignal: true,
    });
    const fp = res && res.filteredPlan;
    if (!fp || !fp.eligible) {
      cursor = bar.t;
      await setState(db, symbol, tf, cursor, now);
      continue;
    }
    await db
      .prepare(
        'INSERT OR IGNORE INTO plan_paper (symbol, tf, decision_t, ' +
          'decision_close, direction, status, plan_price, target, ' +
          'invalidation, swing_invalidation, atr, created_at, updated_at) ' +
          'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)'
      )
      .bind(symbol, tf, bar.t, decisionClose, fp.direction,
        'WAITING_CONFIRM', fp.planPrice, fp.target, fp.invalidation,
        fp.swingInvalidation, res.atr, now, now)
      .run();
    created++;
    cursor = bar.t;
    await setState(db, symbol, tf, cursor, now);
    // Loop berikutnya memajukan paper yang baru dibuat bila bar
    // konfirmasi sudah tersedia (catch-up sesudah cron tertinggal).
  }
  return { symbol, tf, created, cursor };
}

/* TF yang jatuh tempo diproses pada menit ini: 1 menit sesudah batas
   close TF (EA feeder mengirim candle close dalam <60 dtk). Di luar
   menit itu paper tidak menyentuh D1 sama sekali. Cron yang terlewat
   (deploy/outage) tertangkap proses berikutnya lewat kursor. */
export function duePlanPaperTfs(nowMs) {
  const minute = Math.floor(nowMs / 60000);
  return TFS.filter((tf) => minute % (TF_MS[tf] / 60000) === 1);
}

/* Dipanggil cron tiap menit; kegagalan diisolasi pemanggil agar push
   alerts tidak terganggu. v22: hanya TF jatuh tempo yang diproses. */
export async function runPlanPaper(env, nowMs) {
  const db = env[DB_BINDING];
  if (!db) throw new Error('D1 binding not found');
  const now = nowMs || Date.now();
  const due = duePlanPaperTfs(now);
  if (!due.length) return [];
  await ensurePlanPaperTables(db);
  const out = [];
  const notifyQueue = [];
  try {
    // Kedua simbol pada batas TF yang sama; state/paper terpisah per
    // simbol+TF di D1 (UNIQUE(symbol,tf,decision_t)).
    for (const symbol of PAPER_SYMBOLS) {
      for (const tf of due) {
        out.push(await processTf(db, symbol, tf, now, notifyQueue));
      }
    }
  } finally {
    // v33: satu push per cron (digabung bila beberapa sinyal muncul
    // bersamaan, push_last hanya satu baris). Gagal push tidak
    // menggagalkan paper/cron.
    if (notifyQueue.length) {
      try {
        const push = await notifyFilteredSignals(env, db, notifyQueue, now);
        out.push({ push });
      } catch (e) {
        console.log('PLAN PAPER PUSH ERROR:', e && e.message);
        out.push({ push: { error: String(e && e.message || e) } });
      }
    }
  }
  return out;
}

export function computePlanPaperStats(rows, symbol) {
  const sym = normalizePaperSymbol(symbol || SYMBOL);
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
    label: sym === 'BTCUSD'
      ? 'Plan terfilter BTCUSD — aturan dari emas, belum terbukti di BTC'
      : 'Plan terfilter — kandidat edge',
    total: summarize(sorted),
    per_tf: {
      M5: summarize(sorted.filter((r) => r.tf === 'M5')),
      M15: summarize(sorted.filter((r) => r.tf === 'M15')),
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

  const symbol = symbolParam(request);
  if (!symbol) return json({ ok: false, error: SYMBOL_ERROR }, 400);
  const db = env[DB_BINDING];
  if (!db) return json({ ok: false, error: 'D1 binding not found' }, 500);
  await ensurePlanPaperTables(db);
  const { results } = await db
    .prepare(
      'SELECT tf, decision_t, status, outcome, net_r FROM plan_paper ' +
        'WHERE symbol = ?1 ORDER BY decision_t ASC'
    )
    .bind(symbol)
    .all();
  return json({ ok: true, symbol,
    cost_assumption_usd: COST_BY_SYMBOL[symbol],
    ...computePlanPaperStats(results || [], symbol) });
}

/* Agregat publik untuk panel Statistik Plan Terfilter (Paper).
   Hanya angka agregat satuan R — tanpa detail trade, level, atau
   harga. Tabel belum ada (Worker paper belum pernah jalan) = agregat
   kosong, bukan error.
   v30 (permintaan user 20 Des 2026): baris M5 dihilangkan dari panel
   dan total panel hanya M15/M30/H1/H4. Sinyal plan terfilter M5 di
   chart + pencatatan paper internal M5 TIDAK dihapus, data lama
   tidak dihapus; statistik internal (berkunci) tetap memuat M5. */
function publicAggregate(stats, symbol) {
  const sym = normalizePaperSymbol(symbol || SYMBOL);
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
    label: 'Statistik Plan Terfilter',
    sublabel: sym === 'BTCUSD'
      ? 'BTCUSD: aturan dari emas, belum terbukti di BTC — ' +
        'sesudah asumsi biaya spread BTC'
      : 'Kandidat edge M15/M30/H1/H4',
    unit: 'R',
    cost_assumption_usd: COST_BY_SYMBOL[sym],
    total: pick(stats.total),
    per_tf: {
      M15: pick(stats.per_tf.M15),
      M30: pick(stats.per_tf.M30),
      H1: pick(stats.per_tf.H1),
      H4: pick(stats.per_tf.H4),
    },
  };
}

// v22: agregat publik di-cache di memori isolate 5 menit — panel
// frontend refresh 5 menit/tab, D1 tidak dibaca tiap tab/request.
const publicStatsCacheByDb = new WeakMap();
const PUBLIC_STATS_TTL_MS = 5 * 60 * 1000;

export async function handlePlanPaperPublicStats(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== 'GET') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }
  // ?symbol=BTCUSD untuk statistik BTC terpisah; tanpa parameter =
  // XAUUSD (kompatibel mundur). Statistik dua simbol tidak dicampur.
  const symbol = symbolParam(request);
  if (!symbol) return json({ ok: false, error: SYMBOL_ERROR }, 400);
  const dbForCache = env[DB_BINDING];
  const cacheBySymbol = dbForCache && publicStatsCacheByDb.get(dbForCache);
  const cachedStats = cacheBySymbol && cacheBySymbol[symbol];
  if (cachedStats && Date.now() - cachedStats.at < PUBLIC_STATS_TTL_MS) {
    return json(cachedStats.body, 200,
      { 'Cache-Control': 'public, max-age=300' });
  }
  const empty = () => json({
    ok: true, symbol,
    ...publicAggregate(computePlanPaperStats([], symbol), symbol),
  }, 200, { 'Cache-Control': 'public, max-age=300' });
  const db = env[DB_BINDING];
  if (!db) return empty();
  let results;
  try {
    ({ results } = await db
      .prepare(
        'SELECT tf, decision_t, status, outcome, net_r FROM plan_paper ' +
          'WHERE symbol = ?1 ORDER BY decision_t ASC'
      )
      .bind(symbol)
      .all());
  } catch (e) {
    if (/no such table/i.test(String(e && e.message || e))) return empty();
    throw e;
  }
  // Total panel tanpa M5: hitung agregat publik dari baris non-M5 saja.
  const body = {
    ok: true, symbol,
    ...publicAggregate(
      computePlanPaperStats((results || []).filter((r) => r.tf !== 'M5'), symbol),
      symbol),
  };
  if (dbForCache) {
    const bySymbol = publicStatsCacheByDb.get(dbForCache) || {};
    bySymbol[symbol] = { at: Date.now(), body };
    publicStatsCacheByDb.set(dbForCache, bySymbol);
  }
  return json(body, 200, { 'Cache-Control': 'public, max-age=300' });
}

/* Sinyal plan terfilter aktif per simbol+TF untuk panel/chart
   (v32, bug 20 Des 2026: statistik "H1 1 terbuka" tetapi panel
   tidak menampilkan SINYAL PLAN TERFILTER karena frontend menebak
   ulang dari candle dan hasilnya beda dari paper server). Level
   ini memang yang ditampilkan kartu sinyal ke member; hanya baris
   WAITING_CONFIRM/OPEN, tanpa histori/detail trade lain. */
export async function handlePlanPaperActive(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== 'GET') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }
  const symbol = symbolParam(request);
  if (!symbol) return json({ ok: false, error: SYMBOL_ERROR }, 400);
  const tf = String(new URL(request.url).searchParams.get('tf') || '')
    .toUpperCase();
  if (!TFS.includes(tf)) {
    return json({ ok: false, error: 'tf tidak didukung (M5/M15/M30/H1/H4)' }, 400);
  }
  const db = env[DB_BINDING];
  if (!db) return json({ ok: true, symbol, tf, active: null });
  let row = null;
  try {
    row = await getActive(db, symbol, tf);
  } catch (e) {
    if (/no such table/i.test(String(e && e.message || e))) {
      return json({ ok: true, symbol, tf, active: null });
    }
    throw e;
  }
  const active = row ? {
    state: row.status === 'OPEN' ? 'active' : 'waiting',
    symbol: row.symbol, tf: row.tf, direction: row.direction,
    decisionT: row.decision_t, planPrice: row.plan_price,
    target: row.target, invalidation: row.invalidation,
    swingInvalidation: row.swing_invalidation,
    entry: row.entry_price, entryT: row.entry_t,
    confirmWaitBars: CONFIRM_WAIT_BY_TF[row.tf] || 3,
    targetLabel: row.tf === 'M5' ? '2R'
      : row.tf === 'M15' ? 'likuiditas terdekat' : '1,5R',
    source: 'server',
  } : null;
  return json({ ok: true, symbol, tf, active }, 200,
    { 'Cache-Control': 'public, max-age=30' });
}

/* Histori publik sinyal terfilter selesai untuk kalender Trade
   Performance (v38 launch, keputusan user 21 Des 2026: kalender
   isinya sinyal terfilter saja sesuai harinya). Hanya sinyal
   CLOSED M15/M30/H1/H4 (samakan panel statistik, M5 tidak tampil),
   dikelompokkan frontend per hari WIB tanggal selesai (exit_t).
   Field tampil saja. Query rentang exit_t terindeks + cache
   memori 5 menit per simbol+bulan (hemat D1). */
const publicHistoryCacheByDb = new WeakMap();
const WIB_MS = 7 * 60 * 60 * 1000;
export function wibDayKey(ms) {
  const d = new Date(Number(ms) + WIB_MS);
  return d.getUTCFullYear() + '-' +
    String(d.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(d.getUTCDate()).padStart(2, '0');
}
export async function handlePlanPaperPublicHistory(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== 'GET') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }
  const symbol = symbolParam(request);
  if (!symbol) return json({ ok: false, error: SYMBOL_ERROR }, 400);
  const monthParam = String(new URL(request.url).searchParams.get('month') || '');
  const m = monthParam.match(/^(\d{4})-(\d{2})$/);
  const nowWib = new Date(Date.now() + WIB_MS);
  const year = m ? Number(m[1]) : nowWib.getUTCFullYear();
  const month = m ? Number(m[2]) : nowWib.getUTCMonth() + 1;
  if (!(month >= 1 && month <= 12) || !(year >= 2020 && year <= 2100)) {
    return json({ ok: false, error: 'month tidak valid (YYYY-MM)' }, 400);
  }
  const monthKey = year + '-' + String(month).padStart(2, '0');
  const startMs = Date.UTC(year, month - 1, 1) - WIB_MS;
  const endMs = Date.UTC(year, month, 1) - WIB_MS;
  const db = env[DB_BINDING];
  const cacheKey = symbol + '|' + monthKey;
  const cacheByKey = db && publicHistoryCacheByDb.get(db);
  const cached = cacheByKey && cacheByKey[cacheKey];
  if (cached && Date.now() - cached.at < PUBLIC_STATS_TTL_MS) {
    return json(cached.body, 200, { 'Cache-Control': 'public, max-age=300' });
  }
  const empty = { ok: true, symbol, month: monthKey, unit: 'R', signals: [] };
  if (!db) return json(empty, 200, { 'Cache-Control': 'public, max-age=300' });
  let results;
  try {
    ({ results } = await db.prepare(
      'SELECT tf, direction, entry_price, invalidation, target, ' +
        'outcome, net_r, exit_t FROM plan_paper ' +
        "WHERE symbol = ?1 AND status = 'CLOSED' " +
        "AND tf IN ('M15','M30','H1','H4') " +
        'AND exit_t >= ?2 AND exit_t < ?3 ORDER BY exit_t ASC'
    ).bind(symbol, startMs, endMs).all());
  } catch (e) {
    if (/no such table/i.test(String(e && e.message || e))) {
      return json(empty, 200, { 'Cache-Control': 'public, max-age=300' });
    }
    throw e;
  }
  const body = {
    ok: true, symbol, month: monthKey, unit: 'R',
    signals: (results || []).map((r) => ({
      symbol, tf: r.tf, direction: r.direction,
      entry: r.entry_price, stop: r.invalidation, target: r.target,
      outcome: r.outcome, net_r: r.net_r, exit_t: r.exit_t,
      day: wibDayKey(r.exit_t),
    })),
  };
  const byKey = publicHistoryCacheByDb.get(db) || {};
  byKey[cacheKey] = { at: Date.now(), body };
  publicHistoryCacheByDb.set(db, byKey);
  return json(body, 200, { 'Cache-Control': 'public, max-age=300' });
}

/* Sinyal terfilter running untuk card Sinyal Running (v39,
   permintaan user 22 Des 2026, mengisi area LIVE EXECUTION).
   Semua simbol XAUUSD+BTCUSD, TF M15/M30/H1/H4 saja (M5 tidak,
   konsisten kalender/statistik launch), status aktif (OPEN, sudah
   konfirmasi) + menunggu konfirmasi (WAITING_CONFIRM) dibedakan.
   Satu query terindeks status+TF + cache memori 45 detik (hemat
   D1/request; frontend poll maks 1x/menit berhenti tab hidden).
   Field tampil saja, label launch tanpa kata uji/paper. */
const runningCacheByDb = new WeakMap();
const RUNNING_TTL_MS = 45 * 1000;
export function runningSignalView(row) {
  const entry = row.entry_price != null ? row.entry_price : row.plan_price;
  const risk = Math.abs(entry - row.invalidation);
  const reward = Math.abs(row.target - entry);
  return {
    state: row.status === 'OPEN' ? 'active' : 'waiting',
    symbol: row.symbol, tf: row.tf, direction: row.direction,
    decision_t: row.decision_t, entry_t: row.entry_t,
    plan_price: row.plan_price, entry: row.entry_price,
    level_acuan: entry, stop: row.invalidation,
    invalidation: row.invalidation, target: row.target,
    rr: risk > 0 ? +(reward / risk).toFixed(2) : null,
    target_label: row.tf === 'M15' ? 'likuiditas terdekat' : '1,5R',
  };
}
export async function handlePlanPaperRunning(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== 'GET') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }
  const db = env[DB_BINDING];
  const cached = db && runningCacheByDb.get(db);
  if (cached && Date.now() - cached.at < RUNNING_TTL_MS) {
    return json(cached.body, 200, { 'Cache-Control': 'public, max-age=45' });
  }
  const empty = { ok: true, label: 'Sinyal Running',
    sublabel: 'Sinyal terfilter kandidat edge M15/M30/H1/H4 — ' +
      'BTCUSD aturan dari emas, belum terbukti di BTC',
    signals: [] };
  if (!db) return json(empty, 200, { 'Cache-Control': 'public, max-age=45' });
  let results;
  try {
    ({ results } = await db.prepare(
      'SELECT symbol, tf, decision_t, direction, status, plan_price, ' +
        'target, invalidation, entry_t, entry_price FROM plan_paper ' +
        "WHERE status IN ('OPEN', 'WAITING_CONFIRM') " +
        "AND tf IN ('M15','M30','H1','H4') " +
        "AND symbol IN ('XAUUSD','BTCUSD') " +
        'ORDER BY decision_t DESC LIMIT 16'
    ).all());
  } catch (e) {
    if (/no such table/i.test(String(e && e.message || e))) {
      return json(empty, 200, { 'Cache-Control': 'public, max-age=45' });
    }
    throw e;
  }
  /* v41: harga terakhir per simbol untuk hasil berjalan card
     (floating R). Satu query ringan candle M1 terbaru per simbol
     (index symbol+tf+t), ikut cache 45 detik yang sama.
     v42: tiap cabang UNION ALL wajib subquery — SQLite menolak
     ORDER BY/LIMIT di cabang sebelum UNION ALL tanpa kurung
     ("ORDER BY clause should come after UNION ALL"), dan catch di
     bawah mengosongkan prices sehingga hasil berjalan kosong live
     walau candle M1 ada. */
  let prices = {};
  try {
    const pr = await db.prepare(
      'SELECT * FROM (SELECT symbol, t, c, updated_at FROM candles ' +
        "WHERE tf = 'M1' AND symbol = 'XAUUSD' ORDER BY t DESC LIMIT 1) " +
        'UNION ALL ' +
        'SELECT * FROM (SELECT symbol, t, c, updated_at FROM candles ' +
        "WHERE tf = 'M1' AND symbol = 'BTCUSD' ORDER BY t DESC LIMIT 1)"
    ).all();
    for (const r of (pr.results || [])) {
      prices[r.symbol] = { price: r.c, t: r.t, updated_at: r.updated_at };
    }
  } catch (e) { prices = {}; }
  const signals = (results || []).map(runningSignalView)
    .sort((a, b) => (a.state === b.state
      ? b.decision_t - a.decision_t
      : a.state === 'active' ? -1 : 1));
  const body = { ...empty, signals, prices, server_time: Date.now(),
    active: signals.filter((x) => x.state === 'active').length,
    waiting: signals.filter((x) => x.state === 'waiting').length };
  runningCacheByDb.set(db, { at: Date.now(), body });
  return json(body, 200, { 'Cache-Control': 'public, max-age=45' });
}
