// signals-schema.js
// Self-migration tabel `signals` (trade EA asli) — pola sama seperti
// candles-endpoint.js / ai-performance-endpoint.js.
//
// Latar: `signals` adalah satu-satunya tabel yang tidak pernah dibuat oleh
// kode Worker; skemanya bergantung pada worker/schema.sql + migrasi manual
// (mis. worker/migration-profit.sql untuk kolom `profit`). Di D1 produksi
// 15 Des 2026 tabelnya skema lama: GET /api/signals (SELECT *) dan
// /api/signals-by-date (closed_at) jalan, tapi /api/trade-calendar dan
// /api/trade-equity HTTP 500 (error code: 1101) karena query-nya memakai
// kolom yang belum ada (profit/status/result/lot). POST /api/signal
// (INSERT/UPDATE) juga akan gagal dengan cara yang sama.
//
// ensureSignalsTable(env) dipanggil sebelum semua route yang menyentuh
// tabel signals: buat tabel bila belum ada, tambahkan kolom yang kurang
// di tempat (ALTER TABLE ADD COLUMN), buat index bila belum ada.
// Hasilnya di-cache per binding D1 (WeakMap) agar PRAGMA tidak jalan di
// setiap request; cache direset bila migrasi gagal agar bisa dicoba lagi.

// Kolom lengkap sesuai worker/schema.sql. Tipe untuk ADD COLUMN harus aman:
// SQLite melarang ADD COLUMN NOT NULL tanpa default konstan dan melarang
// default CURRENT_TIMESTAMP/ekspresi, jadi kolom teks lama ditambah sebagai
// TEXT nullable (baris lama terisi NULL, query kalender/equity sudah
// menangani NULL lewat COALESCE / IS NOT NULL).
export const SIGNALS_COLUMNS = {
  id: 'INTEGER',
  created_at: 'TEXT',
  symbol: 'TEXT',
  direction: 'TEXT',
  zone: 'TEXT',
  entry_price: 'REAL',
  sl: 'REAL',
  tp: 'REAL',
  lot: 'REAL',
  status: "TEXT DEFAULT 'RUNNING'",
  result: 'TEXT',
  close_reason: 'TEXT',
  closed_at: 'TEXT',
  profit: 'REAL',
  ticket: 'INTEGER',
  account_name: 'TEXT',
  magic: 'INTEGER',
};

const CREATE_TABLE =
  'CREATE TABLE IF NOT EXISTS signals (' +
  'id INTEGER PRIMARY KEY AUTOINCREMENT, ' +
  "created_at TEXT NOT NULL DEFAULT (datetime('now')), " +
  'symbol TEXT NOT NULL, direction TEXT NOT NULL, zone TEXT NOT NULL, ' +
  'entry_price REAL, sl REAL, tp REAL, lot REAL, ' +
  "status TEXT NOT NULL DEFAULT 'RUNNING', " +
  'result TEXT, close_reason TEXT, closed_at TEXT, profit REAL, ' +
  'ticket INTEGER, account_name TEXT, magic INTEGER)';

const INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_signals_created_at ON signals (created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_signals_ticket ON signals (ticket)',
  // v22 hemat D1: kalender/equity/by-date memfilter status+closed_at,
  // base_lot = MIN(lot) — tanpa index ini semua memindai tabel penuh.
  'CREATE INDEX IF NOT EXISTS idx_signals_status_closed ON signals (status, closed_at)',
  'CREATE INDEX IF NOT EXISTS idx_signals_closed ON signals (closed_at)',
  'CREATE INDEX IF NOT EXISTS idx_signals_lot ON signals (lot)',
];

const readyByDb = new WeakMap();

async function migrate(db) {
  await db.prepare(CREATE_TABLE).run();
  const { results } = await db.prepare('PRAGMA table_info(signals)').all();
  const existing = new Set((results || []).map((r) => r.name));
  for (const [col, type] of Object.entries(SIGNALS_COLUMNS)) {
    // id adalah PRIMARY KEY; tidak bisa ditambah lewat ALTER. Tabel lama
    // tanpa id tidak realistis (semua query ORDER BY id) — lewati saja.
    if (col === 'id' || existing.has(col)) continue;
    await db.prepare(`ALTER TABLE signals ADD COLUMN ${col} ${type}`).run();
  }
  for (const sql of INDEXES) {
    try {
      await db.prepare(sql).run();
    } catch (_) { /* index gagal tidak boleh menjatuhkan endpoint */ }
  }
}

// env = binding Worker (env.DB) atau objek D1 langsung (untuk tes).
export function ensureSignalsTable(env) {
  const db = env && env.DB ? env.DB : env;
  if (!db || typeof db.prepare !== 'function') {
    return Promise.reject(new Error('D1 binding DB missing'));
  }
  let ready = readyByDb.get(db);
  if (!ready) {
    ready = migrate(db).catch((e) => {
      readyByDb.delete(db); // gagal -> jangan cache, request berikut mencoba lagi
      throw e;
    });
    readyByDb.set(db, ready);
  }
  return ready;
}
