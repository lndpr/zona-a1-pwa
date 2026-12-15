# Patch: ganti section TradingView dengan MATARY AI Analyst

Berlaku untuk `frontend/index.html` proyek ZONA A1 (Copy (4): 4.738 baris,
section TradingView mulai baris 1917). Salinan yang **sudah dipatch** ada di
`zona-a1-pwa-copy4-ai/` — dokumen ini untuk menerapkan manual ke salinan lain.

## 1. Salin file modul

```
ai-analyst.js            -> frontend/js/ai-analyst.js
ai-analyst.css           -> frontend/css/ai-analyst.css
ai-analyst-demo-data.js  -> frontend/js/ai-analyst-demo-data.js   (fallback demo berlabel)
zona-chart-engine.js     -> frontend/zona-chart-engine.js         (sudah ada di Copy (4), jangan timpa)
```

`ai-analyst-demo-data.js` hanya dipakai bila endpoint candle live belum ada;
isinya data historis berlabel, bukan harga live. Bila endpoint sudah live
dan fallback tidak diinginkan, file ini boleh tidak dimuat dan opsi
`demoM5` dihapus — modul akan menampilkan pesan data kosong bila gagal.

## 2. Ganti section embed

Hapus seluruh blok mulai dari komentar

```html
<!-- ===== ZONA A1 INTERACTIVE TRADINGVIEW CHART ===== -->
```

sampai `</style>` penutup blok gaya `.a1-tv-chart-*` tepat sesudah
`</section>` embed (di Copy (4): baris 1917–1965), lalu ganti dengan:

```html
<!-- ===== MATARY AI ANALYST (pengganti embed TradingView) ===== -->
<link rel="stylesheet" href="css/ai-analyst.css">
<section class="card reveal" id="a1TradingChart">
 <div class="side-head"><i class="fa-solid fa-chart-candlestick"></i> ZONA A1 • MATARY AI ANALYST <span class="a1-tv-chart-note">GAMBAR TEKNIKAL OTOMATIS</span></div>
 <div id="matary-ai-analyst"></div>
 <noscript><p style="padding:12px 16px;color:#7f98a9;font-size:12px">Aktifkan JavaScript untuk melihat chart analisa otomatis.</p></noscript>
</section>
<script src="zona-chart-engine.js"></script>
<script src="js/ai-analyst-demo-data.js"></script>
<script src="js/ai-analyst.js"></script>
<script>
(function () {
  var mountEl = document.getElementById('matary-ai-analyst');
  if (!mountEl || !window.MATARY_AI_ANALYST) return;
  window.MATARY_AI_ANALYST.mount(mountEl, {
    symbol: 'XAUUSD',
    tf: 'M30',
    apiUrl: 'https://zona-a1-signal-api.landungprakoso14.workers.dev/api/candles',
    demoM5: window.MATARY_AI_DEMO_M5 || [],
    demoM1: window.MATARY_AI_DEMO_M1 || [],
    sourceLabel: 'DATA DEMO HISTORIS XAUUSD 11 Jul 2026 00:30 – 23 Jul 2026 00:25 WIB — bukan harga live.'
  });
})();
</script>
```

Catatan:

- `id="a1TradingChart"` dipertahankan agar anchor/tautan lama tetap bekerja.
- Host `apiUrl` samakan dengan `API_BASE` di halaman. Endpoint
  `/api/candles` belum ada di Worker saat ini — selama belum ada, modul
  otomatis memakai data demo berlabel (lihat README.md untuk kontraknya).
- Urutan script penting: `zona-chart-engine.js` sebelum `ai-analyst.js`
  agar zona BR1/BR2 ikut tergambar.
- Sisa halaman tidak diubah. CSS mati `.a1-tv-chart-*` di blok gaya awal
  halaman (sekitar baris 1574) boleh dibiarkan; tidak berpengaruh.
- Link kalender ekonomi TradingView di bagian lain halaman tidak disentuh.

## 3. Verifikasi

```
grep -c "embed-widget-advanced-chart" frontend/index.html   # harus 0
grep -c "matary-ai-analyst" frontend/index.html             # harus >= 2
```

Lalu buka halaman lewat server lokal (mis. `python3 -m http.server` di
folder `frontend/`): section AI Analyst muncul, label data demo terlihat,
tombol Analisa AI menggambar pola, ganti M1/M5/M15/M30/H1 bekerja.
