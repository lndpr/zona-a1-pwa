CREATE TABLE IF NOT EXISTS signals (

  id INTEGER PRIMARY KEY AUTOINCREMENT,

  created_at TEXT NOT NULL DEFAULT (datetime('now')),

  symbol TEXT NOT NULL,

  direction TEXT NOT NULL,
  -- BUY / SELL

  zone TEXT NOT NULL,
  -- BR1 / BR2


  entry_price REAL,

  sl REAL,

  tp REAL,

  lot REAL,


  status TEXT NOT NULL DEFAULT 'RUNNING',
  -- RUNNING / CLOSED


  result TEXT,
  -- WIN / LOSS


  close_reason TEXT,
  -- TP_HIT / SL_HIT / SL_PLUS_HIT / STOPOUT / MANUAL


  closed_at TEXT,


  profit REAL,
  -- profit bersih posisi (profit+swap+komisi), dikirim EA saat CLOSE


  ticket INTEGER,
  -- nomor posisi MT5 penghubung OPEN-CLOSE


  account_name TEXT,


  magic INTEGER

);


CREATE INDEX IF NOT EXISTS idx_signals_created_at 
ON signals(created_at DESC);


CREATE INDEX IF NOT EXISTS idx_signals_ticket
ON signals(ticket);

-- Riwayat candle EA MT5 untuk MATARY AI Analyst (/api/candles).
-- t = epoch milidetik waktu buka candle. Prune > 14 hari oleh endpoint.
CREATE TABLE IF NOT EXISTS candles (
  symbol TEXT NOT NULL,
  tf TEXT NOT NULL,
  t INTEGER NOT NULL,
  o REAL NOT NULL,
  h REAL NOT NULL,
  l REAL NOT NULL,
  c REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (symbol, tf, t)
);

CREATE INDEX IF NOT EXISTS idx_candles_symbol_tf_t
ON candles (symbol, tf, t DESC);

-- Paper trade MATARY AI Analyst (/api/ai-performance). Terpisah dari
-- tabel signals (trade EA asli): hasil dilacak dari tabel candles dengan
-- aturan backtest (TP/SL, SL dulu satu bar, timeout 96 bar, biaya $0,35).
-- entry_t/closed_t/created_at = epoch milidetik.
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
