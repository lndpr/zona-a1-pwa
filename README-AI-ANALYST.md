# MATARY AI Analyst — prototipe gambar teknikal otomatis

Pengganti bagian chart embed TradingView di zonaa1.matary.id. Chart digambar
sendiri (canvas), pola teknikal dideteksi dari swing/zigzag berskala ATR, lalu
garis pola + entry/stop/target/R:R digambar langsung di chart — seperti video
app.forex-indicator.net yang jadi referensi.

**Status: prototipe + endpoint candle live sudah dibangun, belum di-deploy.**
Sampai langkah deploy di bawah dijalankan, web menampilkan data demo berlabel. Mesin pola berbasis
aturan (rule-based), bukan AI probabilistik. Skor pola = skor kecocokan
bentuk, **bukan** probabilitas menang. Analisa untuk edukasi, bukan
rekomendasi investasi.

## Isi folder

| File | Fungsi |
|---|---|
| `ai-analyst.js` | Modul utama (mesin pola + renderer canvas + UI). Tanpa CDN/library eksternal. |
| `ai-analyst.css` | Gaya dark navy MATARY, semua selector berawalan `.maa`. |
| `zona-chart-engine.js` | Salinan engine BR1/BR2 dari Copy (4) — dimuat sebelum `ai-analyst.js` agar zona BR1/BR2 + marker break ikut tergambar. |
| `demo.html` | Preview mandiri dengan data historis berlabel jelas. |
| `PATCH-TRADINGVIEW-SECTION.md` | Cara memasang modul menggantikan section TradingView. |
| `zona-a1-pwa-copy4-ai/` | Salinan kerja proyek Copy (4) yang section TradingView-nya sudah diganti (tanpa `.git`, `.dev.vars`, `.wrangler`). |
| `ea/MataryCandleFeeder.mq5` | EA MT5 pengirim candle ke Worker (tidak trading). |
| `tests/` | Tes Node: `ai-analyst.test.js`, `dom-smoke.test.js`, `candles-endpoint.test.js`. |

## Cara kerja gambar teknikalnya

1. **Baca candle** OHLC, hitung ATR14, RSI14, EMA20/EMA50.
2. **Swing & zigzag**: titik high/low bergantian, reversal minimal
   1,1×ATR (noise kecil dibuang). Titik terakhir tentatif — bisa repaint.
3. **Deteksi pola** dari garis regresi swing high (batas atas) dan swing low
   (batas bawah): Falling/Rising Wedge, Ascending/Descending/Symmetric
   Triangle, Rising/Falling Channel, Range. Ditambah Wolfe Wave 5 titik dan
   divergensi RSI. Kandidat diranking dari jumlah sentuhan, kecocokan garis,
   penyempitan lebar, kebaruan, dan durasi.
4. **Gambar trade idea**: entry = close terakhir, stop = di luar batas pola
   + buffer 0,25×ATR, target = proyeksi tinggi pola (dibatasi maksimal 5R
   agar R:R tidak menyesatkan), zona risiko merah / reward hijau, garis
   proyeksi putus-putus, dan level invalidasi.
5. **Jujur kalau tidak ada pola**: menampilkan "Tidak ada pola valid — WAIT"
   + tren EMA + support/resistance terdekat. Tidak memaksakan sinyal.
6. **Zona BR1/BR2**: bila `window.ZonaA1Engine` tersedia (file
   `zona-chart-engine.js` dimuat lebih dulu), zona BR1/BR2 dan marker break
   struktur digambar dari candle yang sama, plus kartu status zona
   (bias, aksi, FRESH/USED). `swingLength` per-TF: M1=50 (bawaan Pine;
   20 bar di M1 terlalu pendek/noise), M5=30, M15/M30/H1=20 agar zona
   responsif pada 240 bar; override via `opts.zonaSwingLength`.
   Hook manual juga tersedia: `window.MATARY_AI_ZONES = [{label, top, bottom}]`.

Kontrol: timeframe M1/M5/M15/M30/H1 (default M30), layer Pola/BR1-BR2/Swing/EMA/RSI/S-R,
tombol **Analisa AI** (langkah analisa ditampilkan berurutan), sentuh/hover
candle untuk detail OHLC + RSI. Responsif untuk lebar HP (~390px), canvas
mengikuti DPR dan resize.

## Data demo (bukan live)

`demo.html` dan fallback di proyek memakai data historis XAUUSD M5 dari
`~/workspace/xau-session-stats/xauusd_m5_2026.csv`, potongan
**11 Jul 2026 00:30 – 23 Jul 2026 00:25 WIB** (M5 apa adanya, di-resample
ke M15/M30/H1), plus **600 bar M1 asli terakhir** dari
`xauusd_m1_2026.csv` (22 Jul 14:26 – 23 Jul 00:25 WIB) khusus untuk M1 —
data M5 tidak pernah di-resample turun jadi M1 karangan; tanpa sampel M1,
demo M1 kosong dan panel jujur bilang data kurang.
Label "DATA DEMO HISTORIS — bukan harga live" selalu tampil. Pada potongan
ini M30 menemukan Rising Wedge (skor 81) + Wolfe Bearish, H1 Rising Wedge
+ divergensi RSI bearish, M15 menampilkan WAIT.

