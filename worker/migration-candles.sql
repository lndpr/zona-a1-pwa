-- Migrasi tabel candle untuk MATARY AI Analyst (idempotent, aman diulang).
-- Endpoint /api/candles juga membuat tabel ini otomatis saat pertama
-- dipanggil, jadi migrasi ini opsional. Jalankan manual bila ingin eksplisit:
--   npx wrangler d1 execute <NAMA_DB> --remote --file=migration-candles.sql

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

-- Catatan 15 Des 2026: bila tabel candles LAMA sudah ada tanpa kolom
-- updated_at, endpoint versi baru menambahkannya otomatis (self-migration).
-- Manual (sekali saja, error "duplicate column" berarti sudah ada):
--   ALTER TABLE candles ADD COLUMN updated_at INTEGER DEFAULT 0;
