# ZONA A1 AI Hybrid — tahap awal

## Perubahan
- Menambahkan `worker/src/ai-engine.js` dan endpoint `POST /api/ai-analyze`.
- Analisis berjalan hanya ketika pengguna menekan **Analyze Market**.
- Menambahkan pemilih instrumen: XAUUSD, XAGUSD, major forex, BTCUSD, ETHUSD, US30, NAS100, SPX500, GER40.
- Mesin teknikal membaca candle tersimpan dari D1 untuk M15, H1, H4, D1.
- Menghitung EMA20, EMA50, RSI14, swing high/low sederhana, bias tiap timeframe, dan konsensus berbobot.
- Hasil disimpan ke tabel `ai_analysis` yang sama dan dapat digambar pada Chart AI.

## Persyaratan data
Setiap instrumen perlu mengirim candle ke `POST /api/candles` dengan simbol dan timeframe yang sama. Mesin memerlukan minimal 55 candle pada satu timeframe dari daftar M15/H1/H4/D1. Data chart yang kosong tidak dapat dianalisis.

## Deploy
1. Commit/push perubahan frontend dan worker.
2. Deploy Worker dari folder `worker` dengan `npx wrangler deploy`.
3. Pastikan binding D1 `DB` yang sudah ada tetap terpasang.
4. Buka PWA → Interactive Market Chart → Chart AI → pilih instrumen → Analyze Market.

Tidak ada secret baru yang diperlukan untuk mesin teknikal tahap ini.

## Batasan tahap ini
Mesin ini adalah hybrid tahap pertama: indikator dan konsensus dihitung secara deterministik, lalu dijelaskan dengan template analyst. Belum ada panggilan ke LLM eksternal, sehingga jangan menyebut hasilnya sebagai opini model generatif. Tahap berikutnya adalah menambahkan provider LLM melalui secret Worker, dengan output terstruktur dan validasi berbasis data teknikal. Belum ada eksekusi order otomatis.