## Data live: endpoint candle (sudah dibangun, tinggal deploy)

Jalur live-nya: **EA MT5 `MataryCandleFeeder` → POST /api/candles →
Worker simpan di D1 → web GET /api/candles**. Harga sama dengan broker
karena candle diambil dari terminal MT5 sendiri. Kode ada di salinan proyek
`zona-a1-pwa-copy4-ai/` (`worker/src/candles-endpoint.js` sudah ter-wire di
router `worker/src/index.js`, EA di `ea/MataryCandleFeeder.mq5`).

### Kontrak endpoint

```
GET /api/candles?symbol=XAUUSD&tf=M30&limit=240        (publik, tanpa key)
-> { ok, symbol, tf, count, updated_at, age_sec, stale,
     candles: [{t(epoch ms), o, h, l, c}] }           urut naik
   Data kosong = HTTP 200 count 0 (web fallback ke demo berlabel).
   stale = candle terakhir lebih tua dari 2x timeframe; web menampilkan
   label kuning "DATA LIVE BASI — candle terakhir ... (umur ~...)".
   tf: M1/M5/M15/M30/H1 (semua dipakai modul). limit di-clamp 60..500.
   stale M1 = candle terakhir > 2 menit (akhir pekan/market tutup wajar basi).
   Retensi 14 hari: M1 maks ~20 ribu baris per simbol, ringan untuk D1.
   Simbol dinormalisasi: XAUUSDm / XAUUSDc / XAUUSD.pro -> XAUUSD.

POST /api/candles                                       (EA, wajib key)
   header X-API-Key: <secret>
   body { symbol, tf, candles: [{t,o,h,l,c}, ...] }    maks 500/batch
   -> { ok, stored, symbol, tf, latest_t }
   Secret diterima berurutan: CANDLES_API_KEY || ZONES_API_KEY ||
   API_SECRET || API_KEY. Tidak ada yang terkonfigurasi = 500,
   key salah = 401. t boleh epoch detik (dikonversi). Satu candle
   invalid = seluruh batch ditolak 400 dengan indeksnya.
   Upsert per (symbol,tf,t); baris > 14 hari di-prune otomatis.
```

Web auto-refresh tiap 60 detik saat tab terlihat; analisa ulang hanya bila
candle berubah, termasuk pulih sendiri dari fallback demo begitu endpoint
mulai terisi.

### EA feeder (MT5)

`ea/MataryCandleFeeder.mq5` — tidak trading sama sekali, cuma kirim candle.
Kiriman pertama 240 bar per TF (M1/M5/M15/M30/H1; untuk M1 itu 4 jam
history), sesudahnya tiap 30 detik cuma 3 bar terakhir (bar berjalan
di-upsert server); gap terdeteksi = kirim penuh lagi. Interval 30 detik
cukup untuk M1 (update 2x per bar); turunkan `InpSendSeconds` ke 10–15
bila ingin bar M1 berjalan lebih segar, dengan ongkos request lebih banyak.
Tiap TF bisa dimatikan: `InpSendM1/M5/M15/M30/H1` (default semua true).
Input penting:

- `InpApiKey` — **wajib**, sama dengan secret Worker. Kosong = EA gagal
  attach (sengaja, biar tidak jalan tanpa key). Tidak ada key tertanam di kode.
- `InpSymbol` — kosong = simbol chart (suffix seperti `XAUUSDm` aman,
  dinormalisasi server).
- `InpUtcOffsetHours` — bar time MT5 itu waktu server broker, endpoint
  mengharapkan epoch UTC. Default `999` = deteksi otomatis dari selisih
  `TimeCurrent()` vs `TimeGMT()` (dibulatkan 15 menit). Override manual
  bila perlu: cek jam server di Market Watch vs UTC — mis. server 15:00
  saat UTC 12:00 berarti offset `3`. Jangan jalankan di Strategy Tester
  (`TimeGMT()` di tester = waktu nyata, offset kacau).

### Langkah deploy (urutan)

1. **Secret** (pilih satu): pakai key yang sudah ada untuk zona, atau buat
   khusus: `npx wrangler secret put CANDLES_API_KEY` di folder `worker/`.
2. **Migrasi (opsional)** — tabel dibuat otomatis endpoint saat pertama
   dipanggil. Bila ingin eksplisit:
   `npx wrangler d1 execute <NAMA_DB> --remote --file=migration-candles.sql`
3. **Deploy Worker + frontend**: `npx wrangler deploy` (folder `worker/`),
   lalu deploy frontend seperti biasa (section AI Analyst sudah terpasang
   di `frontend/index.html` salinan proyek, `apiUrl` menunjuk
   `https://zona-a1-signal-api.landungprakoso14.workers.dev/api/candles`).
