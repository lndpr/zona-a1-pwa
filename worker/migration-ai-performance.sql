-- Migrasi tabel paper trade Analis AI (idempotent, aman diulang).
-- Endpoint /api/ai-performance juga membuat tabel ini otomatis saat
-- pertama dipanggil, jadi migrasi ini opsional. Jalankan manual bila
-- ingin eksplisit:
--   npx wrangler d1 execute <NAMA_DB> --remote --file=migration-ai-performance.sql
--
-- Paper trade SENGAJA terpisah dari tabel signals (trade EA asli) agar
-- statistik Trade Performance asli tidak tercemar hasil Analis AI yang
-- backtest-nya berekspektansi negatif.

CREATE TABLE IF NOT EXISTS ai_paper_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  tf TEXT NOT NULL,
  pattern TEXT NOT NULL,
  score INTEGER,
  bias TEXT NOT NULL,
  entry REAL NOT NULL,
  stop REAL NOT NULL,
  target REAL NOT NULL,
  rr REAL NOT NULL,
  entry_t INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  result TEXT,
  result_r REAL,
  closed_t INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (symbol, tf, entry_t, pattern)
);

CREATE INDEX IF NOT EXISTS idx_ai_paper_symbol_tf_status
ON ai_paper_trades (symbol, tf, status);

CREATE INDEX IF NOT EXISTS idx_ai_paper_symbol_entry
ON ai_paper_trades (symbol, entry_t DESC);