4. **Tes endpoint** sebelum pasang EA:
   ```
   curl "https://zona-a1-signal-api.landungprakoso14.workers.dev/api/candles?symbol=XAUUSD&tf=M30"
   # awal: {"ok":true,...,"count":0,"stale":true,"candles":[]}
   curl -X POST "https://zona-a1-signal-api.landungprakoso14.workers.dev/api/candles" ^
     -H "Content-Type: application/json" -H "X-API-Key: <secret>" ^
     -d "{\"symbol\":\"XAUUSD\",\"tf\":\"M30\",\"candles\":[{\"t\":<epoch-ms-sekarang>,\"o\":4100,\"h\":4102,\"l\":4098,\"c\":4101}]}"
   # -> {"ok":true,"stored":1,...} lalu GET lagi count naik
   ```
   (Di PowerShell ganti `^` dengan backtick, atau pakai `curl.exe`.)
5. **Pasang EA**: copy `ea/MataryCandleFeeder.mq5` ke `MQL5/Experts/`,
   compile F7, whitelist URL di Tools > Options > Expert Advisors >
   "Allow WebRequest for listed URL" tambahkan
   `https://zona-a1-signal-api.landungprakoso14.workers.dev`,
   attach ke chart XAUUSD (TF bebas), isi `InpApiKey`.
   Log Experts yang diharapkan: `[CandleFeeder] Mulai: ...` lalu
   `[CandleFeeder] XAUUSDm M1 terkirim 240 bar ...` (M1/M5/M15/M30/H1),
   sesudahnya `terkirim 3 bar` tiap 30 detik.
6. **Verifikasi web**: buka zonaa1, label di atas chart berubah dari
   "DATA DEMO HISTORIS" menjadi "Data candle live dari server ... update
   terakhir ... WIB" (maks ~60 detik karena auto-refresh, atau refresh
   halaman). Candle terakhir harus sama dengan chart MT5.

### Troubleshooting

| Gejala | Penyebab / cek |
|---|---|
| POST 401 / log EA `HTTP 401` | `InpApiKey` tidak sama dengan secret Worker yang aktif (prioritas CANDLES_API_KEY > ZONES_API_KEY > API_SECRET > API_KEY). |
| Log EA error 4060 | URL Worker belum di-whitelist WebRequest di MT5 (langkah 5). |
| Label "DATA LIVE BASI" | EA/chart MT5 mati, terminal logout, atau market tutup (akhir pekan memang basi). Cek log Experts + `age_sec` di GET. |
| Label demo tidak berubah | Endpoint kosong/gagal: GET count < 60, Worker belum ter-deploy, atau EA belum pernah kirim sukses. Tes curl langkah 4. |
| Jam candle geser beberapa jam | Offset server salah: set `InpUtcOffsetHours` manual sesuai selisih jam server vs UTC. |
| POST 400 `t di masa depan` | Offset server kebesaran/negatif — candle terbaca dari masa depan. Betulkan offset. |

## Pemasangan di halaman

Lihat `PATCH-TRADINGVIEW-SECTION.md`. Ringkasnya: salin `ai-analyst.js` ke
`frontend/js/`, `ai-analyst.css` ke `frontend/css/`, ganti section embed
TradingView dengan mount div + tiga script (`zona-chart-engine.js`,
data demo fallback, `ai-analyst.js`) + inisialisasi `mount()`.

## Tes

```
node --check ai-analyst.js
node tests/ai-analyst.test.js     # ATR, RSI, EMA, zigzag, falling wedge sintetis, R:R, resample
node tests/dom-smoke.test.js      # mount + analisa + gambar + panel via DOM stub (lebar 390px)
node tests/candles-endpoint.test.js # endpoint /api/candles via fake D1 (auth, upsert, stale, prune, ...)
```

Tidak ada browser headless (Chromium/Playwright) di environment pembuatan,
jadi render visual belum diverifikasi di browser sungguhan — smoke test DOM
stub + server lokal (semua asset HTTP 200) yang sudah dijalankan.

## Batasan yang diketahui

- Pola di M1/M5 jauh lebih berisik dan repaint lebih cepat daripada
  M15 ke atas — perlakukan sebagai konteks scalping, konfirmasi di TF
  lebih besar. Mesin zigzag-nya berskala ATR jadi tidak perlu tuning per TF,
  tapi noise M1 tetap noise.

- Pola digambar dari swing terakhir yang tentatif: garis bisa berubah
  (repaint) saat candle baru masuk.
- Target proyeksi pola bukan jaminan harga sampai; R:R besar tidak berarti
  probabilitas besar.
- Belum ada backtest win-rate mesin pola ini — jangan tampilkan ke member
  sebagai sinyal sebelum diuji historis.
- Paper trading / trading MT5 dari web (seperti referensi) belum termasuk;
  itu tahap terpisah dengan risiko keamanan berbeda.
