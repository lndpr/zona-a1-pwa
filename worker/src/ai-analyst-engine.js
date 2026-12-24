/* SALINAN MESIN ANALISA — JANGAN EDIT MANUAL.
   Sumber kebenaran: frontend/js/ai-analyst.js. File ini salinan persis
   agar cron paper internal worker memakai logika plan/plan-terfilter
   yang sama persis dengan frontend dan backtest. Setiap perubahan
   frontend/js/ai-analyst.js WAJIB disalin ulang ke sini (tes
   plan-paper membandingkan perilaku kandidat keduanya).
   Diimpor sebagai side-effect: mengisi globalThis.MATARY_AI_ANALYST. */
/* MATARY AI Analyst — modul gambar teknikal otomatis.
   Self-contained: tanpa CDN, tanpa library eksternal.
   TAMPILAN AWAL POLOS (keputusan user 16 Des 2026): chart hanya candle +
   zona BR1/BR2 sampai user klik Analisa AI; ganti TF kembali polos
   kecuali TF itu punya plan terkunci yang belum selesai.
   SINYAL zona BR1/BR2 di M1/M5 diambil dari zona EA yang sama dengan
   dashboard (/api/zones), bukan hitungan chart sendiri: aktif bila arah
   zona BUY/SELL dan close terakhir di dalam zonanya. Plan terfilter
   M5/M15/M30/H1/H4 yang lolos syarat + candle konfirmasi menjadi sinyal entri
   tersendiri di kartu ANALISA AI (kandidat edge).
   SIMBOL (v27, 19 Des 2026): XAUUSD + BTCUSD saja. Selector simbol di
   Analis AI; ganti simbol kembali polos, candle/zona/plan pakem per
   simbol+TF (kunci localStorage per simbol). Aturan plan terfilter BTC
   sama persis kandidat emas tetapi BELUM teruji di BTC — label jujur
   "aturan dari emas, belum terbukti di BTC" di panel/kartu
   sinyal. Zona BTC M1/M5 hanya dari EA zona chart BTCUSD.
   M1 BOLEH entry (keputusan user 16 Des 2026, membatalkan aturan
   15 Des 2026): gerbangnya sama persis TF lain — klik Analisa AI,
   harga masuk BR1/BR2 searah bias struktur, dan skor sinyal > 70.
   ZONA TERISOLASI PER TIMEFRAME (keputusan user 16 Des 2026): zona
   BR1/BR2 milik satu TF hanya tampil di chart TF itu (zona M1 hanya
   di M1, dst). Hasil zona/analisa ditandai TF asalnya; render zona,
   panel, dan sinyal hanya bila TF zona == TF chart aktif. Ganti TF
   langsung membersihkan zona/analisa TF lama sebelum data baru tiba,
   dan respons fetch/auto-refresh TF yang ditinggalkan dibuang.
   Sinyal AI TIDAK dicatat ke Trade Performance (keputusan user 16 Des
   2026): tidak ada paper baru dan tidak ada panel paper terbuka.
   GERBANG SKOR: sinyal BUY/SELL + trade idea hanya muncul bila
   harga close di dalam BR1/BR2 searah bias DAN skor sinyal > 70
   (tepat 70 = belum sinyal). Skor 0-100 transparan dari komponen
   pendukung (lihat computeSignalScore) — skor kualitas setup, BUKAN
   probabilitas menang. Pola/harmonic hanya komponen pendukung skor,
   sumber sinyal zona tetap BR1/BR2 dashboard.
   Pola wedge/triangle/channel/Wolfe, harmonic pattern, + layer teknikal
   lain tetap digambar sebagai INFO deskriptif saja — tidak menentukan sinyal.
   ANALISA HANYA DARI CANDLE CLOSE (keputusan user 16 Des 2026): candle
   berjalan tetap digambar + harga terakhir tampil sebagai info, tetapi
   TIDAK masuk perhitungan analisa dalam/plan/plan terfilter/skor/sinyal
   zona/pola/harmonic/Elliott/SMC/indikator, termasuk konteks TF besar.
   Hasil analisa hanya berubah saat candle baru close di TF aktif (atau
   user klik Analisa AI / ganti TF) — tidak repaint mengikuti candle
   berjalan. Panel menyebut jam candle close terakhirnya.
   Bukan "AI" probabilistik dan bukan rekomendasi investasi.
   API: window.MATARY_AI_ANALYST.mount(el, opts) — lihat README.md. */
(function (global) {
  'use strict';

  /* ================= util & indikator (murni, bisa dites di Node) ================= */

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function fmt(n, d) {
    if (!isNum(n)) return '-';
    // Ribuan + 2 desimal untuk XAUUSD dan BTCUSD (mis. 97,123.45).
    return n.toLocaleString('en-US', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d });
  }

  /* Simbol yang didukung Analis AI (v27): hanya XAUUSD + BTCUSD.
     Normalisasi suffix broker sama seperti Worker: BTCUSDm/BTCUSDc/
     BTCUSD.pro -> BTCUSD, XAUUSDm -> XAUUSD. Simbol lain tidak
     didukung (mount jatuh ke XAUUSD; Worker menjawab 400). */
  var SUPPORTED_SYMBOLS = ['XAUUSD', 'BTCUSD'];
  function normalizeSymbol(raw) {
    var sym = String(raw || '').trim().toUpperCase();
    if (sym.indexOf('.') >= 0) sym = sym.split('.')[0];
    var m = sym.match(/^([A-Z0-9]{6})[MC]$/);
    if (m) sym = m[1];
    return sym;
  }
  function isSupportedSymbol(raw) {
    return SUPPORTED_SYMBOLS.indexOf(normalizeSymbol(raw)) >= 0;
  }
  var BTC_UNTESTED_NOTE =
    'aturan dari emas, belum terbukti di BTC';
  function btcNoteSuffix(symbol) {
    return normalizeSymbol(symbol) === 'BTCUSD'
      ? ' Catatan BTCUSD: ' + BTC_UNTESTED_NOTE +
        ' — bukan kandidat yang sudah terbukti di BTC.'
      : '';
  }

  function ema(values, period) {
    var out = new Array(values.length).fill(null);
    if (!values.length || period < 1) return out;
    var k = 2 / (period + 1), prev = null, sum = 0;
    for (var i = 0; i < values.length; i++) {
      if (i < period) {
        sum += values[i];
        if (i === period - 1) { prev = sum / period; out[i] = prev; }
      } else {
        prev = values[i] * k + prev * (1 - k);
        out[i] = prev;
      }
    }
    if (prev === null && values.length) out[values.length - 1] = values[values.length - 1];
    return out;
  }

  function trueRanges(candles) {
    return candles.map(function (c, i) {
      if (i === 0) return c.h - c.l;
      var pc = candles[i - 1].c;
      return Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc));
    });
  }

  /* ATR Wilder. Mengembalikan array sejajar candle (null sebelum period). */
  function atr(candles, period) {
    period = period || 14;
    var tr = trueRanges(candles), out = new Array(candles.length).fill(null);
    if (candles.length < period) return out;
    var sum = 0, i;
    for (i = 0; i < period; i++) sum += tr[i];
    var prev = sum / period;
    out[period - 1] = prev;
    for (i = period; i < candles.length; i++) {
      prev = (prev * (period - 1) + tr[i]) / period;
      out[i] = prev;
    }
    return out;
  }

  function lastNonNull(arr) {
    for (var i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i];
    return null;
  }

  /* RSI Wilder. */
  function rsi(candles, period) {
    period = period || 14;
    var out = new Array(candles.length).fill(null);
    if (candles.length <= period) return out;
    var gain = 0, loss = 0, i, d;
    for (i = 1; i <= period; i++) {
      d = candles[i].c - candles[i - 1].c;
      if (d > 0) gain += d; else loss -= d;
    }
    gain /= period; loss /= period;
    out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    for (i = period + 1; i < candles.length; i++) {
      d = candles[i].c - candles[i - 1].c;
      gain = (gain * (period - 1) + Math.max(d, 0)) / period;
      loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return out;
  }

  /* Zigzag: titik swing bergantian H/L, reversal minimal `deviation` (harga).
     Memakai high/low candle. Titik terakhir bersifat tentatif (bisa repaint). */
  function zigzag(candles, deviation) {
    var pts = [];
    if (!candles.length || !(deviation > 0)) return pts;
    var dir = 0; // 1 = sedang naik (mencari high), -1 = turun (mencari low)
    var extI = 0, extP = candles[0].c;
    var hiI = 0, hiP = candles[0].h, loI = 0, loP = candles[0].l;
    for (var i = 1; i < candles.length; i++) {
      var c = candles[i];
      if (dir === 0) {
        if (c.h > hiP) { hiP = c.h; hiI = i; }
        if (c.l < loP) { loP = c.l; loI = i; }
        if (hiP - loP >= deviation) {
          if (hiI < loI) { pts.push({ i: hiI, t: candles[hiI].t, price: hiP, type: 'H' }); dir = -1; extI = loI; extP = loP; }
          else { pts.push({ i: loI, t: candles[loI].t, price: loP, type: 'L' }); dir = 1; extI = hiI; extP = hiP; }
        }
      } else if (dir === 1) {
        if (c.h >= extP) { extP = c.h; extI = i; }
        else if (extP - c.l >= deviation) {
          pts.push({ i: extI, t: candles[extI].t, price: extP, type: 'H' });
          dir = -1; extI = i; extP = c.l;
        }
      } else {
        if (c.l <= extP) { extP = c.l; extI = i; }
        else if (c.h - extP >= deviation) {
          pts.push({ i: extI, t: candles[extI].t, price: extP, type: 'L' });
          dir = 1; extI = i; extP = c.h;
        }
      }
    }
    if (dir !== 0) {
      pts.push({ i: extI, t: candles[extI].t, price: extP, type: dir === 1 ? 'H' : 'L', tentative: true });
    }
    return pts;
  }

  function linreg(points) {
    var n = points.length;
    if (n < 2) return null;
    var sx = 0, sy = 0, sxx = 0, sxy = 0;
    points.forEach(function (p) { sx += p.i; sy += p.price; sxx += p.i * p.i; sxy += p.i * p.price; });
    var den = n * sxx - sx * sx;
    if (!den) return null;
    var slope = (n * sxy - sx * sy) / den;
    return { slope: slope, intercept: (sy - slope * sx) / n };
  }
  function lineAt(line, i) { return line.slope * i + line.intercept; }

  function computeRR(entry, stop, target) {
    var risk = Math.abs(entry - stop), reward = Math.abs(target - entry);
    if (!(risk > 0)) return null;
    return { risk: risk, reward: reward, rr: reward / risk };
  }

  /* Durasi tiap timeframe (menit) untuk menentukan candle sudah close:
     candle [t, t+durasi) close bila t+durasi <= sekarang. W1 bucket
     Senin 00:00 UTC, durasi tepat 7 hari. TF_MINUTES untuk tombol UI
     didefinisikan di bagian UI (tanpa W1). */
  var TF_DURATION_MINUTES = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60,
    H4: 240, D1: 1440, W1: 10080 };

  /* Hanya candle yang SUDAH CLOSE untuk timeframe `tf` pada `now`
     (epoch ms; bawaan Date.now()). Candle berjalan (belum close)
     dibuang dari perhitungan analisa agar tidak repaint. TF tidak
     dikenal = kembalikan apa adanya (pemanggil lama tanpa TF). */
  function closedCandles(candles, tf, now) {
    if (!candles || !candles.length) return [];
    var mins = TF_DURATION_MINUTES[tf];
    if (!mins) return candles.slice();
    var dur = mins * 60000;
    var ref = isNum(now) ? now : Date.now();
    return candles.filter(function (c) {
      return c && isNum(c.t) && c.t + dur <= ref;
    });
  }

  /* Candle berjalan (belum close) terakhir, atau null bila semua close. */
  function formingCandle(candles, tf, now) {
    if (!candles || !candles.length) return null;
    var mins = TF_DURATION_MINUTES[tf];
    if (!mins) return null;
    var ref = isNum(now) ? now : Date.now();
    var last = candles[candles.length - 1];
    return last && isNum(last.t) && last.t + mins * 60000 > ref ? last : null;
  }

  /* Resample candle M5 -> TF lebih besar (menit). t = epoch ms. */
  function resample(candles, minutes) {
    var bucket = minutes * 60000, out = [], cur = null;
    candles.forEach(function (c) {
      var b = Math.floor(c.t / bucket) * bucket;
      if (!cur || cur.t !== b) {
        cur = { t: b, o: c.o, h: c.h, l: c.l, c: c.c };
        out.push(cur);
      } else {
        cur.h = Math.max(cur.h, c.h);
        cur.l = Math.min(cur.l, c.l);
        cur.c = c.c;
      }
    });
    return out;
  }

  /* Resample mingguan: bucket Senin 00:00 UTC. Dipakai konteks W1
     untuk analisa D1 (D1 sendiri bucket tengah malam UTC). */
  function resampleWeekly(candles) {
    var dayMs = 86400000, out = [], cur = null;
    (candles || []).forEach(function (c) {
      var dayStart = Math.floor(c.t / dayMs) * dayMs;
      var dow = (new Date(c.t).getUTCDay() + 6) % 7; // Senin=0
      var b = dayStart - dow * dayMs;
      if (!cur || cur.t !== b) {
        cur = { t: b, o: c.o, h: c.h, l: c.l, c: c.c };
        out.push(cur);
      } else {
        cur.h = Math.max(cur.h, c.h);
        cur.l = Math.min(cur.l, c.l);
        cur.c = c.c;
      }
    });
    return out;
  }

  /* ================= mesin pola ================= */

  var PATTERN_NAMES = {
    falling_wedge: 'Falling Wedge',
    rising_wedge: 'Rising Wedge',
    ascending_triangle: 'Ascending Triangle',
    descending_triangle: 'Descending Triangle',
    symmetric_triangle: 'Symmetric Triangle',
    rising_channel: 'Rising Channel',
    falling_channel: 'Falling Channel',
    range: 'Range / Sideways',
    wolfe_bullish: 'Wolfe Wave Bullish',
    wolfe_bearish: 'Wolfe Wave Bearish'
  };

  function classify(upperSlopeAtr, lowerSlopeAtr, widthStart, widthEnd) {
    var shrink = widthStart > 0 ? 1 - widthEnd / widthStart : 0;
    var flat = 0.012; // slope per bar dalam satuan ATR dianggap datar
    var u = upperSlopeAtr, l = lowerSlopeAtr;
    if (u < -flat && l < -flat * 0.4 && l > u && shrink > 0.22) return 'falling_wedge';
    if (l > flat && u > flat * 0.4 && u < l && shrink > 0.22) return 'rising_wedge';
    if (Math.abs(u) <= flat && l > flat && shrink > 0.18) return 'ascending_triangle';
    if (Math.abs(l) <= flat && u < -flat && shrink > 0.18) return 'descending_triangle';
    if (u < -flat && l > flat && shrink > 0.22) return 'symmetric_triangle';
    if (u > flat && l > flat && Math.abs(u - l) < Math.max(u, l) * 0.7) return 'rising_channel';
    if (u < -flat && l < -flat && Math.abs(u - l) < Math.max(-u, -l) * 0.7) return 'falling_channel';
    if (Math.abs(u) <= flat * 1.6 && Math.abs(l) <= flat * 1.6) return 'range';
    return null;
  }

  function biasFor(type, pricePos, trendUp) {
    switch (type) {
      case 'falling_wedge': case 'ascending_triangle': case 'wolfe_bullish': return 'BUY';
      case 'rising_wedge': case 'descending_triangle': case 'wolfe_bearish': return 'SELL';
      case 'symmetric_triangle': return trendUp ? 'BUY' : 'SELL';
      case 'rising_channel': return pricePos < 0.45 ? 'BUY' : null;
      case 'falling_channel': return pricePos > 0.55 ? 'SELL' : null;
      case 'range': return pricePos < 0.3 ? 'BUY' : (pricePos > 0.7 ? 'SELL' : null);
      default: return null;
    }
  }

  function detectLinePatterns(candles, swings, atrVal, trendUp) {
    var out = [];
    var lastI = candles.length - 1, lastClose = candles[lastI].c;
    var recent = swings.filter(function (s) { return s.i >= lastI - 220; });
    for (var k = 4; k <= Math.min(9, recent.length); k++) {
      var win = recent.slice(recent.length - k);
      var highs = win.filter(function (s) { return s.type === 'H'; });
      var lows = win.filter(function (s) { return s.type === 'L'; });
      if (highs.length < 2 || lows.length < 2) continue;
      var startI = win[0].i, endI = win[win.length - 1].i;
      if (endI - startI < 18) continue;
      if (lastI - endI > 45) continue; // pola terlalu lama tidak disentuh
      var upper = linreg(highs), lower = linreg(lows);
      if (!upper || !lower) continue;
      var wStart = lineAt(upper, startI) - lineAt(lower, startI);
      var wEnd = lineAt(upper, lastI) - lineAt(lower, lastI);
      var height = Math.max(wStart, wEnd);
      if (!(height >= 1.8 * atrVal) || !(wEnd > 0.35 * atrVal)) continue;
      var type = classify(upper.slope / atrVal, lower.slope / atrVal, wStart, wEnd);
      if (!type) continue;
      // sentuhan: swing dalam toleransi 0.4 ATR dari garisnya
      var tol = 0.4 * atrVal, touches = 0, resid = 0;
      highs.forEach(function (p) { var r = Math.abs(p.price - lineAt(upper, p.i)); resid += r; if (r <= tol) touches++; });
      lows.forEach(function (p) { var r = Math.abs(p.price - lineAt(lower, p.i)); resid += r; if (r <= tol) touches++; });
      if (touches < 4) continue;
      var fit = clamp(1 - (resid / win.length) / (0.8 * atrVal), 0, 1);
      var upNow = lineAt(upper, lastI), loNow = lineAt(lower, lastI);
      var pos = wEnd > 0 ? (lastClose - loNow) / wEnd : 0.5;
      if (pos < -0.6 || pos > 1.6) continue; // harga sudah jauh meninggalkan pola
      var shrink = wStart > 0 ? clamp(1 - wEnd / wStart, -0.5, 1) : 0;
      var recency = clamp(1 - (lastI - endI) / 60, 0, 1);
      var bias = biasFor(type, pos, trendUp);
      var score = Math.round(clamp(
        Math.min(touches, 6) * 7 + fit * 20 + Math.max(shrink, 0) * 16 + recency * 10 +
        Math.min((endI - startI) / 12, 6), 0, 94));
      out.push({
        type: type, name: PATTERN_NAMES[type], bias: bias, score: score,
        upper: upper, lower: lower, startI: startI, endI: endI,
        touches: touches, height: height, widthNow: wEnd, pricePos: pos,
        points: win, shrink: shrink
      });
    }
    // dedupe per tipe: ambil skor tertinggi
    var best = {};
    out.forEach(function (p) { if (!best[p.type] || p.score > best[p.type].score) best[p.type] = p; });
    return Object.keys(best).map(function (t) { return best[t]; });
  }

  function detectWolfe(swings, atrVal, lastI) {
    var out = [];
    if (swings.length < 5) return out;
    for (var s = Math.max(0, swings.length - 7); s + 4 < swings.length; s++) {
      var p = swings.slice(s, s + 5);
      if (lastI - p[4].i > 40) continue;
      var bullish = p[0].type === 'L' && p[2].price < p[0].price && p[3].price < p[1].price &&
        p[4].price < p[2].price && p[1].price > p[0].price && p[3].price > p[2].price;
      var bearish = p[0].type === 'H' && p[2].price > p[0].price && p[3].price > p[1].price &&
        p[4].price > p[2].price && p[1].price < p[0].price && p[3].price < p[2].price;
      if (!bullish && !bearish) continue;
      var l13 = linreg([p[0], p[2]]), l24 = linreg([p[1], p[3]]), l14 = linreg([p[0], p[3]]);
      if (!l13 || !l24 || !l14) continue;
      // garis 1-3 dan 2-4 harus konvergen (wedge menyempit)
      var gapStart = Math.abs(lineAt(l24, p[0].i) - lineAt(l13, p[0].i));
      var gapEnd = Math.abs(lineAt(l24, p[4].i) - lineAt(l13, p[4].i));
      if (!(gapEnd < gapStart) || gapStart < 1.5 * atrVal) continue;
      var type = bullish ? 'wolfe_bullish' : 'wolfe_bearish';
      out.push({
        type: type, name: PATTERN_NAMES[type], bias: bullish ? 'BUY' : 'SELL',
        score: 58 + Math.round(clamp((1 - gapEnd / gapStart) * 22, 0, 22)),
        upper: bullish ? l24 : l13, lower: bullish ? l13 : l24,
        wolfeLines: { l13: l13, l24: l24, l14: l14 },
        startI: p[0].i, endI: p[4].i, touches: 5,
        height: gapStart, widthNow: gapEnd, pricePos: bullish ? 0.1 : 0.9,
        points: p, shrink: 1 - gapEnd / gapStart
      });
    }
    return out;
  }

  function srClusters(swings, atrVal, price) {
    var tol = 0.55 * atrVal, clusters = [];
    swings.slice(-28).forEach(function (s) {
      var found = null;
      for (var i = 0; i < clusters.length; i++) {
        if (Math.abs(clusters[i].price - s.price) <= tol) { found = clusters[i]; break; }
      }
      if (found) { found.price = (found.price * found.touches + s.price) / (found.touches + 1); found.touches++; }
      else clusters.push({ price: s.price, touches: 1 });
    });
    var below = clusters.filter(function (c) { return c.price < price - 0.15 * atrVal; })
      .sort(function (a, b) { return b.price - a.price; });
    var above = clusters.filter(function (c) { return c.price > price + 0.15 * atrVal; })
      .sort(function (a, b) { return a.price - b.price; });
    return { support: below[0] || null, resistance: above[0] || null, all: clusters };
  }

  function detectDivergence(candles, swings, rsiArr) {
    var lows = swings.filter(function (s) { return s.type === 'L' && rsiArr[s.i] != null; });
    var highs = swings.filter(function (s) { return s.type === 'H' && rsiArr[s.i] != null; });
    if (lows.length >= 2) {
      var a = lows[lows.length - 2], b = lows[lows.length - 1];
      if (b.price < a.price && rsiArr[b.i] > rsiArr[a.i] + 2) {
        return { type: 'bullish', label: 'Divergensi RSI bullish (harga lower low, RSI higher low)' };
      }
    }
    if (highs.length >= 2) {
      var c = highs[highs.length - 2], d = highs[highs.length - 1];
      if (d.price > c.price && rsiArr[d.i] < rsiArr[c.i] - 2) {
        return { type: 'bearish', label: 'Divergensi RSI bearish (harga higher high, RSI lower high)' };
      }
    }
    return null;
  }

  /* ================= sinyal zona BR1/BR2 (satu-satunya sumber sinyal) =================
     Aturan (keputusan user 15 Des 2026): pola tetap tampil sebagai info,
     sinyal hanya dari zona. Arah ditentukan bias struktur engine
     (bias 1 = BUY, -1 = SELL) + keselarasan sisi geometri zona
     (buySide), BUKAN nextAction: BR2 dan BR1 adalah dua zona entry
     terpisah, jadi pada pergerakan bertahap harga masuk BR2 dulu
     (USED) lalu lanjut masuk BR1 (USED) dan nextAction engine jadi
     WAIT — sinyal BR1 tetap harus aktif selama bias searah dan close
     terakhir di dalam BR1. Di luar kedua zona / bias netral / sisi
     tidak selaras = WAIT + zona terdekat.
     Freshness TIDAK disyaratkan FRESH: close masuk zona membuat status
     engine jadi USED (2) pada bar yang sama, jadi mensyaratkan FRESH
     berarti sinyal tidak pernah aktif. Status ditampilkan jujur:
     harga di zona = SEDANG DI ZONA, zona yang sudah tersentuh = USED. */

  function zonaSideStatus(zona, key, bias) {
    var f = zona && zona.freshness && zona.freshness[key];
    if (!f) return 0;
    if (bias === 'BUY') return f.long || 0;
    if (bias === 'SELL') return f.short || 0;
    // Tanpa arah tunggu: sisi mengikuti geometri zona (buySide).
    var z = zona.zones && zona.zones[key];
    return (z && z.buySide ? f.long : f.short) || 0;
  }

  function zonaStatusLabel(status, inZone) {
    if (inZone) return 'SEDANG DI ZONA';
    if (status === 1) return 'FRESH (menunggu)';
    if (status === 2) return 'USED';
    return '—';
  }

  /* Adapter zona dashboard/EA (/api/zones) ke bentuk internal chart.
     Chart M1/M5 TIDAK menghitung zona sendiri lagi: bias, batas, dan
     status harus sama persis dashboard. Dashboard hanya menampilkan
     blok FRESH/TRIGGERED dan bias BUY/SELL, jadi adapter mengikuti
     aturan yang sama. Payload basi/kosong/tidak ada TF ini = null
     + alasan jujur, bukan zona karangan dari candle. */
  var DASHBOARD_ZONA_STALE_MS = 180000;
  function zonaFromDashboard(payload, tf, now) {
    var at = isNum(now) ? now : Date.now();
    function unavailable(reason, stale) {
      return { zona: null, status: stale ? 'stale' : 'unavailable',
        reason: reason, updatedAt: payload && isNum(+payload.updated_at)
          ? +payload.updated_at : null };
    }
    if (!payload || !Array.isArray(payload.zones)) {
      return unavailable('Zona dashboard belum tersedia.', false);
    }
    var row = null;
    for (var i = 0; i < payload.zones.length; i++) {
      if (payload.zones[i] && String(payload.zones[i].tf || '').toUpperCase() === tf) {
        row = payload.zones[i]; break;
      }
    }
    if (!row) {
      return unavailable(payload.stale
        ? 'Zona dashboard ' + tf + ' basi — menunggu update EA.'
        : 'Zona dashboard ' + tf + ' belum tersedia.', !!payload.stale);
    }
    var updatedAt = isNum(+row.updated_at) ? +row.updated_at
      : isNum(+payload.updated_at) ? +payload.updated_at : null;
    if (payload.stale || updatedAt == null ||
        at - updatedAt > DASHBOARD_ZONA_STALE_MS) {
      return unavailable('Zona dashboard ' + tf + ' basi — menunggu update EA.', true);
    }
    var biasText = String(row.bias || '').toUpperCase();
    if (biasText !== 'BUY' && biasText !== 'SELL') {
      return unavailable('Zona dashboard ' + tf + ' belum valid (bias ' +
        (biasText || 'WAIT') + ').', false);
    }
    function box(key) {
      var b = row[key], st = String(row['status_' + key] || '').toUpperCase();
      if (!b || (st !== 'FRESH' && st !== 'TRIGGERED')) return null;
      var top = +b.top, bottom = +b.bottom;
      if (!isNum(top) || !isNum(bottom) || !(Math.max(top, bottom) > Math.min(top, bottom))) {
        return null;
      }
      return { top: Math.max(top, bottom), bottom: Math.min(top, bottom),
        buySide: biasText === 'BUY', dashboardStatus: st };
    }
    var br1 = box('br1'), br2 = box('br2');
    if (!br1 && !br2) {
      return unavailable('Zona dashboard ' + tf + ' belum ada blok FRESH/TRIGGERED.', false);
    }
    function fresh(b) {
      var v = b && b.dashboardStatus === 'TRIGGERED' ? 2 : b ? 1 : 0;
      return biasText === 'BUY' ? { long: v, short: 0 } : { long: 0, short: v };
    }
    return {
      status: 'ok', reason: '', updatedAt: updatedAt,
      zona: {
        ready: true, tf: tf, source: 'dashboard', updatedAt: updatedAt,
        bias: biasText === 'BUY' ? 1 : -1,
        biasLabel: biasText === 'BUY' ? 'BULLISH' : 'BEARISH',
        nextAction: biasText,
        swingTop: isNum(+row.swing_top) ? +row.swing_top : null,
        swingBottom: isNum(+row.swing_bottom) ? +row.swing_bottom : null,
        zones: { br1: br1, br2: br2 },
        freshness: { br1: fresh(br1), br2: fresh(br2) },
        breaks: []
      }
    };
  }

  /* Zona BR1/BR2 hanya dimunculkan di M1-M5 (keputusan user 16 Des
     2026). M15 ke atas tidak ada gambar/kartu/sinyal zona; analisa
     dalam + panah plan tetap jalan. Entry zona hanya M1/M5. */
  function zonaVisibleTf(tf) { return tf === 'M1' || tf === 'M5'; }
  function entryDisabledForTf(tf) { return !!tf && !zonaVisibleTf(tf); }

  var SIGNAL_SCORE_THRESHOLD = 70; // sinyal hanya bila skor > 70 (strict)

  /* Skor sinyal 0-100 untuk kandidat zona (harga sudah di dalam
     BR1/BR2 searah bias struktur). Transparan: tiap komponen + bobot
     + catatan ditampilkan di panel agar bisa diaudit. Ini skor
     kualitas setup, BUKAN probabilitas menang. Bobot (total 100),
     v2 = konfluensi multi-faktor, bukan cuma pola:
       bias struktur + sisi zona selaras .... 20
       posisi harga di dalam zona ........... 10 (makin dalam makin baik)
       tren EMA searah ...................... 10
       struktur swing searah ................  8
       RSI mendukung arah ...................  7
       SMC (FVG / Order Block / sweep) ...... 10 (menumpuk di zona, searah)
       candle konfirmasi (engulfing/pin bar)   8 (3 bar terakhir)
       Fibonacci pullback 50-78,6% ..........  5
       MACD momentum searah .................  7
       S/R menopang zona + ruang ke rintangan  5
       pola utama searah ....................  3
       harmonic searah / PRZ dekat zona .....  4
       volatilitas normal ...................  3
     Pola/harmonic kini cuma 7 poin pendukung; tanpa harga masuk zona
     searah bias tidak ada kandidat dan skor tidak berlaku.
     Catatan jujur: bobot v2 belum di-backtest ulang; ambang >70 bisa
     terasa lebih ketat/longgar dari v1 — amati dulu di chart. */
  function rangesOverlap(aLo, aHi, bLo, bHi, tol) {
    tol = tol || 0;
    return aLo <= bHi + tol && aHi >= bLo - tol;
  }

  /* Kedalaman pullback terhadap leg swing terakhir yang searah arah:
     BUY = leg naik L->H lalu harga turun balik; SELL = kebalikannya.
     ratio 0 = di puncak leg, 1 = kembali ke dasar leg. */
  function pullbackFib(swings, price, dir) {
    if (!swings || swings.length < 2 || !isNum(price)) return null;
    var buy = dir === 'BUY';
    var anchorType = buy ? 'H' : 'L', baseType = buy ? 'L' : 'H';
    var anchor = null, base = null, k;
    for (k = swings.length - 1; k >= 0; k--) {
      if (swings[k].type === anchorType) { anchor = swings[k]; break; }
    }
    if (!anchor) return null;
    for (k = swings.length - 1; k >= 0; k--) {
      if (swings[k].type === baseType && swings[k].i < anchor.i) { base = swings[k]; break; }
    }
    if (!base) return null;
    var leg = buy ? anchor.price - base.price : base.price - anchor.price;
    if (!(leg > 0)) return null;
    var ratio = buy ? (anchor.price - price) / leg : (price - anchor.price) / leg;
    return { ratio: ratio, anchor: anchor, base: base, leg: leg };
  }

  function computeSignalScore(ctx) {
    ctx = ctx || {};
    var dir = ctx.direction, price = ctx.price, zone = ctx.zone || {};
    var buy = dir === 'BUY';
    var want = buy ? 'Bullish' : 'Bearish';
    var comps = [];
    function add(key, label, points, max, note, chip) {
      points = Math.max(0, Math.min(max, Math.round(points)));
      comps.push({ key: key, label: label, points: points, max: max, note: note, chip: chip || null });
    }
    add('bias', 'Bias struktur + sisi zona selaras', dir ? 20 : 0, 20,
      dir ? 'bias ' + dir + ', harga di zona sisi ' + (buy ? 'buy' : 'sell') : 'tidak ada arah');
    var width = zone.top - zone.bottom;
    var depth = width > 0 && isNum(price)
      ? clamp(buy ? (zone.top - price) / width : (price - zone.bottom) / width, 0, 1)
      : 0;
    add('posisi', 'Posisi harga di dalam zona', 3 + 7 * depth, 10,
      'kedalaman ' + Math.round(depth * 100) + '% dari tepi masuk zona');
    // Konteks pullback ke zona: yang dinilai keselarasan EMA20 vs EMA50
    // (bukan harga vs EMA50). EMA20 baru sedikit menyeberang (gap <=
    // 0,5xATR) = tren melemah tapi belum berbalik jauh.
    var trend = ctx.trend, emaPts, emaNote;
    if (isNum(ctx.ema20) && isNum(ctx.ema50)) {
      var aligned = buy ? ctx.ema20 > ctx.ema50 : ctx.ema20 < ctx.ema50;
      var gap = Math.abs(ctx.ema20 - ctx.ema50);
      if (aligned) {
        emaPts = (buy ? price > ctx.ema20 : price < ctx.ema20) ? 10 : 8;
        emaNote = 'EMA20 ' + fmt(ctx.ema20) + ' searah EMA50 ' + fmt(ctx.ema50);
      } else if (isNum(ctx.atr) && gap <= 0.5 * ctx.atr) {
        emaPts = 5;
        emaNote = 'EMA20 baru menyeberang tipis dari EMA50 (gap ' + fmt(gap) + ')';
      } else if (isNum(ctx.atr) && gap <= ctx.atr) {
        emaPts = 3;
        emaNote = 'EMA20 menyeberang EMA50 (gap ' + fmt(gap) + '), tren melemah';
      } else {
        emaPts = 0;
        emaNote = 'EMA20 berlawanan jauh dari EMA50 (gap ' + fmt(gap) + ')';
      }
    } else {
      emaPts = (buy && trend === 'naik') || (!buy && trend === 'turun') ? 10
        : trend === 'sideways' || !trend ? 3 : 0;
      emaNote = 'tren EMA ' + (trend || 'tidak diketahui');
    }
    add('ema', 'Tren EMA searah', emaPts, 10, emaNote);
    var sb = ctx.structureBias;
    add('struktur', 'Struktur swing searah',
      (buy && sb === 'Bullish') || (!buy && sb === 'Bearish') ? 8
        : sb === 'Netral' || !sb ? 3 : 0, 8,
      'struktur ' + (sb || 'tidak diketahui'));
    var r = ctx.rsi, rsiPts, rsiNote;
    if (!isNum(r)) { rsiPts = 3; rsiNote = 'RSI tidak tersedia'; }
    else if (buy) {
      // Pullback sehat ke zona: RSI mendingin ke 35-60 itu mendukung;
      // yang dihukum hanya overbought (>70, kejar harga) dan jatuh
      // bebas ekstrem (<20, pisau jatuh).
      rsiPts = (r >= 35 && r <= 60 ? 10 : r >= 30 && r < 35 ? 8
        : r > 60 && r <= 70 ? 7 : r >= 25 && r < 30 ? 6
        : r >= 20 && r < 25 ? 4 : r < 20 ? 2 : 0) * 0.7;
      rsiNote = 'RSI14 ' + fmt(r, 1) + (r > 70 ? ' (overbought, kejar harga)'
        : r < 20 ? ' (jatuh ekstrem)' : r < 35 ? ' (mendingin saat pullback)' : '');
    } else {
      rsiPts = (r >= 40 && r <= 65 ? 10 : r > 65 && r <= 70 ? 8
        : r >= 30 && r < 40 ? 7 : r > 70 && r <= 75 ? 6
        : r > 75 && r <= 80 ? 4 : r > 80 ? 2 : 0) * 0.7;
      rsiNote = 'RSI14 ' + fmt(r, 1) + (r < 30 ? ' (oversold, kejar harga)'
        : r > 80 ? ' (naik ekstrem)' : r > 65 ? ' (menghangat saat pullback)' : '');
    }
    add('rsi', 'RSI mendukung arah', rsiPts, 7, rsiNote);

    // --- SMC: FVG / Order Block / liquidity sweep searah yang menumpuk di zona
    var tolS = isNum(ctx.atr) ? 0.25 * ctx.atr : 0;
    var smc = ctx.smc || {}, smcPts = 0, smcBits = [], smcChip = [];
    var fvg = smc.fvg ? (buy ? smc.fvg.bullish : smc.fvg.bearish) : null;
    if (fvg && rangesOverlap(fvg.bottom, fvg.top, zone.bottom, zone.top, tolS)) {
      smcPts += 4; smcChip.push('FVG');
      smcBits.push('FVG ' + (buy ? 'bullish' : 'bearish') + ' ' + fmt(fvg.bottom) + '–' + fmt(fvg.top) + ' menumpuk di zona');
    }
    var ob = smc.orderBlock;
    if (ob && ob.type === (buy ? 'bullish' : 'bearish') &&
        rangesOverlap(ob.bottom, ob.top, zone.bottom, zone.top, tolS)) {
      smcPts += 4; smcChip.push('OB');
      smcBits.push('Order Block ' + ob.type + ' ' + fmt(ob.bottom) + '–' + fmt(ob.top) + ' menumpuk di zona');
    }
    var swp = smc.sweep;
    if (swp && swp.bias === want) {
      var swAge = isNum(ctx.lastI) ? ctx.lastI - swp.i : null;
      smcPts += swAge != null && swAge <= 12 ? 3 : 2; smcChip.push('Sweep');
      smcBits.push('liquidity sweep ' + swp.type + ' ' + fmt(swp.level) +
        (swAge != null ? ' (' + swAge + ' bar lalu)' : ''));
    }
    add('smc', 'SMC (FVG / Order Block / sweep)', smcPts, 10,
      smcBits.length ? smcBits.join('; ') : 'tidak ada FVG/Order Block/sweep searah di area zona',
      smcChip.length ? smcChip.join('+') : null);

    // --- Candle konfirmasi di 3 bar terakhir
    var cps = ctx.candlePatterns || [], li = ctx.lastI;
    var opp = buy ? 'Bearish' : 'Bullish';
    function recentBy(bias, from, to) {
      return cps.filter(function (cp) {
        return isNum(li) && cp.bias === bias && li - cp.i >= from && li - cp.i <= to;
      });
    }
    var cWith = recentBy(want, 0, 2), cAgainst = recentBy(opp, 0, 2), cOld = recentBy(want, 3, 8);
    var cPts, cNote, cChip = null, lc = ctx.lastCandle;
    if (cWith.length) {
      var best = cWith.filter(function (cp) { return /Engulfing/.test(cp.name); })[0] || cWith[cWith.length - 1];
      cPts = /Engulfing/.test(best.name) ? 8 : 7;
      cChip = /Engulfing/.test(best.name) ? 'Engulfing' : 'Pin Bar';
      cNote = best.name + ' (' + (li - best.i) + ' bar lalu) searah';
      if (cAgainst.length) { cPts -= 3; cNote += ', tapi ada ' + cAgainst[cAgainst.length - 1].name + ' berlawanan'; }
    } else if (cAgainst.length) {
      cPts = 0;
      cNote = cAgainst[cAgainst.length - 1].name + ' berlawanan di 3 bar terakhir';
    } else if (cOld.length) {
      cPts = 3;
      cNote = cOld[cOld.length - 1].name + ' searah tapi sudah ' + (li - cOld[cOld.length - 1].i) + ' bar lalu';
    } else if (lc && isNum(lc.o) && isNum(lc.c) && (buy ? lc.c > lc.o : lc.c < lc.o)) {
      cPts = 3; cNote = 'belum ada engulfing/pin bar, tapi candle terakhir close searah';
    } else {
      cPts = 1; cNote = 'belum ada candle konfirmasi searah';
    }
    add('candle', 'Candle konfirmasi', cPts, 8, cNote, cChip);

    // --- Fibonacci pullback
    var pf = pullbackFib(ctx.swings, price, dir), fPts, fNote, fChip = null;
    if (!pf) { fPts = 2; fNote = 'leg swing searah belum jelas'; }
    else {
      var rt = pf.ratio, pct = (rt * 100).toFixed(1) + '%';
      if (rt >= 0.5 && rt <= 0.786) { fPts = 5; fNote = 'pullback ' + pct + ' dari leg ' + fmt(pf.base.price) + '→' + fmt(pf.anchor.price) + ' (area 50–78,6%)'; fChip = 'Fib ' + pct; }
      else if ((rt >= 0.382 && rt < 0.5) || (rt > 0.786 && rt <= 0.886)) { fPts = 3; fNote = 'pullback ' + pct + ' (dekat area ideal 50–78,6%)'; }
      else if (rt >= 0.236 && rt < 0.382) { fPts = 2; fNote = 'pullback dangkal ' + pct; }
      else if (rt > 0.886 && rt <= 1) { fPts = 0; fNote = 'pullback terlalu dalam ' + pct + ', struktur leg terancam'; }
      else if (rt > 1) { fPts = 0; fNote = 'harga sudah melewati dasar leg (' + pct + ')'; }
      else if (rt >= 0 && rt < 0.236) { fPts = 1; fNote = 'pullback sangat dangkal ' + pct; }
      else { fPts = 1; fNote = 'harga sudah melewati puncak leg (' + pct + '), belum pullback'; }
    }
    add('fibo', 'Fibonacci pullback', fPts, 5, fNote, fChip);

    // --- MACD momentum
    var mc = ctx.macd, mPts, mNote;
    if (!mc || mc.bias == null) { mPts = 3; mNote = 'MACD tidak tersedia'; }
    else {
      mPts = mc.bias === want ? 4 : mc.bias === 'Netral' ? 2 : 0;
      var hs = !isNum(mc.histVal) ? 'Netral' : mc.histVal > 0 ? 'Bullish' : mc.histVal < 0 ? 'Bearish' : 'Netral';
      if (hs === want) mPts += mc.histExpanding ? 3 : 2;
      else if (hs === 'Netral') mPts += 1;
      if (mc.crossType === want.toLowerCase() && isNum(mc.crossBarsAgo) && mc.crossBarsAgo <= 5) mPts += 1;
      mNote = 'MACD ' + mc.bias + ', histogram ' + (isNum(mc.histVal) ? fmt(mc.histVal, 2) : '-') +
        (hs === want ? (mc.histExpanding ? ' mengembang searah' : ' searah tapi menyusut') : hs === 'Netral' ? '' : ' berlawanan') +
        (mc.crossType === want.toLowerCase() && isNum(mc.crossBarsAgo) && mc.crossBarsAgo <= 5
          ? ', cross ' + mc.crossBarsAgo + ' bar lalu searah' : '');
    }
    add('macd', 'MACD momentum searah', mPts, 7, mNote, 'MACD');

    // --- S/R: level yang menopang zona + ruang ke rintangan
    var sr = ctx.sr || {}, srPts = 0, srBits = [], srChip = null;
    var back = buy ? sr.support : sr.resistance, wall = buy ? sr.resistance : sr.support;
    var riskEst = isNum(price) ? Math.abs(price - (buy ? zone.bottom - 0.001 * price : zone.top + 0.001 * price)) : 0;
    if (back && isNum(ctx.atr) &&
        rangesOverlap(back.price, back.price, zone.bottom, zone.top, ctx.atr)) {
      srPts += 3; srChip = buy ? 'Support' : 'Resist';
      srBits.push((buy ? 'support ' : 'resistance ') + fmt(back.price) + ' (' + back.touches + '× sentuh) menopang zona');
    } else if (back) {
      srPts += 1;
      srBits.push((buy ? 'support ' : 'resistance ') + fmt(back.price) + ' jauh dari zona');
    } else {
      srBits.push('tidak ada ' + (buy ? 'support' : 'resistance') + ' terdekat');
    }
    if (!wall) { srPts += 2; srBits.push('tidak ada ' + (buy ? 'resistance' : 'support') + ' terdekat di depan'); }
    else if (riskEst > 0 && isNum(price)) {
      var room = buy ? wall.price - price : price - wall.price;
      srPts += room >= riskEst ? 2 : room >= 0.5 * riskEst ? 1 : 0;
      srBits.push('ruang ke ' + (buy ? 'resistance ' : 'support ') + fmt(wall.price) + ' = ' + (room / riskEst).toFixed(1) + 'R');
    }
    add('sr', 'S/R menopang + ruang ke rintangan', srPts, 5, srBits.join('; '), srChip);

    var top = ctx.top;
    if (top && top.bias === dir) {
      add('pola', 'Pola utama searah (info pendukung)', 3 * (top.score || 0) / 100, 3,
        top.name + ' ' + top.bias + ', skor pola ' + top.score + '/100');
    } else if (top && !top.bias) {
      add('pola', 'Pola utama searah (info pendukung)', 1, 3, top.name + ' netral');
    } else if (top) {
      add('pola', 'Pola utama searah (info pendukung)', 0, 3, top.name + ' ' + top.bias + ' berlawanan arah');
    } else {
      add('pola', 'Pola utama searah (info pendukung)', 0, 3, 'tidak ada pola utama');
    }
    var hm = ctx.harmonic;
    if (hm && hm.status !== 'none' && hm.direction === want) {
      var overlap = hm.prz && zone.bottom != null &&
        hm.prz.bottom <= zone.top && hm.prz.top >= zone.bottom;
      var near = isNum(hm.distance) && isNum(price) && hm.distance <= 0.01 * price;
      add('harmonic', 'Harmonic searah / PRZ dekat zona',
        overlap ? 4 : near ? 3 : 2, 4,
        hm.name + ' ' + hm.direction + (overlap ? ', PRZ tumpang tindih zona'
          : ', jarak harga ke PRZ ' + fmt(hm.distance)));
    } else if (hm && hm.status !== 'none') {
      add('harmonic', 'Harmonic searah / PRZ dekat zona', 0, 4,
        hm.name + ' ' + hm.direction + ' berlawanan arah');
    } else {
      add('harmonic', 'Harmonic searah / PRZ dekat zona', 0, 4,
        'tidak ada harmonic yang memenuhi rasio');
    }
    var vol = ctx.volatilityRegime;
    add('volatilitas', 'Volatilitas normal',
      vol === 'normal' ? 3 : vol === 'rendah' ? 2 : vol === 'tinggi' ? 0 : 2, 3,
      'rezim ATR ' + (vol || 'tidak diketahui'));
    var total = comps.reduce(function (acc, c) { return acc + c.points; }, 0);
    return {
      total: total, components: comps,
      threshold: SIGNAL_SCORE_THRESHOLD, passed: total > SIGNAL_SCORE_THRESHOLD
    };
  }

  /* Penjaga isolasi zona per timeframe: zona hanya sah untuk TF
     asalnya. Tanpa TF yang diminta (pemanggil lama tanpa konteks TF)
     zona diterima apa adanya; dengan TF, zona tanpa tanda TF atau
     bertanda TF lain ditolak — tidak pernah ditampilkan/dipakai. */
  function zonaMatchesTf(zona, tf) {
    if (!zona) return false;
    if (!tf) return true;
    return zona.tf === tf;
  }
  function zonaForTf(zona, tf) {
    return zonaMatchesTf(zona, tf) ? zona : null;
  }

  function buildZonaSignal(price, zona, opts) {
    opts = opts || {};
    var out = {
      state: 'WAIT', bias: null, tf: opts.tf || (zona && zona.tf) || null,
      waitedDirection: null, trade: null, entryDisabled: false,
      activeZone: null, nearest: null, zones: [], reason: '', note: '',
      score: null, scoreBreakdown: [], scoreThreshold: SIGNAL_SCORE_THRESHOLD
    };
    if (opts.tf && !zonaVisibleTf(opts.tf)) {
      out.entryDisabled = true;
      out.reason = 'Zona hanya ditampilkan di M1-M5.';
      return out;
    }
    if (opts.tf && zona && !zonaMatchesTf(zona, opts.tf)) {
      // Zona TF lain tidak boleh jadi sinyal di TF ini.
      out.reason = 'Zona BR1/BR2 ' + opts.tf + ' belum tersedia ' +
        '(zona timeframe lain tidak ditampilkan di chart ' + opts.tf + ').';
      return out;
    }
    if (!isNum(price) || !zona || !zona.ready || !zona.zones) {
      out.reason = opts.zonaUnavailableReason ||
        'Zona dashboard belum tersedia — chart tidak menghitung zona sendiri.';
      return out;
    }
    // Arah dari bias struktur, bukan nextAction (lihat komentar di atas:
    // nextAction WAIT setelah BR2+BR1 tersentuh tidak boleh mematikan
    // sinyal BR1 yang sedang dimasuki harga).
    var direction = zona.bias === 1 ? 'BUY' : zona.bias === -1 ? 'SELL' : null;
    out.waitedDirection = direction;
    var rows = ['br2', 'br1'].map(function (key) {
      var z = zona.zones[key] || {};
      var bottom = Math.min(z.bottom, z.top), top = Math.max(z.bottom, z.top);
      var valid = isNum(bottom) && isNum(top) && top > bottom;
      var inZone = valid && price >= bottom && price <= top;
      var distance = !valid ? null
        : inZone ? 0 : (price < bottom ? bottom - price : price - top);
      var status = zonaSideStatus(zona, key, direction);
      return {
        key: key, name: key.toUpperCase(), tf: out.tf,
        bottom: bottom, top: top,
        buySide: !!z.buySide, valid: valid, inZone: inZone,
        distance: distance, status: status,
        dashboardStatus: z.dashboardStatus || null,
        statusLabel: inZone ? 'SEDANG DI ZONA'
          : z.dashboardStatus ? z.dashboardStatus
          : zonaStatusLabel(status, inZone)
      };
    }).filter(function (r) { return r.valid; });
    out.zones = rows;
    if (!rows.length) {
      out.reason = 'Batas zona BR1/BR2 tidak valid.';
      return out;
    }
    var nearest = rows.slice().sort(function (a, b) {
      return a.distance - b.distance;
    })[0];
    out.nearest = nearest;

    if (!direction) {
      out.reason = 'Bias struktur netral — belum ada arah zona (BUY/SELL) ' +
        'yang bisa ditunggu. Zona terdekat ' + nearest.name + ' (' +
        fmt(nearest.bottom) + ' – ' + fmt(nearest.top) + '), jarak ' +
        fmt(nearest.distance) + '.';
      return out;
    }
    var active = rows.filter(function (r) { return r.inZone; })[0] || null;
    if (!active) {
      out.reason = 'Harga belum masuk zona: menunggu ' + direction + ' di ' +
        nearest.name + ' (' + fmt(nearest.bottom) + ' – ' + fmt(nearest.top) +
        '), jarak ' + fmt(nearest.distance) + '.';
      return out;
    }
    // Sisi geometri zona yang dimasuki harus selaras arah: zona buy-side
    // untuk BUY, sell-side untuk SELL. Kalau tidak selaras, jangan
    // paksakan sinyal.
    var sideOk = direction === 'BUY' ? active.buySide : !active.buySide;
    if (!sideOk) {
      out.reason = 'Harga di dalam ' + active.name + ', tapi sisi geometri ' +
        'zona tidak selaras arah ' + direction + ' struktur — WAIT.';
      return out;
    }
    var other0 = rows.filter(function (r) { return r.key !== active.key; })[0] || null;
    // Gerbang skor: kandidat zona hanya jadi sinyal bila skor > 70.
    var sc = computeSignalScore(Object.assign({}, opts.scoreContext, {
      direction: direction, price: price, zone: active
    }));
    out.score = sc.total;
    out.scoreBreakdown = sc.components;
    out.activeZone = active;
    if (!sc.passed) {
      var kurang = sc.components
        .filter(function (c) { return c.points < c.max; })
        .sort(function (a, b) { return (b.max - b.points) - (a.max - a.points); })
        .slice(0, 3)
        .map(function (c) { return c.label + ' ' + c.points + '/' + c.max; })
        .join(', ');
      var seqNote = (active.name === 'BR1' && other0 && other0.name === 'BR2' && other0.status === 2)
        ? 'BR2 sudah tersentuh (USED), harga lanjut masuk BR1. ' : '';
      out.reason = seqNote + 'Sudah di zona ' + active.name + ' searah bias ' + direction +
        ', skor sinyal ' + sc.total + '/100 — belum di atas ' +
        SIGNAL_SCORE_THRESHOLD + ', jadi belum sinyal. Komponen yang kurang: ' +
        kurang + '.';
      return out;
    }
    // Sekuensial: BR2 sudah tersentuh (USED) lalu harga lanjut masuk BR1.
    // BR1 adalah zona entry terpisah yang sekarang aktif — sebut jujur.
    var other = rows.filter(function (r) { return r.key !== active.key; })[0] || null;
    var note = (active.name === 'BR1' && other && other.name === 'BR2' && other.status === 2)
      ? 'BR2 sudah tersentuh (USED), harga lanjut masuk BR1 — sekarang BR1 yang aktif.'
      : '';

    var entry = price;
    var buffer = 0.001 * entry; // 0,1% harga, konsisten tutorial ZONA A1
    var stop = direction === 'BUY' ? active.bottom - buffer : active.top + buffer;
    var risk = Math.abs(entry - stop);
    if (!(risk > 0)) {
      out.reason = 'Jarak stop zona tidak valid — WAIT.';
      return out;
    }
    var target = direction === 'BUY' ? entry + risk : entry - risk; // target referensi 1R
    var m = computeRR(entry, stop, target);
    out.state = 'ACTIVE';
    out.bias = direction;
    out.trade = {
      source: 'ZONA', tf: out.tf,
      zone: active.name, pattern: 'ZONA ' + active.name,
      name: 'ZONA ' + active.name, bias: direction,
      entry: entry, stop: stop, target: target,
      risk: m.risk, reward: m.reward, rr: m.rr, invalidation: stop,
      zoneBottom: active.bottom, zoneTop: active.top,
      zoneStatus: active.status, zoneStatusLabel: active.statusLabel,
      score: sc.total, scoreBreakdown: sc.components,
      buffer: buffer, targetLabel: 'Target referensi 1R', note: note
    };
    out.note = note;
    out.reason = 'Close di dalam ' + active.name + ' sisi ' +
      (direction === 'BUY' ? 'buy' : 'sell') + ' searah bias struktur ' +
      direction + ', skor sinyal ' + sc.total + '/100 (di atas ' +
      SIGNAL_SCORE_THRESHOLD + ').' + (note ? ' ' + note : '');
    return out;
  }

  /* Hitung zona DEMO via ZonaA1Engine (standalone tanpa API saja). swingLength per-TF sama
     seperti sebelumnya: M1=50, M5=30, M15/M30/H1=20 (240 bar).
     Hanya candle yang sudah close yang masuk (candle berjalan tidak
     menggeser zona/skor/sinyal); `now` opsional untuk tes/demo. */
  function computeZona(candles, tf, swingOverride, now) {
    var engine = global.ZonaA1Engine;
    candles = closedCandles(candles, tf, now);
    if (!engine || typeof engine.compute !== 'function' || !candles.length) return null;
    try {
      var mapped = candles.map(function (c) {
        return { time: Math.floor(c.t / 1000), open: c.o, high: c.h, low: c.l, close: c.c };
      });
      var swingLen = swingOverride || ({ M1: 50, M5: 30 })[tf] || 20;
      // orientByBias (gabungan zip Claude v14, 18 Des 2026): sisi zona
      // lokal/demo selalu searah bias struktur, tidak berlawanan dashboard.
      var z = engine.compute(mapped, { swingLength: swingLen, orientByBias: true });
      if (!z || !z.ready) return null;
      // Tandai TF asal: zona ini hanya boleh tampil di chart TF ini.
      z.tf = tf || null;
      z.source = 'demo';
      return z;
    } catch (e) {
      return null;
    }
  }

  /* ================= analisa teknikal tambahan (deskriptif) =================
     Semua di bawah ini bacaan deskriptif untuk edukasi/konfluensi.
     Bukan sinyal, bukan probabilitas menang (backtest pola utama negatif). */

  function median(arr) {
    var v = arr.filter(isNum).slice().sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    var m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }

  /* Bollinger Bands 20, 2 sigma (populasi). */
  function bollinger(candles, period, mult) {
    period = period || 20; mult = mult || 2;
    var n = candles.length;
    var upper = new Array(n).fill(null), mid = new Array(n).fill(null), lower = new Array(n).fill(null);
    var bandwidths = [];
    for (var i = period - 1; i < n; i++) {
      var sum = 0, j;
      for (j = i - period + 1; j <= i; j++) sum += candles[j].c;
      var mean = sum / period, sq = 0;
      for (j = i - period + 1; j <= i; j++) sq += Math.pow(candles[j].c - mean, 2);
      var sd = Math.sqrt(sq / period);
      mid[i] = mean; upper[i] = mean + mult * sd; lower[i] = mean - mult * sd;
      if (mean > 0) bandwidths.push((upper[i] - lower[i]) / mean);
    }
    var li = n - 1, price = n ? candles[li].c : null;
    var percentB = (upper[li] != null && upper[li] > lower[li])
      ? (price - lower[li]) / (upper[li] - lower[li]) : null;
    var bw = bandwidths.length ? bandwidths[bandwidths.length - 1] : null;
    var bwMedian = median(bandwidths.slice(-100));
    var state = 'normal';
    if (bw != null && bwMedian > 0) {
      if (bw < 0.8 * bwMedian) state = 'squeeze';
      else if (bw > 1.2 * bwMedian) state = 'ekspansi';
    }
    return {
      upper: upper, mid: mid, lower: lower,
      upperVal: upper[li], midVal: mid[li], lowerVal: lower[li],
      percentB: percentB, bandwidth: bw, bandwidthMedian: bwMedian, state: state
    };
  }

  /* MACD 12,26,9 dari close. */
  function macd(closes) {
    var fast = ema(closes, 12), slow = ema(closes, 26);
    var n = closes.length, line = new Array(n).fill(null);
    var seg = [], segIdx = [];
    for (var i = 0; i < n; i++) {
      if (fast[i] != null && slow[i] != null) {
        line[i] = fast[i] - slow[i]; seg.push(line[i]); segIdx.push(i);
      }
    }
    var sigSeg = ema(seg, 9);
    var signal = new Array(n).fill(null), hist = new Array(n).fill(null);
    segIdx.forEach(function (idx, k) {
      if (sigSeg[k] != null) { signal[idx] = sigSeg[k]; hist[idx] = line[idx] - signal[idx]; }
    });
    var li = n - 1;
    var crossBarsAgo = null, crossType = null;
    for (var j = li; j > 0; j--) {
      if (hist[j] == null || hist[j - 1] == null) continue;
      if (hist[j - 1] <= 0 && hist[j] > 0) { crossBarsAgo = li - j; crossType = 'bullish'; break; }
      if (hist[j - 1] >= 0 && hist[j] < 0) { crossBarsAgo = li - j; crossType = 'bearish'; break; }
    }
    var h = hist[li], hp = li > 0 ? hist[li - 1] : null;
    return {
      line: line, signal: signal, hist: hist,
      macdVal: line[li], signalVal: signal[li], histVal: h,
      // Bias tren: MACD+signal di atas nol = bullish (histogram kecil negatif
      // di tren naik stabil = momentum melemah, bukan bearish). Di sekitar nol,
      // pakai tanda histogram.
      bias: (line[li] == null || signal[li] == null) ? 'Netral'
        : (line[li] > 0 && signal[li] > 0) ? 'Bullish'
        : (line[li] < 0 && signal[li] < 0) ? 'Bearish'
        : (h > 0 ? 'Bullish' : h < 0 ? 'Bearish' : 'Netral'),
      crossBarsAgo: crossBarsAgo, crossType: crossType,
      histExpanding: (h != null && hp != null) ? Math.abs(h) > Math.abs(hp) : null
    };
  }

  /* Fibonacci retracement dari leg swing terakhir (dua titik zigzag terakhir). */
  var FIBO_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786];
  function fibonacci(swings, price) {
    if (!swings || swings.length < 2) return null;
    var from = swings[swings.length - 2], to = swings[swings.length - 1];
    if (from.price === to.price) return null;
    var direction = to.price > from.price ? 'naik' : 'turun';
    var levels = FIBO_RATIOS.map(function (r) {
      return { ratio: r, price: to.price - r * (to.price - from.price) };
    });
    var nearest = null;
    levels.forEach(function (lv) {
      if (!nearest || Math.abs(lv.price - price) < Math.abs(nearest.price - price)) nearest = lv;
    });
    return { from: from, to: to, direction: direction, levels: levels, nearest: nearest };
  }

  /* Fair Value Gap: celah 3 candle yang belum terisi penuh.
     Bullish: low[i] > high[i-2]; terisi bila harga kemudian turun <= batas bawah.
     Bearish: high[i] < low[i-2]; terisi bila harga kemudian naik >= batas atas. */
  function detectFVG(candles) {
    var bull = null, bear = null;
    for (var i = 2; i < candles.length; i++) {
      var c = candles[i], a = candles[i - 2];
      if (c.l > a.h) {
        var filledB = false;
        for (var j = i + 1; j < candles.length; j++) if (candles[j].l <= a.h) { filledB = true; break; }
        if (!filledB) bull = { type: 'bullish', top: c.l, bottom: a.h, startI: i - 1, i: i, t: candles[i - 1].t };
      }
      if (c.h < a.l) {
        var filledS = false;
        for (var k = i + 1; k < candles.length; k++) if (candles[k].h >= a.l) { filledS = true; break; }
        if (!filledS) bear = { type: 'bearish', top: a.l, bottom: c.h, startI: i - 1, i: i, t: candles[i - 1].t };
      }
    }
    return { bullish: bull, bearish: bear };
  }

  /* Order Block: candle berlawanan arah terakhir sebelum break struktur
     (close menembus swing high/low sebelumnya) yang paling baru. */
  function detectOrderBlock(candles, swings) {
    var n = candles.length;
    for (var i = n - 1; i >= Math.max(20, n - 90); i--) {
      var prevHigh = null, prevLow = null;
      swings.forEach(function (sw) {
        if (sw.i >= i - 1) return;
        if (sw.type === 'H' && (!prevHigh || sw.i > prevHigh.i)) prevHigh = sw;
        if (sw.type === 'L' && (!prevLow || sw.i > prevLow.i)) prevLow = sw;
      });
      var bullBreak = prevHigh && candles[i].c > prevHigh.price && candles[i - 1].c <= prevHigh.price;
      var bearBreak = prevLow && candles[i].c < prevLow.price && candles[i - 1].c >= prevLow.price;
      if (!bullBreak && !bearBreak) continue;
      for (var j = i - 1; j >= Math.max(0, i - 12); j--) {
        var cd = candles[j];
        if (bullBreak && cd.c < cd.o) {
          return { type: 'bullish', top: cd.h, bottom: cd.l, i: j, t: cd.t, breakI: i, breakLevel: prevHigh.price };
        }
        if (bearBreak && cd.c > cd.o) {
          return { type: 'bearish', top: cd.h, bottom: cd.l, i: j, t: cd.t, breakI: i, breakLevel: prevLow.price };
        }
      }
      return null; // break ada tapi tidak ada candle berlawanan dalam 12 bar
    }
    return null;
  }

  /* Liquidity sweep: wick menembus swing high/low sebelumnya lalu close
     kembali ke dalam, dalam 30 bar terakhir. */
  function liquiditySweep(candles, swings) {
    var n = candles.length, found = null;
    for (var i = Math.max(1, n - 30); i < n; i++) {
      var priorH = null, priorL = null;
      swings.forEach(function (sw) {
        if (sw.i >= i - 2) return;
        if (sw.type === 'H' && (!priorH || sw.i > priorH.i)) priorH = sw;
        if (sw.type === 'L' && (!priorL || sw.i > priorL.i)) priorL = sw;
      });
      var c = candles[i];
      if (priorH && c.h > priorH.price && c.c < priorH.price) {
        found = { type: 'atas', bias: 'Bearish', i: i, t: c.t, level: priorH.price };
      } else if (priorL && c.l < priorL.price && c.c > priorL.price) {
        found = { type: 'bawah', bias: 'Bullish', i: i, t: c.t, level: priorL.price };
      }
    }
    return found;
  }

  /* Pola candlestick di ~12 bar terakhir. */
  function candlePatterns(candles, count) {
    count = count || 12;
    var out = [], n = candles.length;
    for (var i = Math.max(1, n - count); i < n; i++) {
      var c = candles[i], p = candles[i - 1];
      var body = Math.abs(c.c - c.o), range = c.h - c.l;
      var upperWick = c.h - Math.max(c.o, c.c), lowerWick = Math.min(c.o, c.c) - c.l;
      var prevBody = Math.abs(p.c - p.o);
      if (p.c < p.o && c.c > c.o && c.c >= p.o && c.o <= p.c && body > prevBody) {
        out.push({ i: i, t: c.t, name: 'Bullish Engulfing', bias: 'Bullish' });
      } else if (p.c > p.o && c.c < c.o && c.c <= p.o && c.o >= p.c && body > prevBody) {
        out.push({ i: i, t: c.t, name: 'Bearish Engulfing', bias: 'Bearish' });
      }
      if (range > 0 && body > 0 && lowerWick >= 2 * body && upperWick <= 0.6 * body) {
        out.push({ i: i, t: c.t, name: 'Pin Bar Bullish (hammer)', bias: 'Bullish' });
      } else if (range > 0 && body > 0 && upperWick >= 2 * body && lowerWick <= 0.6 * body) {
        out.push({ i: i, t: c.t, name: 'Pin Bar Bearish (shooting star)', bias: 'Bearish' });
      }
      if (range > 0 && body <= 0.1 * range) {
        out.push({ i: i, t: c.t, name: 'Doji', bias: 'Netral' });
      }
      if (c.h <= p.h && c.l >= p.l) {
        out.push({ i: i, t: c.t, name: 'Inside Bar', bias: 'Netral' });
      }
    }
    // Doji/inside bar bisa sangat sering di market datar: batasi netral
    // ke 3 terakhir agar pola berarah tidak tenggelam.
    var directional = out.filter(function (cp) { return cp.bias !== 'Netral'; });
    var neutral = out.filter(function (cp) { return cp.bias === 'Netral'; }).slice(-3);
    return directional.concat(neutral)
      .sort(function (a, b) { return a.i - b.i; }).slice(-8);
  }

  /* Harmonic Pattern (deskriptif/info saja — BUKAN sumber sinyal).
     Deteksi X-A-B-C-D dari swing zigzag yang sama dengan suite lain.
     Rasio standar Carney: B = retracement AB terhadap XA, C =
     retracement BC terhadap AB (Cypher: ekstensi XC terhadap XA;
     Shark: ekstensi BC terhadap AB), D/PRZ = retracement/ekstensi AD
     terhadap XA (Cypher: CD terhadap XC; ABCD: CD = AB), plus proyeksi
     BC = CD/BC. Kandidat hanya diterima bila semua rasio kunci dekat
     ideal/rangenya (toleransi kecil); skor = kedekatan rasio, bukan
     probabilitas. Hasil tidak pernah mengubah sinyal BR1/BR2. */
  var HARMONIC_DEFS = [
    { type: 'gartley', name: 'Gartley', b: [0.618, 0.618], c: [0.382, 0.886], cBase: 'AB', d: [0.786, 0.786], dBase: 'XA', bc: [1.13, 1.618] },
    { type: 'bat', name: 'Bat', b: [0.382, 0.5], c: [0.382, 0.886], cBase: 'AB', d: [0.886, 0.886], dBase: 'XA', bc: [1.618, 2.618] },
    { type: 'butterfly', name: 'Butterfly', b: [0.786, 0.786], c: [0.382, 0.886], cBase: 'AB', d: [1.27, 1.27], dBase: 'XA', bc: [1.618, 2.24] },
    { type: 'crab', name: 'Crab', b: [0.382, 0.618], c: [0.382, 0.886], cBase: 'AB', d: [1.618, 1.618], dBase: 'XA', bc: [2.24, 3.618] },
    { type: 'shark', name: 'Shark', b: [0.382, 0.618], c: [1.13, 1.618], cBase: 'AB', d: [0.886, 1.13], dBase: 'XA', bc: [1.618, 2.24] },
    { type: 'cypher', name: 'Cypher', b: [0.382, 0.618], c: [1.272, 1.414], cBase: 'XA', d: [0.786, 0.786], dBase: 'XC', bc: null },
    { type: 'abcd', name: 'ABCD', b: [0.236, 0.886], c: [0.382, 0.886], cBase: 'AB', d: [0.9, 1.1], dBase: 'AB', bc: [1.13, 1.618], penalty: 15 }
  ];

  function harmonicRangeDev(v, range) {
    if (!isNum(v) || !range) return 0;
    if (v < range[0]) return range[0] - v;
    if (v > range[1]) return v - range[1];
    return 0;
  }
  function harmonicIdealText(range) {
    if (!range) return '-';
    return range[0] === range[1] ? range[0].toFixed(3)
      : range[0].toFixed(3) + '–' + range[1].toFixed(3);
  }

  /* Satu kandidat harmonic dari 4 titik X-A-B-C (sedang terbentuk,
     PRZ diproyeksikan) atau 5 titik X-A-B-C-D (terbentuk). Null bila
     geometri/rasio tidak memenuhi syarat pola ini. */
  function harmonicCandidate(points, def, price, atrVal, formed) {
    if (!points || points.length < 4) return null;
    var X = points[0], A = points[1], B = points[2], C = points[3];
    var D = formed ? points[4] : null;
    if (formed && !D) return null;
    var dir = A.price > X.price ? 1 : A.price < X.price ? -1 : 0;
    if (!dir) return null;
    // Geometri zigzag: B melawan XA, C melawan AB, D melawan BC.
    if (dir * (B.price - A.price) >= 0 || dir * (C.price - B.price) <= 0) return null;
    if (D && dir * (D.price - C.price) >= 0) return null;
    var xa = Math.abs(A.price - X.price);
    var ab = Math.abs(B.price - A.price);
    var bc = Math.abs(C.price - B.price);
    if (!(xa > 0) || !(ab > 0) || !(bc > 0)) return null;
    // Leg XA harus cukup besar vs noise (ATR) agar bukan pola karangan
    // dari swing kecil.
    if (isNum(atrVal) && atrVal > 0 && xa < 2.2 * atrVal) return null;
    var spanEnd = D || C;
    if (isNum(X.i) && isNum(spanEnd.i) && spanEnd.i - X.i < 8) return null;

    var bRatio = ab / xa;
    var cRatio = def.cBase === 'XA' ? Math.abs(C.price - X.price) / xa : bc / ab;
    var bDev = harmonicRangeDev(bRatio, def.b);
    var cDev = harmonicRangeDev(cRatio, def.c);
    if (bDev > 0.055 || cDev > 0.055) return null;

    // Harga D ideal + pita PRZ dari rasio D pola ini.
    var dMid = (def.d[0] + def.d[1]) / 2;
    var dPriceAt = function (r) {
      if (def.dBase === 'XC') return C.price - dir * r * Math.abs(C.price - X.price);
      if (def.dBase === 'AB') return C.price - dir * r * ab; // ABCD: CD = r x AB
      return A.price - dir * r * xa;
    };
    var idealD = dPriceAt(dMid);
    var expand = (def.d[0] === def.d[1] ? 0.05 : 0.03) * xa;
    var prz = {
      bottom: Math.min(dPriceAt(def.d[0]), dPriceAt(def.d[1])) - expand,
      top: Math.max(dPriceAt(def.d[0]), dPriceAt(def.d[1])) + expand,
      ideal: idealD
    };

    var ratios = {
      b: { label: 'B/XA', actual: bRatio, ideal: def.b, idealText: harmonicIdealText(def.b) },
      c: {
        label: def.cBase === 'XA' ? 'C/XA (ekstensi)' : 'C/AB',
        actual: cRatio, ideal: def.c, idealText: harmonicIdealText(def.c)
      },
      d: null, bc: null
    };
    var score;
    if (formed) {
      var cd = Math.abs(D.price - C.price);
      var dRatio = def.dBase === 'XC' ? cd / Math.abs(C.price - X.price)
        : def.dBase === 'AB' ? cd / ab
        : Math.abs(D.price - A.price) / xa;
      var bcRatio = bc > 0 ? cd / bc : null;
      var dDev = harmonicRangeDev(dRatio, def.d);
      var bcDev = def.bc ? harmonicRangeDev(bcRatio, def.bc) : 0;
      if (dDev > 0.065 || bcDev > 0.3) return null;
      ratios.d = {
        label: def.dBase === 'XC' ? 'D/XC' : def.dBase === 'AB' ? 'CD/AB' : 'D/XA',
        actual: dRatio, ideal: def.d, idealText: harmonicIdealText(def.d)
      };
      if (def.bc) {
        ratios.bc = { label: 'Proyeksi BC (CD/BC)', actual: bcRatio, ideal: def.bc, idealText: harmonicIdealText(def.bc) };
      }
      // ABCD range-nya lebar: penalti spesifisitas agar pola bernama
      // (Gartley/Bat/dst) menang bila sama-sama cocok.
      score = Math.round(clamp(100 - (bDev * 220 + cDev * 160 + dDev * 260 + bcDev * 40) - (def.penalty || 0), 0, 100));
      if (score < 55) return null;
    } else {
      // Sedang terbentuk: skor hanya dari rasio B/C yang sudah ada.
      score = Math.round(clamp(100 - (bDev * 260 + cDev * 200) - (def.penalty || 0), 0, 100));
      if (score < 60) return null;
      ratios.d = {
        label: def.dBase === 'XC' ? 'D/XC (proyeksi)' : def.dBase === 'AB' ? 'CD/AB (proyeksi)' : 'D/XA (proyeksi)',
        actual: null, ideal: def.d, idealText: harmonicIdealText(def.d)
      };
    }

    var distance = !isNum(price) ? null
      : price >= prz.bottom && price <= prz.top ? 0
      : price < prz.bottom ? prz.bottom - price : price - prz.top;
    return {
      status: formed ? 'formed' : 'forming',
      statusLabel: formed ? 'Terbentuk' : 'Sedang terbentuk',
      type: def.type, name: def.name,
      direction: dir === 1 ? 'Bullish' : 'Bearish',
      infoBias: dir === 1 ? 'BUY' : 'SELL', // label info saja, bukan sinyal
      score: score, dir: dir, xa: xa,
      points: { X: X, A: A, B: B, C: C, D: D },
      ratios: ratios, prz: prz, distance: distance, price: price,
      tentativeD: !!(D && D.tentative)
    };
  }

  /* Cari harmonic terbaik dari swing terakhir yang relevan: kandidat
     terbentuk (5 swing) diprioritaskan D paling baru lalu skor; bila
     tidak ada yang terbentuk baru-baru ini, kandidat sedang terbentuk
     (X-A-B-C terakhir / sebelum swing tentatif terakhir) dengan PRZ
     proyeksi. Tidak ada kandidat = status 'none' jujur. */
  function detectHarmonic(swings, price, atrVal, lastI) {
    var none = {
      status: 'none', statusLabel: 'Tidak ada pola harmonic yang memenuhi rasio',
      type: null, name: null, direction: null, score: null,
      points: null, ratios: null, prz: null, distance: null, price: price
    };
    if (!swings || swings.length < 4) return none;
    var li = isNum(lastI) ? lastI : swings[swings.length - 1].i;

    var completed = [];
    for (var end = swings.length - 1; end >= 4; end--) {
      var dPt = swings[end];
      if (isNum(dPt.i) && li - dPt.i > 45) break; // D terlalu lama, tidak relevan lagi
      var win = swings.slice(end - 4, end + 1);
      for (var k = 0; k < HARMONIC_DEFS.length; k++) {
        var cand = harmonicCandidate(win, HARMONIC_DEFS[k], price, atrVal, true);
        if (cand) { cand._defOrder = k; completed.push(cand); }
      }
    }
    completed.sort(function (p, q) {
      return (q.points.D.i - p.points.D.i) || (q.score - p.score) || (p._defOrder - q._defOrder);
    });

    var forming = [];
    [swings.length - 1, swings.length - 2].forEach(function (endIdx) {
      if (endIdx < 3) return;
      var cPt = swings[endIdx];
      if (isNum(cPt.i) && li - cPt.i > 60) return;
      var win4 = swings.slice(endIdx - 3, endIdx + 1);
      HARMONIC_DEFS.forEach(function (def, k) {
        var cand = harmonicCandidate(win4, def, price, atrVal, false);
        if (!cand) return;
        // Harga sudah menembus jauh sisi jauh PRZ: proyeksi terlewat /
        // invalid, jangan tampilkan sebagai sedang terbentuk.
        if (isNum(price)) {
          var through = cand.dir === 1
            ? price < cand.prz.bottom - 0.02 * cand.xa
            : price > cand.prz.top + 0.02 * cand.xa;
          if (through) return;
        }
        cand._defOrder = k;
        forming.push(cand);
      });
    });
    forming.sort(function (p, q) {
      return (q.score - p.score) || (q.points.C.i - p.points.C.i) || (p._defOrder - q._defOrder);
    });

    var bestFormed = completed[0] || null;
    var bestForming = forming[0] || null;
    var chosen = null;
    if (bestFormed && (!bestForming || li - bestFormed.points.D.i <= 30)) chosen = bestFormed;
    else if (bestForming) chosen = bestForming;
    else chosen = bestFormed;
    if (!chosen) return none;
    delete chosen._defOrder;
    return chosen;
  }

  /* Struktur swing: HH/HL bullish, LH/LL bearish, selain itu campuran. */
  function swingStructure(swings) {
    var highs = swings.filter(function (s) { return s.type === 'H'; });
    var lows = swings.filter(function (s) { return s.type === 'L'; });
    if (highs.length < 2 || lows.length < 2) return { bias: 'Netral', label: 'swing belum cukup' };
    var hh = highs[highs.length - 1].price > highs[highs.length - 2].price;
    var hl = lows[lows.length - 1].price > lows[lows.length - 2].price;
    var lh = highs[highs.length - 1].price < highs[highs.length - 2].price;
    var ll = lows[lows.length - 1].price < lows[lows.length - 2].price;
    if (hh && hl) return { bias: 'Bullish', label: 'HH + HL' };
    if (lh && ll) return { bias: 'Bearish', label: 'LH + LL' };
    return { bias: 'Netral', label: (hh ? 'HH' : lh ? 'LH' : 'high datar') + ' + ' + (hl ? 'HL' : ll ? 'LL' : 'low datar') };
  }

  /* Rezim volatilitas ATR vs median ATR 100 bar terakhir. */
  function volatilityRegime(atrArr, atrVal) {
    var med = median((atrArr || []).slice(-100));
    if (!(med > 0) || !(atrVal > 0)) return { regime: 'normal', ratio: null, median: med };
    var ratio = atrVal / med;
    return {
      regime: ratio < 0.75 ? 'rendah' : ratio > 1.3 ? 'tinggi' : 'normal',
      ratio: ratio, median: med
    };
  }

  /* Papan konfluensi deskriptif. zona opsional (output zona-chart-engine). */
  function buildConfluence(a, zona) {
    if (!a || !a.ok) return { rows: [], bullish: 0, bearish: 0, netral: 0 };
    var rows = [];
    rows.push({
      label: 'Tren EMA',
      bias: a.trend === 'naik' ? 'Bullish' : a.trend === 'turun' ? 'Bearish' : 'Netral',
      value: 'EMA20 ' + fmt(a.ema20Val) + ' vs EMA50 ' + fmt(a.ema50Val) + ', harga ' + fmt(a.price)
    });
    rows.push({ label: 'Struktur swing', bias: a.structure.bias, value: a.structure.label });
    rows.push({
      label: 'RSI14',
      bias: a.rsi == null ? 'Netral' : a.rsi > 55 ? 'Bullish' : a.rsi < 45 ? 'Bearish' : 'Netral',
      value: fmt(a.rsi, 1) + (a.rsi >= 70 ? ' (overbought)' : a.rsi <= 30 ? ' (oversold)' : '')
    });
    rows.push({
      label: 'MACD',
      bias: a.macd ? a.macd.bias : 'Netral',
      value: a.macd && a.macd.histVal != null ? 'histogram ' + fmt(a.macd.histVal) : '-'
    });
    var pb = a.bollinger ? a.bollinger.percentB : null;
    rows.push({
      label: 'Posisi Bollinger %B',
      bias: pb == null ? 'Netral' : pb > 0.55 ? 'Bullish' : pb < 0.45 ? 'Bearish' : 'Netral',
      value: pb == null ? '-' : fmt(pb, 2)
    });
    rows.push({
      label: 'Pola utama (info saja)',
      bias: a.top && a.top.bias === 'BUY' ? 'Bullish' : a.top && a.top.bias === 'SELL' ? 'Bearish' : 'Netral',
      value: (a.top ? a.top.name + ' (skor bentuk ' + a.top.score + ')' : 'tidak ada pola') +
        ' — hanya info, bukan sumber sinyal'
    });
    if (zona) {
      var sig = a.zonaSignal;
      rows.push({
        label: 'Sinyal zona BR1/BR2',
        bias: sig && sig.bias === 'BUY' ? 'Bullish'
          : sig && sig.bias === 'SELL' ? 'Bearish'
          : zona.bias === 1 ? 'Bullish' : zona.bias === -1 ? 'Bearish' : 'Netral',
        value: sig
          ? (sig.state === 'ACTIVE'
              ? sig.bias + ' aktif di ' + sig.trade.zone + ' (' + sig.trade.zoneStatusLabel +
                '), skor sinyal ' + sig.score + '/100'
              : sig.score != null && sig.activeZone
                ? 'WAIT di ' + sig.activeZone.name + ', skor sinyal ' + sig.score +
                  '/100 belum di atas ' + SIGNAL_SCORE_THRESHOLD
                : 'WAIT' + (sig.waitedDirection ? ' menunggu ' + sig.waitedDirection : '') +
                  (sig.nearest ? ' • terdekat ' + sig.nearest.name + ' jarak ' + fmt(sig.nearest.distance) : ''))
          : zona.biasLabel + ' • arah zona ' +
            (zona.bias === 1 ? 'BUY' : zona.bias === -1 ? 'SELL' : 'netral')
      });
    }
    rows.push({
      label: 'Divergensi RSI',
      bias: a.divergence ? (a.divergence.type === 'bullish' ? 'Bullish' : 'Bearish') : 'Netral',
      value: a.divergence ? a.divergence.label : 'tidak ada'
    });
    var counts = { bullish: 0, bearish: 0, netral: 0 };
    rows.forEach(function (r) {
      if (r.bias === 'Bullish') counts.bullish++;
      else if (r.bias === 'Bearish') counts.bearish++;
      else counts.netral++;
    });
    return { rows: rows, bullish: counts.bullish, bearish: counts.bearish, netral: counts.netral };
  }

  /* Narasi Analisa Entri (deskriptif, dari skor + konteks yang sama):
     kenapa entri / yang bikin ragu / skenario batal / rencana. Untuk
     WAIT di dalam zona: apa yang sudah mendukung + apa yang kurang;
     WAIT di luar zona: apa yang ditunggu. Bukan
     rekomendasi investasi, bukan probabilitas menang. */
  function buildEntryNarrative(a) {
    if (!a || !a.ok || !a.zonaSignal) return null;
    var sig = a.zonaSignal, dir = sig.waitedDirection, buy = dir === 'BUY';
    var comps = sig.scoreBreakdown || [];
    var active = sig.state === 'ACTIVE' && !!sig.trade;
    var inZone = sig.score != null && !!sig.activeZone;
    var price = a.price, atrV = a.atr, lastI = a.candles.length - 1;
    var out = {
      mode: active ? 'ACTIVE' : inZone ? 'WAIT_ZONE' : 'WAIT_FAR',
      tone: active ? (buy ? 'buy' : 'sell') : 'wait', headline: '', sections: []
    };
    function line(c) { return c.label + ' (' + c.points + '/' + c.max + '): ' + c.note; }
    function sec(kind, title, items) { if (items.length) out.sections.push({ kind: kind, title: title, items: items }); }

    if (!inZone) {
      var items = [];
      if (dir && sig.nearest) {
        var n = sig.nearest;
        out.headline = 'WAIT — tunggu harga ke ' + n.name + ' untuk ' + dir + '.';
        items.push('Harga ' + fmt(price) + ' → ' + n.name + ' ' + fmt(n.bottom) + ' – ' + fmt(n.top) +
          ', jarak ' + fmt(n.distance) + (atrV > 0 ? ' (±' + (n.distance / atrV).toFixed(1) + '× ATR)' : '') +
          ', status ' + n.statusLabel + '.');
        items.push('Begitu close masuk zona searah ' + dir + ', skor konfluensi dihitung; sinyal hanya bila skor > ' +
          SIGNAL_SCORE_THRESHOLD + '.');
      } else {
        out.headline = 'WAIT — bias struktur netral, belum ada arah zona.';
        items.push('Sinyal butuh arah BUY/SELL dari struktur dulu, baru harga masuk zona searah.');
      }
      sec('wait', 'Yang ditunggu', items);
      var now = [];
      now.push('Struktur swing: ' + (a.structure && a.structure.bias || '-') + '; tren EMA: ' + a.trend + '.');
      if (a.macd && a.macd.bias) now.push('MACD ' + a.macd.bias + ', RSI14 ' + fmt(a.rsi, 1) + '.');
      if (a.smc && a.smc.sweep) now.push('Liquidity sweep ' + a.smc.sweep.type + ' ' + fmt(a.smc.sweep.level) + ' (' + a.smc.sweep.bias + ').');
      sec('why', 'Kondisi sekarang (belum dinilai skor)', now);
      return out;
    }

    var z = sig.activeZone, score = sig.score;
    var strong = comps.filter(function (c) { return c.max && c.points / c.max >= 0.7; });
    var weak = comps.filter(function (c) { return c.max && c.points / c.max < 0.5; });
    var why = strong.filter(function (c) { return c.key !== 'bias'; }).map(line);
    var doubts = weak.map(line);
    if (a.divergence && ((buy && a.divergence.type === 'bearish') || (!buy && a.divergence.type === 'bullish'))) {
      doubts.push('Divergensi RSI berlawanan arah: ' + a.divergence.label + '.');
    }
    var sw = a.smc && a.smc.sweep;
    if (sw && sw.bias !== (buy ? 'Bullish' : 'Bearish') && lastI - sw.i <= 12) {
      doubts.push('Ada liquidity sweep ' + sw.type + ' ' + fmt(sw.level) + ' (' + (lastI - sw.i) + ' bar lalu) berlawanan arah.');
    }
    if (active && score <= SIGNAL_SCORE_THRESHOLD + 5) {
      doubts.push('Skor ' + score + ' hanya tipis di atas ' + SIGNAL_SCORE_THRESHOLD + ' — setup lolos gerbang, tapi margin kualitasnya kecil.');
    }
    var elN = a.elliott;
    if (elN && elN.status !== 'none' && a.evidence && a.evidence.layers.elliott) {
      var elLine = elN.label + ' (hitungan tentatif, swing terakhir bisa berubah); ' +
        'invalidasi hitungan di ' + fmt(elN.invalidation) + '.';
      if (elN.phase === 'complete' || elN.direction !== (buy ? 'Bullish' : 'Bearish')) {
        doubts.push(elLine + (elN.phase === 'complete' ? ' Wave 5 selesai — hati-hati kejar harga.' : ''));
      } else {
        why.push(elLine);
      }
    }
    if (!doubts.length) doubts.push('Tidak ada faktor penentang yang menonjol di bacaan saat ini.');

    var invalid = [];
    var edge = buy ? z.bottom : z.top;
    if (active) {
      invalid.push('Close ' + (buy ? 'di bawah ' : 'di atas ') + fmt(sig.trade.invalidation) + ' (stop, di luar tepi jauh zona) = setup batal.');
    } else {
      invalid.push('Close ' + (buy ? 'di bawah ' : 'di atas ') + fmt(edge) + ' (tepi jauh ' + z.name + ') = zona gagal menahan harga.');
    }
    if (isNum(a.ema20Val) && isNum(a.ema50Val)) {
      var al = buy ? a.ema20Val > a.ema50Val : a.ema20Val < a.ema50Val;
      invalid.push(al
        ? 'EMA20 menyeberang ' + (buy ? 'di bawah' : 'di atas') + ' EMA50 (' + fmt(a.ema50Val) + ') dan bertahan = tren searah melemah.'
        : 'EMA20 sudah menyeberang EMA50 — tren searah sudah melemah, waspada lebih ketat.');
    }
    var stopRef = active ? sig.trade.stop : edge;
    var swing = null;
    (a.swings || []).forEach(function (s0) {
      if (s0.type === (buy ? 'L' : 'H') && (buy ? s0.price < price : s0.price > price)) swing = s0;
    });
    if (swing && (buy ? swing.price > stopRef : swing.price < stopRef)) {
      invalid.push('Close ' + (buy ? 'di bawah' : 'di atas') + ' swing ' + (buy ? 'low ' : 'high ') + fmt(swing.price) + ' mematahkan struktur ' + (buy ? 'naik' : 'turun') + ' (peringatan lebih awal dari stop).');
    }
    invalid.push((buy ? 'Bearish' : 'Bullish') + ' engulfing yang close di luar zona = peringatan dini.');

    if (active) {
      var t = sig.trade;
      out.headline = dir + ' ' + t.zone + ' — skor ' + score + '/100: ' + why.length + ' faktor kuat, ' +
        weak.length + ' faktor lemah.';
      sec('why', 'Kenapa entri', ['Close di dalam ' + z.name + ' (' + fmt(z.bottom) + ' – ' + fmt(z.top) + ') searah bias struktur ' + dir + '.'].concat(why));
      sec('doubt', 'Yang bikin ragu', doubts);
      sec('invalid', 'Skenario batal', invalid);
      var plan = ['Entry referensi ' + fmt(t.entry) + ' (close terakhir), stop ' + fmt(t.stop) + ' (risiko ' + fmt(t.risk) + '), target referensi 1R ' + fmt(t.target) + '.'];
      var wall = buy ? a.sr.resistance : a.sr.support;
      if (wall && t.risk > 0) {
        var dW = buy ? wall.price - t.entry : t.entry - wall.price;
        plan.push('Rintangan terdekat ' + (buy ? 'resistance ' : 'support ') + fmt(wall.price) + ' (' + wall.touches + '× sentuh) = ' + (dW / t.risk).toFixed(1) + 'R dari entry' +
          (dW < t.risk ? ' — target 1R ada di balik rintangan, perhatikan reaksi harga di sana.' : '.'));
      }
      plan.push('Zona ' + z.name + ' berstatus ' + t.zoneStatusLabel + (t.note ? '; ' + t.note : '') + '.');
      sec('plan', 'Rencana (referensi)', plan);
    } else {
      var kurang = SIGNAL_SCORE_THRESHOLD + 1 - score;
      out.headline = 'WAIT — di ' + z.name + ', skor ' + score + '/100 (butuh > ' + SIGNAL_SCORE_THRESHOLD + ', kurang ' + kurang + ' poin).';
      sec('why', 'Yang sudah mendukung', why.length ? why : ['Baru syarat zona + arah yang terpenuhi.']);
      sec('doubt', 'Yang bikin ragu / kurang', doubts);
      var gaps = comps.filter(function (c) { return c.max - c.points > 0 && c.key !== 'bias'; })
        .sort(function (x, y2) { return (y2.max - y2.points) - (x.max - x.points); }).slice(0, 3)
        .map(function (c) { return c.label + ': masih bisa +' + (c.max - c.points) + ' poin'; });
      sec('need', 'Yang perlu terjadi', ['Butuh minimal +' + kurang + ' poin. Kandidat penambah: ' + gaps.join('; ') + '.']);
      sec('invalid', 'Skenario batal', invalid);
    }
    return out;
  }



  /* Elliott Wave — deteksi ORISINAL dari aturan umum Elliott yang dikenal
     publik (bukan porting script pihak ketiga mana pun). Satu derajat
     gelombang dari swing zigzag yang sama. Deskriptif saja: tidak
     mengubah sumber sinyal dan tidak mengubah bobot skor.
     Aturan inti impuls: wave 2 tidak menembus awal wave 1; wave 3 bukan
     yang terpendek di antara 1/3/5; wave 4 tidak masuk wilayah harga
     wave 1; ekstrem wave 3 dan 5 melampaui ekstrem sebelumnya.
     Status: wave2/wave3/wave4/wave5 (sedang terbentuk), complete
     (1-2-3-4-5 selesai), abc (koreksi A-B-C sesudah impuls). */
  function detectElliott(swings, price, lastI) {
    var none = { status: 'none', direction: null, phase: null, points: [],
      invalidation: null, fibLevels: [], tentative: true,
      label: 'Tidak ada hitungan Elliott valid' };
    if (!swings || swings.length < 3 || !isNum(price)) return none;
    var candidates = [];
    function len(a, b) { return Math.abs(b.price - a.price); }
    function impulseOk(p, complete) {
      var buy = p[1].price > p[0].price;
      var sgn = buy ? 1 : -1;
      // Arah tiap kaki harus bergantian sesuai impuls.
      if (sgn * (p[2].price - p[1].price) >= 0) return false;
      if (p.length > 3 && sgn * (p[3].price - p[2].price) <= 0) return false;
      if (p.length > 4 && sgn * (p[4].price - p[3].price) >= 0) return false;
      if (p.length > 5 && sgn * (p[5].price - p[4].price) <= 0) return false;
      // Wave 2 tidak menembus awal wave 1.
      if (buy ? p[2].price <= p[0].price : p[2].price >= p[0].price) return false;
      if (p.length > 3) {
        // Ekstrem wave 3 melampaui ekstrem wave 1.
        if (buy ? p[3].price <= p[1].price : p[3].price >= p[1].price) return false;
      }
      if (p.length > 4) {
        // Wave 4 tidak masuk wilayah harga wave 1.
        if (buy ? p[4].price <= p[1].price : p[4].price >= p[1].price) return false;
      }
      if (complete && p.length > 5) {
        // Ekstrem wave 5 melampaui wave 3; wave 3 bukan terpendek.
        if (buy ? p[5].price <= p[3].price : p[5].price >= p[3].price) return false;
        var w1 = len(p[0], p[1]), w3 = len(p[2], p[3]), w5 = len(p[4], p[5]);
        if (w3 < w1 && w3 < w5) return false;
      }
      return true;
    }
    function mk(p, phase, extra) {
      var buy = p[1].price > p[0].price;
      var labels = ['0', '1', '2', '3', '4', '5'];
      var pts = p.map(function (pt, i) {
        return { i: pt.i, t: pt.t, price: pt.price, label: labels[i] };
      });
      var out = {
        status: phase === 'complete' || phase === 'abc' ? phase : 'forming',
        direction: buy ? 'Bullish' : 'Bearish', phase: phase, points: pts,
        tentative: true, fibLevels: [],
        invalidation: phase === 'wave2' || phase === 'wave3' ? p[0].price
          : phase === 'wave4' ? p[1].price
          : phase === 'wave5' ? p[4].price
          : phase === 'complete' ? p[4].price : p[5].price,
        endI: p[p.length - 1].i
      };
      if (extra) Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
      out.label = 'Elliott ' + out.direction + ' — ' + (
        phase === 'wave2' ? 'koreksi wave 2' :
        phase === 'wave3' ? 'wave 3 berjalan' :
        phase === 'wave4' ? 'koreksi wave 4' :
        phase === 'wave5' ? 'wave 5 berjalan' :
        phase === 'complete' ? 'impuls 1-2-3-4-5 selesai' :
        'koreksi A-B-C sesudah impuls');
      return out;
    }
    // Cari kandidat dari swing terakhir yang relevan.
    for (var start = Math.max(0, swings.length - 14); start < swings.length - 2; start++) {
      var seq = swings.slice(start);
      // Impuls selesai 6 titik (+ koreksi ABC bila swing lanjutannya ada).
      if (seq.length >= 6 && impulseOk(seq.slice(0, 6), true)) {
        var imp = seq.slice(0, 6), buyI = imp[1].price > imp[0].price;
        var range = Math.abs(imp[5].price - imp[0].price);
        var fibs = [0.5, 0.618, 0.764, 0.854].map(function (r) {
          return { ratio: r, price: buyI ? imp[5].price - r * range : imp[5].price + r * range };
        });
        var abcPts = seq.slice(6, 9);
        var abcOk = abcPts.length >= 2 &&
          (buyI ? abcPts[0].price < imp[5].price : abcPts[0].price > imp[5].price) &&
          (abcPts.length < 2 || (buyI ? abcPts[1].price > abcPts[0].price : abcPts[1].price < abcPts[0].price)) &&
          (abcPts.length < 3 || (buyI ? abcPts[2].price < abcPts[0].price : abcPts[2].price > abcPts[0].price));
        if (abcOk && abcPts.length >= 1) {
          var abc = mk(imp, 'abc', { fibLevels: fibs });
          abc.points = abc.points.concat(abcPts.map(function (pt, i) {
            return { i: pt.i, t: pt.t, price: pt.price, label: ['a', 'b', 'c'][i] };
          }));
          abc.endI = abcPts[abcPts.length - 1].i;
          candidates.push(abc);
        } else {
          candidates.push(mk(imp, 'complete', { fibLevels: fibs }));
        }
        continue;
      }
      // Sedang terbentuk: 5 titik = wave 4 selesai, wave 5 berjalan;
      // 4 titik = koreksi wave 4; 3 titik = wave 2 selesai/wave 3.
      if (seq.length === 5 && impulseOk(seq, false)) {
        candidates.push(mk(seq, 'wave5'));
      } else if (seq.length === 4 && impulseOk(seq, false)) {
        // Harga kini mengoreksi dari ekstrem wave 3 = wave 4 berjalan;
        // bila harga sudah melampaui wave 3 lagi, itu wave 5 awal.
        var buy4 = seq[1].price > seq[0].price;
        var beyond3 = buy4 ? price > seq[3].price : price < seq[3].price;
        candidates.push(mk(seq, beyond3 ? 'wave5' : 'wave4'));
      } else if (seq.length === 3 && impulseOk(seq, false)) {
        var buy3 = seq[1].price > seq[0].price;
        var inWave2 = buy3 ? price < seq[1].price : price > seq[1].price;
        candidates.push(mk(seq, inWave2 ? 'wave2' : 'wave3'));
      }
    }
    if (!candidates.length) return none;
    // Prioritas: titik akhir paling baru, lalu hitungan paling lengkap.
    var rank = { abc: 6, complete: 5, wave5: 4, wave4: 3, wave3: 2, wave2: 1 };
    candidates.sort(function (x, y) {
      return (y.endI - x.endI) || ((rank[y.phase] || 0) - (rank[x.phase] || 0));
    });
    var best = candidates[0];
    // Koreksi ABC / wave 4: level Fibonacci hanya untuk fase koreksi.
    if (best.phase !== 'abc' && best.phase !== 'complete') best.fibLevels = [];
    return best;
  }

  /* ================= analisa dalam M15 ke atas =================
     Keputusan user 16 Des 2026: BR1/BR2 tetap sama; yang diperdalam
     hanya analisanya, minimal M15 ke atas. Bagian ini DESKRIPTIF dan
     terpisah tegas dari bagian zona: teks analisa tidak menyebut
     batas/nama zona dan tidak mengubah skor/sinyal (gerbang tetap
     harga di BR1/BR2 + skor > 70, dibahas di kartu zona). */
  var DEEP_TFS = { M15: ['M30', 'H1'], M30: ['H1'], H1: ['H4'], H4: ['D1'], D1: ['W1'] };
  function isDeepTf(tf) { return !!DEEP_TFS[tf]; }

  /* Bacaan satu timeframe besar: bias struktur swing + tren EMA. */
  function higherTfReading(tf, candles) {
    if (!candles || candles.length < 60) return null;
    var closes = candles.map(function (c) { return c.c; });
    var atrV = lastNonNull(atr(candles, 14));
    if (!(atrV > 0)) return null;
    var e20 = lastNonNull(ema(closes, 20)), e50 = lastNonNull(ema(closes, 50));
    var price = closes[closes.length - 1];
    var trend = e20 != null && e50 != null && e20 > e50 && price > e50 ? 'naik'
      : e20 != null && e50 != null && e20 < e50 && price < e50 ? 'turun' : 'sideways';
    var structure = swingStructure(zigzag(candles, 1.1 * atrV));
    var bias = structure.bias !== 'Netral' ? structure.bias
      : trend === 'naik' ? 'Bullish' : trend === 'turun' ? 'Bearish' : 'Netral';
    return { tf: tf, bias: bias, structure: structure, trend: trend,
      ema20: e20, ema50: e50, price: price, atr: atrV };
  }

  /* Konteks TF besar vs arah setup: selaras / berlawanan / campuran.
     Konteks juga hanya dari candle TF besar yang sudah close. */
  function higherTfContext(tf, candlesByTf, direction, now) {
    var wanted = DEEP_TFS[tf] || [];
    var items = [], missing = [];
    wanted.forEach(function (htf) {
      var r = higherTfReading(htf,
        closedCandles(candlesByTf && candlesByTf[htf], htf, now));
      if (r) items.push(r); else missing.push(htf);
    });
    var want = direction === 'BUY' ? 'Bullish' : direction === 'SELL' ? 'Bearish' : null;
    var aligned = 0, opposed = 0;
    items.forEach(function (r) {
      r.alignment = !want || r.bias === 'Netral' ? 'netral'
        : r.bias === want ? 'selaras' : 'berlawanan';
      if (r.alignment === 'selaras') aligned++;
      if (r.alignment === 'berlawanan') opposed++;
    });
    var alignment = !items.length ? null
      : opposed && aligned ? 'campuran'
      : opposed ? 'berlawanan' : aligned ? 'selaras' : 'netral';
    return { items: items, missing: missing, alignment: alignment,
      available: items.length > 0 };
  }

  /* Posisi harga premium/discount terhadap range swing terakhir. */
  function premiumDiscount(a) {
    var top = null, bottom = null;
    if (a.zona && a.zona.trailing &&
        isNum(a.zona.trailing.top) && isNum(a.zona.trailing.bottom)) {
      top = a.zona.trailing.top; bottom = a.zona.trailing.bottom;
    } else if (a.swings && a.swings.length) {
      a.swings.forEach(function (s) {
        if (s.type === 'H') top = top == null ? s.price : Math.max(top, s.price);
        if (s.type === 'L') bottom = bottom == null ? s.price : Math.min(bottom, s.price);
      });
    }
    if (!(top > bottom) || !isNum(a.price)) return null;
    var pos = clamp((a.price - bottom) / (top - bottom), 0, 1);
    return { top: top, bottom: bottom, pos: pos,
      label: pos >= 0.55 ? 'premium' : pos <= 0.45 ? 'discount' : 'tengah range (equilibrium)' };
  }

  /* Likuiditas: equal high/low + swing high/low yang belum tersapu
     (close sesudah swing belum menembus levelnya). Mengembalikan level
     terdekat di atas dan di bawah harga; yang digambar hanya level
     yang disebut narasi analisa. */
  function liquidityLevels(candles, swings, price, atrVal) {
    var out = { above: null, below: null, equalHigh: null, equalLow: null };
    if (!candles || !swings || !isNum(price) || !(atrVal > 0)) return out;
    var tol = 0.15 * atrVal;
    function unswept(sw) {
      for (var i = sw.i + 1; i < candles.length; i++) {
        if (sw.type === 'H' && candles[i].c > sw.price + tol) return false;
        if (sw.type === 'L' && candles[i].c < sw.price - tol) return false;
      }
      return true;
    }
    ['H', 'L'].forEach(function (type) {
      var list = swings.filter(function (s) { return s.type === type && unswept(s); });
      // Kelompok equal high/low: >=2 swing dalam toleransi.
      var clusters = [];
      list.forEach(function (s) {
        var hit = null;
        clusters.forEach(function (cl) {
          if (Math.abs(cl.price - s.price) <= tol) hit = cl;
        });
        if (hit) { hit.count++; hit.i = Math.max(hit.i, s.i); }
        else clusters.push({ price: s.price, count: 1, i: s.i, type: type });
      });
      var equals = clusters.filter(function (cl) { return cl.count >= 2; });
      var eqKey = type === 'H' ? 'equalHigh' : 'equalLow';
      var eqSide = equals.filter(function (cl) {
        return type === 'H' ? cl.price > price : cl.price < price;
      }).sort(function (x, y) {
        return Math.abs(x.price - price) - Math.abs(y.price - price);
      })[0] || null;
      if (eqSide) {
        out[eqKey] = { price: eqSide.price, i: eqSide.i, count: eqSide.count,
          kind: type === 'H' ? 'equal high' : 'equal low', type: type };
      }
      var side = list.filter(function (s) {
        return type === 'H' ? s.price > price : s.price < price;
      }).sort(function (x, y) {
        return Math.abs(x.price - price) - Math.abs(y.price - price);
      })[0] || null;
      var key = type === 'H' ? 'above' : 'below';
      if (eqSide && (!side || Math.abs(eqSide.price - price) <= Math.abs(side.price - price) + tol)) {
        out[key] = out[eqKey];
      } else if (side) {
        out[key] = { price: side.price, i: side.i, count: 1,
          kind: type === 'H' ? 'swing high belum tersapu' : 'swing low belum tersapu',
          type: type };
      }
    });
    return out;
  }

  /* Break struktur terakhir dari engine: searah break sebelumnya =
     BOS (lanjut), berbalik dari break sebelumnya = CHoCH. */
  function lastStructureBreak(a) {
    var breaks = a && a.zona && a.zona.breaks;
    if (!breaks || !breaks.length) return null;
    var last = breaks[breaks.length - 1];
    var prev = breaks.length > 1 ? breaks[breaks.length - 2] : null;
    return { type: last.type, level: last.level, index: last.index,
      barsAgo: Math.max(0, a.candles.length - 1 - last.index),
      kind: prev && prev.type !== last.type ? 'CHoCH' : 'BOS' };
  }

  function elliottInvalidSide(el) {
    var bullishCount = el.direction === 'Bullish';
    var below = el.phase === 'abc' ? !bullishCount : bullishCount;
    return below ? 'di bawah' : 'di atas';
  }
  /* Hitungan yang close terakhirnya sudah menembus invalidasinya gugur:
     tidak boleh dipakai/digambar/disebut sebagai bacaan aktif. */
  function elliottBreached(el, price) {
    if (!el || el.status === 'none' || !isNum(el.invalidation) || !isNum(price)) return false;
    return elliottInvalidSide(el) === 'di bawah' ? price < el.invalidation : price > el.invalidation;
  }

  /* Skenario alternatif Elliott bila hitungan utama ambigu. */
  function elliottAlternative(el) {
    if (!el || el.status === 'none') return null;
    var buy = el.direction === 'Bullish';
    if (el.phase === 'complete' || el.phase === 'abc') {
      return 'Alternatif: impuls lama sebenarnya memanjang (wave 5 extension) — ' +
        'skenario koreksi batal bila close ' + (buy ? 'di atas' : 'di bawah') +
        ' ' + fmt(el.points[5] ? el.points[5].price : el.invalidation) + ' lagi.';
    }
    if (el.phase === 'wave2' || el.phase === 'wave4') {
      return 'Alternatif: koreksi ini ternyata awal pembalikan, bukan jeda tren — ' +
        'terkonfirmasi bila close menembus invalidasi ' + fmt(el.invalidation) + '.';
    }
    return 'Alternatif: hitungan bergeser satu derajat (gelombang yang terbaca ' +
      'adalah sub-gelombang) — arah besar tidak berubah selama invalidasi ' +
      fmt(el.invalidation) + ' tidak ditembus close.';
  }

  /* Arah plan analisa: jalur rencana utama + jalur batal untuk digambar
     sebagai panah di chart sesudah klik Analisa AI. Ini bagian ANALISA,
     bukan zona: tujuan plan adalah level likuiditas analisa terdekat
     searah bacaan (atau proyeksi ATR bila tidak ada), bukan batas zona,
     dan labelnya tidak memakai nama zona. Titik jalur dinyatakan
     sebagai {di: offset bar dari candle terakhir, price}. Arah netral
     = tidak ada panah, panel jujur arah belum jelas.
     Geometri jalur batal SEIMBANG dengan target utama (keputusan user
     17 Des 2026: tujuan batal lama menjulur ~2x target utama, tidak
     masuk akal): tujuan batal = invalidasi penanda digeser sejauh
     jarak harga-acuan-ke-target-utama ke arah batal (proyeksi
     simetris 1:1), kecuali ada likuiditas nyata lebih dekat dari
     proyeksi itu di arah batal. Invalidasi struktural yang jaraknya
     >1,5x jarak target dilabeli timpang; penanda batal memakai level
     struktural terdekat yang relevan (swing minor terdekat) bila
     ada, level struktural aslinya tetap disebut di teks. Field
     alt.invalidation TETAP invalidasi swing struktural asli karena
     plan terfilter (definisi backtest) memakainya; penanda rencana
     utama memakai alt.markerInvalidation. */
  function buildPlan(a) {
    var none = { direction: null, main: null, alt: null,
      sentence: 'Arah plan belum jelas — belum ada panah rencana, tunggu break struktur yang jelas dulu.' };
    if (!a || !a.ok || !isNum(a.price) || !(a.atr > 0)) return none;
    var dir = a.zonaSignal && a.zonaSignal.waitedDirection;
    if (dir !== 'BUY' && dir !== 'SELL') return none;
    var buy = dir === 'BUY', sgn = buy ? 1 : -1;
    var liq = liquidityLevels(a.candles, a.swings, a.price, a.atr);
    var ahead = buy ? liq.above : liq.below;
    var behind = buy ? liq.below : liq.above;
    /* Target rencana utama BUKAN likuiditas terdekat (v23, keluhan
       user 18 Des 2026: origin plan pindah tiap candle karena target
       swing terdekat kena dalam 1 bar saat tren, lalu plan baru
       terbentuk di candle berikutnya menuju swing berikutnya).
       Target = likuiditas belum tersapu pertama yang jaraknya
       >= 1,5x ATR; likuiditas terdekat tetap disebut sebagai
       rintangan pertama dan tetap jadi target plan terfilter M15
       (definisi backtest tidak berubah, lihat nearestTarget). */
    var nearestTarget = ahead ? ahead.price : null;
    var target = null, targetKind = null;
    var tolLiq = 0.15 * a.atr;
    var unsweptAhead = (a.swings || []).filter(function (sw) {
      if (sw.type !== (buy ? 'H' : 'L')) return false;
      if (buy ? sw.price < a.price + 1.5 * a.atr
              : sw.price > a.price - 1.5 * a.atr) return false;
      for (var ci = sw.i + 1; ci < a.candles.length; ci++) {
        if (buy ? a.candles[ci].c > sw.price + tolLiq
                : a.candles[ci].c < sw.price - tolLiq) return false;
      }
      return true;
    }).sort(function (x, y) {
      return Math.abs(x.price - a.price) - Math.abs(y.price - a.price);
    });
    if (unsweptAhead.length) {
      target = unsweptAhead[0].price;
      targetKind = 'likuiditas ' + (buy ? 'swing high' : 'swing low') +
        ' belum tersapu';
    } else {
      target = a.price + sgn * 1.5 * a.atr;
      targetKind = 'proyeksi 1,5× ATR';
    }
    // Koreksi/pullback dulu bila harga jenuh searah: area premium untuk
    // BUY / discount untuk SELL, RSI jenuh, atau Elliott fase koreksi.
    var pd = premiumDiscount(a);
    var el = a.elliott;
    var pullback = !!((pd && ((buy && pd.label === 'premium') ||
        (!buy && pd.label === 'discount'))) ||
      (a.rsi != null && ((buy && a.rsi >= 70) || (!buy && a.rsi <= 30))) ||
      (el && el.status !== 'none' && (el.phase === 'wave2' || el.phase === 'wave4')));
    // Invalidasi analisa: swing berlawanan terakhir yang masih di
    // belakang harga. Jalur batal mulai dari titik itu menuju likuiditas
    // arah lawan (atau proyeksi ATR bila tidak ada).
    var swingAgainst = null;
    (a.swings || []).forEach(function (s) {
      if (s.type === (buy ? 'L' : 'H') && (buy ? s.price < a.price : s.price > a.price)) {
        swingAgainst = s;
      }
    });
    var mainPts = [{ di: 0, price: a.price }];
    if (pullback) {
      var pbPrice = a.price - sgn * 0.5 * a.atr;
      // Titik koreksi tidak boleh menembus invalidasi analisa.
      if (swingAgainst) {
        pbPrice = buy ? Math.max(pbPrice, swingAgainst.price + 0.1 * a.atr)
          : Math.min(pbPrice, swingAgainst.price - 0.1 * a.atr);
      }
      mainPts.push({ di: 4, price: pbPrice });
    }
    mainPts.push({ di: pullback ? 13 : 11, price: target });
    var alt = null, geometry = null;
    if (swingAgainst) {
      var targetDist = Math.abs(target - a.price);
      var structuralInv = swingAgainst.price;
      var structuralDist = Math.abs(a.price - structuralInv);
      var imbalanced = targetDist > 0 && structuralDist > 1.5 * targetDist;
      var markerInv = structuralInv, markerKind = 'swing ' +
        (buy ? 'low' : 'high') + ' struktural';
      if (imbalanced) {
        // Swing minor terdekat yang relevan di antara harga dan
        // invalidasi struktural. Minimal 0,25x ATR dari harga agar
        // bukan noise; tidak ada = invalidasi asli dipertahankan.
        var cands = [];
        (a.swings || []).forEach(function (s) {
          if (s.type === (buy ? 'L' : 'H') &&
              (buy ? s.price < a.price && s.price > structuralInv
                   : s.price > a.price && s.price < structuralInv)) {
            cands.push({ price: s.price, kind: 'swing minor terdekat' });
          }
        });
        cands = cands.filter(function (c) {
          return Math.abs(a.price - c.price) >= 0.25 * a.atr;
        }).sort(function (x, y) {
          return Math.abs(a.price - x.price) - Math.abs(a.price - y.price);
        });
        if (cands.length) {
          markerInv = cands[0].price;
          markerKind = cands[0].kind;
        }
      }
      var markerDist = Math.abs(a.price - markerInv);
      // Tujuan batal seimbang 1:1 dari invalidasi penanda; likuiditas
      // nyata di arah batal yang lebih dekat dari proyeksi dipakai.
      var projected = markerInv - sgn * targetDist;
      var altTarget = projected, altKind = 'proyeksi seimbang';
      // Likuiditas nyata terdekat di BALIK invalidasi penanda (bukan
      // yang terdekat dari harga — itu biasanya invalidasinya sendiri).
      var altLiq = null;
      (a.swings || []).forEach(function (s) {
        if (s.type !== (buy ? 'L' : 'H')) return;
        if (buy ? s.price >= markerInv : s.price <= markerInv) return;
        if (!altLiq || Math.abs(s.price - markerInv) <
            Math.abs(altLiq.price - markerInv)) {
          altLiq = { price: s.price, kind: 'swing ' +
            (buy ? 'low' : 'high') + ' belum tersapu' };
        }
      });
      if (behind && (buy ? behind.price < markerInv
                         : behind.price > markerInv) &&
          (!altLiq || Math.abs(behind.price - markerInv) <
            Math.abs(altLiq.price - markerInv))) {
        altLiq = behind;
      }
      if (altLiq && (buy ? altLiq.price > projected
                         : altLiq.price < projected)) {
        altTarget = altLiq.price;
        altKind = altLiq.kind;
      }
      var altDist = Math.abs(a.price - altTarget);
      geometry = { targetDistance: targetDist,
        invalidationDistance: markerDist,
        structuralDistance: structuralDist,
        altDistance: altDist,
        altRatio: targetDist > 0 ? altDist / targetDist : null,
        imbalanced: imbalanced, altKind: altKind, markerKind: markerKind };
      alt = { invalidation: structuralInv,
        structuralInvalidation: structuralInv,
        markerInvalidation: markerInv, markerKind: markerKind,
        imbalanced: imbalanced, target: altTarget, targetKind: altKind,
        geometry: geometry,
        points: [{ di: 5, price: markerInv },
          { di: 14, price: altTarget }],
        label: 'Jika batal → ' + fmt(altTarget) +
          (altKind === 'proyeksi seimbang' ? ' (proyeksi seimbang)' : '') };
    }
    var sentence = 'Arah plan: dari ' + fmt(a.price) +
      (pullback
        ? ' koreksi dulu ke sekitar ' + fmt(mainPts[1].price) + ', lalu '
        : ' langsung ') +
      (buy ? 'naik' : 'turun') + ' menuju ' + fmt(target) +
      ' (' + targetKind + ')' +
      (nearestTarget != null && Math.abs(nearestTarget - target) > 0.01
        ? '; rintangan pertama likuiditas terdekat ' +
          fmt(nearestTarget) + ' (' + ahead.kind + ')'
        : '') +
      (alt ? '; batal bila close ' + (buy ? 'di bawah ' : 'di atas ') +
        fmt(alt.markerInvalidation) + ', arah berbalik menuju ' +
        fmt(alt.target) + ' (' + alt.targetKind + ').'
        : '.');
    if (alt && geometry) {
      sentence += ' Geometri: target ' + fmt(target) + ' (jarak ' +
        fmt(geometry.targetDistance) + ', ' +
        (geometry.targetDistance / a.atr).toFixed(1) + '× ATR), batal di ' +
        fmt(alt.markerInvalidation) + ' (jarak ' +
        fmt(geometry.invalidationDistance) + '), tujuan batal ' +
        fmt(alt.target) + ' (jarak ' + fmt(geometry.altDistance) +
        ') — ' + (geometry.altRatio != null && geometry.altRatio <= 1.2
          ? 'seimbang 1:1.'
          : 'tujuan batal digeser sejauh jarak target dari invalidasi ' +
            '(proyeksi simetris), bukan likuiditas jauh.');
      if (geometry.imbalanced) {
        sentence += ' Geometri timpang: invalidasi struktural asli ' +
          fmt(alt.structuralInvalidation) + ' (jarak ' +
          fmt(geometry.structuralDistance) + ') lebih dari 1,5× jarak ' +
          'target' + (alt.markerInvalidation !== alt.structuralInvalidation
            ? '; penanda batal memakai ' + alt.markerKind + ' ' +
              fmt(alt.markerInvalidation) + ', level struktural aslinya ' +
              'tetap ' + fmt(alt.structuralInvalidation) + '.'
            : '; tidak ada swing minor lebih dekat, invalidasi asli ' +
              'dipertahankan.');
      }
    }
    return { direction: dir, directionSource: a.planDirectionSource || null,
      pullback: pullback,
      main: { points: mainPts, target: target,
        nearestTarget: nearestTarget, targetKind: targetKind,
        label: 'Rencana utama → ' + fmt(target) },
      alt: alt, geometry: geometry, sentence: sentence };
  }

  /* Plan terfilter M5/M15/M30/H1/H4 — kandidat edge.
     Definisi PERSIS backtest (dipilih 2025, diuji 2026; belum edge
     terbukti; LAPORAN-CARI-EDGE-PLAN.md + LAPORAN-PLAN-H4-D1.md):
     - M30: target tetap 1,5R dari jarak harga plan ke invalidasi swing
       awal, invalidasi swing itu sendiri, hanya keputusan sesi
       London/NY 15:00-23:59 WIB, entry sesudah candle konfirmasi <=3 bar.
     - H1: invalidasi 1xATR14, target tetap 1,5R (dari jarak ke
       invalidasi swing awal), konfirmasi <=3 bar, konteks H4 selaras.
     - H4: invalidasi swing awal, target tetap 1,5R, konfirmasi <=3
       bar, tanpa filter sesi/konteks (varian konteks D1 selaras
       n<100 di backtest, tidak dijadikan aturan).
     - M5 (17 Des 2026, LAPORAN-PLAN-M5-M15.md): target tetap 2R,
       invalidasi swing awal, konfirmasi <=6 bar, tren EMA M5+M15+M30
       semuanya searah plan. Arah plan dari struktur/tren, BUKAN bias
       zona BR1/BR2 — kartu zona M5 tetap terpisah, tidak dicampur.
     - M15 (17 Des 2026): target likuiditas terdekat (target plan
       biasa), invalidasi swing awal, konfirmasi <=3 bar, hanya sesi
       London/NY 15:00-23:59 WIB, tren EMA M15+M30+H1 searah plan.
     - Konfirmasi: body >=50% range, close searah melewati close
       sebelumnya; batal bila target/invalidasi tersentuh duluan.
     D1 tidak punya plan terfilter (sampel backtest terlalu kecil).
     Kandidat M5/M15 tipis (+0,038R/+0,032R, gagal spread $0,70) —
     label kandidat wajib, bukan edge terbukti. Ini bagian ANALISA. */
  var FILTERED_PLAN_LABEL = 'Plan terfilter — kandidat edge';
  var FILTERED_PLAN_LABEL_BTC =
    'Plan terfilter BTCUSD — ' + BTC_UNTESTED_NOTE;
  function filteredPlanLabel(symbol) {
    return normalizeSymbol(symbol) === 'BTCUSD'
      ? FILTERED_PLAN_LABEL_BTC : FILTERED_PLAN_LABEL;
  }
  var FILTERED_TF_MINUTES = { M5: 5, M15: 15, M30: 30, H1: 60, H4: 240 };
  var FILTERED_CONFIRM_WAIT = { M5: 6, M15: 3, M30: 3, H1: 3, H4: 3 };
  function isConfirmationCandle(candle, prev, direction) {
    if (!candle || !prev) return false;
    var body = Math.abs(candle.c - candle.o), range = candle.h - candle.l;
    if (!(range > 0) || body < 0.5 * range) return false;
    return direction === 'BUY'
      ? (candle.c > candle.o && candle.c > prev.c)
      : direction === 'SELL'
        ? (candle.c < candle.o && candle.c < prev.c) : false;
  }
  function buildFilteredPlan(a, decisionClose, higherCandles) {
    if (!a || !FILTERED_TF_MINUTES[a.tf]) return null;
    var base = { tf: a.tf, symbol: normalizeSymbol(a.symbol || 'XAUUSD'),
      label: filteredPlanLabel(a.symbol), eligible: false,
      direction: null, status: 'netral', missing: [],
      confirmWaitBars: FILTERED_CONFIRM_WAIT[a.tf] || 3,
      targetLabel: a.tf === 'M5' ? '2R'
        : a.tf === 'M15' ? 'likuiditas terdekat' : '1,5R',
      planPrice: isNum(a.price) ? a.price : null, target: null,
      invalidation: null, swingInvalidation: null, riskSwing: null,
      points: null, arrowLabel: null, sentence: '' };
    var plan = a.plan;
    if (a.tf === 'M5') {
      // Arah kandidat M5 dari struktur/tren, bukan bias zona: plan
      // utama chart M5 mengikuti zona dashboard, kandidat terfilter
      // tidak boleh dicampur zona (keputusan user + definisi backtest).
      var dirM5 = a.structure && a.structure.bias === 'Bullish' ? 'BUY'
        : a.structure && a.structure.bias === 'Bearish' ? 'SELL'
        : a.trend === 'naik' ? 'BUY' : a.trend === 'turun' ? 'SELL' : null;
      var savedDir = a.zonaSignal ? a.zonaSignal.waitedDirection : null;
      if (a.zonaSignal) a.zonaSignal.waitedDirection = dirM5;
      plan = buildPlan(a);
      if (a.zonaSignal) a.zonaSignal.waitedDirection = savedDir;
    }
    if (!plan || !plan.direction || !plan.alt ||
        !isNum(plan.alt.invalidation) || !isNum(a.price) || !(a.atr > 0)) {
      base.missing.push('arah plan belum jelas');
      base.sentence = 'Arah plan belum jelas — belum ada kandidat plan terfilter, ' +
        'tunggu break struktur yang jelas dulu.' + btcNoteSuffix(base.symbol);
      return base;
    }
    var buy = plan.direction === 'BUY', sgn = buy ? 1 : -1;
    var swingInv = plan.alt.invalidation;
    var riskSwing = Math.abs(a.price - swingInv);
    if (!(riskSwing > 0) || (buy ? swingInv >= a.price : swingInv <= a.price)) {
      base.missing.push('arah plan belum jelas');
      base.sentence = 'Arah plan belum jelas — belum ada kandidat plan terfilter.' +
        btcNoteSuffix(base.symbol);
      return base;
    }
    var target = a.tf === 'M5' ? a.price + sgn * 2 * riskSwing
      : a.tf === 'M15' ? (plan.main
          ? (isNum(plan.main.nearestTarget)
            ? plan.main.nearestTarget : plan.main.target) : null)
      : a.price + sgn * 1.5 * riskSwing;
    if (!isNum(target) || (buy ? target <= a.price : target >= a.price)) {
      base.missing.push('target tidak searah plan');
      base.sentence = 'Target plan terfilter belum searah — belum ada ' +
        'kandidat plan terfilter.' + btcNoteSuffix(base.symbol);
      return base;
    }
    var invalidation = a.tf === 'H1' ? a.price - sgn * a.atr : swingInv;
    var missing = [];
    if (a.tf === 'M5' || a.tf === 'M15') {
      // emaSemua (definisi backtest): tren EMA TF aktif + semua TF
      // besar searah plan. M5: M15+M30 dari higherCandles (hanya
      // candle close saat keputusan); M15: konteks deep M30+H1.
      var wantTrend = buy ? 'naik' : 'turun';
      var higherTrends = [];
      if (a.tf === 'M5') {
        ['M15', 'M30'].forEach(function (htf) {
          var r = higherTfReading(htf, closedCandles(
            higherCandles && higherCandles[htf], htf, decisionClose));
          higherTrends.push(r ? r.trend : null);
        });
      } else {
        var ctxItems = a.deep && a.deep.context
          ? a.deep.context.items : [];
        ['M30', 'H1'].forEach(function (htf) {
          var found = null;
          ctxItems.forEach(function (r) { if (r.tf === htf) found = r; });
          higherTrends.push(found ? found.trend : null);
        });
      }
      if (a.trend !== wantTrend ||
          higherTrends.some(function (t) { return t !== wantTrend; })) {
        missing.push('tren EMA ' +
          (a.tf === 'M5' ? 'M5/M15/M30' : 'M15/M30/H1') +
          ' belum semuanya searah plan');
      }
    }
    if (a.tf === 'M30' || a.tf === 'M15') {
      var closeMs = isNum(decisionClose) ? decisionClose
        : (a.candles && a.candles.length
          ? a.candles[a.candles.length - 1].t + FILTERED_TF_MINUTES.M30 * 60000
          : null);
      var wibHour = closeMs == null ? null
        : new Date(closeMs + 7 * 3600000).getUTCHours();
      if (!(wibHour >= 15 && wibHour <= 23)) {
        missing.push('di luar sesi London/New York (15:00–23:59 WIB)');
      }
    } else if (a.tf === 'H1') {
      var alignment = a.deep && a.deep.context ? a.deep.context.alignment : null;
      if (alignment !== 'selaras') {
        missing.push('konteks H4 tidak selaras dengan arah plan');
      }
    }
    // H4: tanpa syarat sesi/konteks (definisi backtest H4).
    var eligible = missing.length === 0;
    var points = (plan.main && plan.main.points ? plan.main.points.slice() : [{ di: 0, price: a.price }])
      .map(function (pt) { return { di: pt.di, price: pt.price }; });
    points[points.length - 1] = { di: points[points.length - 1].di, price: target };
    base.direction = plan.direction;
    base.eligible = eligible;
    base.status = eligible ? 'menunggu-konfirmasi' : 'tidak-memenuhi';
    base.missing = missing;
    base.target = target;
    base.invalidation = invalidation;
    base.swingInvalidation = swingInv;
    base.riskSwing = riskSwing;
    base.points = eligible ? points : null;
    base.arrowLabel = eligible ? 'Plan terfilter → ' + fmt(target) : null;
    base.sentence = eligible
      ? 'Memenuhi syarat awal ' + plan.direction + ' — menunggu candle konfirmasi ' +
        'dalam ' + base.confirmWaitBars + ' bar berikutnya (body ≥50% range, close searah melewati close ' +
        'sebelumnya); target ' + base.targetLabel + ' di ' + fmt(target) + ', invalidasi ' +
        fmt(invalidation) + '. Batal bila target/invalidasi tersentuh sebelum konfirmasi.' +
        btcNoteSuffix(base.symbol)
      : 'Tidak memenuhi syarat awal ' + plan.direction + ': ' + missing.join('; ') +
        '. Target ' + base.targetLabel + ' andaikata ' + fmt(target) + ', invalidasi ' +
        fmt(invalidation) + ' — hanya bacaan arah, bukan kandidat terfilter.' +
        btcNoteSuffix(base.symbol);
    return base;
  }

  var FILTERED_SIGNAL_LABEL =
    'Sinyal entri plan terfilter — kandidat edge';
  var FILTERED_SIGNAL_LABEL_BTC =
    'Sinyal entri plan terfilter BTCUSD — ' + BTC_UNTESTED_NOTE;
  function filteredSignalLabel(symbol) {
    return normalizeSymbol(symbol) === 'BTCUSD'
      ? FILTERED_SIGNAL_LABEL_BTC : FILTERED_SIGNAL_LABEL;
  }
  function fmtWibTime(t) {
    if (!isNum(t)) return '-';
    return new Date(t).toLocaleString('id-ID', {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
      hour12: false, timeZone: 'Asia/Jakarta'
    }) + ' WIB';
  }

  /* State machine sinyal entri plan terfilter, persis paper server:
     kandidat eligible di bar keputusan -> konfirmasi <=6 bar M5 /
     <=3 bar TF lain (batal
     bila target/invalidasi tersentuh duluan) -> sinyal aktif sampai
     target/invalidasi/timeout 96 bar. Satu aktif per TF; keputusan
     berikutnya hanya sesudah kandidat/sinyal sebelumnya selesai.
     candidateAt(i) mengembalikan filteredPlan untuk jendela yang
     berakhir di bar i (hanya candle close). */
  function detectFilteredPlanSignal(candles, tf, candidateAt) {
    if (!candles || !candles.length || !FILTERED_TF_MINUTES[tf] ||
        typeof candidateAt !== 'function') return null;
    var confirmWait = FILTERED_CONFIRM_WAIT[tf] || 3;
    var lastI = candles.length - 1;
    var startI = Math.max(59, lastI - 239);
    var active = null, lastDone = null;
    function finish(kind, exitI, outcome) {
      lastDone = Object.assign({}, active, {
        state: kind, outcome: outcome, exitI: exitI,
        exitT: candles[exitI] ? candles[exitI].t : null
      });
      active = null;
      return exitI;
    }
    for (var i = startI; i <= lastI; i++) {
      if (!active) {
        var fp = candidateAt(i);
        if (!fp || !fp.eligible || !fp.direction ||
            !isNum(fp.target) || !isNum(fp.invalidation)) continue;
        active = {
          state: 'waiting', tf: tf, symbol: fp.symbol || null,
          direction: fp.direction,
          decisionI: i, decisionT: candles[i].t,
          planPrice: fp.planPrice, target: fp.target,
          invalidation: fp.invalidation,
          swingInvalidation: fp.swingInvalidation,
          riskSwing: fp.riskSwing,
          confirmWaitBars: fp.confirmWaitBars || confirmWait,
          targetLabel: fp.targetLabel || '1,5R',
          entry: null, entryI: null,
          entryT: null, confirmI: null
        };
        if (i === lastI) break;
        continue;
      }
      var b = candles[i], buy = active.direction === 'BUY';
      var hitInv = buy ? b.l <= active.invalidation : b.h >= active.invalidation;
      var hitTgt = buy ? b.h >= active.target : b.l <= active.target;
      if (active.state === 'waiting') {
        if (i <= active.decisionI + active.confirmWaitBars) {
          if (hitInv || hitTgt) {
            i = finish('cancelled', i, hitInv && hitTgt
              ? 'target dan invalidasi tersentuh di candle yang sama sebelum konfirmasi'
              : hitInv ? 'invalidasi kena sebelum konfirmasi'
              : 'target kena sebelum konfirmasi');
            continue;
          }
          if (isConfirmationCandle(b, candles[i - 1], active.direction)) {
            var validSide = buy
              ? (active.invalidation < b.c && b.c < active.target)
              : (active.invalidation > b.c && b.c > active.target);
            if (!validSide) { i = finish('cancelled', i, 'entry konfirmasi di luar rentang'); continue; }
            active.state = 'active';
            active.entry = b.c; active.entryI = i; active.entryT = b.t;
            active.confirmI = i;
            continue;
          }
          if (i === active.decisionI + active.confirmWaitBars) {
            i = finish('cancelled', i,
              'tidak ada konfirmasi dalam ' + active.confirmWaitBars + ' bar');
            continue;
          }
        }
      } else if (active.state === 'active' && i > active.entryI) {
        if (hitInv || hitTgt) {
          i = finish('closed', i, hitInv && hitTgt
            ? 'target dan invalidasi tersentuh di candle yang sama'
            : hitInv ? 'stop/invalidasi kena' : 'target tercapai');
          continue;
        }
        if (i >= active.entryI + 96) {
          i = finish('closed', i, 'timeout 96 bar');
          continue;
        }
      }
    }
    if (active) return active;
    if (lastDone && lastDone.exitI >= lastI - 3) return lastDone;
    return null;
  }

  /* Terapkan state sinyal ke filteredPlan bar terakhir untuk panel +
     panah. Belum konfirmasi BUKAN sinyal; selesai/batal tidak aktif. */
  function applyFilteredSignal(fp, sig, currentPrice) {
    if (!fp || !sig) return fp;
    var out = Object.assign({}, fp);
    out.symbol = normalizeSymbol(sig.symbol || fp.symbol || 'XAUUSD');
    out.label = filteredPlanLabel(out.symbol);
    if (sig.confirmWaitBars) out.confirmWaitBars = sig.confirmWaitBars;
    if (sig.targetLabel) out.targetLabel = sig.targetLabel;
    out.signal = sig;
    out.direction = sig.direction;
    out.target = sig.target;
    out.invalidation = sig.invalidation;
    out.swingInvalidation = sig.swingInvalidation;
    out.riskSwing = sig.riskSwing;
    out.planPrice = sig.planPrice;
    if (sig.state === 'waiting') {
      out.eligible = true;
      out.status = 'menunggu-konfirmasi';
      out.missing = [];
      out.arrowLabel = 'Plan terfilter → ' + fmt(sig.target);
      out.points = [{ di: 0, price: currentPrice }, { di: 11, price: sig.target }];
      out.sentence = 'Memenuhi syarat awal ' + sig.direction +
        ' — menunggu candle konfirmasi dalam ' + out.confirmWaitBars +
        ' bar sesudah keputusan ' +
        fmtWibTime(sig.decisionT) + ' (body ≥50% range, close searah ' +
        'melewati close sebelumnya); target ' + out.targetLabel + ' di ' + fmt(sig.target) +
        ', invalidasi ' + fmt(sig.invalidation) +
        '. Belum sinyal entri sebelum konfirmasi lolos.' +
        btcNoteSuffix(out.symbol);
    } else if (sig.state === 'active') {
      out.eligible = true;
      out.status = 'sinyal-aktif';
      out.missing = [];
      out.entry = sig.entry;
      out.stop = sig.invalidation;
      out.arrowLabel = 'Sinyal entri ' + sig.direction +
        ' plan terfilter → ' + fmt(sig.target);
      out.points = [{ di: 0, price: currentPrice }, { di: 11, price: sig.target }];
      out.sentence = filteredSignalLabel(out.symbol) + ': ' + sig.direction +
        ' aktif. Entry ' + fmt(sig.entry) + ' (close candle konfirmasi ' +
        fmtWibTime(sig.entryT) + '), stop/invalidasi ' +
        fmt(sig.invalidation) + ', target ' + out.targetLabel + ' ' + fmt(sig.target) + '.' +
        btcNoteSuffix(out.symbol);
    } else {
      out.eligible = false;
      out.status = sig.state === 'closed' ? 'selesai' : 'batal';
      out.missing = [];
      out.points = null;
      out.arrowLabel = null;
      out.sentence = (sig.state === 'closed'
        ? 'Sinyal entri plan terfilter ' + sig.direction + ' selesai: '
        : 'Kandidat plan terfilter ' + sig.direction + ' batal: ') +
        sig.outcome + ' pada candle ' + fmtWibTime(sig.exitT) +
        ' — tidak lagi ditampilkan sebagai sinyal aktif.' +
        btcNoteSuffix(out.symbol);
    }
    return out;
  }

  /* Sinyal aktif dari paper server = sumber kebenaran status
     menunggu/terbuka (statistik membaca tabel yang sama). Deteksi
     ulang dari candle di frontend bisa berbeda dari server (jendela
     konteks, kursor paper, backfill) — bug 20 Des 2026: statistik
     BTCUSD H1 "1 terbuka" tetapi panel hanya menampilkan kandidat
     bar terakhir "tidak memenuhi", sinyal aktifnya hilang. Bila
     server punya kandidat menunggu/sinyal aktif, itu yang tampil di
     kartu + chart; penilaian kandidat bar terakhir disebut terpisah
     dan tidak membatalkan sinyal yang sedang berjalan. */
  function applyServerFilteredSignal(fp, server, currentPrice) {
    if (!fp || !server || (server.state !== 'waiting' &&
        server.state !== 'active') || !server.direction ||
        !isNum(server.target) || !isNum(server.invalidation)) return fp;
    if (server.tf && fp.tf && server.tf !== fp.tf) return fp;
    if (server.symbol && fp.symbol &&
        normalizeSymbol(server.symbol) !== normalizeSymbol(fp.symbol)) {
      return fp;
    }
    var sig = {
      state: server.state, tf: server.tf || fp.tf,
      symbol: normalizeSymbol(server.symbol || fp.symbol || 'XAUUSD'),
      direction: server.direction,
      decisionT: isNum(server.decisionT) ? server.decisionT : null,
      planPrice: isNum(server.planPrice) ? server.planPrice : null,
      target: server.target, invalidation: server.invalidation,
      swingInvalidation: isNum(server.swingInvalidation)
        ? server.swingInvalidation : server.invalidation,
      riskSwing: isNum(server.riskSwing) ? server.riskSwing
        : (isNum(server.planPrice)
          ? Math.abs(server.planPrice - server.invalidation) : null),
      confirmWaitBars: server.confirmWaitBars ||
        FILTERED_CONFIRM_WAIT[server.tf || fp.tf] || 3,
      targetLabel: server.targetLabel || fp.targetLabel || '1,5R',
      entry: isNum(server.entry) ? server.entry : null,
      entryT: isNum(server.entryT) ? server.entryT : null,
      source: 'server'
    };
    var latestSentence = fp.sentence || '';
    var latestIsSame = fp.signal && fp.signal.decisionT === sig.decisionT &&
      fp.signal.state === sig.state;
    var out = applyFilteredSignal(fp, sig, currentPrice);
    out.source = 'server';
    if (latestSentence && !latestIsSame) {
      out.latestSentence = latestSentence;
      out.sentence += ' Penilaian kandidat bar terakhir terpisah: ' +
        latestSentence + ' Itu tidak membatalkan ' +
        (sig.state === 'active' ? 'sinyal aktif' : 'kandidat menunggu') +
        ' dari keputusan ' + fmtWibTime(sig.decisionT) + ' di atas.';
    }
    // Penanda status (applyFilteredPlanStatus) mengembalikan
    // baseSentence/baseStatus: reset ke sinyal server agar status
    // menunggu kandidat lokal tidak menimpa sinyal aktif server.
    out.baseSentence = out.sentence;
    out.baseArrowLabel = out.arrowLabel;
    out.baseStatus = out.status;
    out.touchStatus = null;
    out.statusSentence = null;
    return out;
  }

  /* ---- Penanda status tercapai/batal plan ----
     Perhitungan analisa tetap hanya candle close (v12), tetapi status
     "target/invalidasi sudah kena" dilacak dari candle SESUDAH candle
     close acuan, TERMASUK candle berjalan (high/low-nya) — penanda
     saja, tidak mengubah arah/level plan. Urutan sentuh dibaca per
     candle; dua level tersentuh di candle yang sama = urutan tidak
     diketahui dari data candle (jujur, tidak ditebak). */
  function fmtWibClock(t) {
    if (!isNum(t)) return '-';
    return new Date(t).toLocaleString('id-ID', {
      hour: '2-digit', minute: '2-digit', hour12: false,
      timeZone: 'Asia/Jakarta'
    }) + ' WIB';
  }
  function planTouchStatus(direction, target, invalidation, candlesAfter,
      tf, now, atrVal, currentPrice, closeInvalidation) {
    var buy = direction === 'BUY';
    var dur = TF_DURATION_MINUTES[tf] ? TF_DURATION_MINUTES[tf] * 60000 : null;
    var ref = isNum(now) ? now : Date.now();
    var out = { state: 'pending', hitT: null, forming: false,
      target: isNum(target) ? target : null,
      invalidation: isNum(invalidation) ? invalidation : null,
      distance: null, distanceAtr: null };
    if (isNum(target) && isNum(currentPrice)) {
      out.distance = Math.abs(target - currentPrice);
      if (atrVal > 0) out.distanceAtr = out.distance / atrVal;
    }
    if (!direction || !isNum(target)) return out;
    var list = (candlesAfter || []).filter(function (c) {
      return c && isNum(c.t) && isNum(c.h) && isNum(c.l);
    }).sort(function (x, y) { return x.t - y.t; });
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      var hitTgt = buy ? c.h >= target : c.l <= target;
      /* Rencana utama: batal hanya bila CLOSE menembus invalidasi
         (sesuai kalimat plan "batal bila close di bawah/di atas");
         sumbu/wick saja tidak membatalkan dan tidak melepas kunci.
         Plan terfilter tetap sentuh high/low (definisi paper). */
      var hitInv = isNum(invalidation) && (closeInvalidation
        ? (buy ? c.c < invalidation : c.c > invalidation)
        : (buy ? c.l <= invalidation : c.h >= invalidation));
      if (!hitTgt && !hitInv) continue;
      out.state = hitTgt && hitInv ? 'both'
        : hitTgt ? 'target' : 'invalidated';
      out.hitT = c.t;
      out.forming = !!(dur && c.t + dur > ref);
      return out;
    }
    return out;
  }
  function touchWhen(st) {
    return 'pada candle ' + fmtWibTime(st.hitT) +
      (st.forming ? ' (candle berjalan, belum close)' : '');
  }

  /* Terapkan status ke rencana utama: label panah + kalimat status di
     panel skenario. Kalimat/label dasar disimpan agar refresh status
     berikutnya tidak menumpuk teks. */
  function applyMainPlanStatus(plan, candlesAfter, tf, now, atrVal, currentPrice) {
    if (!plan || !plan.main || !plan.direction) return plan;
    if (plan.baseSentence == null) {
      plan.baseSentence = plan.sentence;
      plan.baseMainLabel = plan.main.label;
      plan.baseAltLabel = plan.alt ? plan.alt.label : null;
    }
    var st = planTouchStatus(plan.direction, plan.main.target,
      plan.alt ? (isNum(plan.alt.markerInvalidation)
        ? plan.alt.markerInvalidation : plan.alt.invalidation) : null,
      candlesAfter, tf, now, atrVal, currentPrice, true);
    plan.status = st;
    var target = plan.main.target;
    if (st.state === 'target') {
      plan.main.label = 'Rencana utama tercapai ✓ ' + fmt(target) +
        ' — kena ' + fmtWibClock(st.hitT) +
        (st.forming ? ' (berjalan)' : '');
      if (plan.alt) plan.alt.label = plan.baseAltLabel;
      plan.statusSentence = 'Status: target rencana utama ' + fmt(target) +
        ' sudah kena ' + touchWhen(st) +
        (st.forming
          ? ' — penanda dari high/low candle berjalan; perhitungan analisa ' +
            'tetap dari candle close.'
          : '.');
    } else if (st.state === 'invalidated') {
      plan.main.label = 'Rencana utama batal ✕ — invalidasi ' +
        fmt(st.invalidation) + ' kena ' + fmtWibClock(st.hitT) +
        (st.forming ? ' (berjalan)' : '');
      if (plan.alt) {
        plan.alt.label = 'Skenario batal berjalan → ' + fmt(plan.alt.target);
      }
      plan.statusSentence = 'Status: rencana utama batal — invalidasi ' +
        fmt(st.invalidation) + ' kena ' + touchWhen(st) +
        (plan.alt
          ? '; skenario batal yang berjalan menuju ' + fmt(plan.alt.target) + '.'
          : '.');
    } else if (st.state === 'both') {
      plan.main.label = 'Rencana utama: target + invalidasi kena satu candle' +
        ' — urutan tidak diketahui';
      if (plan.alt) plan.alt.label = plan.baseAltLabel;
      plan.statusSentence = 'Status: target ' + fmt(target) +
        ' dan invalidasi ' + fmt(st.invalidation) +
        ' tersentuh di candle yang sama ' + touchWhen(st) +
        ' — urutan sentuhnya tidak diketahui dari data candle.';
    } else {
      plan.main.label = plan.baseMainLabel;
      if (plan.alt) plan.alt.label = plan.baseAltLabel;
      plan.statusSentence = 'Status rencana utama: belum kena — jarak ' +
        'tersisa ke target ' + fmt(st.distance) +
        (st.distanceAtr != null
          ? ' (' + st.distanceAtr.toFixed(1) + '× ATR)' : '') +
        ' dari harga terakhir ' + fmt(currentPrice) + '.';
    }
    plan.sentence = plan.baseSentence + ' ' + plan.statusSentence;
    return plan;
  }

  /* Terapkan status ke plan terfilter/sinyal entri. Konsisten paper
     server (evaluasi candle close); penanda frontend boleh dari
     candle berjalan dan dilabeli belum close bila begitu. Kandidat
     yang batal/target kena sebelum konfirmasi tetap digambar dengan
     label statusnya agar tidak hilang diam-diam. */
  function applyFilteredPlanStatus(fp, candlesAfter, tf, now, atrVal, currentPrice) {
    if (!fp || !fp.direction || !isNum(fp.target)) return fp;
    if (fp.status === 'selesai' || fp.status === 'batal' ||
        fp.status === 'tidak-memenuhi' || fp.status === 'netral') return fp;
    if (fp.baseSentence == null) {
      fp.baseSentence = fp.sentence;
      fp.baseArrowLabel = fp.arrowLabel;
      fp.baseStatus = fp.status;
    }
    var active = fp.baseStatus === 'sinyal-aktif';
    var st = planTouchStatus(fp.direction, fp.target, fp.invalidation,
      candlesAfter, tf, now, atrVal, currentPrice);
    fp.touchStatus = st;
    if (st.state === 'pending') {
      fp.status = fp.baseStatus;
      fp.arrowLabel = fp.baseArrowLabel;
      fp.sentence = fp.baseSentence;
      fp.statusSentence = null;
      return fp;
    }
    fp.eligible = true; // panah + label status tetap tampil
    if (!fp.points) {
      fp.points = [{ di: 0, price: currentPrice }, { di: 11, price: fp.target }];
    }
    if (st.state === 'target') {
      fp.status = active ? 'selesai-target' : 'target-tercapai';
      fp.arrowLabel = (active
        ? 'Sinyal entri selesai — target tercapai ✓ '
        : 'Target plan terfilter tercapai ✓ ') + fmt(fp.target) +
        ' — kena ' + fmtWibClock(st.hitT) + (st.forming ? ' (berjalan)' : '');
      fp.statusSentence = 'Status: ' + (active
        ? 'sinyal entri selesai, target ' + (fp.targetLabel || '1,5R') + ' ' + fmt(fp.target) + ' tercapai ✓ '
        : 'target plan terfilter ' + fmt(fp.target) + ' tercapai ✓ ') +
        touchWhen(st) + (active ? '.'
          : ' sebelum konfirmasi — kandidat selesai, bukan sinyal entri.');
    } else if (st.state === 'invalidated') {
      fp.status = active ? 'selesai-stop' : 'batal';
      fp.arrowLabel = (active
        ? 'Sinyal entri selesai — stop kena ✕ '
        : 'Kandidat batal ✕ — invalidasi kena ') + fmt(fp.invalidation) +
        ' — ' + fmtWibClock(st.hitT) + (st.forming ? ' (berjalan)' : '');
      fp.statusSentence = 'Status: ' + (active
        ? 'sinyal entri selesai, stop/invalidasi ' + fmt(fp.invalidation) + ' kena '
        : 'kandidat batal — invalidasi ' + fmt(fp.invalidation) + ' kena ') +
        touchWhen(st) + (active ? '.' : ' sebelum konfirmasi.');
    } else { // both
      fp.status = active ? 'selesai-ambigu' : 'batal-ambigu';
      fp.arrowLabel = 'Plan terfilter: target + invalidasi kena satu candle' +
        ' — urutan tidak diketahui';
      fp.statusSentence = 'Status: target ' + fmt(fp.target) +
        ' dan invalidasi ' + fmt(fp.invalidation) +
        ' tersentuh di candle yang sama ' + touchWhen(st) +
        ' — urutan sentuhnya tidak diketahui dari data candle' +
        (active ? '; dihitung kalah (konservatif).' : '.');
    }
    fp.sentence = fp.baseSentence + ' ' + fp.statusSentence;
    return fp;
  }

  /* Garis level TP/SL plan untuk chart (v26, permintaan user
     "di chart kasih SL invalidation sama TP plannya"): rencana utama
     TP hijau + SL invalidasi merah berlabel "(close)", plan
     terfilter menunggu/aktif TP/SL emas. Level yang sama persis
     digabung satu garis berlabel gabungan agar tidak dobel.
     Status tercapai/batal mengikuti penanda yang sudah ada. */
  function planLevelLines(a) {
    var lines = [];
    if (!a) return lines;
    function add(kind, price, label, color) {
      if (!isNum(price)) return;
      var hit = null;
      lines.forEach(function (l) {
        if (Math.abs(l.price - price) < 0.005) hit = l;
      });
      if (hit) {
        hit.kinds.push(kind);
        hit.label = hit.label.replace(/ [\d.,]+( \(close\))?( ✓| ✕)?$/,
          '') + ' + ' + label;
        hit.color = '#f5c451';
      } else {
        lines.push({ kinds: [kind], price: price, label: label,
          color: color });
      }
    }
    var plan = a.plan;
    if (plan && plan.main && plan.direction) {
      var st = plan.status ? plan.status.state : 'pending';
      add('main-tp', plan.main.target,
        'TP plan ' + fmt(plan.main.target) +
          (st === 'target' || st === 'both' ? ' ✓' : ''), '#2ebd85');
      if (plan.alt) {
        var inv = isNum(plan.alt.markerInvalidation)
          ? plan.alt.markerInvalidation : plan.alt.invalidation;
        add('main-sl', inv,
          'SL invalidasi ' + fmt(inv) + ' (close)' +
            (st === 'invalidated' || st === 'both' ? ' ✕' : ''), '#e5484d');
      }
    }
    var fp = a.filteredPlan;
    if (fp && fp.eligible && fp.points &&
        (fp.status === 'menunggu-konfirmasi' ||
         fp.status === 'sinyal-aktif' ||
         fp.status === 'selesai-target' || fp.status === 'target-tercapai' ||
         fp.status === 'selesai-stop' || fp.status === 'batal' ||
         fp.status === 'selesai-ambigu' || fp.status === 'batal-ambigu')) {
      var fst = fp.touchStatus ? fp.touchStatus.state : 'pending';
      add('filtered-tp', fp.target,
        'TP terfilter ' + fmt(fp.target) +
          (fst === 'target' || fst === 'both' ? ' ✓' : ''), '#f5c451');
      add('filtered-sl', fp.invalidation,
        'SL terfilter ' + fmt(fp.invalidation) +
          (fst === 'invalidated' || fst === 'both' ? ' ✕' : ''), '#f5c451');
      if (fp.status === 'sinyal-aktif' && isNum(fp.entry)) {
        add('filtered-entry', fp.entry,
          'ENTRY ' + fmt(fp.entry), '#e9faff');
      }
    }
    return lines;
  }

  /* Perbarui penanda status pada analisa yang sudah ada dari candle
     terbaru (termasuk candle berjalan) TANPA menghitung ulang
     analisa. Dipanggil analyze() saat analisa dibuat dan UI saat
     auto-refresh hanya candle berjalan yang bergerak, agar status
     kena/batal tidak hilang diam-diam. Analisa baru dari candle
     close berikutnya mengganti plan dan statusnya mulai baru. */
  function refreshPlanStatuses(a, rawCandles, tf, now) {
    if (!a || !a.ok || !tf) return a;
    var list = (rawCandles || []).filter(function (c) {
      return c && isNum(c.t);
    });
    var currentPrice = list.length ? list[list.length - 1].c : a.price;
    if (a.plan && a.plan.main) {
      var afterMain = list.filter(function (c) {
        return a.lastClosedT == null || c.t > a.lastClosedT;
      });
      applyMainPlanStatus(a.plan, afterMain, tf, now, a.atr, currentPrice);
    }
    var fp = a.filteredPlan;
    if (fp && fp.direction) {
      var sig = fp.signal || a.filteredSignal;
      var refT = sig && sig.state === 'active' ? sig.entryT
        : sig && sig.state === 'waiting' ? sig.decisionT
        : a.lastClosedT;
      var afterFp = list.filter(function (c) {
        return refT == null || c.t > refT;
      });
      applyFilteredPlanStatus(fp, afterFp, tf, now, a.atr, currentPrice);
    }
    if (a.deep && a.deep.sections) {
      a.deep.sections.forEach(function (sc) {
        if ((sc.kind === 'plan' || sc.kind === 'scen') && a.plan && sc.items.length) {
          sc.items[0] = a.plan.sentence;
        }
        if (sc.kind === 'filtered' && fp) sc.items[0] = fp.sentence;
      });
    }
    return a;
  }

  /* ---- Kunci plan analisa (snapshot dari titik awal plan) ----
     Klik Analisa AI memindai mundur ke bar pertama plan aktif
     terbentuk (findPlanOrigin) dan mengunci snapshot analisa pada
     bar awal itu per TF — bukan snapshot tengah jalan saat klik.
     Candle close berikutnya TIDAK menghitung ulang plan, hanya
     memperbarui penanda status (tercapai/batal/jarak/konfirmasi
     plan terfilter) terhadap plan terkunci, dilacak sejak bar
     awal. Kunci lepas HANYA bila target kena, close menembus
     invalidasi, atau timeout 96 bar sejak bar awal (v23 pakem:
     klik Analisa AI lagi TIDAK mengganti plan yang belum selesai,
     hanya menganimasi ulang plan yang sama). */
  var PLAN_LOCK_TIMEOUT_BARS = 96;
  function cloneJson(o) {
    try { return JSON.parse(JSON.stringify(o)); } catch (e) { return null; }
  }
  function makePlanLock(a, symbol, tf, origin) {
    if (!a || !a.ok || a.lastClosedT == null) return null;
    var snap = cloneJson(a);
    if (!snap) return null;
    origin = origin || {};
    // v2: geometri jalur batal seimbang (17 Des 2026). Snapshot v1
    // dengan geometri lama ditolak validatePlanLock agar tidak campur.
    return { v: 2, symbol: symbol, tf: tf, anchorT: a.lastClosedT,
      lockedCloseT: a.lastClosedCloseT, analysis: snap,
      originT: isNum(origin.originT) ? origin.originT : a.lastClosedT,
      originCloseT: isNum(origin.originCloseT)
        ? origin.originCloseT : a.lastClosedCloseT,
      openedT: isNum(origin.openedT) ? origin.openedT : a.lastClosedT,
      ageAtOpen: isNum(origin.ageBars) ? origin.ageBars : 0,
      originOutsideHistory: !!origin.outsideHistory,
      finished: false, finishReason: null };
  }
  function planLockAgeBars(lock, candles, tf, now) {
    if (!lock) return 0;
    return closedCandles(candles || [], tf, now).filter(function (c) {
      return c.t > lock.anchorT;
    }).length;
  }
  /* Gabung candle snapshot kunci + candle terbaru sesudah jangkar.
     Indeks gambar analisa snapshot tetap sejajar chart karena prefix
     candle-nya dipertahankan. null bila data tidak nyambung:
     jangkar tidak ada di candle terbaru, atau candle jangkarnya
     berbeda (sumber data berubah) — kunci dibuang jujur. */
  function mergePlanLockCandles(lock, candles) {
    if (!lock || !lock.analysis || !Array.isArray(lock.analysis.candles) ||
        !candles || !candles.length) return null;
    var snap = lock.analysis.candles;
    var anchorSnap = snap[snap.length - 1];
    if (!anchorSnap || anchorSnap.t !== lock.anchorT) return null;
    var idx = -1;
    for (var i = 0; i < candles.length; i++) {
      if (candles[i].t === lock.anchorT) { idx = i; break; }
    }
    if (idx < 0) return null;
    var ac = candles[idx];
    if (Math.abs(ac.o - anchorSnap.o) > 0.01 ||
        Math.abs(ac.h - anchorSnap.h) > 0.01 ||
        Math.abs(ac.l - anchorSnap.l) > 0.01 ||
        Math.abs(ac.c - anchorSnap.c) > 0.01) return null;
    return snap.concat(candles.slice(idx + 1));
  }
  function validatePlanLock(lock, candles, symbol, tf, now) {
    if (!lock || lock.v !== 2 || lock.symbol !== symbol || lock.tf !== tf ||
        !lock.analysis || !lock.analysis.ok) {
      return { ok: false, reason: 'snapshot tidak valid', ageBars: 0, merged: null };
    }
    // Snapshot sisa bug zona kosong (plan tanpa arah, chart kosong):
    // buang jujur agar klik berikutnya membentuk plan bergambar.
    if (!lock.analysis.plan || !lock.analysis.plan.direction) {
      return { ok: false, reason: 'plan lama tanpa arah (zona kosong)',
        ageBars: 0, merged: null };
    }
    var merged = mergePlanLockCandles(lock, candles);
    if (!merged) {
      return { ok: false, reason: 'data candle tidak nyambung dengan plan terkunci',
        ageBars: 0, merged: null };
    }
    return { ok: true, reason: null,
      ageBars: planLockAgeBars(lock, merged, tf, now), merged: merged };
  }
  /* Konfirmasi plan terfilter terkunci: kandidatnya tetap yang
     dikunci, candle close sesudah keputusan hanya menentukan
     konfirmasi/batal/selesai (state machine yang sama). */
  function updateLockedFilteredPlan(a, rawCandles, tf, now) {
    var fp = a && a.filteredPlan;
    if (!fp || !fp.direction || !fp.signal) return a;
    if (fp.status === 'selesai' || fp.status === 'batal' ||
        fp.status === 'tidak-memenuhi' || fp.status === 'netral') return a;
    var sig0 = fp.signal;
    if (sig0.state !== 'waiting' && sig0.state !== 'active') return a;
    var closed = closedCandles(rawCandles || [], tf, now);
    var decisionIdx = -1, anchorIdx = -1;
    closed.forEach(function (c, i) {
      if (c.t === sig0.decisionT) decisionIdx = i;
      if (c.t === a.lastClosedT) anchorIdx = i;
    });
    if (decisionIdx < 0) return a;
    var candidate = { eligible: true, direction: fp.direction,
      target: fp.target, invalidation: fp.invalidation,
      swingInvalidation: fp.swingInvalidation, riskSwing: fp.riskSwing,
      confirmWaitBars: fp.confirmWaitBars, targetLabel: fp.targetLabel,
      planPrice: fp.planPrice };
    var sig = detectFilteredPlanSignal(closed, tf, function (i) {
      return i === decisionIdx ? candidate : null;
    });
    var currentPrice = rawCandles.length
      ? rawCandles[rawCandles.length - 1].c : a.price;
    if (!sig) {
      // Batal lebih dari jendela konfirmasi lalu tidak dikembalikan detektor:
      // bila belum ada level tersentuh, itu batal tanpa konfirmasi.
      if (sig0.state === 'waiting' &&
          closed.length - 1 > decisionIdx + (fp.confirmWaitBars || 3)) {
        var after = (rawCandles || []).filter(function (c) {
          return c.t > sig0.decisionT;
        });
        var touch = planTouchStatus(fp.direction, fp.target,
          fp.invalidation, after, tf, now, a.atr, currentPrice);
        if (touch.state === 'pending') {
          fp.status = 'batal';
          fp.eligible = false;
          fp.points = null;
          fp.arrowLabel = null;
          fp.sentence = 'Kandidat plan terfilter ' + fp.direction +
            ' batal: tidak ada konfirmasi dalam ' +
            (fp.confirmWaitBars || 3) + ' bar — tidak lagi ' +
            'ditampilkan sebagai sinyal aktif.';
          fp.signal = Object.assign({}, sig0, { state: 'cancelled',
            outcome: 'tidak ada konfirmasi dalam ' +
              (fp.confirmWaitBars || 3) + ' bar' });
        }
      }
      return a;
    }
    if (sig.state === sig0.state && sig.entryT === sig0.entryT) return a;
    var out = applyFilteredSignal(fp, sig, currentPrice);
    if (out.points && anchorIdx >= 0) {
      var startIdx = sig.state === 'active' ? sig.entryI : decisionIdx;
      out.points = [{ di: startIdx - anchorIdx,
          price: sig.state === 'active' ? sig.entry : sig.planPrice },
        { di: startIdx - anchorIdx + 11, price: sig.target }];
    }
    a.filteredPlan = out;
    return a;
  }
  /* Perbarui penanda plan terkunci tanpa menghitung ulang analisa.
     Status hanya dilacak sampai 96 bar sesudah jangkar; sesudah itu
     kunci kedaluwarsa (timeout), sentuhan sesudahnya tidak dihitung. */
  function refreshLockedPlan(a, lock, rawCandles, tf, now) {
    var list = (rawCandles || []).filter(function (c) {
      return c && isNum(c.t);
    });
    var anchorIdx = -1;
    list.forEach(function (c, i) { if (c.t === lock.anchorT) anchorIdx = i; });
    var scoped = anchorIdx >= 0
      ? list.slice(0, anchorIdx + 1 + PLAN_LOCK_TIMEOUT_BARS) : list;
    var ageBars = planLockAgeBars(lock, list, tf, now);
    updateLockedFilteredPlan(a, scoped, tf, now);
    // Umur plan terfilter dari bar keputusan kandidat, bukan klik.
    var fpLock = a && a.filteredPlan;
    if (fpLock && fpLock.signal && fpLock.signal.decisionT != null) {
      var fpAge = closedCandles(list, tf, now).filter(function (c) {
        return c.t > fpLock.signal.decisionT;
      }).length;
      annotateFilteredPlanOrigin(fpLock, fpAge);
    }
    refreshPlanStatuses(a, scoped, tf, now);
    var st = a.plan && a.plan.status ? a.plan.status.state : null;
    var finished = st === 'target' || st === 'invalidated' || st === 'both';
    var reason = finished ? st
      : ageBars >= PLAN_LOCK_TIMEOUT_BARS ? 'timeout' : null;
    return { ageBars: ageBars, finished: !!reason, reason: reason };
  }

  /* ---- Titik awal plan (bukan titik klik) ----
     Klik Analisa AI di tengah gerak tidak boleh mengunci plan dari
     tengah: episode plan direkonstruksi dari riwayat candle close
     yang dimuat. Satu episode = plan terbentuk di satu bar close
     (arah + target + invalidasi tetap seperti saat terbentuk),
     lalu berjalan sampai target/invalidasi kena atau timeout 96
     bar; episode berikutnya baru terbentuk di close bar selesainya
     atau sesudahnya. candidateAt(i) mengembalikan analisa/plan
     untuk jendela yang berakhir di bar i (hanya candle close).
     Episode yang sudah aktif di bar pertama yang bisa dianalisa:
     awalnya di luar riwayat yang dimuat (outsideHistory), dikunci
     dari bar tertua yang terdeteksi tanpa mengklaim itu awalnya. */
  function findPlanOrigin(candles, tf, candidateAt, now) {
    var closed = closedCandles(candles || [], tf, now);
    if (closed.length < 60 || typeof candidateAt !== 'function') return null;
    var lastI = closed.length - 1;
    var startI = 59;
    var active = null, lastFinished = null, sawNoPlan = false;
    function planOf(a) { return a && a.plan ? a.plan : a; }
    for (var i = startI; i <= lastI; i++) {
      if (!active) {
        var a = candidateAt(i, closed);
        var plan = planOf(a);
        if (!plan || !plan.direction || !plan.main ||
            !isNum(plan.main.target)) {
          sawNoPlan = true;
          continue;
        }
        active = {
          analysis: a, plan: plan, direction: plan.direction,
          target: plan.main.target,
          invalidation: plan.alt
            ? (isNum(plan.alt.markerInvalidation)
              ? plan.alt.markerInvalidation : plan.alt.invalidation) : null,
          originI: i, originT: closed[i].t,
          originCloseT: closed[i].t +
            (TF_DURATION_MINUTES[tf] || 0) * 60000,
          outsideHistory: i === startI && !sawNoPlan && !lastFinished,
          finished: false, finishReason: null, finishI: null,
          hitT: null
        };
        continue;
      }
      var age = i - active.originI;
      var st = planTouchStatus(active.direction, active.target,
        active.invalidation, [closed[i]], tf,
        closed[i].t + (TF_DURATION_MINUTES[tf] || 0) * 60000,
        null, closed[i].c, true);
      if (st.state !== 'pending' || age >= PLAN_LOCK_TIMEOUT_BARS) {
        active.finished = true;
        active.finishReason = st.state !== 'pending' ? st.state : 'timeout';
        active.finishI = i;
        active.hitT = st.state !== 'pending' ? closed[i].t : null;
        lastFinished = active;
        active = null;
        // Episode berikutnya terbentuk di close bar selesainya ini,
        // termasuk bila bar selesainya adalah bar terakhir: jangan
        // mengembalikan episode selesai sebagai plan aktif.
        i--;
        continue;
      }
    }
    var ep = active || lastFinished;
    if (!ep) return null;
    ep.ageBars = lastI - ep.originI;
    ep.openedI = lastI;
    ep.openedT = closed[lastI].t;
    return ep;
  }

  /* Umur plan terfilter dihitung dari bar KEPUTUSAN kandidat (titik
     awalnya, sama seperti paper server), bukan dari klik: panel
     menyebut bar keputusan, umur, dan sisa bar konfirmasi jujur. */
  function annotateFilteredPlanOrigin(fp, ageBars) {
    if (!fp || !fp.direction) return fp;
    var sig = fp.signal || null;
    if (!sig && !fp.eligible) return fp;
    var decisionT = sig ? sig.decisionT : null;
    var age = isNum(ageBars) ? Math.max(0, Math.round(ageBars))
      : isNum(fp.ageBars) ? fp.ageBars : 0;
    fp.originT = decisionT;
    fp.ageBars = age;
    fp.confirmRemainingBars = fp.status === 'menunggu-konfirmasi' ||
        (sig && sig.state === 'waiting')
      ? Math.max(0, (fp.confirmWaitBars || 3) - age) : 0;
    var note = 'Kandidat terbentuk pada keputusan ' +
      (decisionT != null ? fmtWibTime(decisionT) : 'candle close terakhir') +
      ' — umur ' + age + ' bar' +
      (fp.confirmRemainingBars > 0 || (sig && sig.state === 'waiting')
        ? ', sisa konfirmasi ' + fp.confirmRemainingBars + ' bar.'
        : '.');
    if (fp.originNote && fp.sentence &&
        fp.sentence.indexOf(fp.originNote) >= 0) {
      fp.sentence = fp.sentence.replace(fp.originNote, note);
    } else if (fp.sentence && fp.sentence.indexOf(note) < 0) {
      fp.sentence = fp.sentence + ' ' + note;
    }
    if (fp.baseSentence && fp.originNote &&
        fp.baseSentence.indexOf(fp.originNote) >= 0) {
      fp.baseSentence = fp.baseSentence.replace(fp.originNote, note);
    } else if (fp.baseSentence && fp.baseSentence.indexOf(note) < 0) {
      fp.baseSentence = fp.baseSentence + ' ' + note;
    }
    fp.originNote = note;
    return fp;
  }

  /* Analisa dalam M15+: bagian-bagian kartu ANALISA AI. Teksnya bebas
     dari nama/batas zona (itu urusan kartu zona). */
  /* ================= pendalaman analisa teknikal M15+ =================
     Bacaan tambahan yang benar-benar menambah informasi (bukan menumpuk
     indikator): rezim pasar, momentum, kualitas struktur,
     konteks sesi, dan sintesis akhir. Semua dari
     candle close, deskriptif saja — tidak mengubah arah plan, plan
     terfilter, skor, maupun sinyal zona, dan tidak dicampur zona. */

  /* Rezim pasar: efisiensi gerak (Kaufman ER 20 bar), kemiringan &
     jarak EMA20/50 dalam ATR, persentil ATR terhadap riwayatnya, dan
     Bollinger squeeze/expansion. Klasifikasi: tren / range / ekspansi
     volatilitas / transisi, lengkap implikasi cara membaca plan. */
  function marketRegime(a) {
    if (!a || !a.candles || a.candles.length < 30 || !(a.atr > 0)) return null;
    var cs = a.candles, n = cs.length, look = Math.min(20, n - 1);
    var net = Math.abs(cs[n - 1].c - cs[n - 1 - look].c), path = 0, i;
    for (i = n - look; i < n; i++) path += Math.abs(cs[i].c - cs[i - 1].c);
    var er = path > 0 ? net / path : 0;
    var e20 = a.ema20 || [], slope = null;
    if (e20[n - 1] != null && e20[n - 6] != null) {
      slope = (e20[n - 1] - e20[n - 6]) / 5 / a.atr;
    }
    var gap = (a.ema20Val != null && a.ema50Val != null)
      ? (a.ema20Val - a.ema50Val) / a.atr : null;
    var atrHist = (a.atrArr || []).filter(function (v) { return v != null; });
    var atrPct = null;
    if (atrHist.length >= 30) {
      var below = atrHist.filter(function (v) { return v <= a.atr; }).length;
      atrPct = Math.round(100 * below / atrHist.length);
    }
    var bbState = a.bollinger ? a.bollinger.state : 'normal';
    var regime, implication;
    if ((atrPct != null && atrPct >= 85) || bbState === 'ekspansi' &&
        a.volatility && a.volatility.regime === 'tinggi') {
      regime = 'ekspansi volatilitas';
      implication = 'range candle melebar — stop/invalidasi gampang tersentuh wick, ' +
        'plan butuh ruang lebih lebar dan ukuran posisi lebih hati-hati.';
    } else if (er >= 0.35 && gap != null && Math.abs(gap) >= 0.5) {
      regime = 'tren';
      implication = 'gerak efisien searah — plan mengikuti arah tren lebih masuk akal ' +
        'daripada melawan; pantulan lawan arah cenderung koreksi, bukan pembalikan.';
    } else if (er < 0.2 && (gap == null || Math.abs(gap) < 0.5)) {
      regime = 'range';
      implication = 'harga bolak-balik tanpa efisiensi arah — plan pantulan dari tepi ' +
        'range lebih masuk akal, breakout di tengah range rawan palsu.';
    } else {
      regime = 'transisi';
      implication = 'belum tren bersih, belum range rapi — bacaan arah masih bisa ' +
        'berubah; tunggu efisiensi gerak atau break struktur yang tegas.';
    }
    return { regime: regime, efficiency: er, emaSlopeAtr: slope,
      emaGapAtr: gap, atrPercentile: atrPct, bollingerState: bbState,
      implication: implication };
  }

  /* Momentum: RSI level + arah 3 bar + rezim, MACD histogram
     membesar/mengecil, divergensi RSI dengan jarak swing-nya, dan
     kecepatan gerak 5 bar terakhir dalam ATR/bar. */
  function momentumRead(a) {
    if (!a || !a.candles || a.candles.length < 20 || !(a.atr > 0)) return null;
    var cs = a.candles, n = cs.length;
    var rsiArr = a.rsiArr || [];
    var rsiNow = a.rsi, rsiPrev = rsiArr[n - 4] != null ? rsiArr[n - 4] : null;
    var rsiSlope = (rsiNow != null && rsiPrev != null) ? rsiNow - rsiPrev : null;
    var rsiRegime = rsiNow == null ? null
      : rsiNow >= 60 ? 'bullish (di atas 60)'
      : rsiNow <= 40 ? 'bearish (di bawah 40)' : 'netral (40–60)';
    var hist = a.macd ? a.macd.hist : null;
    var hNow = a.macd ? a.macd.histVal : null;
    var hPrev = hist && hist[n - 2] != null ? hist[n - 2] : null;
    var histState = (hNow == null || hPrev == null) ? null
      : Math.abs(hNow) > Math.abs(hPrev)
        ? (hNow > 0 ? 'membesar ke atas' : 'membesar ke bawah')
        : 'mengecil (momentum melambat)';
    var velocity = (cs[n - 1].c - cs[n - 6].c) / 5 / a.atr;
    var div = null;
    var highs = (a.swings || []).filter(function (s) {
      return s.type === 'H' && rsiArr[s.i] != null; });
    var lows = (a.swings || []).filter(function (s) {
      return s.type === 'L' && rsiArr[s.i] != null; });
    if (highs.length >= 2) {
      var h1 = highs[highs.length - 2], h2 = highs[highs.length - 1];
      if (h2.price > h1.price && rsiArr[h2.i] < rsiArr[h1.i] - 2) {
        div = { type: 'bearish', swingBars: h2.i - h1.i,
          label: 'divergensi RSI bearish (harga higher high, RSI lower high, ' +
            'jarak swing ' + (h2.i - h1.i) + ' bar)' };
      }
    }
    if (!div && lows.length >= 2) {
      var l1 = lows[lows.length - 2], l2 = lows[lows.length - 1];
      if (l2.price < l1.price && rsiArr[l2.i] > rsiArr[l1.i] + 2) {
        div = { type: 'bullish', swingBars: l2.i - l1.i,
          label: 'divergensi RSI bullish (harga lower low, RSI higher low, ' +
            'jarak swing ' + (l2.i - l1.i) + ' bar)' };
      }
    }
    return { rsi: rsiNow, rsiSlope3: rsiSlope, rsiRegime: rsiRegime,
      macdHist: hNow, macdHistState: histState,
      macdBias: a.macd ? a.macd.bias : null,
      velocityAtrPerBar: velocity, divergence: div };
  }

  /* Kualitas struktur: displacement candle penembus swing terakhir
     (body dalam ATR), kedalaman retracement leg terakhir, swing
     fresh vs sudah termitigasi (pernah disentuh wick lagi), dan
     inducement = swing minor terdekat di depan harga. */
  function structureQuality(a, dir) {
    if (!a || !a.candles || !(a.atr > 0)) return null;
    var cs = a.candles, swings = a.swings || [], n = cs.length;
    var displacement = null;
    for (var i = n - 1; i >= 1 && !displacement; i--) {
      // Swing terakhir sebelum candle i yang baru pertama kali ditembus
      // close candle i (close candle sebelumnya belum menembusnya).
      for (var k = swings.length - 1; k >= 0 && !displacement; k--) {
        var sw = swings[k];
        if (sw.i >= i) continue;
        var brokeUp = sw.type === 'H' && cs[i].c > sw.price && cs[i - 1].c <= sw.price;
        var brokeDown = sw.type === 'L' && cs[i].c < sw.price && cs[i - 1].c >= sw.price;
        if (brokeUp || brokeDown) {
          displacement = { direction: brokeUp ? 'bullish' : 'bearish',
            bodyAtr: Math.abs(cs[i].c - cs[i].o) / a.atr,
            barsAgo: n - 1 - i, level: sw.price };
        }
      }
    }
    var pf = dir ? pullbackFib(swings, a.price, dir) : null;
    var retracement = null;
    if (pf) {
      var r = pf.ratio;
      retracement = { ratio: r,
        label: r < 0 ? 'harga sudah melewati ujung leg (bukan retracement lagi)'
          : r < 0.382 ? 'dangkal (<38,2%) — leg utama masih dominan'
          : r <= 0.618 ? 'normal (38,2–61,8%)'
          : r <= 0.886 ? 'dalam (61,8–88,6%) — leg utama mulai rapuh'
          : 'sangat dalam (>88,6%) — struktur leg hampir batal' };
    }
    function swingState(type) {
      var cand = swings.filter(function (s) {
        return s.type === type &&
          (type === 'H' ? s.price > a.price : s.price < a.price);
      }).sort(function (x, y) {
        return Math.abs(x.price - a.price) - Math.abs(y.price - a.price);
      })[0];
      if (!cand) return null;
      var touched = false;
      for (var j = cand.i + 1; j < n; j++) {
        if (type === 'H' && cs[j].h >= cand.price) touched = true;
        if (type === 'L' && cs[j].l <= cand.price) touched = true;
      }
      return { price: cand.price, state: touched ? 'sudah termitigasi (pernah disentuh lagi)'
        : 'fresh (belum pernah disentuh lagi)' };
    }
    var inducement = null;
    if (dir) {
      var buy = dir === 'BUY';
      var minor = swings.filter(function (s) {
        return buy ? (s.type === 'H' && s.price > a.price)
          : (s.type === 'L' && s.price < a.price);
      }).sort(function (x, y) { return y.i - x.i; })[0];
      if (minor && Math.abs(minor.price - a.price) <= a.atr) {
        inducement = { price: minor.price,
          distanceAtr: Math.abs(minor.price - a.price) / a.atr };
      }
    }
    return { displacement: displacement, retracement: retracement,
      swingAbove: swingState('H'), swingBelow: swingState('L'),
      inducement: inducement };
  }

  /* Konteks sesi dari jam WIB candle close acuan. Sesi: Asia
     07.00–15.00, London 15.00–21.00, New York 21.00–04.00 WIB,
     04.00–07.00 sepi. Posisi harga dalam range sesi berjalan dan
     sesi sebelumnya; ekspansi sesi = close sesi berjalan vs open
     candle pertama sesi itu. */
  var SESSION_DEFS = [
    { name: 'Asia', startH: 7, endH: 15 },
    { name: 'London', startH: 15, endH: 21 },
    { name: 'New York', startH: 21, endH: 28 },
    { name: 'sepi (dini hari)', startH: 4, endH: 7 }
  ];
  function sessionContext(a, dir) {
    if (!a || !a.candles || !a.candles.length) return null;
    var cs = a.candles, last = cs[cs.length - 1];
    var durMs = (TF_DURATION_MINUTES[a.tf] || 60) * 60000;
    var closeT = last.t + durMs;
    var wib = new Date(closeT + 7 * 3600000);
    var hourFloat = wib.getUTCHours() + wib.getUTCMinutes() / 60;
    var cur = null, curStart = null;
    SESSION_DEFS.forEach(function (s) {
      var h = hourFloat < s.startH && s.endH > 24 ? hourFloat + 24 : hourFloat;
      if (h >= s.startH && h < s.endH) {
        cur = s;
        curStart = closeT - (h - s.startH) * 3600000;
      }
    });
    if (!cur) return null;
    function sessionRange(from, to) {
      var hi = null, lo = null, firstOpen = null, count = 0;
      cs.forEach(function (c) {
        if (c.t + durMs > from && c.t < to) {
          if (firstOpen == null) firstOpen = c.o;
          hi = hi == null ? c.h : Math.max(hi, c.h);
          lo = lo == null ? c.l : Math.min(lo, c.l);
          count++;
        }
      });
      return count ? { high: hi, low: lo, open: firstOpen, count: count } : null;
    }
    var curRange = sessionRange(curStart, closeT);
    var prevLen = (cur.name === 'Asia' ? 7 : cur.name === 'London' ? 8
      : cur.name === 'New York' ? 6 : 3) * 3600000;
    var prevRange = sessionRange(curStart - prevLen, curStart);
    var pos = (curRange && curRange.high > curRange.low)
      ? clamp((a.price - curRange.low) / (curRange.high - curRange.low), 0, 1)
      : null;
    var expansion = (curRange && curRange.open != null)
      ? (a.price > curRange.open ? 'naik' : a.price < curRange.open ? 'turun' : 'datar')
      : null;
    var aligned = null;
    if (dir && expansion && expansion !== 'datar') {
      aligned = (dir === 'BUY') === (expansion === 'naik');
    }
    return { session: cur.name, wibHour: hourFloat, range: curRange,
      prevRange: prevRange, position: pos, expansion: expansion,
      alignedWithPlan: aligned };
  }

  function buildDeepAnalysis(a, higherCandles, now) {
    if (!a || !a.ok || !isDeepTf(a.tf)) return null;
    var sig = a.zonaSignal || {};
    var dir = sig.waitedDirection;
    var buy = dir === 'BUY';
    var want = buy ? 'Bullish' : 'Bearish';
    var ctx = higherTfContext(a.tf, higherCandles, dir, now);
    var pd = premiumDiscount(a);
    var liq = liquidityLevels(a.candles, a.swings, a.price, a.atr);
    var brk = lastStructureBreak(a);
    var drawn = [];
    var sections = [];
    var doubts = [];
    function sec(kind, title, items) {
      items = (items || []).filter(Boolean);
      if (items.length) sections.push({ kind: kind, title: title, items: items });
    }

    // --- Kesimpulan analisa (bukan kesimpulan sinyal) ---
    var concl = [];
    if (dir) {
      concl.push('Arah bacaan teknikal condong ' + dir + ': struktur ' +
        a.structure.bias + ' (' + a.structure.label + '), tren EMA ' + a.trend +
        ', harga ' + fmt(a.price) + '.');
    } else {
      concl.push('Bacaan teknikal belum punya arah jelas: struktur ' +
        a.structure.bias + ' (' + a.structure.label + '), tren EMA ' + a.trend + '.');
    }
    if (ctx.alignment === 'selaras') {
      concl.push('Timeframe besar selaras dengan arah ini — konteks mendukung.');
    } else if (ctx.alignment === 'berlawanan') {
      concl.push('Timeframe besar BERLAWANAN dengan arah ini — ini melawan arus besar.');
    } else if (ctx.alignment === 'campuran') {
      concl.push('Timeframe besar campur aduk — konteks belum kompak.');
    }
    sec('why', 'Kesimpulan analisa', concl);

    // --- Konteks timeframe besar ---
    var ctxItems = [];
    if (!ctx.available) {
      ctxItems.push('Data timeframe besar (' + ctx.missing.join(', ') +
        ') tidak tersedia saat ini — analisa berjalan tanpa konteks itu.');
    } else {
      ctx.items.forEach(function (r) {
        ctxItems.push(r.tf + ': struktur ' + r.bias + ' (' + r.structure.label +
          '), tren EMA ' + r.trend + ' (EMA20 ' + fmt(r.ema20) + ' vs EMA50 ' +
          fmt(r.ema50) + ')' +
          (dir ? ' — ' + r.alignment + ' dengan arah ' + dir + '.' : '.'));
      });
      if (ctx.missing.length) {
        ctxItems.push('Data ' + ctx.missing.join(', ') + ' tidak tersedia.');
      }
    }
    if (ctx.alignment === 'berlawanan' && dir) {
      doubts.push('Melawan timeframe besar: arah ' + dir + ' di ' + a.tf +
        ' berhadapan dengan bias TF di atasnya — gerakan searah rawan cepat habis.');
    } else if (ctx.alignment === 'campuran') {
      doubts.push('Timeframe besar tidak kompak — arah ' + a.tf + ' belum didukung penuh dari atas.');
    }
    sec('ctx', 'Konteks timeframe besar', ctxItems);

    // --- Pendalaman: rezim, momentum, kualitas, sesi ---
    var regime = marketRegime(a);
    var momentum = momentumRead(a);
    var quality = structureQuality(a, dir);
    var session = sessionContext(a, dir);
    var support = [], oppose = [];
    if (ctx.alignment === 'selaras' && dir) support.push('konteks timeframe besar selaras');
    if (ctx.alignment === 'berlawanan' && dir) oppose.push('konteks timeframe besar berlawanan');

    // v36: section "Rezim pasar" dihapus atas perintah user 21 Des 2026;
    // hitungan rezim tetap dipakai internal (support/oppose/keraguan).
    if (regime) {
      if (dir && regime.regime === 'tren' &&
          ((buy && a.trend === 'naik') || (!buy && a.trend === 'turun'))) {
        support.push('rezim tren searah bacaan');
      }
      if (dir && regime.regime === 'range') {
        oppose.push('rezim range — gerak arah gampang berbalik di tengah range');
      }
      if (regime.regime === 'ekspansi volatilitas') {
        doubts.push('Volatilitas sedang ekspansi — wick panjang rawan menyentuh ' +
          'invalidasi sebelum arah terbukti.');
      }
    }

    if (momentum) {
      var mo = [];
      if (momentum.rsi != null) {
        mo.push('RSI14 ' + fmt(momentum.rsi, 1) + ' (rezim ' + momentum.rsiRegime + ')' +
          (momentum.rsiSlope3 != null
            ? ', ' + (momentum.rsiSlope3 > 1 ? 'naik' : momentum.rsiSlope3 < -1 ? 'turun' : 'datar') +
              ' ' + fmt(Math.abs(momentum.rsiSlope3), 1) + ' poin dalam 3 bar.' : '.'));
      }
      if (momentum.macdHist != null) {
        mo.push('MACD histogram ' + fmt(momentum.macdHist) + ' (' +
          momentum.macdHistState + '), bias MACD ' + momentum.macdBias + '.');
      }
      mo.push('Kecepatan gerak 5 bar terakhir ' +
        fmt(momentum.velocityAtrPerBar, 2) + '× ATR/bar' +
        (Math.abs(momentum.velocityAtrPerBar) >= 0.5
          ? ' — gerak cepat, rawan kelelahan/koreksi.'
          : Math.abs(momentum.velocityAtrPerBar) <= 0.1
            ? ' — gerak lambat, belum ada dorongan.'
            : ' — kecepatan wajar.'));
      if (momentum.divergence) mo.push('Divergensi valid: ' + momentum.divergence.label + '.');
      sec('momentum', 'Momentum', mo);
      if (dir && momentum.rsiRegime &&
          ((buy && momentum.rsiRegime.indexOf('bullish') === 0) ||
           (!buy && momentum.rsiRegime.indexOf('bearish') === 0))) {
        support.push('rezim RSI searah bacaan');
      }
      if (dir && momentum.divergence &&
          ((buy && momentum.divergence.type === 'bearish') ||
           (!buy && momentum.divergence.type === 'bullish'))) {
        oppose.push(momentum.divergence.label);
      }
      if (dir && momentum.macdHistState &&
          momentum.macdHistState.indexOf('mengecil') === 0) {
        oppose.push('histogram MACD mengecil — momentum searah melemah');
      }
    }

    // --- Struktur & likuiditas ---
    var st = [];
    if (brk) {
      st.push('Break struktur terakhir: ' + brk.kind + ' ' +
        (brk.type === 'bull' ? 'bullish' : 'bearish') + ' di ' + fmt(brk.level) +
        ' (' + brk.barsAgo + ' bar lalu)' +
        (dir && ((brk.type === 'bull') === buy)
          ? ' — searah arah bacaan.' : ' — belum searah arah bacaan.'));
      if (dir && ((brk.type === 'bull') !== buy)) {
        doubts.push('Break struktur terakhir masih ' +
          (brk.type === 'bull' ? 'bullish' : 'bearish') + ', berlawanan arah bacaan.');
      }
    } else {
      st.push('Belum ada break struktur (BOS/CHoCH) yang tercatat pada data ini.');
    }
    st.push('Swing terakhir: ' + a.structure.label + ' (struktur ' + a.structure.bias + ').');
    if (pd) {
      st.push('Posisi harga ' + Math.round(pd.pos * 100) + '% dari range swing ' +
        fmt(pd.bottom) + ' – ' + fmt(pd.top) + ' = area ' + pd.label + '.');
      if (dir && buy && pd.label === 'premium') {
        doubts.push('Harga di area premium range — membeli di bagian mahal range, ruang naik lebih sempit.');
      }
      if (dir && !buy && pd.label === 'discount') {
        doubts.push('Harga di area discount range — menjual di bagian murah range, ruang turun lebih sempit.');
      }
    }
    var liqAhead = dir ? (buy ? liq.above : liq.below) : null;
    var liqBehind = dir ? (buy ? liq.below : liq.above) : null;
    if (liq.above) {
      st.push('Likuiditas di atas: ' + liq.above.kind + ' ' + fmt(liq.above.price) +
        ' (jarak ' + fmt(liq.above.price - a.price) + ' = ' +
        ((liq.above.price - a.price) / a.atr).toFixed(1) + '× ATR).');
      drawn.push(liq.above);
    }
    if (liq.below) {
      st.push('Likuiditas di bawah: ' + liq.below.kind + ' ' + fmt(liq.below.price) +
        ' (jarak ' + fmt(a.price - liq.below.price) + ' = ' +
        ((a.price - liq.below.price) / a.atr).toFixed(1) + '× ATR).');
      drawn.push(liq.below);
    }
    if (dir && liqAhead) {
      var aheadDist = Math.abs(liqAhead.price - a.price);
      st.push('Di jalur gerak ' + dir + ', level likuiditas pertama ' +
        fmt(liqAhead.price) + ' — ' +
        (aheadDist <= a.atr
          ? 'dekat (≤1× ATR), rawan jadi magnet sekaligus rintangan awal.'
          : 'jarak ' + (aheadDist / a.atr).toFixed(1) + '× ATR, ruang gerak sebelum level itu.'));
      if (aheadDist <= 0.5 * a.atr) {
        doubts.push('Level likuiditas ' + fmt(liqAhead.price) +
          ' sangat dekat di depan harga — rawan sapuan/rejection sebelum gerak lanjut.');
      }
    }
    if (a.smc && a.smc.sweep) {
      st.push('Liquidity sweep terakhir: ' + a.smc.sweep.type + ' ' +
        fmt(a.smc.sweep.level) + ' (' + a.smc.sweep.bias + ').');
    }
    if (quality) {
      if (quality.displacement) {
        var dp = quality.displacement;
        st.push('Displacement penembus swing terakhir: candle ' + dp.direction +
          ' body ' + fmt(dp.bodyAtr, 2) + '× ATR (' + dp.barsAgo + ' bar lalu)' +
          (dp.bodyAtr >= 1 ? ' — penembusan bertenaga.'
            : dp.bodyAtr >= 0.5 ? ' — penembusan sedang.'
            : ' — penembusan lemah, rawan gagal.'));
        if (dir && ((dp.direction === 'bullish') === buy) && dp.bodyAtr >= 0.5) {
          support.push('displacement penembus swing searah bacaan');
        }
        if (dir && ((dp.direction === 'bullish') !== buy)) {
          oppose.push('displacement terakhir berlawanan arah bacaan');
        }
      }
      if (quality.retracement) {
        st.push('Kedalaman retracement leg terakhir ' +
          fmt(quality.retracement.ratio * 100, 1) + '% — ' +
          quality.retracement.label + '.');
        if (quality.retracement.ratio > 0.886) {
          oppose.push('retracement sangat dalam — leg utama hampir batal');
        }
      }
      if (quality.swingAbove) {
        st.push('Swing high terdekat ' + fmt(quality.swingAbove.price) + ': ' +
          quality.swingAbove.state + '.');
      }
      if (quality.swingBelow) {
        st.push('Swing low terdekat ' + fmt(quality.swingBelow.price) + ': ' +
          quality.swingBelow.state + '.');
      }
      if (quality.inducement) {
        st.push('Inducement terdekat di depan harga: swing minor ' +
          fmt(quality.inducement.price) + ' (jarak ' +
          fmt(quality.inducement.distanceAtr, 2) + '× ATR) — likuiditas kecil ' +
          'yang rawan disapu dulu sebelum gerak utama.');
      }
    }
    sec('struct', 'Struktur & likuiditas', st);

    // --- Konteks sesi ---
    if (session) {
      var ss = ['Sesi berjalan: ' + session.session + ' (candle close acuan ' +
        fmt(session.wibHour, 2) + ' WIB).'];
      if (session.range) {
        ss.push('Range sesi berjalan ' + fmt(session.range.low) + ' – ' +
          fmt(session.range.high) +
          (session.position != null
            ? ', harga di ' + Math.round(session.position * 100) + '% range sesi' : '') +
          ', ekspansi sesi ' + session.expansion + ' dari open sesi ' +
          fmt(session.range.open) + '.');
      }
      if (session.prevRange) {
        ss.push('Range sesi sebelumnya ' + fmt(session.prevRange.low) + ' – ' +
          fmt(session.prevRange.high) + ' — batasnya jadi level acuan sesi ini.');
      }
      if (dir && session.alignedWithPlan != null) {
        ss.push(session.alignedWithPlan
          ? 'Plan ' + dir + ' searah ekspansi sesi berjalan.'
          : 'Plan ' + dir + ' melawan ekspansi sesi berjalan — butuh bukti ' +
            'pembalikan, bukan sekadar harapan.');
        if (session.alignedWithPlan) support.push('ekspansi sesi searah plan');
        else oppose.push('ekspansi sesi melawan plan');
      }
      sec('session', 'Konteks sesi', ss);
    }

    // --- Elliott (hanya bila relevan, sama seperti bukti visual) ---
    var el = a.elliott;
    var elRelevant = !!(el && el.status !== 'none' && a.evidence && a.evidence.layers.elliott);
    if (elRelevant) {
      var elItems = [el.label + ' (hitungan tentatif, swing terakhir bisa berubah/repaint).',
        'Invalidasi hitungan: close ' + (el.direction === 'Bullish' ? 'di bawah ' : 'di atas ') +
          fmt(el.invalidation) + ' membatalkan hitungan ini.',
        elliottAlternative(el)];
      if (el.phase === 'complete') {
        doubts.push('Impuls Elliott selesai — fase sesudahnya biasanya koreksi, hati-hati mengejar harga searah impuls lama.');
      } else if (dir && el.direction !== want) {
        doubts.push('Hitungan Elliott ' + el.direction + ' berlawanan arah bacaan.');
      }
      sec('elliott', 'Elliott Wave', elItems);
    }

    // --- Skenario & invalidasi analisa ---
    var scen = [];
    if (a.plan && a.plan.sentence) scen.push(a.plan.sentence);
    if (dir) {
      scen.push('Skenario utama: arah ' + dir + ' berlanjut selama struktur ' +
        a.structure.label + ' bertahan' +
        (liqAhead ? ' dan harga mampu melewati likuiditas ' + fmt(liqAhead.price) : '') + '.');
      var swingAgainst = null;
      (a.swings || []).forEach(function (s) {
        if (s.type === (buy ? 'L' : 'H') && (buy ? s.price < a.price : s.price > a.price)) {
          swingAgainst = s;
        }
      });
      if (swingAgainst) {
        scen.push('Skenario batal: close ' + (buy ? 'di bawah' : 'di atas') +
          ' swing ' + (buy ? 'low ' : 'high ') + fmt(swingAgainst.price) +
          ' mematahkan struktur ' + (buy ? 'naik' : 'turun') +
          ' — bacaan ' + dir + ' gugur, tunggu struktur baru.');
      }
      if (brk) {
        scen.push('Level penentu: break ' + (buy ? 'bearish' : 'bullish') +
          ' baru (CHoCH) menggeser bias struktur; selama belum ada, bias lama masih berlaku.');
      }
      if (liqBehind) {
        scen.push('Bila harga berbalik, likuiditas ' + liqBehind.kind + ' ' +
          fmt(liqBehind.price) + ' di belakang adalah magnet pertama arah lawan.');
      }
    } else {
      scen.push('Skenario utama belum ada: tunggu break struktur yang jelas dulu, ' +
        'baru arah bacaan bisa ditentukan.');
      if (liq.above && liq.below) {
        scen.push('Harga terjepit likuiditas ' + fmt(liq.below.price) + ' – ' +
          fmt(liq.above.price) + '; sisi yang ditembus close lebih dulu memberi arah awal.');
      }
    }
    sec('plan', 'Skenario & invalidasi analisa', scen);

    // --- Keraguan tambahan dari bacaan teknikal ---
    if (a.divergence && dir &&
        ((buy && a.divergence.type === 'bearish') || (!buy && a.divergence.type === 'bullish'))) {
      doubts.push('Divergensi RSI berlawanan arah: ' + a.divergence.label + '.');
    }
    if (a.rsi != null && dir && ((buy && a.rsi >= 70) || (!buy && a.rsi <= 30))) {
      doubts.push('RSI14 ' + fmt(a.rsi, 1) + ' sudah jenuh searah ' + dir + ' — rawan koreksi dulu.');
    }
    if (!doubts.length) doubts.push('Tidak ada penentang menonjol dari konteks TF besar, struktur, maupun likuiditas saat ini.');
    sec('doubt', 'Keraguan', doubts);

    // --- Sintesis akhir: deskriptif, bukan probabilitas menang ---
    var syn = [];
    if (dir) {
      syn.push('Kesimpulan bacaan: arah ' + dir + ' di ' + a.tf +
        (regime ? ' dalam rezim ' + regime.regime : '') +
        ', struktur ' + a.structure.bias + ' (' + a.structure.label + ')' +
        (session ? ', sesi ' + session.session +
          (session.expansion ? ' ekspansi ' + session.expansion : ' baru mulai') : '') +
        '. Ini bacaan deskriptif dari candle close, bukan probabilitas menang.');
    } else {
      syn.push('Kesimpulan bacaan: belum ada arah yang layak diikuti di ' + a.tf +
        (regime ? ' (rezim ' + regime.regime + ')' : '') +
        ' — menunggu break struktur/ekspansi yang jelas lebih masuk akal ' +
        'daripada memaksakan arah. Ini bacaan deskriptif, bukan probabilitas menang.');
    }
    syn.push('Faktor pendukung terkuat: ' +
      (support.length ? support[0] : 'belum ada pendukung menonjol') + '.');
    syn.push('Faktor penentang terkuat: ' +
      (oppose.length ? oppose[0] : 'tidak ada penentang menonjol saat ini') + '.');
    if (dir && a.plan && a.plan.main && a.plan.alt) {
      syn.push('Yang perlu dilihat candle berikutnya: konfirmasi bila close ' +
        (buy ? 'di atas' : 'di bawah') + ' ' + fmt(a.plan.main.target) +
        ' (target rencana utama tercapai/tembus); bacaan batal bila close ' +
        (buy ? 'di bawah' : 'di atas') + ' ' +
        fmt(isNum(a.plan.alt.markerInvalidation)
          ? a.plan.alt.markerInvalidation : a.plan.alt.invalidation) +
        ' (invalidasi penanda' +
        (a.plan.alt.imbalanced &&
            a.plan.alt.markerInvalidation !== a.plan.alt.invalidation
          ? ', geometri timpang — invalidasi struktural asli ' +
            fmt(a.plan.alt.invalidation)
          : '') +
        '). Di antara dua level itu, plan lama tetap berlaku.');
    } else if (liq.above && liq.below) {
      syn.push('Yang perlu dilihat candle berikutnya: close menembus ' +
        fmt(liq.above.price) + ' membuka bacaan naik, close menembus ' +
        fmt(liq.below.price) + ' membuka bacaan turun.');
    }
    // v36: section "Sintesis akhir" dihapus atas perintah user 21 Des 2026.

    return { tf: a.tf, sections: sections, context: ctx, premiumDiscount: pd,
      liquidity: liq, drawnLevels: drawn, lastBreak: brk, plan: a.plan || null,
      alignment: ctx.alignment, regime: regime, momentum: momentum,
      structureQuality: quality, session: session,
      synthesis: { support: support, oppose: oppose, items: syn } };
  }

  /* ===== v25: laporan analisa profesional (tampilan Claude v14) =====
     Porting augmentDeepReport + ledger/grade + tabel top-down + peta
     level + konteks pasar dari zip Claude, disesuaikan struktur v24.
     MURNI DESKRIPTIF: hanya menyusun ulang/menambah section laporan
     (deep.sections + deep.report). Tidak mengubah plan pakem, plan
     terfilter, sinyal zona/entri, paper, maupun statistik — tes
     membuktikan invarian itu. Grade = kualitas/keselarasan setup,
     bukan probabilitas menang, bukan edge. Tanpa fetch/route baru:
     tabel TF hanya memakai candle TF besar yang sudah diambil
     (hemat request/D1 v21/v22), berita hanya bila kalender sudah
     disediakan pemanggil. */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function wibClock(ms) {
    var w = new Date(ms + 7 * 3600000);
    return pad2(w.getUTCHours()) + ':' + pad2(w.getUTCMinutes()) + ' WIB';
  }

  /* Sesi pasar dari waktu UTC (jam musim dingin; bergeser ±1 jam saat DST). */
  function marketSession(ms) {
    var d = new Date(ms), h = d.getUTCHours() + d.getUTCMinutes() / 60, dow = d.getUTCDay();
    var out = { wib: wibClock(ms), name: '', note: '', level: 'normal' };
    var closed = dow === 6 || (dow === 0 && h < 22) || (dow === 5 && h >= 22);
    if (closed) {
      out.name = 'Pasar tutup (akhir pekan)'; out.level = 'tutup';
      out.note = 'bacaan memakai candle terakhir sebelum tutup; rawan gap saat dibuka.';
    } else if (dow === 5 && h >= 19) {
      out.name = 'Menjelang tutup pekan'; out.level = 'sepi';
      out.note = 'likuiditas menipis dan ada risiko gap — entri baru jarang layak.';
    } else if (h < 7) {
      out.name = 'Sesi Asia'; out.level = 'normal';
      out.note = 'likuiditas emas cenderung tipis dan range sempit; tepi range rawan sapuan palsu.';
    } else if (h < 12) {
      out.name = 'Sesi London'; out.level = 'ramai';
      out.note = 'arah harian sering terbentuk; sapuan likuiditas range Asia umum terjadi.';
    } else if (h < 16) {
      out.name = 'Overlap London–New York'; out.level = 'ramai';
      out.note = 'likuiditas dan volatilitas tertinggi; rilis berita AS biasanya jatuh di sini.';
    } else if (h < 21) {
      out.name = 'Sesi New York'; out.level = 'normal';
      out.note = 'sesudah overlap momentum sering melemah menjelang tutup.';
    } else {
      out.name = 'Rollover / sepi'; out.level = 'sepi';
      out.note = 'spread melebar dan likuiditas tipis — hindari entri baru.';
    }
    return out;
  }

  /* Format kalender yang sama dengan index.html (biquote.io). */
  function parseCalendarEvents(json) {
    var arr = Array.isArray(json) ? json : ((json && (json.data || json.events || json.items)) || []);
    var out = [];
    arr.forEach(function (e) {
      if (!e) return;
      var t = new Date(e.time || e.date || e.datetime).getTime();
      if (!isFinite(t)) return;
      out.push({ t: t, name: String(e.name || e.title || 'Economic event'),
        currency: String(e.currency || e.countryCode || ''),
        importance: String(e.importance || '').toLowerCase() });
    });
    return out;
  }

  function humanMinutes(m) {
    m = Math.abs(Math.round(m));
    return m < 90 ? m + ' menit' : (m / 60).toFixed(1).replace('.', ',') + ' jam';
  }

  /* Berita high-impact terdekat vs waktu referensi (live). */
  function newsContext(events, refMs) {
    if (!events || !isNum(refMs)) {
      return { available: false, risk: null, nearest: null,
        items: ['Kalender berita belum tersedia atau data bukan live — berita tidak ikut dinilai.'] };
    }
    var win = events.filter(function (e) {
      return !/low|medium|rendah|sedang/.test(e.importance) &&
        e.t >= refMs - 30 * 60000 && e.t <= refMs + 24 * 3600000;
    }).sort(function (x, y) { return x.t - y.t; });
    if (!win.length) {
      return { available: true, risk: null, nearest: null,
        items: ['Tidak ada berita high-impact dalam 24 jam ke depan di kalender.'] };
    }
    function relevant(e) {
      return e.currency === 'USD' || /fed|fomc|powell|nfp|payroll|cpi|pce|gdp|jobless|interest rate/i.test(e.name);
    }
    var rel = win.filter(relevant);
    var nearest = (rel.length ? rel : win)[0];
    var mins = (nearest.t - refMs) / 60000;
    var risk = Math.abs(mins) <= 30 ? 'tinggi' : mins <= 120 ? 'waspada' : 'info';
    var items = win.slice(0, 3).map(function (e) {
      var m = (e.t - refMs) / 60000;
      return (e.currency ? e.currency + ' • ' : '') + e.name + ' — ' +
        (m >= 0 ? 'dalam ' + humanMinutes(m) : 'rilis ' + humanMinutes(m) + ' lalu') +
        ' (' + wibClock(e.t) + ')' + (relevant(e) ? ' [relevan emas]' : '');
    });
    if (risk === 'tinggi') {
      items.push(mins >= 0
        ? 'TUNGGU: rilis < 30 menit — spread dan volatilitas bisa melonjak, jangan buka plan baru sebelum rilis lewat.'
        : 'Baru rilis (< 30 menit): volatilitas biasanya masih tinggi, tunggu candle stabil.');
    } else if (risk === 'waspada') {
      items.push('Waspada: rilis < 2 jam — plan baru berisiko tersapu volatilitas rilis.');
    }
    return { available: true, risk: risk, nearest: nearest, items: items };
  }

  /* Peta level: semua level (likuiditas, S/R, range swing, EMA, FVG/OB,
     invalidasi Elliott) digabung bila berdekatan (<=0,3xATR) sehingga
     jumlah tag = konfluensi. 3 terdekat di atas dan di bawah harga. */
  function buildLevelMap(a, liq, pd) {
    var atrV = a.atr, price = a.price, c = [];
    function add(p, tag) { if (isNum(p)) c.push({ price: p, tag: tag }); }
    [liq.above, liq.below, liq.equalHigh, liq.equalLow].forEach(function (l) {
      if (l) add(l.price, l.kind + (l.count > 1 ? ' (' + l.count + '×)' : ''));
    });
    var srAll = (a.sr && a.sr.all) || [];
    srAll.forEach(function (lv) {
      if (lv.touches >= 2) add(lv.price, (lv.price > price ? 'resistance ' : 'support ') + lv.touches + '× sentuh');
    });
    if (pd) {
      add(pd.top, 'high range swing'); add(pd.bottom, 'low range swing');
      add((pd.top + pd.bottom) / 2, 'equilibrium range 50%');
    }
    add(a.ema20Val, 'EMA20'); add(a.ema50Val, 'EMA50');
    var smc = a.smc || {};
    if (smc.fvg && smc.fvg.bullish) add((smc.fvg.bullish.bottom + smc.fvg.bullish.top) / 2, 'FVG bullish');
    if (smc.fvg && smc.fvg.bearish) add((smc.fvg.bearish.bottom + smc.fvg.bearish.top) / 2, 'FVG bearish');
    if (smc.orderBlock) add((smc.orderBlock.bottom + smc.orderBlock.top) / 2, 'Order Block ' + smc.orderBlock.type);
    var el = a.elliott;
    if (el && el.status !== 'none' && isNum(el.invalidation) && !elliottBreached(el, price)) {
      add(el.invalidation, 'invalidasi Elliott');
    }
    c.sort(function (x, y) { return x.price - y.price; });
    var merged = [], tol = 0.3 * atrV;
    c.forEach(function (x) {
      var last = merged[merged.length - 1];
      if (last && Math.abs(x.price - last.anchor) <= tol) {
        if (last.tags.indexOf(x.tag) < 0) last.tags.push(x.tag);
        last.sum += x.price; last.n++;
        last.price = last.sum / last.n;
      } else merged.push({ anchor: x.price, price: x.price, sum: x.price, n: 1, tags: [x.tag] });
    });
    function view(l) {
      var d = l.price - price;
      return { price: l.price, dist: d, distAtr: Math.abs(d) / atrV, tags: l.tags,
        strength: l.tags.length >= 3 ? 'kuat' : l.tags.length === 2 ? 'sedang' : 'tunggal' };
    }
    var above = merged.filter(function (l) { return l.price > price + 0.05 * atrV; })
      .sort(function (x, y) { return x.price - y.price; }).slice(0, 3).map(view);
    var below = merged.filter(function (l) { return l.price < price - 0.05 * atrV; })
      .sort(function (x, y) { return y.price - x.price; }).slice(0, 3).map(view);
    return { above: above, below: below };
  }

  /* Invalidasi realistis: swing berlawanan terdekat yang jaraknya >=0,75xATR
     (swing yang lebih dekat = noise). Tanpa swing layak: 1xATR. */
  function realisticInvalidation(a, dir) {
    var buy = dir === 'BUY', atrV = a.atr, price = a.price;
    var against = (a.swings || []).filter(function (s) {
      return s.type === (buy ? 'L' : 'H') && (buy ? s.price < price : s.price > price);
    }).sort(function (x, y) { return Math.abs(price - x.price) - Math.abs(price - y.price); });
    var nearest = against[0] || null;
    var nearDist = nearest ? Math.abs(price - nearest.price) : null;
    var used = null, kind = 'swing', k;
    for (k = 0; k < against.length; k++) {
      if (Math.abs(price - against[k].price) >= 0.75 * atrV) { used = against[k].price; break; }
    }
    if (used == null) { used = price + (buy ? -1 : 1) * atrV; kind = 'atr'; }
    return { nearest: nearest, nearDist: nearDist,
      nearTight: !!(nearest && nearDist < 0.5 * atrV),
      used: used, kind: kind, usedDist: Math.abs(price - used) };
  }

  function readingOfAnalysis(a) {
    var sb = a.structure && a.structure.bias;
    var bias = sb && sb !== 'Netral' ? sb
      : a.trend === 'naik' ? 'Bullish' : a.trend === 'turun' ? 'Bearish' : 'Netral';
    return { bias: bias, trend: a.trend };
  }

  /* Tabel top-down: TF terbesar -> TF aktif. */
  function buildTopDown(a, higherCandles, dir, now) {
    var want = dir === 'BUY' ? 'Bullish' : dir === 'SELL' ? 'Bearish' : null;
    function rel(bias) { return !want || bias === 'Netral' ? 'netral' : bias === want ? 'selaras' : 'berlawanan'; }
    var order = (DEEP_TFS[a.tf] || []).slice().reverse(); // v25: hanya TF yang sudah diambil (hemat request/D1), tanpa fetch TF tambahan
    var parents = DEEP_TFS[a.tf] || [];
    var rows = [], missing = [], extra = { n: 0, aligned: 0, opposed: 0 };
    order.forEach(function (tf) {
      var r = higherTfReading(tf, closedCandles(higherCandles && higherCandles[tf], tf, now));
      if (!r) { missing.push(tf); rows.push([tf, 'tidak tersedia', '—', '—']); return; }
      var al = rel(r.bias);
      rows.push([tf, r.bias + ' (' + r.structure.label + ')', r.trend, want ? al : '—']);
      if (parents.indexOf(tf) < 0) {
        extra.n++; if (al === 'selaras') extra.aligned++; if (al === 'berlawanan') extra.opposed++;
      }
    });
    var own = readingOfAnalysis(a);
    rows.push([a.tf + ' (aktif)', own.bias + ' (' + (a.structure && a.structure.label || '-') + ')',
      own.trend, want ? rel(own.bias) : '—']);
    return { rows: rows, missing: missing, extra: extra };
  }

  /* Ledger faktor -> grade. Bobot heuristik buatan (BELUM di-backtest):
     grade = seberapa selaras faktor-faktor bacaan, bukan peluang menang. */
  function buildLedger(f) {
    var a = f.a, buy = f.buy, want = f.want, L = [];
    function add(key, w, label, fix, brk) { if (w) L.push({ key: key, w: w, label: label, fix: fix || '', brk: brk || '' }); }
    var sb = a.structure && a.structure.bias;
    if (sb === want) add('struktur', 2, 'Struktur swing searah (' + a.structure.label + ')', '',
      'struktur patah (CHoCH berlawanan / close ' + (buy ? 'di bawah' : 'di atas') + ' swing penentu)');
    else if (sb && sb !== 'Netral') add('struktur', -2, 'Struktur swing BERLAWANAN arah bacaan (' + a.structure.label + ')',
      'muncul BOS searah ' + f.dir + ' yang mengubah struktur');
    if ((buy && a.trend === 'naik') || (!buy && a.trend === 'turun')) add('ema', 1, 'Tren EMA searah', '',
      'EMA20 menyeberang EMA50 berlawanan dan bertahan');
    else if (a.trend !== 'sideways') add('ema', -1, 'Tren EMA berlawanan arah bacaan', 'EMA20 kembali searah EMA50');
    var al = f.ctx && f.ctx.alignment;
    if (al === 'selaras') add('tf', 2, 'Timeframe besar selaras', '', 'TF besar berbalik berlawanan');
    else if (al === 'campuran') add('tf', -1, 'Timeframe besar campur aduk', 'TF besar kompak searah ' + f.dir);
    else if (al === 'berlawanan') add('tf', -2, 'Timeframe besar BERLAWANAN (melawan arus besar)', 'TF di atas berbalik searah ' + f.dir);
    var ex = f.topdown && f.topdown.extra;
    if (ex && ex.n >= 1 && ex.opposed === ex.n) add('tfx', -1, 'TF yang lebih besar lagi juga berlawanan', 'TF puncak berbalik searah');
    else if (ex && ex.n >= 1 && ex.aligned === ex.n) add('tfx', 1, 'TF yang lebih besar lagi juga selaras', '', 'TF puncak berbalik berlawanan');
    var brk = f.brk;
    if (brk) {
      if ((brk.type === 'bull') === buy) add('brk', 1, 'Break struktur terakhir searah (' + brk.kind + ')', '', 'break berlawanan (CHoCH) baru');
      else add('brk', -1, 'Break struktur terakhir berlawanan (' + brk.kind + ')', 'break searah baru (BOS ' + f.dir + ')');
    }
    var pd = f.pd;
    if (pd) {
      if ((buy && pd.label === 'discount') || (!buy && pd.label === 'premium')) add('pd', 1, 'Harga di area ' + pd.label + ' (sisi murah untuk ' + f.dir + ')', '', 'harga naik/turun ke sisi mahal range');
      else if ((buy && pd.label === 'premium') || (!buy && pd.label === 'discount')) {
        add('pd', -1, 'Harga di area ' + pd.label + ' ' + Math.round(pd.pos * 100) + '% range — ' + (buy ? 'membeli di sisi mahal' : 'menjual di sisi murah'),
          f.pullbackLevel ? 'harga koreksi ke ' + fmt(f.pullbackLevel.price) + ' (' + f.pullbackLevel.tags.join(' + ') + ') lalu bertahan'
            : 'harga koreksi ke equilibrium range ' + fmt((pd.top + pd.bottom) / 2) + ' atau ' + (buy ? 'discount' : 'premium'));
      }
    }
    var mc = a.macd;
    if (mc && mc.bias === want) add('macd', 1, 'MACD searah', '', 'MACD berbalik berlawanan');
    else if (mc && mc.bias && mc.bias !== 'Netral') add('macd', -1, 'MACD berlawanan arah bacaan', 'MACD berbalik searah');
    var el = a.elliott;
    if (el && el.status !== 'none' && !elliottBreached(el, a.price)) {
      if (el.phase === 'complete') add('elliott', -1, 'Impuls Elliott selesai — fase sesudahnya biasanya koreksi', 'impuls melanjutkan (invalidasi hitungan tersentuh)');
      else if (el.phase === 'wave3' && el.direction === want) add('elliott', 1, 'Elliott: wave 3 searah berjalan', '', 'close ' + elliottInvalidSide(el) + ' ' + fmt(el.invalidation));
      else if (el.phase !== 'abc' && el.direction !== want) add('elliott', -1, 'Hitungan Elliott ' + el.direction + ' berlawanan arah bacaan', 'hitungan baru searah');
    }
    var dv = a.divergence;
    if (dv && ((buy && dv.type === 'bearish') || (!buy && dv.type === 'bullish'))) {
      add('div', -1, 'Divergensi RSI berlawanan arah (' + dv.label + ')', 'divergensi gugur: harga dan RSI sama-sama membuat ' + (buy ? 'higher high' : 'lower low'));
    }
    if (a.rsi != null && ((buy && a.rsi >= 70) || (!buy && a.rsi <= 30))) {
      add('rsi', -1, 'RSI14 ' + fmt(a.rsi, 1) + ' jenuh searah ' + f.dir, 'RSI mendingin ke 35–60 tanpa merusak struktur');
    }
    var ahead = f.liqAhead, behind = f.liqBehind, atrV = a.atr;
    if (ahead) {
      var dA = Math.abs(ahead.price - a.price) / atrV;
      if (dA >= 1.5) add('ruang', 1, 'Ruang ke likuiditas depan ' + fmt(ahead.price) + ' = ' + dA.toFixed(1) + '× ATR', '', 'harga tertahan di bawah/di atas ' + fmt(ahead.price));
      else if (dA < 0.75) add('ruang', -1, 'Likuiditas depan ' + fmt(ahead.price) + ' hanya ' + dA.toFixed(1) + '× ATR — ruang sempit, rawan rejection',
        'level ' + fmt(ahead.price) + ' tersapu dan close bertahan');
    }
    var sameAsNear = !!(f.inval && f.inval.nearTight && behind &&
      Math.abs(behind.price - f.inval.nearest.price) < 0.15 * atrV);
    if (behind && Math.abs(a.price - behind.price) / atrV <= 0.3 && !sameAsNear) {
      add('magnet', -1, 'Likuiditas lawan (' + behind.kind + ' ' + fmt(behind.price) + ') hanya ' +
        (Math.abs(a.price - behind.price) / atrV).toFixed(1) + '× ATR di belakang — magnet sapuan',
        'level ' + fmt(behind.price) + ' tersapu lebih dulu lalu harga kembali');
    }
    if (f.inval && f.inval.nearTight) {
      add('inval', -1, 'Swing/likuiditas terdekat di belakang ' + fmt(f.inval.nearest.price) + ' cuma ' + (f.inval.nearDist / atrV).toFixed(1) +
        '× ATR — di dalam noise: bukan level batal, sekaligus magnet sapuan',
        'terbentuk swing penopang baru yang lebih jauh dari noise (>= 0,75× ATR) atau level itu tersapu lalu harga kembali');
    }
    if (f.rr != null) {
      if (f.rr >= 1.5) add('rr', 1, 'R:R skenario ≈ ' + f.rr.toFixed(1) + ' (invalidasi realistis)', '', 'harga mendekati target sebelum konfirmasi');
      else if (f.rr < 0.8) add('rr', -2, 'R:R skenario ≈ ' + f.rr.toFixed(1) + ' (< 0,8) — reward jauh lebih kecil dari risiko struktural', 'harga mendekati area dukung sehingga risiko mengecil');
      else if (f.rr < 1) add('rr', -1, 'R:R skenario ≈ ' + f.rr.toFixed(1) + ' (< 1) — tidak menarik secara struktur', 'harga mendekati area dukung sehingga risiko mengecil');
    }
    var sw = a.smc && a.smc.sweep, lastI = a.candles.length - 1;
    if (sw && lastI - sw.i <= 12) {
      if (sw.bias === want) add('sweep', 1, 'Liquidity sweep searah (' + sw.type + ' ' + fmt(sw.level) + ')', '', 'sweep berlawanan baru');
      else add('sweep', -1, 'Liquidity sweep berlawanan arah (' + sw.type + ' ' + fmt(sw.level) + ')', 'sweep searah baru');
    }
    var conf = (a.candlePatterns || []).filter(function (cp) {
      return cp.bias === want && lastI - cp.i <= 2 && /Engulfing|Pin Bar/.test(cp.name);
    })[0];
    if (conf) add('candle', 1, 'Candle konfirmasi searah (' + conf.name + ')', '', 'candle berlawanan menelan candle konfirmasi');
    if (a.volatility && a.volatility.regime === 'tinggi') add('vol', -1, 'Volatilitas tinggi (ATR di atas normal)', 'volatilitas kembali normal');
    var ss = f.session;
    if (ss && (ss.level === 'sepi' || ss.level === 'tutup')) add('sesi', -1, 'Sesi: ' + ss.name + ' — ' + ss.note, 'masuk sesi London/overlap');
    var nw = f.news;
    if (nw && nw.risk === 'tinggi') add('news', -2, 'Berita high-impact dalam jendela ±30 menit', 'rilis lewat dan volatilitas mereda');
    else if (nw && nw.risk === 'waspada') add('news', -1, 'Berita high-impact < 2 jam lagi', 'rilis lewat dan volatilitas mereda');
    return L;
  }

  var LEDGER_NAMES = { struktur: 'struktur swing', ema: 'tren EMA', tf: 'TF besar', tfx: 'TF puncak', brk: 'break struktur',
    pd: 'premium/discount', macd: 'MACD', elliott: 'Elliott', div: 'divergensi RSI', rsi: 'RSI jenuh', ruang: 'ruang ke likuiditas',
    magnet: 'magnet likuiditas', inval: 'invalidasi di dalam noise', rr: 'R:R', sweep: 'sweep', candle: 'candle konfirmasi',
    vol: 'volatilitas', sesi: 'sesi', news: 'berita' };
  function gradeFromLedger(L) {
    var pos = 0, neg = 0, hard = [];
    L.forEach(function (x) {
      if (x.w > 0) pos += x.w; else neg += -x.w;
      // Penentang keras (membatasi grade maksimum C): melawan struktur,
      // melawan TF besar, atau berita high-impact di jendela ±30 menit.
      if (x.w <= -2 && (x.key === 'struktur' || x.key === 'tf' || x.key === 'news')) hard.push(x.key);
    });
    var net = pos - neg;
    var grade = net >= 5 && neg <= 3 && !hard.length ? 'A' : net >= 2 && !hard.length ? 'B' : 'C';
    var capped = hard.length && net >= 2;
    return { grade: grade, net: net, pos: pos, neg: neg, hard: hard, capped: !!capped };
  }

  function augmentDeepReport(a, opts) {
    var d = a.deep;
    if (!d) return;
    opts = opts || {};
    var sig = a.zonaSignal || {}, dir = sig.waitedDirection;
    var buy = dir === 'BUY', want = buy ? 'Bullish' : 'Bearish';
    var liq = d.liquidity, pd = d.premiumDiscount, atrV = a.atr, price = a.price;
    var lastT = a.candles[a.candles.length - 1].t;
    var tfMs = (TF_DURATION_MINUTES[a.tf] || 60) * 60000;
    var now = isNum(opts.now) ? opts.now
      : isNum(opts.nowMs) ? opts.nowMs : Date.now();
    var lastCloseT = isNum(a.lastClosedCloseT) ? a.lastClosedCloseT : lastT + tfMs;
    var live = Math.abs(now - lastCloseT) <= 2 * tfMs + 30 * 60000;
    // Sesi dibaca pada waktu candle close acuan (snapshot pakem tidak
    // berubah mengikuti jam klik/refresh berikutnya).
    var refMs = lastCloseT;
    var session = marketSession(refMs);
    // Berita hanya bila pemanggil sudah punya kalendernya; v25 TIDAK
    // menambah fetch kalender/route baru (hemat request). Tanpa
    // kalender, berita tidak dinilai dan tidak diklaim.
    var news = (live && Array.isArray(opts.calendarEvents))
      ? newsContext(opts.calendarEvents, now)
      : { available: false, risk: null, nearest: null, items: [] };
    var topdown = buildTopDown(a, opts.higherCandles, dir, now);
    var levels = buildLevelMap(a, liq, pd);
    var sections = d.sections;
    function find(kind) { for (var k = 0; k < sections.length; k++) if (sections[k].kind === kind) return k; return -1; }
    function put(kind, title, items, extra) {
      var sec = { kind: kind, title: title, items: items.filter(Boolean) };
      if (extra) Object.keys(extra).forEach(function (k2) { sec[k2] = extra[k2]; });
      return sec;
    }
    var audit = [];
    if (a.elliott && a.elliott.status !== 'none' && elliottBreached(a.elliott, price)) {
      audit.push('Hitungan Elliott gugur: close sudah ' + elliottInvalidSide(a.elliott) + ' invalidasinya ' +
        fmt(a.elliott.invalidation) + ' — tidak dipakai dan tidak digambar.');
    }

    // ---------- tanpa arah: tidak digrade, tetap beri konteks ----------
    var report = { dir: dir || null, grade: null, session: session, news: news, topdown: topdown,
      levels: levels, audit: audit, ledger: [], inval: null, rr: null };
    var newSecs = {};
    {
      newSecs.topdown = put('topdown', 'Top-down per timeframe',
        topdown.missing.length ? ['Data ' + topdown.missing.join(', ') + ' tidak tersedia — baris itu tidak ikut dibaca.'] : [],
        { table: { header: ['TF', 'Struktur', 'Tren EMA', dir ? 'Terhadap ' + dir : 'Arah'], rows: topdown.rows } });
      // v36: section "Peta level" dihapus atas perintah user 21 Des 2026;
      // data levels tetap dipakai internal skenario/pullback.
      var mk = ['Sesi saat candle close acuan: ' + session.name + ' (' + session.wib + ') — ' + session.note];
      if (a.volatility) mk.push('Volatilitas: rezim ' + a.volatility.regime + ' (ATR14 ' + fmt(atrV) + ').');
      news.items.forEach(function (t) {
        mk.push(/^(TUNGGU|Waspada|Baru rilis)/.test(t) ? t : 'Berita: ' + t);
      });
      newSecs.market = put('market', 'Konteks pasar', mk);
    }
    if (!dir) {
      var auditSec0 = audit.length ? put('audit', 'Catatan konsistensi', audit) : null;
      var ix = find('ctx');
      var rest = [newSecs.topdown, newSecs.market, auditSec0].filter(Boolean);
      // ganti ctx lama dengan tabel top-down; section v24 lain
      // (momentum/struktur/sesi) tetap dipertahankan. Section yang
      // dihapus v36 (rezim/sintesis) disaring defensif bila snapshot
      // lama masih membawanya.
      sections = sections.filter(function (x) {
        return x.kind !== 'regime' && x.kind !== 'synthesis' &&
          x.kind !== 'levels' && x.kind !== 'changes';
      });
      d.sections = sections;
      if (ix >= 0) sections.splice.apply(sections, [ix, 1].concat(rest));
      else sections.push.apply(sections, rest);
      d.report = report;
      return;
    }

    // ---------- ada arah: ledger, invalidasi, R:R, grade ----------
    var inval = realisticInvalidation(a, dir);
    var liqAhead = buy ? liq.above : liq.below, liqBehind = buy ? liq.below : liq.above;
    var pullbackLevel = (buy ? levels.below : levels.above).filter(function (l) { return l.distAtr <= 3; })
      .sort(function (x, y) { return y.tags.length - x.tags.length || x.distAtr - y.distAtr; })[0] || null;
    var targetPrice = liqAhead ? liqAhead.price : price + (buy ? 1 : -1) * 1.5 * atrV;
    var reward = Math.abs(targetPrice - price);
    var rr = inval.usedDist > 0 ? reward / inval.usedDist : null;
    var ledger = buildLedger({ a: a, buy: buy, want: want, dir: dir, ctx: d.context, pd: pd, brk: d.lastBreak,
      liqAhead: liqAhead, liqBehind: liqBehind, inval: inval, rr: rr, session: session, news: news, topdown: topdown,
      pullbackLevel: pullbackLevel });
    var g = gradeFromLedger(ledger);
    report.grade = g.grade; report.gradeInfo = g; report.ledger = ledger; report.inval = inval; report.rr = rr;
    report.target = { price: targetPrice, kind: liqAhead ? liqAhead.kind : 'proyeksi 1,5× ATR' };

    var supports = ledger.filter(function (x) { return x.w > 0; }).sort(function (x, y) { return y.w - x.w; });
    var opposes = ledger.filter(function (x) { return x.w < 0; }).sort(function (x, y) { return x.w - y.w; });
    function tag(w) { return '[' + (w > 0 ? '+' : '−') + Math.abs(w) + ']'; }

    // -- Ringkasan + grade (ringkas: 4 baris pendek)
    function shortOf(x) {
      var pos = x.w > 0;
      var M = {
        struktur: ['struktur searah', 'struktur berlawanan'],
        ema: ['EMA searah', 'EMA berlawanan'],
        tf: ['TF besar selaras', 'TF besar berlawanan / campur'],
        tfx: ['TF puncak selaras', 'TF puncak berlawanan'],
        brk: ['break struktur searah', 'break struktur berlawanan'],
        pd: ['harga di sisi murah', pd ? (pd.label + ' ' + Math.round(pd.pos * 100) + '% (sisi mahal)') : 'sisi mahal range'],
        macd: ['MACD searah', 'MACD berlawanan'],
        elliott: ['Elliott searah', 'Elliott: impuls selesai / berlawanan'],
        div: ['', 'divergensi RSI berlawanan'],
        rsi: ['', 'RSI jenuh'],
        ruang: ['ruang ke target lega', 'ruang ke target sempit'],
        magnet: ['', 'likuiditas lawan dekat'],
        inval: ['', 'invalidasi mepet (noise)'],
        rr: ['R:R bagus', 'R:R ' + (rr != null ? rr.toFixed(1) : 'kecil')],
        sweep: ['sweep searah', 'sweep berlawanan'],
        candle: ['candle konfirmasi', ''],
        vol: ['', 'volatilitas tinggi'],
        sesi: ['', 'sesi sepi'],
        news: ['', 'berita dekat']
      };
      return (M[x.key] && M[x.key][pos ? 0 : 1]) || x.label;
    }
    var gradeLine = { A: 'faktor sangat selaras.', B: 'cukup selaras, pantau penentangnya.',
      C: 'faktor belum cukup selaras — tunggu konfirmasi/pullback, jangan dikejar.' }[g.grade];
    var concl = [dir + ' • Grade ' + g.grade + ': ' + gradeLine];
    if (g.capped) concl.push('Dibatasi maks C karena ada penentang keras (struktur / TF besar / berita).');
    if (supports.length) concl.push('Mendukung: ' + supports.slice(0, 3).map(shortOf).join(', ') +
      (supports.length > 3 ? ' (+' + (supports.length - 3) + ' lagi)' : '') + '.');
    if (opposes.length) concl.push('Menentang: ' + opposes.slice(0, 3).map(shortOf).join(', ') +
      (opposes.length > 3 ? ' (+' + (opposes.length - 3) + ' lagi)' : '') + '.');
    concl.push('Batal bila close ' + (buy ? 'di bawah ' : 'di atas ') + fmt(inval.used) + ' (invalidasi realistis bacaan).');
    if (a.plan && a.plan.main) {
      concl.push('Plan pakem tetap yang terkunci sejak terbentuk: target ' +
        fmt(a.plan.main.target) + (a.plan.alt
          ? ', batal bila close ' + (buy ? 'di bawah ' : 'di atas ') +
            fmt(isNum(a.plan.alt.markerInvalidation) ? a.plan.alt.markerInvalidation : a.plan.alt.invalidation)
          : '') + ' — tidak ganti sebelum target tercapai atau invalid; laporan ini tidak menggantinya.');
    }
    concl.push('Grade = kualitas/keselarasan setup, BUKAN probabilitas menang dan bukan edge (belum di-backtest).');
    var summary = put('summary', 'Ringkasan', concl, { badge: { text: 'GRADE ' + g.grade + ' • kualitas setup', tone: g.grade.toLowerCase() } });

    // -- Skenario if/then
    var sc = [];
    var stretched = pd && ((buy && pd.label === 'premium') || (!buy && pd.label === 'discount'));
    var invTxt = fmt(inval.used) + ' (' + (inval.kind === 'swing' ? 'swing struktural' : '1× ATR, tidak ada swing cukup jauh') +
      ', ' + (inval.usedDist / atrV).toFixed(1) + '× ATR dari harga)';
    // Baris pertama = kalimat plan pakem v24 (status tercapai/batal
    // diperbarui refreshPlanStatuses); bukan entry baru dari laporan.
    sc.push(a.plan && a.plan.sentence ? a.plan.sentence
      : 'Plan pakem: arah ' + dir + ' menuju ' + fmt(targetPrice) + ' (' + report.target.kind + ').');
    sc.push('Bacaan skenario (deskriptif, bukan sinyal entri): harga acuan candle close ' + fmt(price) +
      ' • invalidasi realistis ' + fmt(inval.used) + ' • target bacaan ' + fmt(targetPrice) +
      ' (' + report.target.kind + ')' + (rr != null ? ' • R:R bacaan ≈ ' + rr.toFixed(1) : '') + '.');
    if (stretched && pullbackLevel) {
      sc.push('JIKA harga ' + (buy ? 'koreksi turun' : 'koreksi naik') + ' ke ' + fmt(pullbackLevel.price) + ' (' + pullbackLevel.tags.join(' + ') +
        ') lalu muncul engulfing/pin bar searah ' + dir + ' dan struktur tidak patah, MAKA ENTRY ' + dir + ' di sekitar ' + fmt(pullbackLevel.price) +
        ' (close candle konfirmasi; tetap bukan sinyal entri) menuju ' + fmt(targetPrice) + ' (' + report.target.kind + ').');
    }
    sc.push('JIKA close ' + (buy ? 'menembus lalu bertahan di atas ' : 'menembus lalu bertahan di bawah ') + fmt(targetPrice) +
      ' (' + report.target.kind + '), MAKA entry lanjutan di retest ' + fmt(targetPrice) + ' dengan konfirmasi; ' + (function () {
        var nxt = (buy ? levels.above : levels.below).filter(function (l) { return buy ? l.price > targetPrice + 0.3 * atrV : l.price < targetPrice - 0.3 * atrV; })[0];
        return nxt ? 'level berikutnya ' + fmt(nxt.price) + ' (' + nxt.tags.join(' + ') + ') jadi tujuan lanjutan.' : 'belum ada level lanjutan yang tercatat — tunggu struktur baru.';
      })());
    // Tujuan arah lawan harus berada MELEWATI invalidasi (bukan di antara
    // harga dan invalidasi): level peta terdekat di luar invalidasi, atau
    // proyeksi 1,5xATR dari invalidasi.
    var beyond = (buy ? levels.below : levels.above).filter(function (l) {
      return buy ? l.price < inval.used - 0.1 * atrV : l.price > inval.used + 0.1 * atrV;
    })[0] || null;
    var oppTarget = beyond ? { price: beyond.price, txt: beyond.tags.join(' + ') }
      : { price: inval.used + (buy ? -1 : 1) * 1.5 * atrV, txt: 'proyeksi 1,5× ATR dari invalidasi' };
    sc.push('JIKA close ' + (buy ? 'di bawah ' : 'di atas ') + invTxt + ', MAKA bacaan ' + dir + ' gugur — arah lawan menuju ' +
      fmt(oppTarget.price) + ' (' + oppTarget.txt + ').');
    if (inval.nearTight) {
      sc.push('Catatan: swing terdekat ' + fmt(inval.nearest.price) + ' hanya ' + (inval.nearDist / atrV).toFixed(1) +
        '× ATR dari harga — itu noise, bukan level batal; skenario memakai ' + fmt(inval.used) + '.');
    }
    if (rr != null) {
      sc.push('R:R skenario ≈ ' + rr.toFixed(1) + ':1 (reward ' + fmt(reward) + ' ke ' + fmt(targetPrice) + ' vs risiko ' + fmt(inval.usedDist) +
        ' ke invalidasi realistis)' + (rr < 1 ? ' — di bawah 1, secara struktur kurang menarik; tunggu harga lebih dekat ke area dukung.' : '.'));
    }
    sc.push('Plan terfilter dan panah di chart tetap memakai definisi backtest aslinya (M5 target 2R, M15 likuiditas terdekat, M30/H1/H4 target 1,5R; invalidasi sesuai definisi tiap TF) — laporan/grade ini tidak mengubah plan maupun sinyal.');
    var scen = put('scen', 'Skenario if/then & invalidasi realistis', sc);

    // v36: section "Apa yang mengubah pandangan" dihapus atas perintah user 21 Des 2026.

    // v36: section "Detail faktor (mendukung & menentang)" dihapus atas
    // perintah user 21 Des 2026; ringkasan tetap menyebut pendukung/penentang.
    if (inval.nearTight) audit.push('Invalidasi swing terdekat di dalam noise (' + (inval.nearDist / atrV).toFixed(1) + '× ATR) — R:R dari swing itu menyesatkan, dipakai invalidasi realistis ' + fmt(inval.used) + '.');
    var auditSec = audit.length ? put('audit', 'Catatan konsistensi', audit) : null;

    // -- rakit ulang urutan: ringkasan, top-down, skenario, pasar, momentum, struktur, sesi, elliott, audit
    var filteredIdx = find('filtered');
    var filtered = filteredIdx >= 0 ? sections[filteredIdx] : null;
    function keep(kind) { var i2 = find(kind); return i2 >= 0 ? sections[i2] : null; }
    var out = [];
    if (filtered) out.push(filtered);
    // Urutan laporan Claude + section dalam v24 dipertahankan, kecuali
    // lima section yang dihapus v36 atas perintah user 21 Des 2026
    // (peta level, rezim pasar, sintesis akhir, detail faktor, apa yang
    // mengubah pandangan). 'why'/'ctx'/'plan' lama digantikan
    // ringkasan/tabel top-down/skenario di atas.
    [summary, newSecs.topdown, scen, newSecs.market,
     keep('momentum'), keep('struct'), keep('session'),
     keep('elliott'), auditSec]
      .forEach(function (x) { if (x) out.push(x); });
    d.sections = out;
    d.report = report;
  }

  /* Pilih bukti visual setup ini saja (keputusan user 16 Des 2026):
     sesudah klik Analisa AI pun jangan gambar semua layer. Yang digambar
     hanya indikator yang benar-benar menyumbang skor/narasi setup saat
     itu. RSI/MACD/Bollinger cukup angka di panel, tidak pernah digambar.
     Faktor berlawanan/nol tidak digambar (cukup disebut keraguan). */
  function selectEvidenceLayers(a) {
    var layers = { pola: false, zona: !a || !a.tf || zonaVisibleTf(a.tf), swing: false, ema: false,
      rsi: false, sr: false, fibo: false, smc: false, harmonic: false,
      bb: false, macd: false, elliott: false };
    var out = { layers: layers,
      smc: { fvg: false, orderBlock: false, sweep: false },
      sr: { support: false, resistance: false }, candle: false,
      liquidity: false };
    if (!a || !a.ok || !a.zonaSignal) return out;
    var sig = a.zonaSignal, dir = sig.waitedDirection;
    if (!dir) return out;
    var buy = dir === 'BUY', want = buy ? 'Bullish' : 'Bearish';
    var zone = sig.activeZone || sig.nearest;
    var comps = {};
    (sig.scoreBreakdown || []).forEach(function (c) { comps[c.key] = c.points; });
    var scored = sig.score != null;
    // EMA hanya bila tren searah menyumbang poin berarti.
    layers.ema = scored ? (comps.ema || 0) >= 5
      : (buy ? a.ema20Val > a.ema50Val : a.ema20Val < a.ema50Val);
    // Swing hanya bila struktur searah menjelaskan bias.
    layers.swing = scored ? (comps.struktur || 0) >= 8
      : !!(a.structure && a.structure.bias === want);
    layers.pola = !!(a.top && a.top.bias === dir && (!scored || (comps.pola || 0) > 0));
    layers.harmonic = !!(a.harmonic && a.harmonic.status !== 'none' &&
      a.harmonic.direction === want && (!scored || (comps.harmonic || 0) > 0) &&
      (scored || !zone || (a.harmonic.prz &&
        rangesOverlap(a.harmonic.prz.bottom, a.harmonic.prz.top, zone.bottom, zone.top, 0))));
    layers.fibo = scored ? (comps.fibo || 0) >= 3
      : (function () { var pf = pullbackFib(a.swings, a.price, dir);
          return !!(pf && pf.ratio >= 0.382 && pf.ratio <= 0.886); })();
    out.candle = scored ? (comps.candle || 0) >= 3
      : (a.candlePatterns || []).some(function (cp) {
          return cp.bias === want && (a.candles.length - 1 - cp.i) <= 2; });
    // SMC: hanya yang searah + menumpuk di zona aktif/terdekat.
    var tol = isNum(a.atr) ? 0.25 * a.atr : 0;
    var smc = a.smc || {};
    var fvg = smc.fvg ? (buy ? smc.fvg.bullish : smc.fvg.bearish) : null;
    out.smc.fvg = !!(fvg && (!zone ||
      rangesOverlap(fvg.bottom, fvg.top, zone.bottom, zone.top, tol)));
    var ob = smc.orderBlock;
    out.smc.orderBlock = !!(ob && ob.type === (buy ? 'bullish' : 'bearish') &&
      (!zone || rangesOverlap(ob.bottom, ob.top, zone.bottom, zone.top, tol)));
    out.smc.sweep = !!(smc.sweep && smc.sweep.bias === want &&
      (a.candles.length - 1 - smc.sweep.i) <= 12);
    layers.smc = out.smc.fvg || out.smc.orderBlock || out.smc.sweep;
    // S/R: level penopang zona + rintangan di depan yang disebut narasi.
    var back = buy ? a.sr.support : a.sr.resistance;
    var wall = buy ? a.sr.resistance : a.sr.support;
    var backOn = !!(back && isNum(a.atr) && (!zone ||
      rangesOverlap(back.price, back.price, zone.bottom, zone.top, a.atr)));
    var wallOn = !!(wall && (scored || sig.state === 'ACTIVE' || !zone));
    if (buy) { out.sr.support = backOn; out.sr.resistance = wallOn; }
    else { out.sr.resistance = backOn; out.sr.support = wallOn; }
    layers.sr = out.sr.support || out.sr.resistance;
    // Elliott hanya bila relevan: searah bias, koreksi menuju/di zona,
    // atau impuls selesai sebagai peringatan keraguan.
    var el = a.elliott;
    if (el && el.status !== 'none') {
      var elAligned = el.direction === want;
      var correcting = el.phase === 'wave2' || el.phase === 'wave4' || el.phase === 'abc';
      var nearZone = !zone || !!(sig.activeZone ||
        (sig.nearest && isNum(a.atr) && sig.nearest.distance <= 2 * a.atr));
      layers.elliott = !!((elAligned && (correcting ? nearZone : true)) ||
        el.phase === 'complete' || el.phase === 'abc');
    }
    return out;
  }

  /* Analisa utama. candles: [{t(epoch ms),o,h,l,c}] urut naik.
     Sinyal (result.trade) HANYA dari zona BR1/BR2: opts.zona (output
     ZonaA1Engine) atau opts.tf agar zona dihitung di sini. Tanpa zona,
     result.trade = null (WAIT) — pola tidak pernah jadi sinyal.
     Semua TF termasuk M1 memakai gerbang yang sama: harga di dalam
     BR1/BR2 searah bias + skor sinyal > 70.
     result.top/patterns tetap diisi sebagai info deskriptif. */
  function analyze(candles, opts) {
    opts = opts || {};
    /* Seluruh analisa hanya dari candle yang sudah close di TF aktif:
       candle berjalan dibuang di pintu masuk ini agar indikator, pola,
       harmonic, Elliott, SMC, zona, skor, plan, dan plan terfilter
       tidak repaint mengikuti harga berjalan. opts.now (epoch ms)
       opsional untuk tes/demo; bawaan waktu sekarang. */
    var now = isNum(opts.now) ? opts.now : Date.now();
    var rawCandles = candles || [];
    candles = opts.tf ? closedCandles(rawCandles, opts.tf, now) : rawCandles;
    var tfDurMs = TF_DURATION_MINUTES[opts.tf]
      ? TF_DURATION_MINUTES[opts.tf] * 60000 : null;
    var lastClosed = candles.length ? candles[candles.length - 1] : null;
    var result = {
      ok: false, candles: candles, patterns: [], top: null, trade: null,
      symbol: normalizeSymbol(opts.symbol || 'XAUUSD'),
      tf: opts.tf || null, entryDisabled: false,
      zona: null, zonaSignal: null, harmonic: null, elliott: null,
      swings: [], sr: { support: null, resistance: null }, divergence: null,
      reasons: [], trend: 'sideways',
      // Metadata candle close: panel menyebut jamnya agar member paham
      // kenapa analisa tidak bergerak mengikuti candle berjalan.
      closedOnly: !!opts.tf,
      closedCandleCount: candles.length,
      rawCandleCount: rawCandles.length,
      formingCandle: opts.tf ? formingCandle(rawCandles, opts.tf, now) : null,
      lastClosedT: lastClosed ? lastClosed.t : null,
      lastClosedCloseT: lastClosed && tfDurMs ? lastClosed.t + tfDurMs : null
    };
    if (!candles || candles.length < 60) {
      result.error = 'Data candle close kurang dari 60 bar.';
      return result;
    }
    var closes = candles.map(function (c) { return c.c; });
    var ema20 = ema(closes, 20), ema50 = ema(closes, 50);
    var atrArr = atr(candles, 14), rsiArr = rsi(candles, 14);
    var atrVal = lastNonNull(atrArr);
    if (!(atrVal > 0)) { result.error = 'ATR tidak valid.'; return result; }
    var lastI = candles.length - 1, price = candles[lastI].c;
    var e20 = lastNonNull(ema20), e50 = lastNonNull(ema50);
    var trendUp = e20 != null && e50 != null && e20 > e50 && price > e50;
    var trendDown = e20 != null && e50 != null && e20 < e50 && price < e50;
    result.trend = trendUp ? 'naik' : (trendDown ? 'turun' : 'sideways');
    result.ema20 = ema20; result.ema50 = ema50; result.atrArr = atrArr; result.rsiArr = rsiArr;
    result.atr = atrVal; result.rsi = lastNonNull(rsiArr); result.price = price;
    result.ema20Val = e20; result.ema50Val = e50;

    var deviation = (opts.zigzagAtrMult || 1.1) * atrVal;
    result.deviation = deviation;
    result.swings = zigzag(candles, deviation);
    result.sr = srClusters(result.swings, atrVal, price);
    // Pemindaian titik awal plan (opts.planScanOnly) hanya butuh arah +
    // target/invalidasi plan per bar: suite deskriptif berat dilewati
    // agar memindai riwayat tidak membuat klik terasa berat. Hasil
    // plan-nya sama: buildPlan hanya memakai swing/RSI/Elliott/harga.
    var planScanOnly = !!opts.planScanOnly;
    result.divergence = planScanOnly ? null
      : detectDivergence(candles, result.swings, rsiArr);
    // Suite teknikal tambahan (deskriptif, bukan sinyal).
    result.bollinger = planScanOnly ? null : bollinger(candles, 20, 2);
    result.macd = planScanOnly ? null : macd(closes);
    result.fibo = planScanOnly ? null : fibonacci(result.swings, price);
    result.smc = planScanOnly ? { fvg: null, orderBlock: null, sweep: null } : {
      fvg: detectFVG(candles),
      orderBlock: detectOrderBlock(candles, result.swings),
      sweep: liquiditySweep(candles, result.swings)
    };
    result.candlePatterns = planScanOnly ? [] : candlePatterns(candles, 12);
    result.harmonic = planScanOnly ? null
      : detectHarmonic(result.swings, price, atrVal, lastI);
    result.elliott = detectElliott(result.swings, price, lastI);
    result.structure = swingStructure(result.swings);
    result.volatility = volatilityRegime(atrArr, atrVal);

    var patterns = planScanOnly ? []
      : detectLinePatterns(candles, result.swings, atrVal, trendUp)
        .concat(detectWolfe(result.swings, atrVal, lastI));
    patterns.sort(function (a, b) { return b.score - a.score; });
    var seenType = {};
    patterns = patterns.filter(function (p) {
      if (seenType[p.type]) return false;
      seenType[p.type] = true;
      return true;
    });
    result.patterns = patterns;
    result.top = patterns[0] || null;

    // Sinyal hanya dari zona BR1/BR2 (pola di atas murni info).
    // Isolasi per TF: zona yang diteruskan pemanggil hanya dipakai
    // bila tanda TF-nya sama dengan TF analisa; zona TF lain dibuang.
    var showZona = !opts.tf || zonaVisibleTf(opts.tf);
    result.entryDisabled = !!opts.tf && !showZona;
    var rawZona = !showZona ? null
      : opts.zona !== undefined ? opts.zona
      : (opts.demoZona && opts.tf
        ? computeZona(candles, opts.tf, opts.zonaSwingLength, now) : null);
    result.zona = opts.tf ? zonaForTf(rawZona, opts.tf) : rawZona;
    result.zonaSignal = buildZonaSignal(price, result.zona, {
      tf: opts.tf,
      zonaUnavailableReason: opts.zonaUnavailableReason,
      scoreContext: {
        trend: result.trend, ema20: result.ema20Val, ema50: result.ema50Val,
        atr: atrVal,
        structureBias: result.structure && result.structure.bias,
        rsi: result.rsi, top: result.top, harmonic: result.harmonic,
        volatilityRegime: result.volatility && result.volatility.regime,
        // v2: faktor konfluensi non-pola ikut skor
        lastI: lastI, lastCandle: candles[lastI], swings: result.swings,
        smc: result.smc, candlePatterns: result.candlePatterns,
        macd: result.macd, sr: result.sr
      }
    });
    result.trade = result.zonaSignal.trade;
    /* Arah plan/bukti visual TIDAK boleh mati hanya karena zona EA
       kosong/basi/bias netral (bug 19 Des 2026: klik Analisa AI di
       M1/M5 XAUUSD+BTCUSD tidak menggambar apa pun saat /api/zones
       kosong — waitedDirection null mematikan buildPlan + semua
       layer evidence). Zona tersedia: arah plan mengikuti bias zona
       seperti semula. Zona tidak tersedia/netral (atau TF M15+):
       arah plan dibaca dari struktur/tren candle close, sama seperti
       analisa dalam. Ini TIDAK mengarang zona/sinyal zona: kartu
       zona tetap WAIT jujur "belum tersedia", skor/trade zona tetap
       hanya dari zona dashboard. */
    result.planDirectionSource = result.zonaSignal.waitedDirection
      ? 'zona' : 'struktur';
    if (!result.zonaSignal.waitedDirection) {
      result.zonaSignal.waitedDirection =
        result.structure && result.structure.bias === 'Bullish' ? 'BUY'
        : result.structure && result.structure.bias === 'Bearish' ? 'SELL'
        : result.trend === 'naik' ? 'BUY'
        : result.trend === 'turun' ? 'SELL' : null;
      result.zonaSignal.planDirectionFallback = true;
    }

    var sig = result.zonaSignal;
    if (sig.state === 'ACTIVE' && sig.trade) {
      var zt = sig.trade;
      result.reasons.push('Sinyal dari zona: ' + zt.bias + ' di ' + zt.zone + ' (' +
        fmt(zt.zoneBottom) + ' – ' + fmt(zt.zoneTop) + ', ' + zt.zoneStatusLabel +
        '), skor sinyal ' + zt.score + '/100 (syarat di atas ' +
        SIGNAL_SCORE_THRESHOLD + '; skor kualitas setup, bukan probabilitas menang), ' +
        'entry referensi close terakhir ' + fmt(zt.entry) + '.' +
        (zt.note ? ' ' + zt.note : ''));
      result.reasons.push('Stop di luar tepi jauh ' + zt.zone + ' + buffer 0,1% harga (' +
        fmt(zt.buffer) + ') = ' + fmt(zt.stop) + '; target referensi 1R = ' + fmt(zt.target) + '.');
    } else if (showZona) {
      result.reasons.push('WAIT — tidak ada sinyal zona aktif. ' + sig.reason);
    }
    if (result.top) {
      var p = result.top;
      result.reasons.push('Info pola (bukan sumber sinyal): ' + p.name + ' terdeteksi dari ' +
        p.touches + ' sentuhan swing, skor bentuk ' + p.score + '.');
    }
    if (result.harmonic && result.harmonic.status !== 'none') {
      var hm = result.harmonic;
      result.reasons.push('Info harmonic (bukan sumber sinyal): ' + hm.name + ' ' +
        hm.direction + ' ' + hm.statusLabel.toLowerCase() + ', PRZ ' +
        fmt(hm.prz.bottom) + ' – ' + fmt(hm.prz.top) + ', jarak harga ke PRZ ' +
        fmt(hm.distance) + '.' + (showZona ? ' Sinyal tetap menunggu BR1/BR2.' : ''));
    }
    result.reasons.push('Konteks: tren EMA20/EMA50 ' + result.trend +
      ' (EMA20 ' + fmt(e20) + ', EMA50 ' + fmt(e50) + '), ATR14 ' + fmt(atrVal) + '.');
    if (result.rsi != null) result.reasons.push('RSI14 di ' + fmt(result.rsi, 1) +
      (result.rsi >= 70 ? ' (overbought, hati-hati kejar harga).' : result.rsi <= 30 ? ' (oversold, rawan pantulan).' : ' (netral).'));
    if (result.divergence) result.reasons.push(result.divergence.label + '.');
    if (result.sr.support) result.reasons.push('Support terdekat ' + fmt(result.sr.support.price) +
      ' (' + result.sr.support.touches + 'x sentuh), jarak ' + fmt(price - result.sr.support.price) + '.');
    if (result.sr.resistance) result.reasons.push('Resistance terdekat ' + fmt(result.sr.resistance.price) +
      ' (' + result.sr.resistance.touches + 'x sentuh), jarak ' + fmt(result.sr.resistance.price - price) + '.');
    result.ok = true;
    result.evidence = planScanOnly ? null : selectEvidenceLayers(result);
    result.narrative = planScanOnly ? null : buildEntryNarrative(result);
    result.plan = buildPlan(result);
    // Analisa dalam hanya M15 ke atas; M1/M5 tetap ringkas seperti semula.
    result.deep = !planScanOnly && isDeepTf(opts.tf)
      ? buildDeepAnalysis(result, opts.higherCandles, now) : null;
    // v25 laporan profesional deskriptif. Dilewati pada panggilan
    // rekursif riwayat sinyal (skipFilteredSignal) agar tidak
    // memperlambat deteksi/paper; kegagalan laporan tidak boleh
    // merusak analisa/plan/sinyal lama.
    if (result.deep && !opts.skipFilteredSignal) {
      try { augmentDeepReport(result, opts); }
      catch (e) { result.deep.reportError = String(e && e.message || e); }
    }
    // Plan terfilter M5/M15/M30/H1/H4; statusnya masuk kartu ANALISA AI
    // sebagai bagian tersendiri, tidak dicampur bagian lain. Keputusan
    // plan = saat candle close terakhir tutup (bukan harga berjalan).
    result.filteredPlan = planScanOnly ? null : buildFilteredPlan(result,
      isNum(opts.decisionClose) ? opts.decisionClose : result.lastClosedCloseT,
      opts.higherCandles);
    if (result.filteredPlan && !opts.skipFilteredSignal) {
      var sigCandles = opts.signalCandles && opts.signalCandles.length
        ? closedCandles(opts.signalCandles, opts.tf, now) : candles;
      var fpSignal = detectFilteredPlanSignal(sigCandles, opts.tf,
        function (idx) {
          var win = sigCandles.slice(Math.max(0, idx - 239), idx + 1);
          var decisionClose = sigCandles[idx].t +
            TF_DURATION_MINUTES[opts.tf] * 60000;
          // Konteks TF besar dipotong per bar keputusan (hanya yang
          // sudah close saat itu, maks 240) — memakai konteks hari
          // ini untuk bar lama = lookahead dan kandidat historis
          // berubah tiap candle baru, beda dari paper server.
          var histHigher = {};
          Object.keys(opts.higherCandles || {}).forEach(function (htf) {
            var dur = (TF_DURATION_MINUTES[htf] || 0) * 60000;
            var list = opts.higherCandles[htf];
            if (Array.isArray(list)) {
              histHigher[htf] = list.filter(function (c) {
                return !dur || c.t + dur <= decisionClose;
              }).slice(-240);
            }
          });
          var hist = analyze(win, {
            symbol: result.symbol,
            tf: opts.tf, zona: null, higherCandles: histHigher,
            now: decisionClose, decisionClose: decisionClose,
            skipFilteredSignal: true
          });
          return hist && hist.filteredPlan;
        });
      result.filteredSignal = fpSignal;
      result.filteredPlan = applyFilteredSignal(
        result.filteredPlan, fpSignal, price);
    }
    if (result.deep && result.filteredPlan) {
      result.deep.sections.unshift({ kind: 'filtered',
        title: result.filteredPlan.label || FILTERED_PLAN_LABEL,
        items: [result.filteredPlan.sentence] });
    }
    if (result.deep && result.deep.drawnLevels.length) {
      result.evidence.liquidity = true;
    }
    // Penanda tercapai/batal dari candle sesudah candle close acuan
    // (termasuk candle berjalan) — analisa di atas tetap candle close.
    if (opts.tf) refreshPlanStatuses(result, rawCandles, opts.tf, now);
    return result;
  }

  /* ================= UI / renderer canvas ================= */

  var TF_MINUTES = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440 };
  var STEPS = [
    'Membaca candle & menghitung ATR/RSI/EMA',
    'Mencari swing & zona BR1/BR2',
    'Menggambar pola + harmonic (info) + zona BR1/BR2',
    'Menggambar sinyal zona / WAIT'
  ];
  var STEPS_NO_ZONA = [
    'Membaca candle & menghitung ATR/RSI/EMA',
    'Mencari swing & struktur pasar',
    'Menggambar pola + harmonic (info) + likuiditas',
    'Menggambar arah plan analisa'
  ];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function fmtTime(t) {
    var d = new Date(t);
    return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' });
  }

  function mount(root, opts) {
    opts = opts || {};
    if (!root) throw new Error('MATARY_AI_ANALYST.mount: elemen root kosong');
    // Selector simbol v27: hanya XAUUSD/BTCUSD (opts.symbols boleh
    // membatasi, simbol tak didukung dibuang; awal tak didukung -> XAUUSD).
    var symbolList = (Array.isArray(opts.symbols) && opts.symbols.length
      ? opts.symbols : SUPPORTED_SYMBOLS)
      .map(normalizeSymbol)
      .filter(function (sym, i, arr) {
        return isSupportedSymbol(sym) && arr.indexOf(sym) === i;
      });
    if (!symbolList.length) symbolList = SUPPORTED_SYMBOLS.slice();
    var initialSymbol = normalizeSymbol(opts.symbol || 'XAUUSD');
    if (symbolList.indexOf(initialSymbol) < 0) initialSymbol = symbolList[0];
    // Data demo lama (demoM5/demoM1/demoH4/demoD1/dataByTf) milik
    // simbol ini saja; simbol lain hanya dari opts.demoBySymbol agar
    // candle emas tidak pernah tampil sebagai BTC (atau sebaliknya).
    var demoSymbol = normalizeSymbol(opts.demoSymbol || initialSymbol);
    var state = {
      symbol: initialSymbol,
      tf: opts.tf || 'M30',
      candles: [],
      analysis: null,
      layers: { pola: false, zona: true, swing: false, ema: false, rsi: false, sr: false, fibo: false, smc: false, harmonic: false, bb: false, macd: false, elliott: false },
      zona: null,
      zonaStatus: null,
      zonaSig: null,
      hoverI: null,
      // Viewport zoom/pan: {start, end} indeks candle terlihat [start, end).
      // null = jendela bawaan (bar terakhir, 120 di HP / 170 di layar lebar).
      view: null,
      // Pan vertikal v43: {min,max} skala harga beku pilihan user.
      // null = auto-fit bar terlihat. Sekali digeser atas/bawah,
      // skala TIDAK auto-fit lagi sampai Reset/Kembali ke live/
      // ganti TF/simbol — candle baru tidak menarik paksa.
      priceView: null,
      anim: null,
      sourceLabel: opts.sourceLabel || '',
      busy: false,
      // true HANYA bila candle terakhir datang dari endpoint live dan
      // tidak basi (label sumber data jujur di UI).
      dataLive: false,
      // Mode polos: false = hanya candle + zona BR1/BR2. Jadi true hanya
      // setelah user klik Analisa AI di TF aktif; ganti TF -> false lagi.
      analysisRequested: false,
      // Nomor urut muatan candle: klik TF cepat / auto-refresh yang
      // responsnya datang terlambat tidak boleh menimpa TF terakhir.
      loadSeq: 0,
      // TF asal candle yang sedang terpasang + status muatan TF aktif.
      // Zona/analisa hanya dirender bila TF asalnya == state.tf.
      candlesTf: null,
      loading: true,
      // Plan terkunci TF aktif (snapshot titik awal plan) + umurnya.
      lock: null,
      lockAgeBars: 0,
      lockNote: null
    };
    /* Kunci plan per TF+symbol: live disimpan localStorage agar
       refresh halaman tidak mengganti plan; demo standalone hanya
       di memori (opts.storage bisa disuntik untuk tes). */
    var lockStorage = opts.storage !== undefined ? opts.storage
      : opts.demoOnly ? null
      : (function () {
          try { return global.localStorage || null; } catch (e) { return null; }
        })();
    var lockedPlans = {};
    function lockKey(tf) {
      // Kunci localStorage per simbol+TF: plan BTC dan emas terpisah.
      return 'matary-ai-plan-lock-v1:' + state.symbol + ':' + tf;
    }
    function lockMemKey(tf, symbol) {
      return (symbol || state.symbol) + '|' + tf;
    }
    function saveLock(lock) {
      lockedPlans[lockMemKey(lock.tf, lock.symbol)] = lock;
      if (lockStorage) {
        try { lockStorage.setItem(lockKey(lock.tf), JSON.stringify(lock)); }
        catch (e) { /* kuota penuh: kunci tetap jalan di memori */ }
      }
    }
    function removeStoredLock(tf) {
      delete lockedPlans[lockMemKey(tf)];
      if (lockStorage) {
        try { lockStorage.removeItem(lockKey(tf)); } catch (e) {}
      }
    }
    function loadLock(tf) {
      if (lockedPlans[lockMemKey(tf)]) return lockedPlans[lockMemKey(tf)];
      if (!lockStorage) return null;
      try {
        var raw = lockStorage.getItem(lockKey(tf));
        if (!raw) return null;
        var lock = JSON.parse(raw);
        lockedPlans[lockMemKey(tf)] = lock;
        return lock;
      } catch (e) { return null; }
    }
    function finishLock(reason) {
      if (!state.lock) return;
      state.lock.finished = true;
      state.lock.finishReason = reason;
      // Selesai/timeout: tidak direstore lagi sesudah refresh/ganti TF,
      // tetapi statusnya tetap ditampilkan sampai klik Analisa AI lagi.
      removeStoredLock(state.lock.tf);
    }
    /* Jam acuan penentuan candle close. opts.now (epoch ms / fungsi)
       hanya untuk demo simulasi candle berjalan; live = waktu sekarang. */
    function nowMs() {
      return isNum(opts.now) ? opts.now
        : typeof opts.now === 'function' ? opts.now(state.tf) : Date.now();
    }
    /* Catatan jujur di panel: analisa dari candle close terakhir,
       candle berjalan hanya info harga dan tidak masuk perhitungan. */
    function closeNoteHtml(a) {
      if (state.lock && a && state.analysisRequested) {
        var lock = state.lock;
        var formingL = state.candlesTf === state.tf
          ? formingCandle(state.candles, state.tf, nowMs()) : null;
        var originCloseT = lock.originCloseT != null
          ? lock.originCloseT : lock.lockedCloseT;
        var formedText = lock.originOutsideHistory
          ? 'Awal plan di luar riwayat yang dimuat — plan sudah terbentuk ' +
            'sebelum bar tertua yang terdeteksi ' + fmtTime(originCloseT) +
            ' WIB, dikunci dari bar itu (umur minimal ' +
            state.lockAgeBars + ' bar, timeout ' + PLAN_LOCK_TIMEOUT_BARS +
            ' bar sejak bar terdeteksi)'
          : state.lockAgeBars > 0
            ? 'Plan terbentuk ' + fmtTime(originCloseT) + ' WIB — umur ' +
              state.lockAgeBars + ' bar, sir membuka di tengah plan. ' +
              'Plan terkunci dari titik awal itu sampai target/invalidasi ' +
              'kena (timeout ' + PLAN_LOCK_TIMEOUT_BARS + ' bar sejak awal)'
            : 'Plan baru terbentuk candle ini (' + fmtTime(originCloseT) +
              ' WIB) — terkunci dari titik awalnya sampai target/invalidasi ' +
              'kena (timeout ' + PLAN_LOCK_TIMEOUT_BARS + ' bar)';
        var head = lock.finished
          ? (lock.finishReason === 'timeout'
            ? formedText + '; sekarang kedaluwarsa (timeout ' +
              PLAN_LOCK_TIMEOUT_BARS + ' bar sejak awal plan).'
            : formedText + '; plan ini sudah selesai — statusnya di bawah, ' +
              'bukan plan aktif baru.')
          : formedText + '. Plan pakem: tidak ganti selama belum ' +
            'invalid (close menembus invalidasi) dan belum tercapai ' +
            'target — candle baru hanya memperbarui penanda status.';
        return '<p class="maa-zona-note">' + head +
          ' Klik <b>Analisa AI</b> menganimasi ulang plan yang sama; ' +
          'rencana utama baru hanya sesudah plan ini selesai. ' +
          'Setup lain tetap hidup terpisah: kandidat/sinyal plan ' +
          'terfilter dan sinyal zona skor di atas 70 bisa muncul ' +
          'selama plan utama belum selesai, tanpa menggantinya.' +
          (formingL
            ? ' Harga berjalan <b>' + fmt(formingL.c) + '</b> hanya info penanda, tidak masuk perhitungan plan terkunci.'
            : '') + '</p>';
      }
      var lastClosedT = a && isNum(a.lastClosedCloseT) ? a.lastClosedCloseT : null;
      if (lastClosedT == null) {
        var closed = state.candlesTf === state.tf
          ? closedCandles(state.candles, state.tf, nowMs()) : [];
        if (closed.length && TF_DURATION_MINUTES[state.tf]) {
          lastClosedT = closed[closed.length - 1].t +
            TF_DURATION_MINUTES[state.tf] * 60000;
        }
      }
      if (lastClosedT == null) return '';
      var forming = state.candlesTf === state.tf
        ? formingCandle(state.candles, state.tf, nowMs()) : null;
      return '<p class="maa-zona-note">Analisa dari candle close terakhir ' +
        fmtTime(lastClosedT) + ' WIB — hasil hanya berubah saat candle ' +
        esc(state.tf) + ' berikutnya close.' +
        (forming
          ? ' Harga berjalan <b>' + fmt(forming.c) + '</b> hanya info, ' +
            'tidak masuk perhitungan.'
          : '') + '</p>';
    }

    root.innerHTML = '';
    root.classList.add('maa');
    var head = el('div', 'maa-head');
    var title = el('div', 'maa-title');
    title.innerHTML = '<strong>MATARY AI ANALYST</strong><span></span>';
    var badge = el('span', 'maa-badge', state.symbol + ' • ' + state.tf);
    head.appendChild(title); head.appendChild(badge);

    var sourceBar = el('div', 'maa-source');
    sourceBar.setAttribute('role', 'status');

    var controls = el('div', 'maa-controls');
    var symbolGroup = el('div', 'maa-group maa-symbols');
    symbolGroup.setAttribute('role', 'group');
    symbolGroup.setAttribute('aria-label', 'Simbol');
    symbolList.forEach(function (sym) {
      var b = el('button',
        'maa-btn maa-symbol-btn' + (sym === state.symbol ? ' is-active' : ''),
        sym);
      b.type = 'button';
      b.setAttribute('aria-pressed', sym === state.symbol ? 'true' : 'false');
      b.setAttribute('aria-label', 'Simbol ' + sym);
      b.addEventListener('click', function () { setSymbol(sym); });
      b.dataset.symbol = sym;
      symbolGroup.appendChild(b);
    });
    var tfGroup = el('div', 'maa-group');
    tfGroup.setAttribute('role', 'group');
    tfGroup.setAttribute('aria-label', 'Timeframe');
    Object.keys(TF_MINUTES).forEach(function (tf) {
      var b = el('button', 'maa-btn' + (tf === state.tf ? ' is-active' : ''), tf);
      b.type = 'button';
      b.setAttribute('aria-pressed', tf === state.tf ? 'true' : 'false');
      b.addEventListener('click', function () { setTf(tf); });
      b.dataset.tf = tf;
      tfGroup.appendChild(b);
    });
    var layerGroup = el('div', 'maa-group maa-layers');
    layerGroup.setAttribute('role', 'group');
    layerGroup.setAttribute('aria-label', 'Layer chart');
    [['pola', 'Pola'], ['zona', 'BR1/BR2'], ['swing', 'Swing'], ['ema', 'EMA'], ['rsi', 'RSI'], ['sr', 'S/R'], ['fibo', 'Fibo'], ['smc', 'SMC'], ['harmonic', 'Harmonic'], ['bb', 'BB'], ['macd', 'MACD']].forEach(function (pair) {
      var on = !!state.layers[pair[0]];
      var b = el('button', 'maa-btn maa-toggle' + (on ? ' is-active' : ''), pair[1]);
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () {
        if (!state.analysisRequested) return; // mode polos: layer nonaktif
        state.layers[pair[0]] = !state.layers[pair[0]];
        b.classList.toggle('is-active', state.layers[pair[0]]);
        b.setAttribute('aria-pressed', state.layers[pair[0]] ? 'true' : 'false');
        draw(state.anim ? state.anim.progress : 1);
      });
      layerGroup.appendChild(b);
    });
    var zoomGroup = el('div', 'maa-group maa-zoom');
    zoomGroup.setAttribute('role', 'group');
    zoomGroup.setAttribute('aria-label', 'Zoom chart');
    [['−', 'Perkecil chart', function () { zoomBy(1.33); }],
     ['+', 'Perbesar chart', function () { zoomBy(0.75); }],
     ['Reset', 'Reset zoom', function () { resetZoom(); }]].forEach(function (spec) {
      var b = el('button', 'maa-btn maa-zoom-btn', spec[0]);
      b.type = 'button';
      b.setAttribute('aria-label', spec[1]);
      b.title = spec[1];
      b.addEventListener('click', spec[2]);
      zoomGroup.appendChild(b);
    });
    var liveBtn = el('button', 'maa-btn maa-live-btn', 'Kembali ke live');
    liveBtn.type = 'button';
    liveBtn.title = 'Kembali ke candle terakhir + skala harga otomatis';
    liveBtn.style.display = 'none';
    liveBtn.addEventListener('click', function () { resetZoom(); });
    zoomGroup.appendChild(liveBtn);
    var viewHint = el('span', 'maa-view-hint', '');
    viewHint.setAttribute('aria-live', 'polite');
    zoomGroup.appendChild(viewHint);
    var analyzeBtn = el('button', 'maa-btn maa-analyze', 'Analisa AI');
    analyzeBtn.type = 'button';
    analyzeBtn.addEventListener('click', function () { runAnalysis(true, true); });
    controls.appendChild(symbolGroup);
    controls.appendChild(tfGroup); controls.appendChild(layerGroup);
    controls.appendChild(zoomGroup); controls.appendChild(analyzeBtn);

    var stepsBox = el('ol', 'maa-steps');
    stepsBox.setAttribute('aria-live', 'polite');
    STEPS.forEach(function (s) { stepsBox.appendChild(el('li', '', s)); });
    function refreshStepsText() {
      var items = stepsBox.querySelectorAll('li');
      var steps = zonaVisibleTf(state.tf) ? STEPS : STEPS_NO_ZONA;
      items.forEach(function (li, idx) { if (steps[idx]) li.textContent = steps[idx]; });
    }
    function refreshTitle() {
      title.innerHTML = '<strong>MATARY AI ANALYST</strong><span>' +
        (zonaVisibleTf(state.tf)
          ? 'Tampilan polos: candle + zona BR1/BR2 — klik Analisa AI untuk menggambar analisa'
          : 'Chart polos — klik Analisa AI untuk menggambar analisa') +
        '</span>';
    }
    refreshStepsText();

    /* ---- mode polos vs analisa diminta ----
       Polos: hanya candle + zona BR1/BR2, toggle layer + langkah
       disembunyikan, panel ringkas info zona + ajakan Analisa AI. */
    function refreshModeUI() {
      refreshTitle();
      refreshStepsText();
      var plain = !state.analysisRequested;
      // Toggle manual disembunyikan: AI memilih bukti setup yang digambar.
      layerGroup.style.display = 'none';
      stepsBox.style.display = plain ? 'none' : '';
      root.classList.toggle('is-plain', plain);
    }
    function zonaStatusText(z, key) {
      var box = z && z.zones && z.zones[key];
      if (box && box.dashboardStatus) return box.dashboardStatus;
      if (!z || !z.freshness || !z.freshness[key]) return '—';
      var f = z.freshness[key];
      var v = Math.max(f.long || 0, f.short || 0);
      return v === 1 ? 'FRESH' : v === 2 ? 'USED' : '—';
    }
    function isLiveMode() {
      return !!(opts.apiUrl && !opts.demoOnly && typeof fetch === 'function');
    }
    function dashboardZonesUrl() {
      if (opts.zonesUrl) return opts.zonesUrl;
      return opts.apiUrl ? opts.apiUrl.replace(/\/candles(\?.*)?$/, '/zones') : null;
    }
    function zonaSignature(z, status) {
      return JSON.stringify([status && status.status, status && status.reason,
        z && z.bias, z && z.zones && z.zones.br1, z && z.zones && z.zones.br2,
        z && z.updatedAt]);
    }
    function applyZonaResult(result, tf) {
      if (tf !== state.tf) return false;
      var before = state.zonaSig;
      state.zona = zonaVisibleTf(tf) ? result.zona : null;
      state.zonaStatus = result;
      state.zonaSig = zonaSignature(state.zona, result);
      return before !== state.zonaSig;
    }
    function demoZonaResult(tf) {
      if (!zonaVisibleTf(tf) || state.candlesTf !== tf) {
        return { zona: null, status: 'unavailable', reason: '', updatedAt: null };
      }
      var z = computeZona(state.candles, tf, opts.zonaSwingLength, nowMs());
      return { zona: z, status: z ? 'demo' : 'unavailable',
        reason: z ? 'Zona demo dari data demo historis.' :
          'Zona demo belum tersedia pada data demo ini.', updatedAt: null };
    }
    function loadDashboardZona(tf) {
      if (!zonaVisibleTf(tf)) {
        return Promise.resolve({ zona: null, status: 'unavailable', reason: '', updatedAt: null });
      }
      if (!isLiveMode()) return Promise.resolve(null); // demo dihitung sesudah candle siap
      // v21 hemat: pakai hasil poll zona gabungan dashboard (30 dtk)
      // bila simbol sama dan masih segar — sumber EA yang sama persis,
      // tanpa fetch /api/zones tambahan tiap refresh Analis AI.
      var shared = (typeof window !== 'undefined' && window.A1ZonesLatest) || null;
      if (shared && shared.symbol === state.symbol && shared.data &&
          Date.now() - shared.at < 45000) {
        return Promise.resolve(zonaFromDashboard(shared.data, tf, Date.now()));
      }
      var url = dashboardZonesUrl() + '?symbol=' + encodeURIComponent(state.symbol);
      return fetch(url, { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (data) {
        if (typeof window !== 'undefined') {
          window.A1ZonesLatest = { symbol: state.symbol, data: data, at: Date.now() };
        }
        return zonaFromDashboard(data, tf, Date.now());
      }).catch(function () {
        return { zona: null, status: 'unavailable',
          reason: 'Zona dashboard belum tersedia — API zona gagal dimuat, chart tidak menghitung zona sendiri.',
          updatedAt: null };
      });
    }
    /* Zona/analisa yang boleh tampil di chart aktif: hanya yang TF
       asalnya sama dengan TF chart. Zona TF lain tidak digambar. */
    function currentZona() {
      return zonaVisibleTf(state.tf) ? zonaForTf(state.zona, state.tf) : null;
    }
    function currentAnalysis() {
      var a = state.analysis;
      return a && a.tf === state.tf ? a : null;
    }
    function zonaUnavailableText() {
      var reason = state.zonaStatus && state.zonaStatus.reason
        ? state.zonaStatus.reason
        : 'Zona dashboard ' + state.symbol + ' ' + state.tf +
          ' belum tersedia.';
      if (state.symbol === 'BTCUSD') {
        reason += ' Zona BTCUSD M1/M5 hanya dari EA zona di chart ' +
          'BTCUSD; belum ada data zona BTC — panel tidak mengarang zona.';
      }
      return reason;
    }
    function renderPlainPanel() {
      var z = currentZona();
      var price = state.candlesTf === state.tf && state.candles.length
        ? state.candles[state.candles.length - 1].c : null;
      if (!zonaVisibleTf(state.tf)) {
        panel.innerHTML = '<div class="maa-card maa-plain"><strong>Chart polos • ' +
          esc(state.symbol) + ' ' + esc(state.tf) + '</strong>' +
          (state.loading
            ? '<p>Memuat candle ' + esc(state.tf) + '…</p>'
            : price != null
              ? '<p>Harga terakhir <b>' + fmt(price) + '</b></p>' : '') +
          '<p class="maa-zona-note">Zona hanya ditampilkan di M1-M5.</p>' +
          closeNoteHtml(null) +
          (!state.loading && state.candlesTf === state.tf &&
            state.candles.length < 240
            ? '<p class="maa-zona-note">Riwayat terbatas: ' +
              state.candles.length + ' bar dari ideal 240' +
              (state.candles.length < 60
                ? ' — analisa belum bisa jalan sampai minimal 60 bar terkumpul (riwayat H4/D1 terbangun dari candle H1 tersimpan).'
                : ' — analisa jalan dengan bar yang ada.') + '</p>'
            : '') +
          (state.lockNote
            ? '<p class="maa-zona-note">' + esc(state.lockNote) + '</p>' : '') +
          '<p>Tampilan polos — analisa teknikal belum digambar. ' +
          'Klik <b>Analisa AI</b> untuk menggambar analisa timeframe ini.</p></div>';
        return;
      }
      var html = '<div class="maa-card maa-plain"><strong>Zona BR1/BR2 • ' +
        esc(state.symbol) + ' ' + esc(state.tf) + '</strong>';
      if (state.loading) {
        html += '<p>Memuat candle ' + esc(state.tf) + '… zona timeframe ' +
          'sebelumnya tidak ditampilkan di chart ini.</p>';
      } else if (z && z.zones) {
        var dirText = z.bias === 1 ? 'BUY' : z.bias === -1 ? 'SELL' : 'netral';
        html += '<p>Bias zona ' + (z.source === 'dashboard' ? 'dashboard/EA' : 'demo') +
          ': <b>' + dirText + '</b> (' + esc(z.biasLabel) + ')' +
          (price != null ? ' • harga terakhir <b>' + fmt(price) + '</b>' : '') + '</p>' +
          '<ul class="maa-candidates">' +
          ['br1', 'br2'].filter(function (k) { return z.zones[k]; }).map(function (k) {
            return '<li><span>' + k.toUpperCase() + ' • ' + esc(state.tf) + ' ' +
              fmt(z.zones[k].bottom) + ' – ' + fmt(z.zones[k].top) +
              '</span><span>' + zonaStatusText(z, k) + '</span></li>';
          }).join('') + '</ul>' +
          zoneSourceHtml(z);
      } else {
        html += '<p>' + esc(zonaUnavailableText()) + '</p>';
      }
      html += closeNoteHtml(null) +
        (state.lockNote
          ? '<p class="maa-zona-note">' + esc(state.lockNote) + '</p>' : '') +
        '<p>Tampilan polos — analisa teknikal belum digambar. ' +
        'Klik <b>Analisa AI</b> untuk menggambar analisa timeframe ini.</p></div>';
      panel.innerHTML = html;
    }
    function showPlain() {
      if (state.anim) cancelAnimation();
      state.lock = null;
      state.lockAgeBars = 0;
      state.analysisRequested = false;
      state.analysis = null;
      state.evidence = null;
      // Live: zona hanya dari dashboard/EA yang sudah dimuat; chart
      // tidak menghitung zona sendiri. Demo standalone: zona demo.
      if (!isLiveMode()) {
        applyZonaResult(demoZonaResult(state.tf), state.tf);
      } else if (!zonaVisibleTf(state.tf) ||
          (state.zona && state.zona.tf !== state.tf)) {
        state.zona = null;
      }
      state.closedSig = state.candlesTf === state.tf
        ? closedSignature(state.candles, state.tf) : null;
      state.busy = false;
      analyzeBtn.disabled = !!state.loading;
      refreshModeUI();
      draw(1);
      renderPlainPanel();
    }

    var chartWrap = el('div', 'maa-chart-wrap');
    var canvas = el('canvas', 'maa-canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('tabindex', '0');
    canvas.setAttribute('aria-label', 'Chart candlestick ' + state.symbol +
      ' dengan gambar pola teknikal otomatis. Roda mouse atau cubit untuk zoom, ' +
      'seret untuk geser, klik dua kali untuk reset zoom, tombol + - 0 di keyboard.');
    var readout = el('div', 'maa-readout', 'Sentuh / arahkan ke candle untuk detail OHLC.');
    chartWrap.appendChild(canvas); chartWrap.appendChild(readout);

    var panel = el('div', 'maa-panel');
    panel.setAttribute('aria-live', 'polite');

    var disclaimer = el('p', 'maa-disclaimer', '');
    function refreshDisclaimer() {
      disclaimer.textContent =
      'Analisa teknikal otomatis untuk edukasi, bukan rekomendasi investasi. Sinyal zona BR1/BR2 M1/M5 ' +
      'memakai zona EA yang sama dengan dashboard; sinyal entri plan terfilter M5/M15/M30/H1/H4 adalah kandidat edge. ' +
      'Pola wedge/triangle/channel/Wolfe hanya info deskriptif, ' +
      'bukan sumber sinyal zona, dan skor pola bukan probabilitas menang. Harmonic pattern juga hanya info area reaksi, ' +
      'bukan jaminan pantulan/sinyal. Sinyal hanya muncul bila skor sinyal di atas 70/100 ' +
      '(skor kualitas setup, bukan probabilitas menang). Sinyal zona hanya di M1 dan M5. ' +
      'Target 1R adalah referensi, bukan janji. Statistik plan terfilter M5/M15/M30/H1/H4 tampil di Trade Performance (satuan R). ' +
      'Zona BR1/BR2 hanya ditampilkan di chart M1 dan M5. ' +
      'Analisa dihitung hanya dari candle yang sudah close; candle berjalan hanya info harga. ' +
      'Plan dikunci dari titik awal terbentuknya (dipindai mundur saat klik Analisa AI) sampai target/invalidasi kena atau timeout 96 bar sejak awal; klik lagi mencari plan aktif terbaru dari awalnya. ' +
      (state.symbol === 'BTCUSD'
        ? 'BTCUSD: plan terfilter memakai aturan dari emas, belum terbukti di BTC; zona BTC M1/M5 hanya dari EA zona chart BTCUSD. '
        : '') +
      'Selalu pakai manajemen risiko.';
    }
    refreshDisclaimer();

    root.appendChild(head); root.appendChild(sourceBar); root.appendChild(controls);
    root.appendChild(stepsBox); root.appendChild(chartWrap); root.appendChild(panel);
    root.appendChild(disclaimer);

    function setSource(label, isWarn) {
      if (label && state.symbol === 'BTCUSD' &&
          label.indexOf('belum terbukti di BTC') < 0) {
        label += ' Plan terfilter BTCUSD: ' + BTC_UNTESTED_NOTE + '.';
      }
      state.sourceLabel = label;
      sourceBar.textContent = label;
      // Kuning untuk demo historis DAN data live yang basi — keduanya
      // tidak boleh terbaca sebagai harga segar.
      sourceBar.classList.toggle('is-demo', !!isWarn);
      sourceBar.classList.toggle('is-stale', !!isWarn && /BASI/i.test(label));
      sourceBar.style.display = label ? '' : 'none';
    }
    function fmtAge(ms) {
      var min = Math.max(0, Math.round(ms / 60000));
      if (min < 60) return min + ' menit';
      var jam = Math.floor(min / 60);
      if (jam < 48) return jam + ' jam ' + (min % 60) + ' menit';
      return Math.floor(jam / 24) + ' hari';
    }
    setSource((opts.sourceLabelBySymbol &&
        opts.sourceLabelBySymbol[state.symbol]) || state.sourceLabel,
      /DEMO|belum tersedia/i.test(
        (opts.sourceLabelBySymbol &&
          opts.sourceLabelBySymbol[state.symbol]) || state.sourceLabel));

    function demoCandles(tf) {
      var bySym = opts.demoBySymbol && opts.demoBySymbol[state.symbol];
      if (bySym) {
        if (bySym.dataByTf && bySym.dataByTf[tf]) return bySym.dataByTf[tf];
        if (tf === 'M1') return (bySym.M1 && bySym.M1.length) ? bySym.M1 : [];
        if (tf === 'H4' && bySym.H4 && bySym.H4.length) return bySym.H4;
        if (tf === 'D1' && bySym.D1 && bySym.D1.length) return bySym.D1;
        if (bySym.M5 && bySym.M5.length) return resample(bySym.M5, TF_MINUTES[tf]);
        return [];
      }
      // Demo lama hanya untuk demoSymbol; simbol lain kosong jujur,
      // tidak memakai candle simbol sebelah.
      if (state.symbol !== demoSymbol) return [];
      if (opts.dataByTf && opts.dataByTf[tf]) return opts.dataByTf[tf];
      // M1 demo WAJIB dari sampel M1 asli (opts.demoM1). Sampel demo dasar
      // adalah data M5; me-resample-nya ke 1 menit = mengarang bar, jadi
      // tanpa demoM1 kembalikan [] dan panel jujur bilang data kurang.
      if (tf === 'M1') return (opts.demoM1 && opts.demoM1.length) ? opts.demoM1 : [];
      // H4/D1 demo dari sampel historis panjang tersendiri (demoM5
      // hanya ~12 hari, tidak cukup untuk 240 bar H4/D1).
      if (tf === 'H4' && opts.demoH4 && opts.demoH4.length) return opts.demoH4;
      if (tf === 'D1' && opts.demoD1 && opts.demoD1.length) return opts.demoD1;
      if (opts.demoM5 && opts.demoM5.length) return resample(opts.demoM5, TF_MINUTES[tf]);
      if (opts.candles) return opts.candles;
      return [];
    }

    // v22 hemat D1: cache candle live per TF untuk refresh incremental
    // (?since= hanya bar terbaru, bukan 240 bar tiap menit).
    var liveCandleCache = {}; // kunci simbol|TF
    function loadCandles(tf, seq, incremental) {
      var cacheKey = state.symbol + '|' + tf;
      // Respons hanya berlaku untuk TF yang masih aktif: muatan TF yang
      // sudah ditinggalkan (klik TF lain / refresh basi) dibuang.
      var isCurrent = function () {
        return (seq == null || seq === state.loadSeq) && tf === state.tf;
      };
      if (opts.apiUrl && !opts.demoOnly && typeof fetch === 'function') {
        var cached = incremental ? liveCandleCache[cacheKey] : null;
        var tfMs0 = (TF_MINUTES[tf] || 30) * 60000;
        var since = cached && cached.length >= 60
          ? cached[cached.length - 1].t - tfMs0 : null;
        var url = opts.apiUrl + '?symbol=' + encodeURIComponent(state.symbol) +
          '&tf=' + encodeURIComponent(tf) + '&limit=240' +
          (since !== null ? '&since=' + since : '');
        return fetch(url).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (data) {
          var arr = Array.isArray(data) ? data : data.candles;
          // H4/D1: riwayat live terbangun dari candle H1 tersimpan dan
          // bisa belum 60/240 bar. Terima apa adanya (panel menyebut
          // data terbatas) — jangan fallback demo seolah itu live, dan
          // jangan karang bar yang belum ada.
          var minBars = (tf === 'H4' || tf === 'D1') ? 1 : 60;
          if (!arr) throw new Error('data candle kosong');
          var fresh = arr.map(function (c) {
            return { t: +c.t, o: +c.o, h: +c.h, l: +c.l, c: +c.c };
          });
          var candles = fresh;
          if (since !== null && cached) {
            // Gabung incremental ke cache: bar t sama ditimpa (candle
            // berjalan berubah), urut naik, simpan 240 terakhir.
            var byT = {};
            cached.forEach(function (c) { byT[c.t] = c; });
            fresh.forEach(function (c) { byT[c.t] = c; });
            candles = Object.keys(byT).map(function (k) { return byT[k]; })
              .sort(function (a, b) { return a.t - b.t; }).slice(-240);
            // Celah data (server kehilangan bar di tengah): muat ulang
            // penuh agar tidak ada lubang diam-diam di chart.
            var gap = false;
            for (var gi = 1; gi < candles.length; gi++) {
              if (candles[gi].t - candles[gi - 1].t > tfMs0 * 1.5 &&
                  candles[gi - 1].t >= since) { gap = true; break; }
            }
            if (gap) {
              delete liveCandleCache[cacheKey];
              return loadCandles(tf, seq, false);
            }
          }
          if (candles.length < minBars) throw new Error('data candle kosong');
          liveCandleCache[cacheKey] = candles;
          var latestT = candles[candles.length - 1].t;
          var tfMs = (TF_MINUTES[tf] || 30) * 60000;
          // Jujur soal kebasian: percaya flag stale server, dan cek sendiri
          // umur candle terakhir (> 2x timeframe = basi) sebagai pengaman.
          var isStale = !!(data && data.stale) || (Date.now() - latestT > 2 * tfMs);
          if (isCurrent()) {
            state.dataLive = !isStale;
            if (isStale) {
              setSource('DATA LIVE BASI — candle terakhir ' + fmtTime(latestT) + ' WIB ' +
                '(umur ~' + fmtAge(Date.now() - latestT) + '). EA/chart mungkin mati atau ' +
                'market tutup; analisa dari data terakhir yang tersimpan, bukan harga sekarang.', true);
            } else {
              var upd = data && data.updated_at ? +data.updated_at : latestT;
              var limited = candles.length < 240
                ? ' Riwayat terbatas: ' + candles.length + ' bar dari ideal 240' +
                  (candles.length < 60
                    ? ' — analisa belum bisa jalan sampai minimal 60 bar terkumpul.'
                    : ' — analisa jalan dengan bar yang ada.')
                : '';
              setSource('Data candle live dari server (' + state.symbol + ' ' + tf +
                ') • update terakhir ' + fmtTime(upd) + ' WIB.' + limited,
                candles.length < 60);
            }
          }
          return candles;
        }).catch(function () {
          var demo = demoCandles(tf);
          if (isCurrent()) {
            state.dataLive = false;
            setSource(demo.length
              ? 'DATA DEMO HISTORIS ' + state.symbol +
                ' — endpoint candle belum tersedia / gagal dimuat. Bukan harga live.'
              : 'Data candle ' + state.symbol + ' belum tersedia — EA feeder ' +
                'di chart ' + state.symbol +
                ' belum mengirim / endpoint gagal. Bukan harga live.',
              true);
          }
          return demo;
        });
      }
      if (isCurrent()) state.dataLive = false;
      return Promise.resolve(demoCandles(tf));
    }

    /* Zona M1/M5 tetap live dari dashboard/EA walau plan terkunci:
       analisa segar hanya untuk zona/skor/sinyal zona, lalu plan
       utama terkunci ditimpa balik. Sinyal zona skor>70 yang baru
       muncul selama plan utama belum selesai TETAP tampil terpisah
       (setup baru tidak tertahan pakem rencana utama). Plan
       terfilter yang sedang tampil dipertahankan di sini dan
       diperbarui terpisah oleh refreshFilteredWhileLocked. */
    function overlayFreshZona(lock) {
      if (!zonaVisibleTf(state.tf)) return;
      if (!isLiveMode()) applyZonaResult(demoZonaResult(state.tf), state.tf);
      var fresh = analyze(state.candles, {
        symbol: state.symbol,
        tf: state.tf, zona: state.zona,
        zonaUnavailableReason: state.zonaStatus && state.zonaStatus.reason,
        now: nowMs()
      });
      if (!fresh.ok) return;
      var curFp = state.analysis && state.analysis.filteredPlan;
      fresh.plan = cloneJson(lock.analysis.plan);
      fresh.filteredPlan = cloneJson(curFp || lock.analysis.filteredPlan);
      fresh.filteredSignal = cloneJson(
        (state.analysis && state.analysis.filteredSignal) ||
        lock.analysis.filteredSignal || null);
      fresh.deep = cloneJson(lock.analysis.deep);
      // Bukti layer terkunci dipertahankan, kecuali snapshot lama
      // kosong total (bug zona kosong): pakai bukti segar agar chart
      // tidak kosong selamanya.
      var lockLayers = lock.analysis.evidence &&
        lock.analysis.evidence.layers;
      var lockHasEvidence = lockLayers && Object.keys(lockLayers)
        .some(function (k) { return k !== 'zona' && lockLayers[k]; });
      if (lockHasEvidence) {
        fresh.evidence = cloneJson(lock.analysis.evidence);
      }
      fresh.tradeAnchorT = fresh.lastClosedT;
      fresh.lastClosedT = lock.anchorT;
      fresh.lastClosedCloseT = lock.lockedCloseT;
      state.analysis = fresh;
      state.evidence = fresh.evidence || null;
      if (state.evidence) {
        state.layers = Object.assign({}, state.evidence.layers);
      }
    }
    /* Setup baru selama rencana utama pakem belum TP/invalid:
       kandidat/sinyal plan terfilter dihitung ulang dari candle
       close terbaru (satu aktif per TF, definisi paper yang sama)
       dan ditampilkan terpisah TANPA mengganti plan utama
       terkunci. Sebelumnya filteredPlan ikut membeku di snapshot
       kunci, jadi setup terfilter baru tidak pernah muncul sampai
       plan utama selesai — itu diperbaiki di sini. */
    function refreshFilteredWhileLocked(lock) {
      if (!lock || lock.finished || !FILTERED_TF_MINUTES[state.tf]) {
        return Promise.resolve(false);
      }
      var seq = state.loadSeq, tf = state.tf, sym = state.symbol;
      return Promise.resolve(loadHigherCandles(tf)).then(function (ctxRaw) {
        if (seq !== state.loadSeq || tf !== state.tf ||
            sym !== state.symbol || state.lock !== lock ||
            lock.finished || !state.analysis) return false;
        var ctx = ctxRaw && ctxRaw.higherCandles !== undefined
          ? ctxRaw : { higherCandles: ctxRaw || {}, signalCandles: null };
        var fresh = analyze(state.candles, {
          symbol: sym, tf: tf, zona: state.zona,
          zonaUnavailableReason: state.zonaStatus &&
            state.zonaStatus.reason,
          higherCandles: ctx.higherCandles,
          signalCandles: ctx.signalCandles || state.candles,
          now: nowMs()
        });
        if (!fresh.ok || !fresh.filteredPlan) return false;
        if (ctx.serverSignal) {
          fresh.filteredPlan = applyServerFilteredSignal(
            fresh.filteredPlan, ctx.serverSignal, fresh.price);
          fresh.filteredSignal = fresh.filteredPlan.signal || null;
        }
        var fp = cloneJson(fresh.filteredPlan);
        var sig = fp.signal || null;
        var closed = closedCandles(state.candles, tf, nowMs());
        var anchorI = -1, lastI = closed.length - 1;
        closed.forEach(function (c, i) {
          if (c.t === lock.anchorT) anchorI = i;
        });
        if (fp.points && anchorI >= 0) {
          var startT = sig
            ? (sig.state === 'active' ? sig.entryT : sig.decisionT)
            : fresh.lastClosedT;
          var startI = lastI;
          closed.forEach(function (c, i) {
            if (c.t === startT) startI = i;
          });
          fp.points = [
            { di: startI - anchorI,
              price: sig && sig.state === 'active'
                ? sig.entry : fp.planPrice },
            { di: startI - anchorI + 11, price: fp.target }];
        }
        if (sig && sig.decisionT != null) {
          annotateFilteredPlanOrigin(fp, closed.filter(function (c) {
            return c.t > sig.decisionT;
          }).length);
        }
        state.analysis.filteredPlan = fp;
        state.analysis.filteredSignal = sig;
        if (state.analysis.deep) {
          var fpSec = null;
          state.analysis.deep.sections.forEach(function (sc) {
            if (sc.kind === 'filtered') fpSec = sc;
          });
          if (fpSec) fpSec.items[0] = fp.sentence;
          else state.analysis.deep.sections.unshift({
            kind: 'filtered',
            title: fp.label || FILTERED_PLAN_LABEL,
            items: [fp.sentence] });
        }
        refreshPlanStatuses(state.analysis, state.candles, tf, nowMs());
        draw(state.anim ? state.anim.progress : 1);
        renderPanel();
        return true;
      }).catch(function () { return false; });
    }
    /* Tampilkan kembali plan terkunci TF ini (ganti TF bolak-balik /
       refresh halaman): plan yang sama persis, penanda diperbarui
       dari candle terbaru. Kunci selesai/timeout/tidak nyambung
       tidak direstore — kembali polos dengan catatan jujur. */
    function restoreLock(tf) {
      var lock = loadLock(tf);
      if (!lock || lock.finished) return false;
      var v = validatePlanLock(lock, state.candles, state.symbol, tf, nowMs());
      if (!v.ok) {
        removeStoredLock(tf);
        state.lockNote = 'Plan terkunci ' + tf + ' sebelumnya dibuang (' +
          v.reason + '). Klik Analisa AI untuk analisa baru.';
        return false;
      }
      state.candles = v.merged;
      state.candlesTf = tf;
      state.analysis = cloneJson(lock.analysis);
      state.evidence = state.analysis.evidence || null;
      if (state.evidence) state.layers = Object.assign({}, state.evidence.layers);
      state.analysisRequested = true;
      state.lock = lock;
      state.lockNote = null;
      overlayFreshZona(lock);
      var r = refreshLockedPlan(state.analysis, lock, state.candles, tf, nowMs());
      state.lockAgeBars = r.ageBars;
      if (r.finished) {
        finishLock(r.reason);
        if (r.reason === 'timeout') {
          // Kedaluwarsa sebelum sempat ditampilkan lagi: polos jujur.
          state.lockNote = 'Plan terkunci ' + tf + ' sebelumnya kedaluwarsa ' +
            '(timeout ' + PLAN_LOCK_TIMEOUT_BARS + ' bar). ' +
            'Klik Analisa AI untuk analisa baru.';
          showPlain();
          return false;
        }
      }
      state.closedSig = closedSignature(state.candles, tf);
      state.busy = false;
      analyzeBtn.disabled = false;
      refreshModeUI();
      draw(1);
      renderPanel();
      if (!r.finished) refreshFilteredWhileLocked(lock);
      return true;
    }

    /* Ganti simbol = kembali polos seperti ganti TF: candle/zona/
       analisa/plan simbol lama dibersihkan seketika, muatan lama
       dibuang lewat loadSeq, plan pakem simbol+TF tujuan direstore
       bila ada. Poll zona gabungan mengikuti simbol aktif lewat
       event a1:analyst-symbol (dashboard) — tidak poll dua simbol. */
    function setSymbol(sym) {
      sym = normalizeSymbol(sym);
      if (symbolList.indexOf(sym) < 0 || sym === state.symbol) return;
      if (state.anim) cancelAnimation();
      state.busy = false;
      var seq = ++state.loadSeq;
      state.symbol = sym;
      state.candles = [];
      state.candlesTf = null;
      state.closedSig = null;
      state.zona = null;
      state.zonaStatus = null;
      state.zonaSig = null;
      state.analysis = null;
      state.evidence = null;
      state.analysisRequested = false;
      state.lock = null;
      state.lockAgeBars = 0;
      state.lockNote = null;
      state.view = null; state.priceView = null;
      state.hoverI = null;
      state.loading = true;
      state.dataLive = false;
      higherCache = { key: null, at: 0, data: null };
      analyzeBtn.disabled = true;
      badge.textContent = state.symbol + ' • ' + state.tf;
      canvas.setAttribute('aria-label', 'Chart candlestick ' + state.symbol +
        ' dengan gambar pola teknikal otomatis. Roda mouse atau cubit untuk zoom, ' +
        'seret untuk geser, klik dua kali untuk reset zoom, tombol + - 0 di keyboard.');
      symbolGroup.querySelectorAll('button').forEach(function (b) {
        var on = b.dataset.symbol === sym;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      refreshDisclaimer();
      var demoLabel = opts.sourceLabelBySymbol &&
        opts.sourceLabelBySymbol[sym];
      setSource(demoLabel || ('Memuat candle ' + sym + ' ' + state.tf + '…'),
        !!demoLabel && /DEMO|belum tersedia/i.test(demoLabel));
      if (typeof opts.onSymbolChange === 'function') {
        try { opts.onSymbolChange(sym); } catch (e) {}
      }
      try {
        if (typeof window !== 'undefined') window.A1AnalystSymbol = sym;
        if (typeof document !== 'undefined' && document.dispatchEvent &&
            typeof CustomEvent === 'function') {
          document.dispatchEvent(new CustomEvent('a1:analyst-symbol',
            { detail: { symbol: sym } }));
        }
      } catch (e) {}
      refreshModeUI();
      draw(1);
      renderPlainPanel();
      var tf = state.tf;
      Promise.all([loadCandles(tf, seq), loadDashboardZona(tf)])
        .then(function (pair) {
          if (seq !== state.loadSeq || tf !== state.tf ||
              sym !== state.symbol) return;
          if (pair[1]) applyZonaResult(pair[1], tf);
          state.candles = pair[0];
          state.candlesTf = tf;
          state.loading = false;
          state.view = null; state.priceView = null;
          state.hoverI = null;
          if (!restoreLock(tf)) showPlain();
        }, function () {
          if (seq !== state.loadSeq || sym !== state.symbol) return;
          state.loading = false;
          showPlain();
        });
    }

    function setTf(tf) {
      // Klik/ganti TF kembali ke mode polos; analisa hanya digambar
      // setelah user klik Analisa AI di TF tersebut.
      // Animasi lama dibatalkan bersih; muatan lama yang datang terlambat
      // diabaikan lewat loadSeq, jadi TF terakhir yang menang.
      if (state.anim) cancelAnimation();
      state.busy = false;
      var seq = ++state.loadSeq;
      state.tf = tf;
      // Bersihkan SEKETIKA candle/zona/analisa TF sebelumnya, sebelum
      // data TF baru tiba: tidak ada kedipan zona lama di chart baru,
      // termasuk bila muatan gagal atau lambat.
      state.candles = [];
      state.candlesTf = null;
      state.closedSig = null;
      state.zona = null;
      state.zonaStatus = null;
      state.zonaSig = null;
      state.analysis = null;
      state.evidence = null;
      state.analysisRequested = false;
      state.lock = null;
      state.lockAgeBars = 0;
      state.lockNote = null;
      state.view = null; state.priceView = null;
      state.hoverI = null;
      state.loading = true;
      analyzeBtn.disabled = true;
      refreshStepsText();
      refreshModeUI();
      badge.textContent = state.symbol + ' • ' + tf;
      tfGroup.querySelectorAll('button').forEach(function (b) {
        var on = b.dataset.tf === tf;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      draw(1);
      renderPlainPanel();
      Promise.all([loadCandles(tf, seq), loadDashboardZona(tf)])
        .then(function (pair) {
        var candles = pair[0];
        if (seq !== state.loadSeq || tf !== state.tf) return; // TF ditinggalkan
        if (pair[1]) applyZonaResult(pair[1], tf);
        state.candles = candles;
        state.candlesTf = tf;
        state.loading = false;
        state.view = null; state.priceView = null; // ganti TF/sumber data: zoom kembali ke bawaan
        state.hoverI = null;
        // Ganti TF kembali polos, KECUALI TF ini punya plan terkunci
        // yang belum selesai: plan yang sama ditampilkan lagi.
        if (!restoreLock(tf)) showPlain();
      }, function () {
        if (seq !== state.loadSeq || tf !== state.tf) return;
        state.loading = false;
        showPlain();
      });
    }

    /* ---- animasi "drawing": garis digambar stroke-by-stroke ----
       Untuk klik Analisa AI / api.analyze(), klik/ganti TF, dan autoplay
       sekali saat mount. Auto-refresh, toggle layer, zoom/pan, hover,
       resize = keadaan akhir langsung, tanpa replay. Klik eksplisit
       (Analisa AI / TF) tetap beranimasi walau prefers-reduced-motion;
       autoplay mount menghormatinya. opts.animate=false -> selalu final. */
    function reducedMotion() {
      try {
        return !!(global.matchMedia &&
          global.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) { return false; }
    }
    function cancelAnimation() {
      var anim = state.anim;
      if (!anim) return;
      state.anim = null;
      if (anim.safety) clearTimeout(anim.safety);
      if (anim.rafId != null) {
        if (typeof global.cancelAnimationFrame === 'function') global.cancelAnimationFrame(anim.rafId);
        else clearTimeout(anim.rafId);
      }
      panel.classList.remove('is-drawing');
      state.busy = false;
      analyzeBtn.disabled = false;
      if (anim.resolve) anim.resolve();
    }
    /* Counter skor naik 0 -> skor akhir di seperempat terakhir animasi
       (elemen .maa-count; renderPanel akhir mengembalikan angka final). */
    function updateCounters(progress) {
      if (!panel || typeof panel.querySelectorAll !== 'function') return;
      var t = phase(progress, 0.75, 0.98);
      var nodes = panel.querySelectorAll('.maa-count');
      for (var k = 0; k < nodes.length; k++) {
        var target = Number(nodes[k].getAttribute('data-count'));
        if (isNum(target)) nodes[k].textContent = String(Math.round(target * t));
      }
    }
    function markSteps(progress) {
      var items = stepsBox.querySelectorAll('li');
      var current = Math.min(3, Math.floor(progress * 4));
      items.forEach(function (li, idx) {
        li.className = progress >= 1 || idx < current ? 'is-done'
          : idx === current ? 'is-running' : '';
      });
    }
    /* Candle timeframe besar untuk analisa dalam M15+. Live: ambil dari
       endpoint candle yang sama (H4/D1 di-resample server dari H1,
       W1 di-resample di sini dari D1); demo: data demo per TF.
       Gagal ambil = konteks tidak tersedia (panel jujur), analisa
       tetap jalan. */
    var higherCache = { key: null, at: 0, data: null };
    function fetchCandlesRaw(tf, limit) {
      var url = opts.apiUrl + '?symbol=' + encodeURIComponent(state.symbol) +
        '&tf=' + encodeURIComponent(tf) + '&limit=' + (limit || 240);
      return fetch(url).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (data) {
        var arr = Array.isArray(data) ? data : data.candles;
        if (!arr || arr.length < 60) throw new Error('data candle kosong');
        return arr.map(function (c) {
          return { t: +c.t, o: +c.o, h: +c.h, l: +c.l, c: +c.c };
        });
      });
    }
    function loadHigherCandles(tf) {
      // M5 bukan TF analisa dalam, tetapi kandidat terfilter M5 butuh
      // konteks tren EMA M15/M30 + riwayat sinyalnya sendiri.
      if (!isDeepTf(tf) && tf !== 'M5') {
        return { higherCandles: {}, signalCandles: null };
      }
      var wanted = tf === 'M5' ? ['M15', 'M30'] : DEEP_TFS[tf];
      if (!opts.apiUrl || opts.demoOnly || typeof fetch !== 'function') {
        var demo = {};
        wanted.forEach(function (htf) {
          demo[htf] = htf === 'W1'
            ? resampleWeekly(demoCandles('D1'))
            : demoCandles(htf);
        });
        return { higherCandles: demo, signalCandles: demoCandles(tf),
          serverSignal: opts.serverFilteredSignal || null };
      }
      var key = state.symbol + '|' + tf;
      if (higherCache.key === key && Date.now() - higherCache.at < 55000) {
        return Promise.resolve(higherCache.data);
      }
      var jobs = wanted.map(function (htf) {
        if (htf === 'W1') {
          // Konteks mingguan: resample D1 (Senin UTC). Butuh >=60 bar
          // W1 untuk bacaan, jadi ambil 500 bar D1.
          return fetchCandlesRaw('D1', 500)
            .then(function (cs) { return [htf, resampleWeekly(cs)]; })
            .catch(function () { return [htf, null]; });
        }
        // H4/D1 di-resample server dari candle H1 tersimpan.
        return fetchCandlesRaw(htf)
          .then(function (cs) { return [htf, cs]; })
          .catch(function () { return [htf, null]; });
      });
      if (FILTERED_TF_MINUTES[tf]) {
        jobs.push(fetchCandlesRaw(tf, 500)
          .then(function (cs) { return ['__signal', cs]; })
          .catch(function () { return ['__signal', null]; }));
        // Sinyal aktif paper server (sumber statistik "terbuka"):
        // satu GET kecil per klik/close, ter-cache 55 dtk bersama
        // konteks di atas (hemat request/D1: 1 baris terindeks).
        var activeUrl = opts.apiUrl.replace(/\/candles(\?.*)?$/,
          '/plan-paper/active') + '?symbol=' +
          encodeURIComponent(state.symbol) + '&tf=' + encodeURIComponent(tf);
        jobs.push(fetch(activeUrl).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (d) {
          return ['__serverSignal', d && d.active ? d.active : null];
        }).catch(function () { return ['__serverSignal', null]; }));
      }
      return Promise.all(jobs).then(function (pairs) {
        var out = {}, signalCandles = null, serverSignal = null;
        pairs.forEach(function (p) {
          if (p[0] === '__signal') signalCandles = p[1];
          else if (p[0] === '__serverSignal') serverSignal = p[1];
          else if (p[1] && p[1].length) out[p[0]] = p[1];
        });
        var data = { higherCandles: out, signalCandles: signalCandles,
          serverSignal: serverSignal };
        higherCache = { key: key, at: Date.now(), data: data };
        return data;
      });
    }

    function truncateHigher(higherCandles, uptoT) {
      var out = {};
      Object.keys(higherCandles || {}).forEach(function (htf) {
        var list = higherCandles[htf];
        out[htf] = Array.isArray(list)
          ? list.filter(function (c) { return c.t <= uptoT; }) : list;
      });
      return out;
    }
    function runAnalysis(animate, explicit) {
      // Data TF aktif belum tiba / candle bukan milik TF aktif:
      // jangan analisa (dan jangan tampilkan zona TF lain).
      if (state.loading || state.candlesTf !== state.tf) return Promise.resolve();
      // Klik eksplisit Analisa AI: konteks TF besar diambil segar,
      // tidak memakai cache yang mungkin belum memuat candle close baru.
      if (explicit) higherCache = { key: null, at: 0, data: null };
      var higher = loadHigherCandles(state.tf);
      var zonaJob = zonaVisibleTf(state.tf) && isLiveMode()
        ? loadDashboardZona(state.tf) : Promise.resolve(null);
      if (higher && typeof higher.then === 'function') {
        higher = Promise.all([higher, zonaJob]).then(function (pair) {
          if (pair[1]) applyZonaResult(pair[1], state.tf);
          return pair[0];
        });
        var seq = state.loadSeq, tfAtStart = state.tf;
        state.analysisRequested = true;
        refreshModeUI();
        state.busy = true;
        analyzeBtn.disabled = true;
        return higher.then(function (higherCandles) {
          state.busy = false;
          analyzeBtn.disabled = false;
          if (seq !== state.loadSeq || tfAtStart !== state.tf ||
              !state.analysisRequested) return;
          return doRunAnalysis(animate, explicit, higherCandles);
        }, function () {
          state.busy = false;
          analyzeBtn.disabled = false;
          if (seq !== state.loadSeq || tfAtStart !== state.tf ||
              !state.analysisRequested) return;
          return doRunAnalysis(animate, explicit, { higherCandles: {}, signalCandles: null });
        });
      }
      return doRunAnalysis(animate, explicit, higher);
    }

    function doRunAnalysis(animate, explicit, higherCandles) {
      if (state.loading || state.candlesTf !== state.tf) return Promise.resolve();
      /* Pakem (v23): klik Analisa AI saat plan terkunci TF ini belum
         selesai TIDAK memindai ulang / mengganti origin — plan yang
         sama dianimasikan ulang. Kunci dicari di state lalu storage
         (refresh/ganti TF), divalidasi terhadap candle terbaru, dan
         statusnya diperbarui; hanya bila sudah selesai/timeout atau
         tidak nyambung klik membuat plan baru. */
      if (explicit) {
        var existingLock = (state.lock && state.lock.tf === state.tf &&
            !state.lock.finished) ? state.lock : loadLock(state.tf);
        if (existingLock && !existingLock.finished) {
          var ev = validatePlanLock(existingLock, state.candles,
            state.symbol, state.tf, nowMs());
          if (ev.ok) {
            state.candles = ev.merged;
            state.candlesTf = state.tf;
            state.analysis = cloneJson(existingLock.analysis);
            state.evidence = state.analysis.evidence || null;
            if (state.evidence) {
              state.layers = Object.assign({}, state.evidence.layers);
            }
            state.analysisRequested = true;
            state.lock = existingLock;
            state.lockNote = null;
            overlayFreshZona(existingLock);
            var er = refreshLockedPlan(state.analysis, existingLock,
              state.candles, state.tf, nowMs());
            state.lockAgeBars = er.ageBars;
            if (!er.finished) {
              state.closedSig = closedSignature(state.candles, state.tf);
              // Setup terfilter/zona baru tetap dicari terpisah;
              // rencana utama yang dianimasikan ulang tidak berubah.
              refreshFilteredWhileLocked(existingLock);
              refreshModeUI();
              // Animasi ulang plan yang sama persis.
              var durReuse = isNum(opts.animationMs)
                ? clamp(opts.animationMs, 0, 10000) : 4200;
              if (animate && opts.animate !== false && durReuse > 0) {
                return animateAnalysis(durReuse, true, animate);
              }
              markSteps(1); draw(1); renderPanel();
              return Promise.resolve();
            }
            finishLock(er.reason);
            // Plan lama baru saja terbukti selesai: lanjut membuat
            // plan baru di bawah (satu-satunya jalan ganti plan).
          } else {
            removeStoredLock(state.tf);
            if (state.lock && state.lock.tf === state.tf) state.lock = null;
          }
        }
      }
      state.analysisRequested = true;
      refreshModeUI();
      if (state.busy) {
        // Analisa baru saat animasi jalan: batalkan yang lama, mulai lagi.
        if (animate && state.anim) cancelAnimation();
        else return Promise.resolve();
      }
      if (explicit) {
        // Analisa baru: jendela 240 bar terakhir seperti muatan segar.
        // Kunci lama diganti kunci plan aktif terbaru — dicari dari
        // AWAL plan itu terbentuk, bukan dikunci ulang di tengah.
        state.candles = state.candles.slice(-240);
        state.view = null; state.priceView = null;
        state.lockNote = null;
      }
      if (!isLiveMode()) applyZonaResult(demoZonaResult(state.tf), state.tf);
      else if (!zonaVisibleTf(state.tf)) state.zona = null;
      var ctx = higherCandles && higherCandles.higherCandles !== undefined
        ? higherCandles : { higherCandles: higherCandles || {}, signalCandles: null };
      var currentAnalysis = analyze(state.candles, {
        symbol: state.symbol,
        tf: state.tf, zona: state.zona,
        zonaUnavailableReason: state.zonaStatus && state.zonaStatus.reason,
        higherCandles: ctx.higherCandles,
        signalCandles: ctx.signalCandles || state.candles,
        now: nowMs()
      });
      if (ctx.serverSignal && currentAnalysis.filteredPlan) {
        currentAnalysis.filteredPlan = applyServerFilteredSignal(
          currentAnalysis.filteredPlan, ctx.serverSignal,
          currentAnalysis.price);
        currentAnalysis.filteredSignal =
          currentAnalysis.filteredPlan.signal || null;
        if (currentAnalysis.deep) {
          currentAnalysis.deep.sections.forEach(function (sc) {
            if (sc.kind === 'filtered') {
              sc.items[0] = currentAnalysis.filteredPlan.sentence;
            }
          });
        }
      }
      state.analysis = currentAnalysis;
      /* Tanda candle close SAAT analisa ini dibuat. Refresh berikutnya
         membandingkan tanda candle close baru terhadap tanda tersimpan
         ini — bukan menghitung ulang tanda lama dengan jam sekarang,
         karena candle berjalan lama yang baru saja close akan terbaca
         sudah close di kedua sisi dan analisa tidak pernah berubah. */
      state.closedSig = closedSignature(state.candles, state.tf);
      if (explicit || !state.lock) {
        // Pindai mundur ke titik awal episode plan yang sedang aktif
        // (atau terakhir selesai): snapshot dikunci dari bar awal
        // terbentuknya, status dilacak sejak bar itu — klik di
        // tengah plan tidak memulai plan baru dari tengah.
        var closedNow = closedCandles(state.candles, state.tf, nowMs());
        var lastClosedI = closedNow.length - 1;
        var durMs = (TF_DURATION_MINUTES[state.tf] || 0) * 60000;
        var ep = currentAnalysis.ok ? findPlanOrigin(
          state.candles, state.tf, function (idx, closed) {
            if (idx === lastClosedI) return currentAnalysis;
            var win = closed.slice(Math.max(0, idx - 239), idx + 1);
            var hist = analyze(win, {
              symbol: state.symbol,
              tf: state.tf,
              zona: zonaVisibleTf(state.tf) && isLiveMode() ? null : undefined,
              demoZona: zonaVisibleTf(state.tf) && !isLiveMode(),
              zonaUnavailableReason: state.zonaStatus &&
                state.zonaStatus.reason,
              // Konteks TF besar dipotong per bar historis: memakai
              // konteks hari ini untuk bar lama membuat kandidat
              // historis berubah tiap candle baru (origin bergeser).
              higherCandles: truncateHigher(ctx.higherCandles,
                closed[idx].t),
              now: closed[idx].t + durMs,
              decisionClose: closed[idx].t + durMs,
              planScanOnly: true, skipFilteredSignal: true
            });
            // Zona historis live tidak tersedia dari dashboard: arah
            // episode M1/M5 dibaca dari struktur bar itu (zona live
            // tetap yang tampil; ini hanya mencari awal episodenya).
            if (hist.ok && zonaVisibleTf(state.tf) &&
                (!hist.plan || !hist.plan.direction)) {
              hist.zonaSignal.waitedDirection =
                hist.structure && hist.structure.bias === 'Bullish' ? 'BUY'
                : hist.structure && hist.structure.bias === 'Bearish' ? 'SELL'
                : hist.trend === 'naik' ? 'BUY'
                : hist.trend === 'turun' ? 'SELL' : null;
              hist.plan = buildPlan(hist);
            }
            return hist;
          }, nowMs()) : null;
        if (ep && ep.ageBars > 0) {
          var originWin = closedNow.slice(
            Math.max(0, ep.originI - 239), ep.originI + 1);
          var originAnalysis = analyze(originWin, {
            symbol: state.symbol,
            tf: state.tf,
            zona: zonaVisibleTf(state.tf) && isLiveMode() ? null : undefined,
            demoZona: zonaVisibleTf(state.tf) && !isLiveMode(),
            zonaUnavailableReason: state.zonaStatus &&
              state.zonaStatus.reason,
            higherCandles: truncateHigher(ctx.higherCandles, ep.originT),
            signalCandles: (ctx.signalCandles || state.candles)
              .filter(function (c) { return c.t <= ep.originT; }),
            now: ep.originCloseT, decisionClose: ep.originCloseT
          });
          if (originAnalysis.ok && originAnalysis.plan &&
              originAnalysis.plan.direction === ep.direction) {
            // Plan terfilter titik awalnya bar keputusan kandidat
            // (deteksi dari candle terbaru, sama seperti paper):
            // tempelkan ke snapshot awal dengan umur/sisa konfirmasi
            // jujur, panah berjangkar di bar keputusan/entry.
            if (currentAnalysis.filteredPlan) {
              var fpNow = cloneJson(currentAnalysis.filteredPlan);
              var fpSig = fpNow.signal || null;
              var fpStartT = fpSig
                ? (fpSig.state === 'active' ? fpSig.entryT : fpSig.decisionT)
                : currentAnalysis.lastClosedT;
              var fpStartI = lastClosedI;
              closedNow.forEach(function (c, ci) {
                if (c.t === fpStartT) fpStartI = ci;
              });
              if (fpNow.points) {
                fpNow.points = [
                  { di: fpStartI - ep.originI,
                    price: fpSig && fpSig.state === 'active'
                      ? fpSig.entry : fpNow.planPrice },
                  { di: fpStartI - ep.originI + 11, price: fpNow.target }];
              }
              var fpDecisionI = lastClosedI;
              if (fpSig) {
                closedNow.forEach(function (c, ci) {
                  if (c.t === fpSig.decisionT) fpDecisionI = ci;
                });
              }
              annotateFilteredPlanOrigin(fpNow, lastClosedI - fpDecisionI);
              originAnalysis.filteredPlan = fpNow;
              originAnalysis.filteredSignal = fpSig;
              if (originAnalysis.deep) {
                var fpSec = null;
                originAnalysis.deep.sections.forEach(function (sc) {
                  if (sc.kind === 'filtered') fpSec = sc;
                });
                if (fpSec) fpSec.items[0] = fpNow.sentence;
                else originAnalysis.deep.sections.unshift({
                  kind: 'filtered',
                  title: fpNow.label || FILTERED_PLAN_LABEL,
                  items: [fpNow.sentence] });
              }
            }
            state.analysis = originAnalysis;
          } else {
            ep = null; // snapshot awal tidak konsisten: jangan karang
          }
        }
        if (ep && ep.ageBars === 0 && state.analysis.filteredPlan) {
          annotateFilteredPlanOrigin(state.analysis.filteredPlan, 0);
        }
        var newLock = makePlanLock(state.analysis, state.symbol, state.tf,
          ep || { originT: state.analysis.lastClosedT,
            originCloseT: state.analysis.lastClosedCloseT,
            openedT: currentAnalysis.lastClosedT, ageBars: 0,
            outsideHistory: false });
        state.lock = newLock;
        state.lockAgeBars = ep ? ep.ageBars : 0;
        if (newLock) {
          saveLock(newLock);
          // Zona M1/M5 tetap live dashboard di atas snapshot awal.
          if (ep && ep.ageBars > 0) overlayFreshZona(newLock);
          // Status sejak bar awal: target/invalidasi yang sudah kena
          // sebelum klik tampil selesai/batal, bukan plan aktif baru.
          var lr0 = refreshLockedPlan(state.analysis, newLock,
            state.candles, state.tf, nowMs());
          state.lockAgeBars = lr0.ageBars;
          if (lr0.finished) finishLock(lr0.reason);
        }
      }
      state.evidence = state.analysis.evidence || null;
      if (state.evidence) state.layers = Object.assign({}, state.evidence.layers);
      var duration = isNum(opts.animationMs) ? clamp(opts.animationMs, 0, 10000) : 4200;
      return animateAnalysis(duration, explicit, animate);
    }
    function animateAnalysis(duration, explicit, animate) {
      // Klik eksplisit user selalu beranimasi (dia yang meminta);
      // autoplay load awal menghormati prefers-reduced-motion.
      var doAnim = !!animate && opts.animate !== false && duration > 0 &&
        (!!explicit || !reducedMotion());
      if (!doAnim) {
        markSteps(1);
        draw(1);
        renderPanel();
        return Promise.resolve();
      }
      state.busy = true;
      analyzeBtn.disabled = true;
      renderPanel(); // panel terisi sejak awal (meredup selama drawing)
      panel.classList.add('is-drawing');
      markSteps(0);
      draw(0);
      return new Promise(function (resolve) {
        var anim = { start: null, duration: duration, progress: 0, rafId: null, resolve: resolve };
        state.anim = anim;
        var raf = typeof global.requestAnimationFrame === 'function'
          ? global.requestAnimationFrame.bind(global)
          : function (cb) { return setTimeout(function () { cb(Date.now()); }, 16); };
        var finish = function () {
          if (state.anim !== anim) return;
          state.anim = null;
          if (anim.safety) clearTimeout(anim.safety);
          panel.classList.remove('is-drawing');
          markSteps(1);
          draw(1);
          renderPanel();
          state.busy = false;
          analyzeBtn.disabled = false;
          resolve();
        };
        var frame = function (ts) {
          if (state.anim !== anim) return; // sudah dibatalkan
          if (anim.start == null) anim.start = ts;
          anim.progress = clamp((ts - anim.start) / anim.duration, 0, 1);
          markSteps(anim.progress);
          draw(anim.progress);
          updateCounters(anim.progress);
          if (anim.progress < 1) { anim.rafId = raf(frame); return; }
          finish();
        };
        // Pengaman: rAF bisa tidak pernah jalan (tab/iframe tersembunyi) —
        // jangan sampai tombol terkunci dan chart kosong selamanya.
        anim.safety = setTimeout(finish, duration + 600);
        anim.rafId = raf(frame);
      });
    }

    /* ---------- viewport zoom/pan ----------
       Jendela candle terlihat [start, end). Bawaan (view=null): bar
       terakhir sebanyak 120 (HP) / 170 (layar lebar) seperti sebelum ada
       zoom; Reset kembali ke situ. Zoom keluar bisa sampai semua bar,
       zoom masuk minimal 24 bar. Jangkar tombol = tepi kanan (bar
       terakhir tetap terlihat, konvensi chart trading); roda mouse =
       bar di bawah kursor; cubit = bar di titik tengah cubitan. */
    var MIN_VIEW_BARS = 24;
    function effectiveView() {
      var total = state.candles.length;
      if (!total) return { start: 0, end: 0, count: 0, total: 0 };
      var wrapW = chartWrap.clientWidth || 360;
      var minCount = Math.min(MIN_VIEW_BARS, total);
      var count = state.view
        ? clamp(Math.round(state.view.end - state.view.start), minCount, total)
        : Math.min(total, wrapW < 520 ? 120 : 170);
      var end = state.view ? clamp(Math.round(state.view.end), count, total) : total;
      return { start: end - count, end: end, count: count, total: total,
        priceMin: state.priceView ? state.priceView.min : null,
        priceMax: state.priceView ? state.priceView.max : null,
        atLatest: end >= total };
    }
    function applyView(start, count) {
      var total = state.candles.length;
      if (!total) return;
      count = clamp(Math.round(count), Math.min(MIN_VIEW_BARS, total), total);
      start = clamp(Math.round(start), 0, total - count);
      state.view = { start: start, end: start + count };
      draw(state.anim ? state.anim.progress : 1);
    }
    function zoomBy(factor, anchorIdx, baseView) {
      var v = baseView || effectiveView();
      if (!v.total) return;
      var newCount = clamp(Math.round(v.count * factor),
        Math.min(MIN_VIEW_BARS, v.total), v.total);
      var anchor = anchorIdx == null ? v.end : anchorIdx;
      var frac = v.count ? (anchor - v.start) / v.count : 1;
      applyView(Math.round(anchor - frac * newCount), newCount);
    }
    /* Pan vertikal: geser skala harga beku sebesar dy piksel dari
       skala awal seretan (base). Seret ke bawah = candle ikut turun
       (min/max naik). Dibatasi agar tidak hilang tanpa batas:
       pusat skala tetap dalam rentang data +/- satu rentang skala. */
    function applyPricePan(dyPx, base, geom) {
      var g = geom || state._geom;
      if (!base || !g || !(g.plotH > 0)) return;
      var range = base.max - base.min;
      if (!(range > 0)) return;
      var shift = dyPx * range / g.plotH;
      var min = base.min + shift, max = base.max + shift;
      if (isNum(g.dataMin) && isNum(g.dataMax)) {
        var center = (min + max) / 2;
        var lo = g.dataMin - range, hi = g.dataMax + range;
        var clamped = clamp(center, lo, hi);
        min += clamped - center; max += clamped - center;
      }
      state.priceView = { min: min, max: max };
    }
    function resetZoom() {
      state.view = null; state.priceView = null;
      draw(state.anim ? state.anim.progress : 1);
    }
    function updateViewHint(v) {
      if (!v.total) { viewHint.textContent = ''; liveBtn.style.display = 'none'; return; }
      liveBtn.style.display = (v.end < v.total || state.priceView) ? '' : 'none';
      var fmtDay = function (t) {
        return new Date(t).toLocaleDateString('id-ID',
          { day: '2-digit', month: 'short', timeZone: 'Asia/Jakarta' });
      };
      var text = v.count + ' bar • ' + fmtDay(state.candles[v.start].t) +
        ' – ' + fmtDay(state.candles[v.end - 1].t) +
        (v.end < v.total ? ' • riwayat' : '') +
        (state.priceView ? ' • skala harga manual' : '') +
        ' • seret untuk geser atas-bawah-kiri-kanan';
      if (viewHint.textContent !== text) viewHint.textContent = text;
    }

    /* ---------- gambar chart ---------- */
    // Sub-progress satu fase animasi, dengan easing easeInOut.
    // Lonceng kamera: masuk 45-68%, tahan sampai 86%, keluar sampai 100%.
    function camBell(p) { return phase(p, 0.45, 0.68) * (1 - phase(p, 0.86, 1)); }
    function textW(ctx, txt) {
      return typeof ctx.measureText === 'function' ? ctx.measureText(txt).width : txt.length * 6;
    }
    function phase(p, from, to) {
      var t = clamp((p - from) / (to - from), 0, 1);
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    }
    // Garis parsial: ujung akhir di-lerp sesuai prog; kembalikan titik pena.
    function partialSeg(ctx, x1, y1, x2, y2, prog) {
      if (prog <= 0) return null;
      var ex = x1 + (x2 - x1) * prog, ey = y1 + (y2 - y1) * prog;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(ex, ey); ctx.stroke();
      return prog < 1 ? { x: ex, y: ey } : null;
    }
    function penTip(ctx, tip, color) {
      if (!tip) return;
      ctx.save();
      ctx.shadowColor = color; ctx.shadowBlur = 12;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 1.8, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    // progress 0..1 animasi drawing; tanpa argumen = keadaan akhir (1),
    // jadi semua pemanggil lama (hover/resize/toggle) tidak berubah.
    function draw(progress) {
      var prog = progress == null ? 1 : clamp(progress, 0, 1);
      var p1 = phase(prog, 0, 0.25);    // baca candle: scan + EMA/RSI
      var p2 = phase(prog, 0.25, 0.5);  // swing & zigzag
      var p3 = phase(prog, 0.5, 0.75);  // pola (info) + zona + S/R
      var p4 = phase(prog, 0.75, 1);    // sinyal zona
      state._penTips = [];
      // Isolasi per TF: candle/analisa/zona TF lain tidak digambar
      // di chart TF aktif, apa pun jalur state-nya.
      var candles = state.candlesTf === state.tf ? state.candles : [];
      var a = state.analysisRequested ? currentAnalysis() : null;
      var zonaAktif = currentZona();
      var wrapW = chartWrap.clientWidth || 360;
      var cssH = wrapW < 520 ? 430 : 520;
      var dpr = Math.min(2, global.devicePixelRatio || 1);
      canvas.style.width = wrapW + 'px';
      canvas.style.height = cssH + 'px';
      canvas.width = Math.round(wrapW * dpr);
      canvas.height = Math.round(cssH * dpr);
      var ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#050914';
      ctx.fillRect(0, 0, wrapW, cssH);
      if (!candles.length) {
        ctx.fillStyle = '#7f98a9'; ctx.font = '13px system-ui, sans-serif';
        ctx.fillText(state.loading
          ? 'Memuat candle ' + state.tf + '…'
          : 'Tidak ada data candle ' + state.tf + '.', 16, 32);
        return;
      }
      var view = effectiveView();
      var start = view.start, end = view.end, visible = view.count;
      var atLatest = end >= candles.length;
      updateViewHint(view);
      // Ruang proyeksi di kanan menyusut mengikuti zoom agar saat zoom
      // masuk penuh (24 bar) chart tidak separuh kosong.
      var future = clamp(Math.round(visible / 6), 4, 20);
      // Sumbu harga BTC lebih lebar: "97,123.45" tidak terpotong.
      var axisW = state.symbol === 'BTCUSD' ? 76 : 62,
        timeH = 20, padL = 6, padT = 10;
      var plotW = wrapW - axisW - padL;
      var paneCount = a ? ((state.layers.rsi ? 1 : 0) + (state.layers.macd ? 1 : 0)) : 0;
      var paneH = paneCount === 2 ? Math.round(cssH * 0.13)
        : paneCount === 1 ? Math.round(cssH * 0.17) : 0;
      var rsiH = state.layers.rsi ? paneH : 0;
      var macdH = state.layers.macd ? paneH : 0;
      var plotH = cssH - timeH - padT - paneCount * (paneH + 14);
      var stepX = plotW / (visible + future);
      var x = function (i) { return padL + (i - start + 0.5) * stepX; };

      // Skala harga dari bar yang TERLIHAT saja. Level trade ikut masuk
      // skala hanya bila jendela menempel bar terakhir (trade idea ada di
      // sana); saat menggeser ke riwayat, skala murni bar terlihat agar
      // candle lama tidak gepeng oleh target/stop yang jauh.
      var minP = Infinity, maxP = -Infinity, i, c;
      for (i = start; i < end; i++) {
        minP = Math.min(minP, candles[i].l); maxP = Math.max(maxP, candles[i].h);
      }
      if (a && a.trade && state.layers.zona && atLatest) {
        minP = Math.min(minP, a.trade.stop, a.trade.target);
        maxP = Math.max(maxP, a.trade.stop, a.trade.target);
      }
      // PRZ harmonic (info) ikut skala hanya bila tidak terlalu jauh dari
      // rentang terlihat, agar proyeksi Crab/Shark yang jauh tidak
      // menggepengkan candle; gambarnya tetap ter-clip rapi bila di luar.
      if (a && a.harmonic && a.harmonic.status !== 'none' && state.layers.harmonic && atLatest) {
        var range0 = maxP - minP, hPrz = a.harmonic.prz;
        if (hPrz.bottom > minP - range0 * 0.6 && hPrz.top < maxP + range0 * 0.6) {
          minP = Math.min(minP, hPrz.bottom);
          maxP = Math.max(maxP, hPrz.top);
        }
      }
      var padP = (maxP - minP) * 0.07 || 1;
      minP -= padP; maxP += padP;
      // v43 pan vertikal: skala manual user menang atas auto-fit.
      if (state.priceView) { minP = state.priceView.min; maxP = state.priceView.max; }
      // Kamera sinematik (hanya selama animasi): skala harga mengerucut ke
      // zona aktif/terdekat + level trade, lalu melebar lagi ke skala penuh.
      if (prog < 1 && !state.priceView && a && a.zonaSignal && atLatest && state.layers.zona && isNum(a.atr)) {
        var camZone = a.zonaSignal.activeZone || a.zonaSignal.nearest;
        var camK = camBell(prog);
        if (camZone && camK > 0 && camZone.distance <= 4 * a.atr) {
          var czw = camZone.top - camZone.bottom;
          var fLo = camZone.bottom - czw * 1.4, fHi = camZone.top + czw * 1.4;
          if (a.trade) {
            fLo = Math.min(fLo, a.trade.stop - czw * 0.2);
            fHi = Math.max(fHi, a.trade.target + czw * 0.2);
          }
          var lpc = candles[candles.length - 1].c;
          fLo = Math.max(Math.min(fLo, lpc - a.atr * 0.6), minP);
          fHi = Math.min(Math.max(fHi, lpc + a.atr * 0.6), maxP);
          if (fHi - fLo > 0) {
            minP += (fLo - minP) * camK;
            maxP += (fHi - maxP) * camK;
          }
        }
      }
      var y = function (p) { return padT + (1 - (p - minP) / (maxP - minP)) * plotH; };

      // grid + sumbu harga
      ctx.font = '10px ui-monospace, monospace';
      for (var g = 0; g <= 5; g++) {
        var p = minP + (maxP - minP) * g / 5, gy = y(p);
        ctx.strokeStyle = 'rgba(90,135,158,.13)';
        ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(padL + plotW, gy); ctx.stroke();
        ctx.fillStyle = '#7f98a9';
        ctx.fillText(fmt(p), padL + plotW + 6, gy + 3);
      }
      // sumbu waktu
      ctx.fillStyle = '#64798b';
      var labelEvery = Math.max(1, Math.ceil(visible / (wrapW < 520 ? 4 : 6)));
      for (i = start; i < end; i += labelEvery) {
        var d = new Date(candles[i].t);
        var lab = d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' });
        ctx.fillText(lab, clamp(x(i) - 18, padL, padL + plotW - 52), cssH - 6);
      }

      var lastI = candles.length - 1;
      /* Jangkar gambar analisa = candle CLOSE terakhir. Analisa dihitung
         dari candle close (prefix state.candles), jadi indeksnya sejajar
         chart; candle berjalan di ujung kanan hanya info harga dan
         tidak menggeser panah plan/trade/pola. */
      var aLastI = lastI;
      if (a && a.candles && a.candles.length) {
        var aOffset = 0, anchorFound = false;
        for (var ai = 0; ai < candles.length; ai++) {
          if (a.lastClosedT != null && candles[ai].t === a.lastClosedT) {
            aLastI = ai; anchorFound = true; break;
          }
          if (candles[ai].t === a.candles[0].t) aOffset = ai;
        }
        if (!anchorFound) {
          aLastI = clamp(aOffset + a.candles.length - 1, 0, lastI);
        }
      }
      var forming = formingCandle(candles, state.tf, nowMs());
      var formingI = forming ? lastI : -1;
      // Semua gambar plot di-clip ke persegi plot: garis pola/fibo/zona/
      // label tidak boleh tumpah ke sumbu harga, pane, atau sumbu waktu
      // saat zoom/pan. Label sumbu & harga terakhir digambar di luar clip.
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, plotW, plotH);
      ctx.clip();
      // Mode polos (a null): hanya candle + zona, marker Break tidak
      // tampil. Break baru digambar sesudah user klik Analisa AI.
      if (zonaAktif && (!a || state.layers.zona)) drawZona(ctx, zonaAktif, x, y, start, end - 1, padL, plotW, padT, plotH, minP, maxP, a ? phase(p3, 0, 0.7) : 1, !!a);
      var zones = global.MATARY_AI_ZONES;
      if (Array.isArray(zones)) {
        zones.forEach(function (z) {
          // Hook zona manual juga terisolasi: hanya zona bertanda TF
          // yang sama dengan chart aktif yang digambar.
          if (!zonaVisibleTf(state.tf) || !z || z.tf !== state.tf) return;
          if (!isNum(z.top) || !isNum(z.bottom)) return;
          var zw = plotW * (a ? phase(p3, 0, 0.7) : 1);
          if (zw <= 0) return;
          ctx.fillStyle = /BR1/i.test(z.label || '') ? 'rgba(241,197,107,.13)' : 'rgba(66,217,237,.12)';
          ctx.fillRect(padL, y(z.top), zw, Math.max(2, y(z.bottom) - y(z.top)));
          ctx.globalAlpha = a ? phase(p3, 0.4, 1) : 1;
          ctx.fillStyle = '#d6e5ee';
          ctx.fillText((z.label || 'ZONA') + ' • ' + z.tf + ' ' + fmt(z.bottom) + '–' + fmt(z.top), padL + 6, y(z.top) - 4);
          ctx.globalAlpha = 1;
        });
      }

      // SMC: FVG + Order Block (kotak di bawah candle, fase 3 wipe)
      if (a && state.layers.smc && a.smc) drawSmc(ctx, a, x, y, start, padL, plotW, p3);

      // zona risiko/reward + garis pola (di bawah candle agar candle tetap terbaca)
      if (a && a.top && state.layers.pola) drawPattern(ctx, a, x, y, start, aLastI, future, padL, plotW, p3, phase(prog, 0.92, 1));

      // candle (selama fase scan: yang belum disapu redup, menyala saat dilewati pita)
      var bw = Math.max(1, Math.min(9, stepX * 0.68));
      var scanX = padL + plotW * p1;
      var revealing = prog < 1 && p1 < 1;
      for (i = start; i < end; i++) {
        c = candles[i];
        // Candle berjalan digambar redup: terlihat sebagai info harga,
        // jelas belum close dan tidak masuk perhitungan analisa.
        ctx.globalAlpha = (revealing ? 0.14 + 0.86 * clamp((scanX - x(i)) / 36, 0, 1) : 1) *
          (i === formingI ? 0.45 : 1);
        var up = c.c >= c.o;
        ctx.strokeStyle = up ? '#2ebd85' : '#e5484d';
        ctx.fillStyle = up ? '#2ebd85' : '#e5484d';
        ctx.beginPath(); ctx.moveTo(x(i), y(c.h)); ctx.lineTo(x(i), y(c.l)); ctx.stroke();
        var top = y(Math.max(c.o, c.c)), bot = y(Math.min(c.o, c.c));
        ctx.fillRect(x(i) - bw / 2, top, bw, Math.max(1, bot - top));
      }
      ctx.globalAlpha = 1;

      // Fase 1: pita scan bercahaya menyapu kiri->kanan di atas candle.
      if (prog < 1 && p1 > 0 && p1 < 1) {
        var bandW = Math.min(78, scanX - padL);
        if (typeof ctx.createLinearGradient === 'function') {
          var gr = ctx.createLinearGradient(scanX - 78, 0, scanX, 0);
          gr.addColorStop(0, 'rgba(57,232,255,0)');
          gr.addColorStop(1, 'rgba(57,232,255,.17)');
          ctx.fillStyle = gr;
        } else ctx.fillStyle = 'rgba(57,232,255,.08)';
        ctx.fillRect(scanX - bandW, padT, bandW, plotH);
        ctx.save();
        ctx.shadowColor = '#39e8ff'; ctx.shadowBlur = 10;
        ctx.strokeStyle = 'rgba(57,232,255,.9)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(scanX, padT); ctx.lineTo(scanX, padT + plotH); ctx.stroke();
        ctx.restore();
        ctx.lineWidth = 1;
      }

      if (a && state.layers.ema) {
        drawLine(ctx, a.ema20, start, end, x, y, '#f5c451', 1.2, p1);
        drawLine(ctx, a.ema50, start, end, x, y, '#39e8ff', 1.2, p1);
        ctx.globalAlpha = p1;
        ctx.fillStyle = '#f5c451'; ctx.fillText('EMA20', padL + 6, padT + 12);
        ctx.fillStyle = '#39e8ff'; ctx.fillText('EMA50', padL + 52, padT + 12);
        ctx.globalAlpha = 1;
      }

      if (a && state.layers.bb && a.bollinger) {
        var bbProg = phase(p3, 0, 0.8);
        drawLine(ctx, a.bollinger.upper, start, end, x, y, 'rgba(241,197,107,.75)', 1, bbProg);
        drawLine(ctx, a.bollinger.mid, start, end, x, y, 'rgba(241,197,107,.4)', 1, bbProg);
        drawLine(ctx, a.bollinger.lower, start, end, x, y, 'rgba(241,197,107,.75)', 1, bbProg);
        ctx.globalAlpha = bbProg;
        ctx.fillStyle = '#f1c56b'; ctx.fillText('BB20', padL + 104, padT + 12);
        ctx.globalAlpha = 1;
      }

      if (a && state.layers.sr && a.evidence) {
        if (a.evidence.sr.support) drawLevel(ctx, a.sr.support, '#2ebd85', 'S', x, y, start, aLastI + future, padL, plotW, phase(p3, 0.45, 1));
        if (a.evidence.sr.resistance) drawLevel(ctx, a.sr.resistance, '#e5484d', 'R', x, y, start, aLastI + future, padL, plotW, phase(p3, 0.6, 1));
      }

      // Level likuiditas analisa dalam M15+: hanya yang disebut narasi.
      if (a && a.deep && a.evidence && a.evidence.liquidity) {
        a.deep.drawnLevels.forEach(function (lv, idx) {
          drawLevel(ctx, { price: lv.price, touches: lv.count },
            lv.type === 'H' ? '#ffd98a' : '#8ff0c6',
            'Likuiditas ' + lv.kind, x, y, start, aLastI + future,
            padL, plotW, phase(p3, 0.35 + idx * 0.15, 1));
        });
      }

      if (a && state.layers.swing && p2 > 0) {
        var visSwings = a.swings.filter(function (sw) { return sw.i >= start && sw.i < end; });
        // Garis zigzag penghubung digambar progresif mengikuti marker.
        if (visSwings.length > 1) {
          var segTotal = visSwings.length - 1;
          var segFloat = p2 * segTotal;
          ctx.strokeStyle = 'rgba(214,229,238,.35)'; ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(x(visSwings[0].i), y(visSwings[0].price));
          for (var si = 1; si < visSwings.length; si++) {
            var segProg = clamp(segFloat - (si - 1), 0, 1);
            if (segProg <= 0) break;
            var sx1 = x(visSwings[si - 1].i), sy1 = y(visSwings[si - 1].price);
            var sx2 = x(visSwings[si].i), sy2 = y(visSwings[si].price);
            ctx.lineTo(sx1 + (sx2 - sx1) * segProg, sy1 + (sy2 - sy1) * segProg);
            if (segProg < 1) {
              state._penTips.push({ x: sx1 + (sx2 - sx1) * segProg, y: sy1 + (sy2 - sy1) * segProg, color: '#d6e5ee' });
            }
          }
          ctx.stroke(); ctx.lineWidth = 1;
        }
        ctx.font = '9px ui-monospace, monospace';
        visSwings.forEach(function (sw, idx) {
          var local = phase(p2, idx / Math.max(1, visSwings.length), (idx + 1) / Math.max(1, visSwings.length));
          if (local <= 0) return;
          ctx.globalAlpha = local;
          ctx.fillStyle = sw.type === 'H' ? '#ff9aa5' : '#8ff0c6';
          ctx.beginPath();
          ctx.arc(x(sw.i), y(sw.price), 2.6 * (0.4 + 0.6 * local), 0, Math.PI * 2);
          ctx.fill();
          ctx.fillText(sw.type, x(sw.i) - 3, y(sw.price) + (sw.type === 'H' ? -7 : 14));
          ctx.globalAlpha = 1;
        });
      }

      if (a && state.layers.fibo && a.fibo) {
        drawFibo(ctx, a, x, y, start, padL, plotW, minP, maxP, phase(p3, 0.15, 1));
      }
      if (a && a.evidence && a.evidence.candle && a.candlePatterns) {
        drawCandlePatterns(ctx, a, candles, x, y, start, end, phase(prog, 0.4, 0.75));
      }
      if (a && state.layers.smc && a.smc && a.smc.sweep &&
          a.evidence && a.evidence.smc.sweep) {
        drawSweep(ctx, a.smc.sweep, x, y, start, end, phase(p3, 0.5, 1));
      }

      if (a && state.layers.harmonic) {
        drawHarmonic(ctx, a, x, y, start, end, aLastI, future, padL, plotW,
          phase(p3, 0.1, 1), phase(prog, 0.9, 1));
      }
      if (a && state.layers.elliott) {
        drawElliott(ctx, a, x, y, start, end, padL, plotW, phase(p3, 0.1, 1));
      }

      // Panah arah plan analisa: hanya sesudah klik Analisa AI (a ada)
      // dan jendela menempel bar terakhir; mode polos tanpa panah.
      if (a && atLatest) {
        drawPlan(ctx, a, x, y, aLastI, padL, plotW, padT, plotH, phase(prog, 0.7, 1));
      }

      // Sinyal zona menempel di bar terakhir: hanya digambar bila jendela
      // mencapai bar terakhir, agar labelnya tidak melayang saat pan.
      // Mengikuti layer BR1/BR2 (sumber sinyal), bukan layer Pola.
      if (a && a.trade && state.layers.zona && atLatest) {
        // Sinyal zona segar selama plan utama terkunci berjangkar di
        // bar close terbarunya sendiri, bukan bar awal plan.
        var tradeI = aLastI;
        if (a.tradeAnchorT != null) {
          for (var ti = candles.length - 1; ti >= 0; ti--) {
            if (candles[ti].t === a.tradeAnchorT) { tradeI = ti; break; }
          }
        }
        drawTrade(ctx, a, x, y, tradeI, future, padL, plotW, p4);
        drawConfluenceChips(ctx, a, padL, padT, plotW, p4);
        drawSignalFx(ctx, a, candles[tradeI], x, y, tradeI, padL, plotW, padT, plotH, prog, p4);
      }

      // harga terakhir (garis di dalam clip, label sumbu di luar clip;
      // disembunyikan bila harga terakhir di luar skala bar terlihat)
      var lp = candles[lastI].c;
      var lpVisible = lp >= minP && lp <= maxP;
      if (lpVisible) {
        ctx.strokeStyle = 'rgba(214,229,238,.45)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(padL, y(lp)); ctx.lineTo(padL + plotW, y(lp)); ctx.stroke();
        ctx.setLineDash([]);
      }

      // Ujung pena bercahaya di kepala garis yang sedang digambar.
      (state._penTips || []).forEach(function (tip) { penTip(ctx, tip, tip.color); });

      if (state.hoverI != null && state.hoverI >= start && state.hoverI < end) {
        ctx.strokeStyle = 'rgba(214,229,238,.35)';
        ctx.beginPath(); ctx.moveTo(x(state.hoverI), padT); ctx.lineTo(x(state.hoverI), padT + plotH); ctx.stroke();
      }
      ctx.restore(); // lepas clip plot

      if (lpVisible) {
        ctx.fillStyle = '#0f2038';
        ctx.fillRect(padL + plotW + 2, clamp(y(lp) - 9, padT, padT + plotH - 18), axisW - 4, 18);
        ctx.fillStyle = '#e9faff';
        ctx.fillText(fmt(lp), padL + plotW + 6, clamp(y(lp) + 3, padT + 12, padT + plotH - 6));
      }

      if (rsiH && a) drawRsi(ctx, a, start, end, x, padL, plotW, padT + plotH + 14, rsiH, p1);
      if (macdH && a && a.macd) {
        drawMacd(ctx, a, start, end, x, padL, plotW,
          padT + plotH + 14 + (rsiH ? rsiH + 14 : 0), macdH, p1);
      }
      var dataMin = Infinity, dataMax = -Infinity;
      for (i = 0; i < candles.length; i++) {
        dataMin = Math.min(dataMin, candles[i].l);
        dataMax = Math.max(dataMax, candles[i].h);
      }
      state._geom = { start: start, end: end, count: visible, total: candles.length,
        stepX: stepX, padL: padL, plotW: plotW, padT: padT, plotH: plotH,
        minP: minP, maxP: maxP, dataMin: dataMin, dataMax: dataMax };
    }

    function drawLine(ctx, arr, start, end, x, y, color, width, prog) {
      if (!arr) return;
      var pr = prog == null ? 1 : prog;
      if (pr <= 0) return;
      end = Math.min(end == null ? arr.length : end, arr.length);
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath();
      var started = false;
      var maxI = start + pr * (end - 1 - start);
      for (var i = start; i < end; i++) {
        if (arr[i] == null) continue;
        if (i > maxI) {
          // interpolasi segmen terakhir agar ujung garis mulus
          var prev = i - 1;
          while (prev >= start && arr[prev] == null) prev--;
          if (started && prev >= start && i > prev) {
            var f = (maxI - prev) / (i - prev);
            if (f > 0) ctx.lineTo(x(prev) + (x(i) - x(prev)) * f,
              y(arr[prev]) + (y(arr[i]) - y(arr[prev])) * f);
          }
          break;
        }
        if (!started) { ctx.moveTo(x(i), y(arr[i])); started = true; }
        else ctx.lineTo(x(i), y(arr[i]));
      }
      ctx.stroke(); ctx.lineWidth = 1;
    }

    function drawLevel(ctx, lvl, color, tag, x, y, fromI, toI, padL, plotW, prog) {
      if (!lvl) return;
      var pr = prog == null ? 1 : prog;
      if (pr <= 0) return;
      var x1 = x(Math.max(fromI, 0)), x2 = padL + plotW;
      ctx.strokeStyle = color; ctx.globalAlpha = 0.55; ctx.setLineDash([6, 5]);
      partialSeg(ctx, x1, y(lvl.price), x2, y(lvl.price), pr);
      ctx.setLineDash([]); ctx.globalAlpha = phase(pr, 0.5, 1);
      ctx.fillStyle = color;
      ctx.fillText(tag + ' ' + fmt(lvl.price) + ' (' + lvl.touches + 'x)', padL + 6, y(lvl.price) - 4);
      ctx.globalAlpha = 1;
    }

    function drawZona(ctx, z, x, y, start, lastI, padL, plotW, padT, plotH, minP, maxP, prog, showBreaks) {
      var pr = prog == null ? 1 : prog;
      if (pr <= 0) return;
      var wipeW = plotW * pr;
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, plotW, plotH);
      ctx.clip();
      [['BR1', z.zones.br1, 'rgba(241,197,107,.15)', '#f1c56b'],
       ['BR2', z.zones.br2, 'rgba(66,217,237,.14)', '#42d9ed']].forEach(function (row) {
        var zone = row[1];
        if (!zone || zone.top < minP || zone.bottom > maxP) return;
        ctx.fillStyle = row[2];
        ctx.fillRect(padL, y(zone.top), wipeW, Math.max(2, y(zone.bottom) - y(zone.top)));
        ctx.strokeStyle = row[3]; ctx.globalAlpha = 0.6;
        ctx.beginPath(); ctx.moveTo(padL, y(zone.top)); ctx.lineTo(padL + wipeW, y(zone.top)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(padL, y(zone.bottom)); ctx.lineTo(padL + wipeW, y(zone.bottom)); ctx.stroke();
        ctx.globalAlpha = phase(pr, 0.4, 1);
        ctx.fillStyle = row[3];
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillText(row[0] + ' • ' + (z.tf || state.tf) + ' ' + fmt(zone.bottom) + '–' + fmt(zone.top), padL + 6, y(zone.top) - 4);
        ctx.globalAlpha = 1;
      });
      // marker break struktur (BOS/CHoCH) terakhir yang terlihat;
      // hanya sesudah Analisa AI diminta, tidak di mode polos.
      ctx.font = '9px ui-monospace, monospace';
      (showBreaks ? (z.breaks || []).slice(-6) : []).forEach(function (b) {
        if (b.index < start || b.index > lastI) return;
        var bull = b.type === 'bull';
        ctx.strokeStyle = bull ? 'rgba(46,189,133,.65)' : 'rgba(229,72,77,.65)';
        ctx.setLineDash([3, 4]);
        partialSeg(ctx, x(b.index), y(b.level), padL + plotW, y(b.level), pr);
        ctx.setLineDash([]);
        ctx.fillStyle = bull ? '#8ff0c6' : '#ff9aa5';
        ctx.fillText(bull ? 'Break ↑' : 'Break ↓', x(b.index) + 3, y(b.level) - 4);
      });
      ctx.restore();
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawPattern(ctx, a, x, y, start, lastI, future, padL, plotW, prog, labelProg) {
      var pr = prog == null ? 1 : prog;
      if (pr <= 0) return;
      var p = a.top, endX = padL + plotW;
      var fromI = Math.max(p.startI, start);
      ctx.lineWidth = 1.8;
      // Batas atas digambar dulu, lalu batas bawah — seperti tangan analis.
      [['upper', phase(pr, 0, 0.45)], ['lower', phase(pr, 0.35, 0.8)]].forEach(function (pair) {
        var line = p[pair[0]];
        ctx.strokeStyle = '#b18cff';
        var tip = partialSeg(ctx, x(fromI), y(lineAt(line, fromI)),
          endX, y(lineAt(line, lastI + future)), pair[1]);
        if (tip) state._penTips.push({ x: tip.x, y: tip.y, color: '#b18cff' });
      });
      if (p.wolfeLines) {
        ctx.strokeStyle = 'rgba(57,232,255,.8)'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.3;
        var wtip = partialSeg(ctx, x(fromI), y(lineAt(p.wolfeLines.l14, fromI)),
          endX, y(lineAt(p.wolfeLines.l14, lastI + future)), phase(pr, 0.7, 1));
        if (wtip) state._penTips.push({ x: wtip.x, y: wtip.y, color: '#39e8ff' });
        ctx.setLineDash([]);
      }
      ctx.lineWidth = 1;
      // Label pola (info) muncul paling akhir.
      var lp = labelProg == null ? 1 : labelProg;
      if (lp > 0) {
        ctx.globalAlpha = lp;
        ctx.fillStyle = '#d9c8ff';
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.fillText(p.name + ' • info saja • skor ' + p.score,
          clamp(x(fromI) + 4, padL + 4, Math.max(padL + 4, padL + plotW - 160)),
          Math.max(16, y(lineAt(p.upper, fromI)) - 8) + (1 - lp) * 6);
        ctx.globalAlpha = 1;
        ctx.font = '10px ui-monospace, monospace';
      }
    }

    /* Harmonic Pattern (info saja): garis X-A-B-C-D magenta, pita PRZ,
       label titik + nama pola. D proyeksi (sedang terbentuk) digambar
       putus-putus ke titik ideal PRZ di ruang masa depan chart.
       Digambar sebelum garis sinyal zona agar tidak menutupinya. */
    function drawHarmonic(ctx, a, x, y, start, end, lastI, future, padL, plotW, prog, labelProg) {
      var pr = prog == null ? 1 : prog;
      var h = a.harmonic;
      if (pr <= 0 || !h || h.status === 'none' || !h.points) return;
      var formed = h.status === 'formed';
      var dPt = formed ? h.points.D
        : { i: lastI + Math.round(future * 0.65), price: h.prz.ideal, type: h.dir === 1 ? 'L' : 'H', projected: true };
      var pts = [h.points.X, h.points.A, h.points.B, h.points.C, dPt];
      var letters = ['X', 'A', 'B', 'C', 'D'];
      var color = '#ff7ad9';

      // Pita PRZ dari titik D (atau C bila proyeksi) ke tepi kanan.
      var przProg = phase(pr, 0.55, 1);
      if (przProg > 0) {
        var xPrz = clamp(x(formed ? dPt.i : h.points.C.i), padL, padL + plotW);
        var przW = (padL + plotW - xPrz) * przProg;
        if (przW > 0) {
          ctx.fillStyle = 'rgba(255,122,217,.12)';
          ctx.fillRect(xPrz, y(h.prz.top), przW, Math.max(2, y(h.prz.bottom) - y(h.prz.top)));
          ctx.strokeStyle = 'rgba(255,122,217,.65)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath(); ctx.moveTo(xPrz, y(h.prz.top)); ctx.lineTo(xPrz + przW, y(h.prz.top)); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(xPrz, y(h.prz.bottom)); ctx.lineTo(xPrz + przW, y(h.prz.bottom)); ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Isian poligon X-A-B-C-D sangat transparan (konteks bentuk).
      var fillProg = phase(pr, 0.3, 1);
      if (fillProg > 0) {
        ctx.save();
        ctx.globalAlpha = 0.06 * fillProg;
        ctx.fillStyle = color;
        ctx.beginPath();
        pts.forEach(function (pt, idx) {
          if (idx === 0) ctx.moveTo(x(pt.i), y(pt.price));
          else ctx.lineTo(x(pt.i), y(pt.price));
        });
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }

      // Segmen X-A, A-B, B-C, C-D digambar berurutan; segmen proyeksi
      // C-D putus-putus bila pola sedang terbentuk.
      var segFloat = phase(pr, 0, 0.85) * 4;
      ctx.lineWidth = 1.5;
      for (var si = 1; si < pts.length; si++) {
        var segProg = clamp(segFloat - (si - 1), 0, 1);
        if (segProg <= 0) break;
        var projected = !formed && si === pts.length - 1;
        ctx.strokeStyle = projected ? 'rgba(255,122,217,.75)' : color;
        if (projected) ctx.setLineDash([5, 4]);
        var tip = partialSeg(ctx, x(pts[si - 1].i), y(pts[si - 1].price),
          x(pts[si].i), y(pts[si].price), segProg);
        ctx.setLineDash([]);
        if (tip) state._penTips.push({ x: tip.x, y: tip.y, color: color });
      }
      ctx.lineWidth = 1;

      // Marker + label titik X/A/B/C/D.
      ctx.font = 'bold 10px ui-monospace, monospace';
      pts.forEach(function (pt, idx) {
        var local = phase(pr, idx / pts.length, (idx + 1) / pts.length);
        if (local <= 0 || pt.i < start - 2) return;
        ctx.save();
        ctx.globalAlpha = local;
        ctx.fillStyle = '#050914';
        ctx.strokeStyle = color; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(x(pt.i), y(pt.price), 3.4, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ffc2ec';
        var above = pt.type === 'H';
        ctx.fillText(letters[idx] + (pt.projected ? '?' : ''),
          clamp(x(pt.i) - 3, padL + 2, padL + plotW - 14),
          y(pt.price) + (above ? -8 : 15));
        ctx.restore();
      });

      // Label nama pola + PRZ muncul terakhir.
      var lp = labelProg == null ? 1 : labelProg;
      if (lp > 0) {
        ctx.save();
        ctx.globalAlpha = lp;
        ctx.fillStyle = '#ffc2ec';
        ctx.font = 'bold 11px system-ui, sans-serif';
        var nameText = h.name + ' ' + h.direction + ' • ' +
          (formed ? 'terbentuk' : 'sedang terbentuk') + ' • info saja';
        ctx.fillText(nameText,
          clamp(x(dPt.i) - 150, padL + 4, Math.max(padL + 4, padL + plotW - 210)),
          clamp(y(h.prz.top) - 8, 16, 10000) + (1 - lp) * 6);
        ctx.font = 'bold 9px ui-monospace, monospace';
        ctx.fillText('PRZ ' + fmt(h.prz.bottom) + '–' + fmt(h.prz.top),
          clamp(x(formed ? dPt.i : h.points.C.i) + 4, padL + 4, Math.max(padL + 4, padL + plotW - 130)),
          y(h.prz.bottom) + 12);
        ctx.restore();
      }
      ctx.font = '10px ui-monospace, monospace';
    }

    /* Panah arah plan analisa: jalur utama (solid, warna arah) +
       jalur batal (putus-putus redup). Bagian ANALISA — label tidak
       memakai nama zona. Titik jalur {di, price} dipetakan ke
       koordinat harga/waktu; ujung di luar rentang tampil berhenti
       di tepi plot, label tetap menyebut level tujuannya. */
    function drawPlan(ctx, a, x, y, lastI, padL, plotW, padT, plotH, prog) {
      var plan = a && a.plan;
      if (!plan || !plan.main || prog <= 0) return;
      var buy = plan.direction === 'BUY';
      var mainColor = buy ? '#2ebd85' : '#e5484d';
      function px(pt) {
        return { x: clamp(x(lastI + pt.di), padL, padL + plotW),
          y: clamp(y(pt.price), padT + 4, padT + plotH - 4) };
      }
      function path(pts, pr, color, width, dash, alpha) {
        if (pr <= 0 || pts.length < 2) return null;
        var pix = pts.map(px), total = 0, i;
        for (i = 1; i < pix.length; i++) {
          total += Math.hypot(pix[i].x - pix[i - 1].x, pix[i].y - pix[i - 1].y);
        }
        var budget = total * pr, tip = pix[0], prev = pix[0];
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color; ctx.lineWidth = width;
        ctx.setLineDash(dash || []);
        ctx.beginPath(); ctx.moveTo(pix[0].x, pix[0].y);
        for (i = 1; i < pix.length && budget > 0; i++) {
          var seg = Math.hypot(pix[i].x - pix[i - 1].x, pix[i].y - pix[i - 1].y);
          if (seg <= budget) {
            ctx.lineTo(pix[i].x, pix[i].y);
            budget -= seg; prev = pix[i - 1]; tip = pix[i];
          } else {
            var f = seg > 0 ? budget / seg : 0;
            tip = { x: pix[i - 1].x + (pix[i].x - pix[i - 1].x) * f,
              y: pix[i - 1].y + (pix[i].y - pix[i - 1].y) * f };
            prev = pix[i - 1];
            ctx.lineTo(tip.x, tip.y);
            budget = 0;
          }
        }
        ctx.stroke();
        ctx.setLineDash([]);
        // Kepala panah di ujung jalur yang sudah tergambar.
        var ang = Math.atan2(tip.y - prev.y, tip.x - prev.x);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(tip.x - 9 * Math.cos(ang - 0.42), tip.y - 9 * Math.sin(ang - 0.42));
        ctx.lineTo(tip.x - 9 * Math.cos(ang + 0.42), tip.y - 9 * Math.sin(ang + 0.42));
        ctx.closePath(); ctx.fill();
        ctx.restore();
        return tip;
      }
      function label(text, tip, color, above) {
        if (!tip) return;
        ctx.save();
        ctx.font = 'bold 10px ui-monospace, monospace';
        var w = textW(ctx, text) + 10;
        var lx = clamp(tip.x - w, padL + 2, padL + plotW - w - 2);
        var ly = clamp(tip.y + (above ? -22 : 8), padT + 2, padT + plotH - 18);
        ctx.fillStyle = 'rgba(5,9,20,.82)';
        ctx.fillRect(lx, ly, w, 16);
        ctx.fillStyle = color;
        ctx.fillText(text, lx + 5, ly + 12);
        ctx.restore();
      }
      // Warna status: tercapai hijau centang, batal redup silang,
      // dua level satu candle kuning (urutan tidak diketahui).
      var planState = plan.status ? plan.status.state : 'pending';
      var mainDrawColor = planState === 'target' ? '#2ebd85'
        : planState === 'invalidated' ? '#7f98a9'
        : planState === 'both' ? '#f5c451' : mainColor;
      var mainPr = phase(prog, 0, 0.75);
      var mainTip = path(plan.main.points, mainPr, mainDrawColor,
        planState === 'target' ? 3.2 : 2.4,
        planState === 'invalidated' ? [6, 5] : null,
        planState === 'invalidated' ? 0.45 : 0.95);
      if (mainPr >= 1) label(plan.main.label, mainTip, mainDrawColor, buy);
      else if (mainTip) state._penTips.push({ x: mainTip.x, y: mainTip.y, color: mainDrawColor });
      if (plan.alt) {
        var altPr = phase(prog, 0.45, 1);
        // Invalidasi kena: jalur batal jadi jalur yang berjalan
        // (warna arah lawan, tegas); target kena: jalur batal redup.
        var altColor = planState === 'invalidated'
          ? (buy ? '#e5484d' : '#2ebd85') : '#9db8c6';
        var altTip = path(plan.alt.points, altPr, altColor,
          planState === 'invalidated' ? 2.2 : 1.6, [5, 5],
          planState === 'invalidated' ? 0.9
            : planState === 'target' ? 0.3 : 0.65);
        if (altPr >= 1) label(plan.alt.label, altTip, altColor, !buy);
      }
      // Panah plan terfilter (kandidat edge) dibedakan visual: emas tebal.
      var fp = a.filteredPlan;
      if (fp && fp.eligible && fp.points) {
        var fpState = fp.touchStatus ? fp.touchStatus.state : 'pending';
        var fpColor = fpState === 'target' ? '#2ebd85'
          : fpState === 'invalidated' ? '#7f98a9'
          : fpState === 'both' ? '#f5c451' : '#f5c451';
        var fpPr = phase(prog, 0.55, 1);
        var fpTip = path(fp.points, fpPr, fpColor, 3.4, [10, 4],
          fpState === 'invalidated' ? 0.5 : 0.98);
        if (fpPr >= 1) label(fp.arrowLabel, fpTip, fpColor, buy);
      }
      // Garis TP/SL plan (v26): horizontal putus-putus dari bar awal
      // plan terbentuk (jangkar lastI) sampai ujung kanan, label
      // ber-pill di kanan dengan jarak antar-label dijaga agar tidak
      // menumpuk menutupi candle.
      var lvlPr = phase(prog, 0.75, 1);
      if (lvlPr > 0) {
        var lvls = planLevelLines(a).map(function (l) {
          return { label: l.label, color: l.color,
            yy: clamp(y(l.price), padT + 10, padT + plotH - 6) };
        }).sort(function (p, q) { return p.yy - q.yy; });
        for (var li = 1; li < lvls.length; li++) {
          if (lvls[li].yy - lvls[li - 1].yy < 18) {
            lvls[li].yy = lvls[li - 1].yy + 18;
          }
        }
        ctx.save();
        ctx.globalAlpha = lvlPr;
        ctx.font = 'bold 10px ui-monospace, monospace';
        lvls.forEach(function (l) {
          ctx.strokeStyle = l.color; ctx.lineWidth = 1.4;
          ctx.setLineDash([7, 5]);
          ctx.beginPath();
          ctx.moveTo(clamp(x(lastI), padL, padL + plotW), l.yy);
          ctx.lineTo(padL + plotW, l.yy);
          ctx.stroke();
          ctx.setLineDash([]);
          var w = textW(ctx, l.label) + 10;
          var lx = clamp(padL + plotW - w - 2, padL + 2, padL + plotW - w - 2);
          var ly = clamp(l.yy - 18, padT + 2, padT + plotH - 18);
          ctx.fillStyle = 'rgba(5,9,20,.82)';
          ctx.fillRect(lx, ly, w, 16);
          ctx.fillStyle = l.color;
          ctx.fillText(l.label, lx + 5, ly + 12);
        });
        ctx.restore();
      }
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawTrade(ctx, a, x, y, lastI, future, padL, plotW, prog) {
      var pr = prog == null ? 1 : prog;
      if (pr <= 0) return;
      var t = a.trade, x0 = x(lastI), x1 = padL + plotW;
      var buy = t.bias === 'BUY';
      // Zona reward/risiko tumbuh ke kanan.
      var zoneW = (x1 - x0) * phase(pr, 0, 0.55);
      ctx.fillStyle = 'rgba(46,189,133,.16)';
      ctx.fillRect(x0, Math.min(y(t.entry), y(t.target)), zoneW, Math.abs(y(t.target) - y(t.entry)));
      ctx.fillStyle = 'rgba(229,72,77,.16)';
      ctx.fillRect(x0, Math.min(y(t.entry), y(t.stop)), zoneW, Math.abs(y(t.stop) - y(t.entry)));
      // Proyeksi putus-putus entry -> target dengan ujung pena.
      ctx.strokeStyle = buy ? '#2ebd85' : '#e5484d';
      ctx.setLineDash([6, 5]); ctx.lineWidth = 1.6;
      var ptip = partialSeg(ctx, x0, y(t.entry),
        x(lastI + Math.round(future * 0.7)), y(t.target), phase(pr, 0.4, 1));
      if (ptip) state._penTips.push({ x: ptip.x, y: ptip.y, color: buy ? '#2ebd85' : '#e5484d' });
      ctx.setLineDash([]); ctx.lineWidth = 1;
      // Garis entry/stop/target memanjang bergantian, label pop di akhir.
      [[(buy ? 'BUY ' : 'SELL ') + (t.zone || '') + ' ' + fmt(t.entry), t.entry, '#e9faff', phase(pr, 0.1, 0.6)],
       ['STOP ' + fmt(t.stop), t.stop, '#e5484d', phase(pr, 0.3, 0.8)],
       ['TARGET 1R ' + fmt(t.target), t.target, '#2ebd85', phase(pr, 0.5, 1)]].forEach(function (row) {
        if (row[3] <= 0) return;
        ctx.strokeStyle = row[2];
        partialSeg(ctx, x0, y(row[1]), x1, y(row[1]), row[3]);
        var la = phase(row[3], 0.75, 1);
        if (la > 0) {
          ctx.globalAlpha = la;
          ctx.fillStyle = row[2];
          ctx.font = 'bold 10px ui-monospace, monospace';
          ctx.fillText(row[0], Math.max(padL + 4, x1 - 118) + (1 - la) * 46, y(row[1]) - 4);
          ctx.globalAlpha = 1;
        }
      });
      ctx.font = '10px ui-monospace, monospace';
    }


    /* Chip faktor pendukung (SMC, candle, Fibo, MACD, S/R) yang kuat:
       muncul berurutan di kiri atas plot, ikut keadaan akhir. */
    function drawConfluenceChips(ctx, a, padL, padT, plotW, prog) {
      if (prog <= 0 || !a.trade) return;
      var comps = (a.trade.scoreBreakdown || []).filter(function (c) {
        return c.chip && c.max && c.points / c.max >= 0.7;
      });
      if (!comps.length) return;
      var buy = a.trade.bias === 'BUY';
      ctx.save();
      ctx.font = 'bold 9px ui-monospace, monospace';
      var cx = padL + 6, cy = padT + 24;
      comps.forEach(function (c, idx) {
        var txt = '✓ ' + c.chip, w = textW(ctx, txt) + 12;
        if (cx + w > padL + plotW - 4) { cx = padL + 6; cy += 18; }
        var local = phase(prog, idx / (comps.length + 1), (idx + 1.6) / (comps.length + 1));
        if (local > 0) {
          var off = (1 - local) * 10;
          ctx.globalAlpha = local;
          ctx.fillStyle = buy ? 'rgba(46,189,133,.22)' : 'rgba(229,72,77,.22)';
          ctx.fillRect(cx, cy - 9 + off, w, 15);
          ctx.strokeStyle = buy ? 'rgba(143,240,198,.55)' : 'rgba(255,154,165,.55)';
          ctx.strokeRect(cx + 0.5, cy - 8.5 + off, w - 1, 14);
          ctx.fillStyle = buy ? '#8ff0c6' : '#ff9aa5';
          ctx.fillText(txt, cx + 6, cy + 2 + off);
        }
        cx += w + 5;
      });
      ctx.restore();
    }

    /* Efek sinyal aktif: panah entry jatuh+memantul (selalu tampil di
       keadaan akhir), ripple di titik entry, flash tepi plot, dan
       badge skor yang menghitung naik. Ripple/flash hanya saat animasi. */
    function drawSignalFx(ctx, a, lastC, x, y, lastI, padL, plotW, padT, plotH, prog, p4) {
      if (p4 <= 0 || !a.trade) return;
      var t = a.trade, buy = t.bias === 'BUY';
      var col = buy ? '#2ebd85' : '#e5484d', soft = buy ? '#8ff0c6' : '#ff9aa5';
      var x0 = x(lastI), ye = y(t.entry);
      // panah entry
      var drop = (1 - phase(p4, 0, 0.35)) * 16;
      var yb = buy ? y(lastC.l) + 7 + drop : y(lastC.h) - 7 - drop;
      ctx.save();
      ctx.globalAlpha = phase(p4, 0, 0.25);
      if (prog < 1) { ctx.shadowColor = col; ctx.shadowBlur = 9; }
      ctx.fillStyle = soft;
      ctx.beginPath();
      if (buy) { ctx.moveTo(x0, yb); ctx.lineTo(x0 - 5, yb + 9); ctx.lineTo(x0 + 5, yb + 9); }
      else { ctx.moveTo(x0, yb); ctx.lineTo(x0 - 5, yb - 9); ctx.lineTo(x0 + 5, yb - 9); }
      ctx.closePath(); ctx.fill();
      ctx.restore();
      // ripple di titik entry (3 cincin)
      if (prog < 1) {
        ctx.save();
        ctx.strokeStyle = col; ctx.lineWidth = 1.6;
        for (var k = 0; k < 3; k++) {
          var rt = clamp((p4 - 0.1 - k * 0.15) / 0.5, 0, 1);
          if (rt <= 0 || rt >= 1) continue;
          var ease = 1 - Math.pow(1 - rt, 3);
          ctx.globalAlpha = (1 - rt) * 0.75;
          ctx.beginPath(); ctx.arc(x0, ye, 4 + 40 * ease, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
        // flash tepi plot di ujung animasi
        var fl = Math.sin(Math.PI * clamp((prog - 0.88) / 0.12, 0, 1));
        if (fl > 0) {
          ctx.save();
          ctx.globalAlpha = 0.07 * fl; ctx.fillStyle = col;
          ctx.fillRect(padL, padT, plotW, plotH);
          ctx.globalAlpha = 0.6 * fl; ctx.strokeStyle = soft; ctx.lineWidth = 2.5;
          ctx.strokeRect(padL + 1.5, padT + 1.5, plotW - 3, plotH - 3);
          ctx.restore();
        }
      }
      // badge skor (counter naik) di kanan atas plot
      var shown = Math.round(t.score * phase(p4, 0.15, 0.9));
      ctx.save();
      ctx.font = 'bold 10px ui-monospace, monospace';
      var label = t.bias + ' • SKOR ' + shown + '/100';
      var bw2 = textW(ctx, label) + 16, bx = padL + plotW - bw2 - 6, by = padT + 6;
      ctx.globalAlpha = phase(p4, 0, 0.3);
      ctx.fillStyle = 'rgba(5,9,20,.86)'; ctx.fillRect(bx, by, bw2, 22);
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, by + 0.5, bw2 - 1, 21);
      ctx.fillStyle = soft; ctx.fillText(label, bx + 8, by + 11);
      ctx.fillStyle = col; ctx.fillRect(bx + 1, by + 18, (bw2 - 2) * clamp(shown / 100, 0, 1), 3);
      ctx.restore();
    }


    function drawElliott(ctx, a, x, y, start, end, padL, plotW, prog) {
      var pr = prog == null ? 1 : prog;
      var el = a.elliott;
      if (pr <= 0 || !el || el.status === 'none' || !el.points.length) return;
      var pts = el.points.filter(function (pt) { return pt.i >= start && pt.i < end; });
      if (pts.length < 2) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(196,181,253,.85)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x(pts[0].i), y(pts[0].price));
      var segTotal = pts.length - 1, segFloat = pr * segTotal;
      for (var i = 1; i < pts.length; i++) {
        var segProg = clamp(segFloat - (i - 1), 0, 1);
        if (segProg <= 0) break;
        var x1 = x(pts[i - 1].i), y1 = y(pts[i - 1].price);
        var x2 = x(pts[i].i), y2 = y(pts[i].price);
        ctx.lineTo(x1 + (x2 - x1) * segProg, y1 + (y2 - y1) * segProg);
      }
      ctx.stroke();
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillStyle = '#c4b5fd';
      ctx.textAlign = 'center';
      pts.forEach(function (pt, idx) {
        if (idx / Math.max(1, segTotal) > pr) return;
        ctx.fillText('(' + pt.label + ')', x(pt.i), y(pt.price) - 7);
      });
      ctx.textAlign = 'left';
      // Level Fibonacci koreksi hanya fase ABC/selesai yang relevan.
      if ((el.phase === 'abc' || el.phase === 'complete') && el.fibLevels.length) {
        ctx.setLineDash([3, 5]);
        ctx.font = '9px ui-monospace, monospace';
        el.fibLevels.forEach(function (f) {
          ctx.strokeStyle = 'rgba(196,181,253,.35)';
          ctx.beginPath();
          ctx.moveTo(padL, y(f.price)); ctx.lineTo(padL + plotW * pr, y(f.price));
          ctx.stroke();
          ctx.fillStyle = 'rgba(196,181,253,.8)';
          ctx.fillText('Elliott ' + f.ratio, padL + 6, y(f.price) - 3);
        });
        ctx.setLineDash([]);
      }
      ctx.restore();
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawFibo(ctx, a, x, y, start, padL, plotW, minP, maxP, prog) {
      var pr = prog == null ? 1 : prog;
      if (pr <= 0 || !a.fibo) return;
      var x1 = Math.max(padL, x(Math.max(a.fibo.from.i, start)));
      var x2 = padL + plotW;
      ctx.font = '9px ui-monospace, monospace';
      a.fibo.levels.forEach(function (lv, idx) {
        if (lv.price < minP || lv.price > maxP) return;
        var near = a.fibo.nearest && lv.ratio === a.fibo.nearest.ratio;
        var lp = phase(pr, idx * 0.1, 0.55 + idx * 0.1);
        if (lp <= 0) return;
        ctx.strokeStyle = near ? 'rgba(245,196,81,.95)' : 'rgba(245,196,81,.42)';
        ctx.lineWidth = near ? 1.5 : 1;
        ctx.setLineDash([2, 4]);
        var tip = partialSeg(ctx, x1, y(lv.price), x2, y(lv.price), lp);
        ctx.setLineDash([]);
        if (tip && near) state._penTips.push({ x: tip.x, y: tip.y, color: '#f5c451' });
        ctx.globalAlpha = phase(lp, 0.6, 1);
        ctx.fillStyle = near ? '#ffd98a' : 'rgba(245,196,81,.75)';
        ctx.textAlign = 'right';
        ctx.fillText('Fibo ' + lv.ratio.toFixed(3) + ' ' + fmt(lv.price), x2 - 4, y(lv.price) - 3);
        ctx.textAlign = 'left';
        ctx.globalAlpha = 1;
      });
      ctx.lineWidth = 1;
      ctx.font = '10px ui-monospace, monospace';
    }

    function smcBox(ctx, box, label, fill, stroke, x, y, start, padL, plotW, prog) {
      if (!box) return;
      var x1 = Math.max(padL, x(Math.max(box.startI != null ? box.startI : box.i, start)));
      var x2 = padL + plotW;
      if (x1 >= x2) return; // kotak mulai setelah jendela terlihat
      var w = (x2 - x1) * prog;
      if (w <= 0) return;
      ctx.fillStyle = fill;
      ctx.fillRect(x1, y(box.top), w, Math.max(2, y(box.bottom) - y(box.top)));
      ctx.strokeStyle = stroke; ctx.globalAlpha = 0.65;
      ctx.beginPath(); ctx.moveTo(x1, y(box.top)); ctx.lineTo(x1 + w, y(box.top)); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x1, y(box.bottom)); ctx.lineTo(x1 + w, y(box.bottom)); ctx.stroke();
      ctx.globalAlpha = phase(prog, 0.45, 1);
      ctx.fillStyle = stroke;
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillText(label, x1 + 4, y(box.top) - 3);
      ctx.globalAlpha = 1;
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawSmc(ctx, a, x, y, start, padL, plotW, prog) {
      var pr = prog == null ? 1 : prog;
      if (pr <= 0) return;
      var ev = a.evidence && a.evidence.smc;
      var buy = a.zonaSignal && a.zonaSignal.waitedDirection === 'BUY';
      var fvg = a.smc.fvg || {};
      if (ev && ev.fvg) {
        smcBox(ctx, buy ? fvg.bullish : fvg.bearish,
          buy ? 'FVG Bull' : 'FVG Bear',
          buy ? 'rgba(46,189,133,.14)' : 'rgba(229,72,77,.14)',
          buy ? '#2ebd85' : '#e5484d',
          x, y, start, padL, plotW, phase(pr, 0, 0.9));
      }
      var ob = a.smc.orderBlock;
      if (ob && ev && ev.orderBlock) {
        smcBox(ctx, ob, ob.type === 'bullish' ? 'OB Bull' : 'OB Bear',
          ob.type === 'bullish' ? 'rgba(57,232,255,.13)' : 'rgba(255,154,165,.13)',
          ob.type === 'bullish' ? '#39e8ff' : '#ff9aa5',
          x, y, start, padL, plotW, phase(pr, 0.3, 1));
      }
    }

    function drawSweep(ctx, sweep, x, y, start, end, prog) {
      var pr = prog == null ? 1 : prog;
      if (pr <= 0 || sweep.i < start || sweep.i >= end) return;
      var cx = x(sweep.i), cy = y(sweep.level);
      var r = 5 * (0.4 + 0.6 * pr);
      ctx.save();
      ctx.globalAlpha = pr;
      ctx.strokeStyle = sweep.bias === 'Bullish' ? '#8ff0c6' : '#ff9aa5';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
      ctx.closePath(); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillText('Sweep ' + sweep.type, cx + 8, cy + 3);
      ctx.restore();
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawCandlePatterns(ctx, a, candles, x, y, start, end, prog) {
      var pr = prog == null ? 1 : prog;
      if (pr <= 0) return;
      var want = a.zonaSignal && a.zonaSignal.waitedDirection === 'BUY' ? 'Bullish' : 'Bearish';
      var list = (a.candlePatterns || []).filter(function (cp) {
        return cp.i >= start && cp.i < end && cp.bias === want &&
          (candles.length - 1 - cp.i) <= 8;
      });
      ctx.font = 'bold 10px system-ui, sans-serif';
      list.forEach(function (cp, idx) {
        var local = phase(pr, idx / Math.max(1, list.length), (idx + 1) / Math.max(1, list.length));
        if (local <= 0) return;
        var c = candles[cp.i];
        var bull = cp.bias === 'Bullish', bear = cp.bias === 'Bearish';
        var cy = bull ? y(c.l) + 14 : y(c.h) - 10;
        ctx.save();
        ctx.globalAlpha = local;
        ctx.fillStyle = bull ? '#8ff0c6' : bear ? '#ff9aa5' : '#ffd98a';
        ctx.textAlign = 'center';
        ctx.fillText(bull ? '▲' : bear ? '▼' : '◆', x(cp.i), cy + (1 - local) * (bull ? 6 : -6));
        ctx.restore();
      });
      ctx.textAlign = 'left';
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawMacd(ctx, a, start, end, x, padL, plotW, top, height, prog) {
      var pr = prog == null ? 1 : prog;
      var m = a.macd;
      end = Math.min(end, m.hist.length);
      ctx.fillStyle = 'rgba(15,32,56,.55)';
      ctx.fillRect(padL, top, plotW, height);
      ctx.save();
      ctx.beginPath(); ctx.rect(padL, top, plotW, height); ctx.clip();
      var maxAbs = 0, i;
      for (i = start; i < end; i++) {
        [m.line[i], m.signal[i], m.hist[i]].forEach(function (v) {
          if (v != null) maxAbs = Math.max(maxAbs, Math.abs(v));
        });
      }
      if (!(maxAbs > 0)) maxAbs = 1;
      var zeroY = top + height / 2;
      var my = function (v) { return zeroY - (v / maxAbs) * (height / 2 - 4); };
      ctx.strokeStyle = 'rgba(127,152,169,.35)'; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(padL, zeroY); ctx.lineTo(padL + plotW, zeroY); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#39e8ff';
      ctx.fillText('MACD ' + fmt(m.macdVal) + ' / Signal ' + fmt(m.signalVal) +
        ' / Hist ' + fmt(m.histVal), padL + 6, top + 12);
      if (pr <= 0) { ctx.restore(); return; }
      var maxI = start + pr * (end - 1 - start);
      var bw = Math.max(1, Math.min(6, (plotW / Math.max(1, end - start)) * 0.6));
      for (i = start; i < end && i <= maxI; i++) {
        if (m.hist[i] == null) continue;
        ctx.fillStyle = m.hist[i] >= 0 ? 'rgba(46,189,133,.55)' : 'rgba(229,72,77,.55)';
        ctx.fillRect(x(i) - bw / 2, Math.min(zeroY, my(m.hist[i])), bw,
          Math.max(1, Math.abs(my(m.hist[i]) - zeroY)));
      }
      // garis MACD + signal progresif (fase 1, seperti RSI)
      [['line', '#39e8ff'], ['signal', '#f5c451']].forEach(function (pair) {
        var arr = m[pair[0]];
        ctx.strokeStyle = pair[1]; ctx.lineWidth = 1.3;
        ctx.beginPath();
        var started = false;
        for (var j = start; j < end && j <= maxI; j++) {
          if (arr[j] == null) continue;
          if (!started) { ctx.moveTo(x(j), my(arr[j])); started = true; }
          else ctx.lineTo(x(j), my(arr[j]));
        }
        ctx.stroke(); ctx.lineWidth = 1;
      });
      ctx.restore();
    }

    function drawRsi(ctx, a, start, end, x, padL, plotW, top, height, prog) {
      var pr = prog == null ? 1 : prog;
      end = Math.min(end, a.rsiArr.length);
      ctx.fillStyle = 'rgba(15,32,56,.55)';
      ctx.fillRect(padL, top, plotW, height);
      var ry = function (v) { return top + (1 - v / 100) * height; };
      ctx.save();
      ctx.beginPath(); ctx.rect(padL, top, plotW, height); ctx.clip();
      [30, 70].forEach(function (v) {
        ctx.strokeStyle = 'rgba(127,152,169,.35)'; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(padL, ry(v)); ctx.lineTo(padL + plotW, ry(v)); ctx.stroke();
        ctx.setLineDash([]);
      });
      ctx.fillStyle = '#b18cff';
      ctx.fillText('RSI14' + (a.rsi != null ? ' ' + fmt(a.rsi, 1) : ''), padL + 6, top + 12);
      if (pr > 0) {
        ctx.strokeStyle = '#b18cff'; ctx.lineWidth = 1.3;
        ctx.beginPath();
        var started = false;
        var maxI = start + pr * (end - 1 - start);
        for (var i = start; i < end && i <= maxI; i++) {
          if (a.rsiArr[i] == null) continue;
          if (!started) { ctx.moveTo(x(i), ry(a.rsiArr[i])); started = true; }
          else ctx.lineTo(x(i), ry(a.rsiArr[i]));
        }
        ctx.stroke(); ctx.lineWidth = 1;
      }
      ctx.restore();
      ctx.fillStyle = '#7f98a9';
      [30, 70].forEach(function (v) { ctx.fillText(String(v), padL + plotW + 6, ry(v) + 3); });
    }

    /* Rincian komponen skor sinyal agar user bisa audit kenapa skornya
       segitu. Skor kualitas setup, bukan probabilitas menang. */
    /* Kartu ANALISA AI — terpisah tegas dari kartu ZONA (keputusan user
       16 Des 2026: "analisanya jangan dicampur zona"). Isi kartu ini
       murni bacaan teknikal: tidak menyebut nama/batas zona, tidak
       membahas entry/stop/target/sinyal. M15+ memakai analisa dalam;
       M1/M5 memakai narasi ringkas yang dibersihkan dari unsur zona. */
    function analysisSectionsHtml(sections) {
      return sections.map(function (sc, si) {
        var badge = sc.badge
          ? ' <span class="maa-grade maa-grade-' + esc(sc.badge.tone) + '">' + esc(sc.badge.text) + '</span>' : '';
        var table = '';
        if (sc.table && sc.table.rows && sc.table.rows.length) {
          table = '<div class="maa-tf-wrap"><table class="maa-tf-table"><thead><tr>' +
            sc.table.header.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') +
            '</tr></thead><tbody>' +
            sc.table.rows.map(function (rw) {
              var al = String(rw[3] || '');
              var cls = al === 'selaras' ? ' class="is-ok"' : al === 'berlawanan' ? ' class="is-bad"' : '';
              return '<tr' + cls + '>' + rw.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>';
            }).join('') + '</tbody></table></div>';
        }
        return '<div class="maa-narr-sec maa-narr-' + sc.kind + '" style="--d:' + (si * 110) + 'ms">' +
          '<h4>' + esc(sc.title) + badge + '</h4>' + table + '<ul>' +
          sc.items.map(function (it) { return '<li>' + esc(it) + '</li>'; }).join('') +
          '</ul></div>';
      }).join('');
    }
    function analysisCardHtml(a) {
      var dir = a.zonaSignal && a.zonaSignal.waitedDirection;
      var tone = dir === 'BUY' ? 'is-buy' : dir === 'SELL' ? 'is-sell' : '';
      var head = '<div class="maa-card maa-narr maa-analysis ' + tone + '">' +
        '<div class="maa-trade-head"><strong>ANALISA AI • ' +
        esc(state.symbol) + ' ' + esc(state.tf) + '</strong>' +
        '<span class="maa-score">' + (a.deep ? 'analisa dalam M15+' : 'bacaan teknikal') +
        ' — deskriptif</span></div>';
      var foot = '<p class="maa-narr-foot">Bacaan teknikal deskriptif — bukan rekomendasi ' +
        'investasi dan bukan probabilitas menang. Sinyal entri plan terfilter hanya aktif ' +
        'sesudah candle konfirmasi lolos; labelnya tetap ' +
        (state.symbol === 'BTCUSD'
          ? 'aturan dari emas, belum terbukti di BTC'
          : 'kandidat edge') + '.</p></div>';
      if (a.deep) {
        return head + analysisSectionsHtml(a.deep.sections) + foot;
      }
      var n = a.narrative;
      var sections = [];
      if (n) {
        var titleMap = { why: 'Yang mendukung arah', doubt: 'Keraguan',
          invalid: 'Skenario batal analisa', plan: 'Skenario analisa',
          wait: 'Kondisi sekarang', need: 'Yang perlu terjadi' };
        n.sections.forEach(function (sc) {
          var items = sc.items.filter(function (it) {
            return !/BR1|BR2|zona|entry|stop|target|skor/i.test(it);
          });
          if (items.length) {
            sections.push({ kind: sc.kind,
              title: titleMap[sc.kind] || sc.title, items: items });
          }
        });
      }
      if (!sections.length) {
        sections.push({ kind: 'why', title: 'Kesimpulan analisa', items: [
          'Struktur ' + a.structure.bias + ' (' + a.structure.label +
          '), tren EMA ' + a.trend + ', RSI14 ' + fmt(a.rsi, 1) + '.'
        ] });
      }
      var headline = dir
        ? 'Arah bacaan teknikal condong ' + dir + ' di ' + state.tf + '.'
        : 'Bacaan teknikal ' + state.tf + ' belum punya arah jelas.';
      if (a.plan && a.plan.sentence) {
        sections.unshift({ kind: 'plan', title: 'Arah plan', items: [a.plan.sentence] });
      }
      // Sinyal terfilter M5 tampil di kartu ANALISA AI, terpisah tegas
      // dari kartu ZONA BR1/BR2 di atasnya (tidak dicampur zona).
      if (a.filteredPlan && a.filteredPlan.sentence) {
        sections.unshift({ kind: 'filtered',
          title: a.filteredPlan.label || FILTERED_PLAN_LABEL,
          items: [a.filteredPlan.sentence] });
      }
      return head + '<p class="maa-narr-head">' + esc(headline) + '</p>' +
        analysisSectionsHtml(sections) + foot;
    }

    function scoreBreakdownHtml(sig) {
      if (!sig || sig.score == null || !sig.scoreBreakdown || !sig.scoreBreakdown.length) return '';
      return '<p><b>Skor sinyal <span class="maa-count" data-count="' + sig.score + '">' + sig.score + '</span>/100</b> (syarat sinyal: di atas ' +
        SIGNAL_SCORE_THRESHOLD + '; skor kualitas setup, bukan probabilitas menang).</p>' +
        '<ul class="maa-candidates">' +
        sig.scoreBreakdown.filter(function (c) { return c.points > 0; }).map(function (c) {
          return '<li><span>' + esc(c.label) + ' — ' + esc(c.note) + '</span>' +
            '<span>' + c.points + '/' + c.max + '</span></li>';
        }).join('') + '</ul>' +
        '<p>Komponen bernilai 0 tidak ditampilkan.</p>';
    }

    /* Kartu Harmonic Pattern: info deskriptif saja, sejajar Fibo/SMC.
       Tidak ikut hitungan konfluensi dan tidak mengubah sinyal. */
    function harmonicPanelHtml(a) {
      var head = '<div class="maa-card maa-harmonic"><div class="maa-trade-head">' +
        '<strong>ANALISA AI — Harmonic Pattern (info saja)</strong>';
      var h = a.harmonic;
      if (!h || h.status === 'none') {
        return head + '</div><p>Tidak ada pola harmonic yang memenuhi rasio ' +
          '(Gartley/Bat/Butterfly/Crab/Shark/Cypher/ABCD) pada swing terakhir.</p>' +
          '<p>Harmonic hanya area reaksi, bukan jaminan pantulan.</p></div>';
      }
      var ratioRows = [h.ratios.b, h.ratios.c, h.ratios.d, h.ratios.bc]
        .filter(Boolean).map(function (r) {
          return '<li><span>Rasio ' + esc(r.label) + '</span><span>' +
            (r.actual == null ? 'belum terbentuk' : r.actual.toFixed(3)) +
            ' (ideal ' + esc(r.idealText) + ')</span></li>';
        }).join('');
      var pts = h.points;
      var pointText = ['X', 'A', 'B', 'C'].map(function (k) {
        return k + ' ' + fmt(pts[k].price);
      }).join(' • ') + (h.status === 'formed'
        ? ' • D ' + fmt(pts.D.price) + (h.tentativeD ? ' (tentatif, bisa repaint)' : '')
        : ' • D proyeksi ideal ' + fmt(h.prz.ideal));
      return head +
        '<span class="maa-score">' + esc(h.statusLabel) + '</span></div>' +
        '<p><b>' + esc(h.name) + ' ' + esc(h.direction) + '</b> • ' + esc(h.statusLabel) +
        ' • skor kedekatan rasio ' + h.score + '/100 (bukan probabilitas menang).</p>' +
        '<ul class="maa-candidates">' + ratioRows + '</ul>' +
        '<p>PRZ: <b>' + fmt(h.prz.bottom) + ' – ' + fmt(h.prz.top) + '</b> (ideal D ' +
        fmt(h.prz.ideal) + ') • harga ' + fmt(a.price) + ' • jarak harga ke PRZ <b>' +
        fmt(h.distance) + '</b>.</p>' +
        '<p>Titik: ' + pointText + '.</p>' +
        '<p>Harmonic hanya area reaksi, bukan jaminan pantulan.</p></div>';
    }


    /* v25 (tampilan Claude, sumber jujur v24): baris sumber zona.
       Live hanya dashboard/EA — chart tidak pernah hitung lokal saat
       EA offline; demo disebut demo historis. */
    function zoneSourceHtml(z) {
      if (!z) return '';
      if (z.source === 'dashboard') {
        var age = isNum(z.updatedAt) ? Math.max(0, Math.round((Date.now() - z.updatedAt) / 1000)) : null;
        return '<p class="maa-zsrc is-ea">Sumber zona: <b>EA MT5 via dashboard</b> (TF ' + esc(z.tf || state.tf) + ', sama persis dengan kartu Live Zones)' +
          (age != null ? ' • diperbarui ' + age + ' dtk lalu' : '') + '.</p>';
      }
      return '<p class="maa-zsrc">Sumber zona: <b>demo historis</b> (TF ' + esc(z.tf || state.tf) +
        ') — bukan zona live EA.</p>';
    }

    /* v25 kartu sinyal plan terfilter gaya Claude, level dari mesin
       v24 yang sudah berjangkar bar keputusan (decisionT) — tanpa
       route/endpoint publik baru. Hanya waiting/active yang jadi
       kartu; selesai/batal tetap kalimat di section terfilter. */
    function planSignalCardHtml(a) {
      var fp = a && a.filteredPlan;
      var sig = fp && (fp.signal || a.filteredSignal);
      if (!fp || !sig || (sig.state !== 'waiting' && sig.state !== 'active')) return '';
      var buy = sig.direction === 'BUY', open = sig.state === 'active';
      var entryRef = open ? sig.entry : sig.planPrice;
      var rr = (isNum(entryRef) && isNum(sig.target) && isNum(sig.invalidation) &&
        Math.abs(entryRef - sig.invalidation) > 0)
        ? Math.abs(sig.target - entryRef) / Math.abs(entryRef - sig.invalidation) : null;
      var rows = [
        ['Entry', open ? fmt(sig.entry) + ' (' + fmtWibTime(sig.entryT) + ')'
          : 'di close candle konfirmasi (acuan ' + fmt(sig.planPrice) + ')'],
        ['Stop = invalidasi', fmt(sig.invalidation)],
        ['Target ' + (sig.targetLabel || fp.targetLabel || '1,5R'), fmt(sig.target)],
        ['R:R' + (open ? ' aktual' : ' acuan'), rr != null ? rr.toFixed(2) : '—'],
        ['Dibentuk (bar keputusan)', fmtWibTime(sig.decisionT)]
      ];
      return '<div class="maa-card maa-trade ' + (buy ? 'is-buy' : 'is-sell') + '">' +
        '<div class="maa-trade-head"><span class="maa-bias">' + esc(sig.direction) + '</span>' +
        '<strong>SINYAL PLAN TERFILTER • ' + esc(state.symbol) + ' ' +
        esc(sig.tf || state.tf) + '</strong>' +
        '<span class="maa-score">' + (open ? 'ENTRI AKTIF' : 'MENUNGGU KONFIRMASI') + '</span></div>' +
        '<ul class="maa-candidates">' + rows.map(function (r) {
          return '<li><span>' + esc(r[0]) + '</span><span>' + esc(r[1]) + '</span></li>';
        }).join('') + '</ul>' +
        '<p>' + (state.symbol === 'BTCUSD'
          ? 'Aturan dari emas, belum terbukti di BTC.'
          : 'Kandidat edge — bukan edge terbukti.') +
        ' Keluar sesuai plan: ' +
        (buy ? 'sentuh di bawah ' : 'sentuh di atas ') + '<b>' + fmt(sig.invalidation) +
        '</b> (invalidasi) = stop; target <b>' + fmt(sig.target) + '</b> kena = selesai; timeout 96 bar. ' +
        (open ? '' : 'Batal bila target/invalidasi tersentuh sebelum konfirmasi (maks ' +
          (sig.confirmWaitBars || 3) + ' bar). ') +
        'Level berjangkar bar keputusan, tidak ikut candle baru.</p></div>';
    }

    function renderPanel() {
      if (!state.analysisRequested) { renderPlainPanel(); return; }
      // Analisa TF lain tidak pernah dirender di chart TF aktif.
      var a = currentAnalysis();
      if (!a) { renderPlainPanel(); return; }
      if (!a || !a.ok) {
        panel.innerHTML = '<div class="maa-card"><strong>Analisa belum bisa jalan.</strong><p>' +
          esc(a && a.error ? a.error : 'Data candle belum tersedia.') + '</p></div>';
        return;
      }
      var html = planSignalCardHtml(a) + closeNoteHtml(a);
      var sig = a.zonaSignal;
      /* Kartu ZONA BR1/BR2 — satu-satunya bagian yang bicara zona dan
         sinyal: bias, batas, status, jarak harga, WAIT/sinyal + skor
         + entry/stop/target. Analisa teknikal ada di kartu terpisah. */
      var z = currentZona();
      var zoneRows = sig && sig.zones && sig.zones.length ? sig.zones.slice() : [];
      zoneRows.sort(function (x, y) { return x.name < y.name ? -1 : 1; });
      var t = a.trade;
      if (!zonaVisibleTf(state.tf)) {
        html += '<p class="maa-zona-note">Zona hanya ditampilkan di M1-M5.</p>';
      } else {
      html += '<div class="maa-card maa-zona-card ' +
        (t ? (t.bias === 'BUY' ? 'is-buy' : 'is-sell') : 'maa-wait') + '">' +
        '<div class="maa-trade-head"><strong>ZONA BR1/BR2 • ' +
        esc(state.symbol) + ' ' + esc(state.tf) + '</strong>' +
        '<span class="maa-score">' +
        (t ? t.bias + ' • Skor sinyal <span class="maa-count" data-count="' + t.score + '">' + t.score + '</span>/100'
           : 'WAIT') + '</span></div>';
      if (z) {
        html += '<p>Bias zona ' + (z.source === 'dashboard' ? 'dashboard/EA' : 'demo') +
          ': <b>' + esc(z.biasLabel) + '</b> • Arah zona: <b>' +
          (z.bias === 1 ? 'BUY' : z.bias === -1 ? 'SELL' : 'netral') +
          '</b> • close terakhir <b>' + fmt(a.price) + '</b></p>' +
          zoneSourceHtml(z);
      } else if (!z) {
        html += '<p>' + esc(zonaUnavailableText()) +
          ' Panah plan + garis TP/SL tetap digambar dari candle close ' +
          '(arah struktur/tren); sinyal zona menunggu zona EA tersedia.</p>';
      }
      if (zoneRows.length) {
        html += '<ul class="maa-candidates">' + zoneRows.map(function (r) {
          return '<li><span>' + r.name + ' • ' + esc(state.tf) + ' ' +
            fmt(r.bottom) + ' – ' + fmt(r.top) + '</span><span>' +
            esc(r.statusLabel) + ' • jarak ' + fmt(r.distance) +
            (a.atr > 0 ? ' (' + (r.distance / a.atr).toFixed(1) + '× ATR)' : '') +
            '</span></li>';
        }).join('') + '</ul>';
      }
      if (t) {
        var buy = t.bias === 'BUY';
        html += '<p><b>Sinyal zona ' + t.bias + ' aktif di ' + esc(t.zone) + '</b> (' +
          esc(t.zoneStatusLabel) + ') — close di dalam zona searah bias, skor di atas ' +
          SIGNAL_SCORE_THRESHOLD + '.</p>' +
          '<div class="maa-levels">' +
          '<div><span>Entry referensi (close)</span><b>' + fmt(t.entry) + '</b></div>' +
          '<div><span>Stop</span><b class="is-red">' + fmt(t.stop) + '</b></div>' +
          '<div><span>Target referensi 1R</span><b class="is-green">' + fmt(t.target) + '</b></div>' +
          '<div><span>R:R</span><b>' + fmt(t.rr, 1) + '</b></div></div>' +
          '<p>Stop di luar tepi jauh zona + buffer 0,1% harga.</p>' +
          scoreBreakdownHtml(sig) +
          (t.note ? '<p>' + esc(t.note) + '</p>' : '') +
          '<p class="maa-invalid">Invalidasi sinyal: batal jika candle close ' +
          (buy ? 'di bawah' : 'di atas') + ' <b>' + fmt(t.invalidation) + '</b>.</p>';
      } else {
        var waitTitle = sig && sig.score != null && sig.activeZone
          ? 'WAIT — sudah di zona ' + sig.activeZone.name + ', skor sinyal ' +
            sig.score + '/100 belum di atas ' + SIGNAL_SCORE_THRESHOLD + '.'
          : sig && sig.waitedDirection && zoneRows.length
            ? 'WAIT — menunggu harga masuk zona ' + sig.waitedDirection + '.'
            : 'WAIT — belum ada setup zona aktif.';
        html += '<p><b>' + waitTitle + '</b></p>';
        if (sig && sig.reason) html += '<p>' + esc(sig.reason) + '</p>';
        html += scoreBreakdownHtml(sig);
        html += '<p>Sinyal hanya aktif saat close masuk BR1/BR2 searah struktur ' +
          'dan skor sinyal di atas ' + SIGNAL_SCORE_THRESHOLD + '/100.</p>';
      }
      html += '<p>Sinyal zona ini terpisah dari sinyal entri plan terfilter dan tidak dicatat ke Trade Performance.</p></div>';
      }

      /* Kartu ANALISA AI terpisah (tidak dicampur zona). */
      html += analysisCardHtml(a);
      if (!a.deep && a.evidence && a.evidence.layers.harmonic) html += harmonicPanelHtml(a);
      if (!a.deep && a.evidence && a.evidence.layers.elliott &&
          a.elliott && a.elliott.status !== 'none') {
        var elp = a.elliott;
        html += '<div class="maa-card"><strong>ANALISA AI — Elliott Wave</strong>' +
          '<p>' + esc(elp.label) + '. Invalidasi hitungan: <b>' + fmt(elp.invalidation) + '</b>. ' +
          'Hitungan tentatif — swing terakhir bisa berubah/repaint.</p></div>';
      }
      if (!a.deep && a.evidence && a.evidence.layers.pola && a.top) {
        html += '<div class="maa-card"><strong>ANALISA AI — Pola pendukung (info saja)</strong>' +
          '<p>' + esc(a.top.name) + ' ' + esc(a.top.bias || 'netral') + ' • skor bentuk ' +
          a.top.score + ' — bacaan bentuk saja.</p></div>';
      }
      panel.innerHTML = html;
    }

    /* Interaksi chart: hover/tap = readout OHLC; seret = pan bebas
       atas-bawah-kiri-kanan (v43); roda mouse
       = zoom di kursor; cubit dua jari = zoom di titik tengah; klik dua
       kali / tombol 0 = reset. Zoom/pan boleh saat animasi drawing jalan
       (gambar ulang di progress yang sama, rAF tetap lanjut); readout
       hover menunggu animasi selesai agar tidak melawan loop rAF.
       touch-action:none di CSS: seret satu jari di atas chart = pan,
       bukan scroll halaman (scroll tetap bisa dari luar chart). */
    function pointerPos(ev) {
      var rect = canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    }
    function barAtX(px) {
      var g = state._geom;
      if (!g) return null;
      return g.start + (px - g.padL) / g.stepX - 0.5; // indeks float, tengah bar
    }
    function onHover(ev) {
      if (state.anim) return; // jangan lawan loop rAF animasi drawing
      var g = state._geom;
      if (!g || !state.candles.length) return;
      var px = pointerPos(ev).x;
      var i = clamp(Math.round(barAtX(px)), g.start, g.end - 1);
      state.hoverI = i;
      var c = state.candles[i];
      var curA = state.analysisRequested ? currentAnalysis() : null;
      var rsiVal = curA && curA.rsiArr ? curA.rsiArr[i] : null;
      var isForming = !!formingCandle(state.candles, state.tf, nowMs()) &&
        i === state.candles.length - 1;
      readout.textContent = fmtTime(c.t) + ' WIB' +
        (isForming ? ' (candle berjalan, belum close)' : '') +
        ' • O ' + fmt(c.o) + ' H ' + fmt(c.h) +
        ' L ' + fmt(c.l) + ' C ' + fmt(c.c) + (rsiVal != null ? ' • RSI ' + fmt(rsiVal, 1) : '');
      draw();
    }
    var pointers = {};   // pointerId -> {x, y}
    var pointerCount = 0;
    var drag = null;     // {id, startX, startY, viewStart, count, priceBase, moved}
    var lastTap = null;  // {t, x, y} double-tap reset (sentuh)
    var pinch = null;    // {dist, view, anchor, midX, midY, priceBase}
    function pinchDist() {
      var pts = Object.keys(pointers).map(function (k) { return pointers[k]; });
      if (pts.length < 2) return 0;
      var dx = pts[0].x - pts[1].x, dy = pts[0].y - pts[1].y;
      return Math.sqrt(dx * dx + dy * dy);
    }
    function pinchMid() {
      var pts = Object.keys(pointers).map(function (k) { return pointers[k]; });
      return pts.length < 2 ? { x: 0, y: 0 }
        : { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    }
    function priceBaseNow() {
      var g = state._geom;
      return g && isNum(g.minP) && isNum(g.maxP)
        ? { min: g.minP, max: g.maxP } : null;
    }
    canvas.addEventListener('pointerdown', function (ev) {
      var pos = pointerPos(ev);
      var id = ev.pointerId == null ? 'mouse' : ev.pointerId;
      if (!pointers[id]) pointerCount++;
      pointers[id] = pos;
      try {
        if (canvas.setPointerCapture) canvas.setPointerCapture(ev.pointerId);
      } catch (e) { /* capture opsional */ }
      if (pointerCount === 2) {
        drag = null;
        var mid0 = pinchMid();
        pinch = { dist: pinchDist(), view: effectiveView(),
          anchor: barAtX(mid0.x), midX: mid0.x, midY: mid0.y,
          priceBase: priceBaseNow() };
      } else if (pointerCount === 1) {
        var v = effectiveView();
        drag = { id: id, startX: pos.x, startY: pos.y, viewStart: v.start,
          count: v.count, priceBase: priceBaseNow(), moved: false };
        onHover(ev); // tap langsung menampilkan readout
      }
    });
    canvas.addEventListener('pointermove', function (ev) {
      var id = ev.pointerId == null ? 'mouse' : ev.pointerId;
      var pos = pointerPos(ev);
      if (pointers[id]) pointers[id] = pos;
      if (pinch && pointerCount >= 2) {
        var dist = pinchDist();
        if (dist > 0 && pinch.dist > 0) {
          // Cubit = zoom; titik tengah ikut menggeser dua sumbu.
          var mid = pinchMid();
          var gP = state._geom;
          applyPricePan(mid.y - pinch.midY, pinch.priceBase, gP);
          zoomBy(pinch.dist / dist, pinch.anchor, pinch.view);
          if (gP && gP.stepX > 0 && Math.abs(mid.x - pinch.midX) > 0) {
            var vP = effectiveView();
            applyView(vP.start - (mid.x - pinch.midX) / gP.stepX, vP.count);
          }
        }
        return;
      }
      if (drag && drag.id === id && (ev.buttons || ev.pointerType === 'touch')) {
        var dx = pos.x - drag.startX;
        var dy = pos.y - drag.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) {
          canvas.classList.add('is-panning');
          var g = state._geom;
          if (g && g.stepX > 0) {
            // Pan bebas dua sumbu dalam satu gambar ulang: vertikal
            // membekukan skala harga, horizontal menggeser jendela.
            if (Math.abs(dy) > 4) applyPricePan(dy, drag.priceBase, g);
            applyView(drag.viewStart - dx / g.stepX, drag.count);
          }
          return;
        }
      }
      if (!drag || !drag.moved) onHover(ev);
    });
    function endPointer(ev) {
      var id = ev.pointerId == null ? 'mouse' : ev.pointerId;
      if (pointers[id]) { delete pointers[id]; pointerCount--; }
      if (pointerCount < 2) pinch = null;
      if (drag && drag.id === id) {
        if (!drag.moved) {
          onHover(ev); // tap: readout di titik sentuh
          // Double-tap sentuh = reset seperti double-click mouse.
          var pos = pointerPos(ev), now = Date.now();
          if (ev.pointerType === 'touch' && lastTap &&
              now - lastTap.t < 350 &&
              Math.abs(pos.x - lastTap.x) < 40 &&
              Math.abs(pos.y - lastTap.y) < 40) {
            lastTap = null;
            resetZoom();
          } else if (ev.pointerType === 'touch') {
            lastTap = { t: now, x: pos.x, y: pos.y };
          }
        }
        drag = null;
        canvas.classList.remove('is-panning');
      }
    }
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerleave', function () {
      if (drag && drag.moved) return;
      state.hoverI = null;
      if (!state.anim) draw();
    });
    canvas.addEventListener('wheel', function (ev) {
      if (ev.preventDefault) ev.preventDefault();
      var factor = Math.exp(clamp(ev.deltaY || 0, -120, 120) * 0.0024);
      zoomBy(factor, barAtX(pointerPos(ev).x));
    }, { passive: false });
    canvas.addEventListener('dblclick', function () { resetZoom(); });
    canvas.addEventListener('keydown', function (ev) {
      if (ev.key === '+' || ev.key === '=') { ev.preventDefault(); zoomBy(0.75); }
      else if (ev.key === '-' || ev.key === '_') { ev.preventDefault(); zoomBy(1.33); }
      else if (ev.key === '0') { ev.preventDefault(); resetZoom(); }
      else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
        ev.preventDefault();
        var vK = effectiveView();
        applyView(vK.start + (ev.key === 'ArrowLeft' ? -10 : 10), vK.count);
      } else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
        ev.preventDefault();
        applyPricePan(ev.key === 'ArrowUp' ? -40 : 40, priceBaseNow());
        draw(state.anim ? state.anim.progress : 1);
      }
    });

    var resizeTimer = null;
    global.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { draw(state.anim ? state.anim.progress : 1); }, 120);
    });

    refreshModeUI();
    analyzeBtn.disabled = true; // sampai candle TF awal tiba
    draw(1);
    renderPlainPanel();
    var initialSeq = state.loadSeq;
    var initialTf = state.tf;
    Promise.all([loadCandles(initialTf, initialSeq),
      loadDashboardZona(initialTf)]).then(function (pair) {
      var candles = pair[0];
      if (initialSeq !== state.loadSeq || initialTf !== state.tf) return;
      if (pair[1]) applyZonaResult(pair[1], initialTf);
      state.candles = candles;
      state.candlesTf = initialTf;
      state.loading = false;
      // Awal tampil POLOS sampai user klik Analisa AI, kecuali ada plan
      // terkunci TF ini yang belum selesai (refresh halaman tidak
      // mengganti plan).
      if (!restoreLock(initialTf)) showPlain();
    }, function () {
      if (initialSeq !== state.loadSeq || initialTf !== state.tf) return;
      state.loading = false;
      showPlain();
    });

    /* Auto-refresh data live tiap 60 detik: hanya saat tab terlihat dan
       section masih ada di halaman, tidak tumpang tindih. Candle chart +
       harga berjalan selalu diperbarui, tetapi plan yang sudah
       terkunci dari titik awalnya TIDAK dihitung ulang oleh candle close
       berikutnya — hanya penanda statusnya yang bergerak, sampai
       target/invalidasi kena, timeout 96 bar, atau klik lagi. */
    var refreshTimer = null;
    var refreshing = false;
    function candleSignature(candles) {
      if (!candles.length) return '0';
      var last = candles[candles.length - 1];
      return candles.length + '|' + last.t + '|' + last.h + '|' + last.l +
        '|' + last.c;
    }
    function closedSignature(candles, tf) {
      var closed = closedCandles(candles, tf, nowMs());
      if (!closed.length) return '0';
      var last = closed[closed.length - 1];
      return closed.length + '|' + last.t + '|' + last.c;
    }
    /* Terapkan candle hasil refresh/simulasi demo ke chart TF aktif.
       Mengembalikan true bila diterapkan. Analisa ulang HANYA bila
       tanda candle close berubah; selain itu gambar + panel (info
       harga berjalan) diperbarui dengan analisa yang sama persis. */
    function applyRefreshedCandles(candles, tf, zonaResult) {
      if (!candles || tf !== state.tf || state.loading) return false;
      // Plan terkunci: candle terbaru digabung sesudah snapshot agar
      // plan/indeks gambar tidak bergeser; data tidak nyambung =
      // kunci dibuang jujur dan kembali polos.
      var lock = state.analysisRequested && state.lock &&
        state.lock.tf === tf ? state.lock : null;
      if (lock) {
        var lv = validatePlanLock(lock, candles, state.symbol, tf, nowMs());
        if (!lv.ok) {
          removeStoredLock(tf);
          state.lock = null;
          state.lockNote = 'Plan terkunci ' + tf + ' dibuang (' + lv.reason +
            '). Klik Analisa AI untuk analisa baru.';
          if (zonaResult) applyZonaResult(zonaResult, tf);
          state.candles = candles;
          state.candlesTf = tf;
          showPlain();
          return true;
        }
        candles = lv.merged;
      }
      var beforeChart = candleSignature(state.candles);
      var afterClosed = closedSignature(candles, tf);
      var beforeClosed = state.closedSig != null ? state.closedSig
        : closedSignature(state.candles, tf);
      var zonaChanged = zonaResult ? applyZonaResult(zonaResult, tf) : false;
      if (candleSignature(candles) === beforeChart &&
          afterClosed === beforeClosed && !zonaChanged) return false;
      var closedChanged = afterClosed !== beforeClosed;
      if (closedChanged && state.anim && !lock) cancelAnimation();
      // Zoom: bila jendela menempel bar terakhir, ikuti candle baru
      // (jumlah bar tetap); bila sedang menggeser riwayat, posisi
      // dipertahankan apa adanya.
      var oldView = effectiveView();
      var wasAtLatest = oldView.end >= state.candles.length;
      state.candles = candles;
      state.candlesTf = tf;
      if (state.view && wasAtLatest) {
        state.view = { start: candles.length - oldView.count, end: candles.length };
      }
      if (state.analysisRequested) {
        if (lock) {
          // Terkunci: candle close baru TIDAK menghitung ulang plan.
          // Hanya penanda status/konfirmasi yang diperbarui; zona
          // M1/M5 tetap live (analisa segar khusus zona, plan ditimpa
          // balik dari snapshot).
          state.closedSig = afterClosed;
          if (zonaVisibleTf(tf) && (closedChanged || zonaChanged)) {
            overlayFreshZona(lock);
          }
          var lr = refreshLockedPlan(state.analysis, lock, candles, tf, nowMs());
          state.lockAgeBars = lr.ageBars;
          if (lr.finished && !lock.finished) finishLock(lr.reason);
          draw(state.anim ? state.anim.progress : 1);
          renderPanel();
          // Candle close baru: kandidat/sinyal terfilter baru boleh
          // muncul terpisah selama plan utama belum selesai.
          if (closedChanged && !lr.finished) {
            refreshFilteredWhileLocked(lock);
          }
        } else if (closedChanged || zonaChanged) {
          // Tanpa kunci (jalur lama): candle close baru memperbarui
          // analisa tanpa replay animasi, lalu hasilnya dikunci.
          higherCache = { key: null, at: 0, data: null };
          runAnalysis(false);
        } else {
          // Hanya candle berjalan yang bergerak: analisa TETAP, cukup
          // gambar ulang candle/harga + panel info harga berjalan.
          // Penanda tercapai/batal plan diperbarui dari high/low
          // candle berjalan tanpa menghitung ulang analisa, dan
          // status kena/batal tidak hilang saat auto-refresh.
          if (state.analysis) {
            refreshPlanStatuses(state.analysis, candles, tf, nowMs());
          }
          draw(state.anim ? state.anim.progress : 1);
          renderPanel();
        }
      } else {
        // Belum diminta: tetap polos, candle + zona (dari candle close)
        // + info harga diperbarui.
        showPlain();
      }
      return true;
    }
    if (opts.apiUrl && !opts.demoOnly && typeof fetch === 'function' &&
        typeof setInterval === 'function') {
      var lastRefreshAt = Date.now();
      var doRefresh = function () {
        if (refreshing) return;
        if (typeof document !== 'undefined') {
          if (document.hidden) return;
          if (document.contains && !document.contains(root)) return;
        }
        refreshing = true;
        lastRefreshAt = Date.now();
        var refreshSeq = state.loadSeq;
        var refreshTf = state.tf;
        var refreshSymbol = state.symbol;
        Promise.all([loadCandles(refreshTf, refreshSeq, true),
          loadDashboardZona(refreshTf)]).then(function (pair) {
          refreshing = false;
          if (refreshSeq !== state.loadSeq || refreshTf !== state.tf ||
              refreshSymbol !== state.symbol) return;
          applyRefreshedCandles(pair[0], refreshTf, pair[1]);
        }, function () { refreshing = false; });
      };
      refreshTimer = setInterval(doRefresh, 60000);
      // v21 hemat: polling berhenti saat tab hidden (cek di doRefresh);
      // kembali terlihat = refresh sekali bila sudah >=30 dtk.
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', function () {
          if (!document.hidden && Date.now() - lastRefreshAt >= 30000) doRefresh();
        });
      }
    }

    return {
      setTf: setTf,
      setSymbol: setSymbol,
      getSymbol: function () { return state.symbol; },
      analyze: function () { return runAnalysis(true, true); },
      /* Perbarui candle chart TF aktif (dipakai simulasi candle berjalan
         di demo): analisa hanya dihitung ulang bila candle close baru. */
      updateCandles: function (candles, tf) {
        return applyRefreshedCandles(candles, tf || state.tf);
      },
      getState: function () { return state; },
      getView: function () { return effectiveView(); },
      zoomIn: function () { zoomBy(0.75); },
      zoomOut: function () { zoomBy(1.33); },
      resetZoom: resetZoom,
      /* Geser chart bebas dua sumbu (piksel): dx>0 candle ke kanan,
         dy>0 candle ke bawah. Dipakai tes interaksi pan v43. */
      panBy: function (dxPx, dyPx) {
        var g = state._geom, v = effectiveView();
        if (!g || !(g.stepX > 0)) return v;
        if (dyPx) applyPricePan(dyPx, priceBaseNow(), g);
        applyView(v.start - (dxPx || 0) / g.stepX, v.count);
        return effectiveView();
      },
      destroy: function () {
        state.loadSeq++; // muatan yang masih terbang tidak diterapkan lagi
        cancelAnimation();
        if (refreshTimer) clearInterval(refreshTimer);
        refreshTimer = null;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = null;
      }
    };
  }

  var api = {
    mount: mount, analyze: analyze, ema: ema, atr: atr, rsi: rsi,
    zigzag: zigzag, resample: resample, resampleWeekly: resampleWeekly,
    closedCandles: closedCandles, formingCandle: formingCandle,
    computeRR: computeRR,
    linreg: linreg, PATTERN_NAMES: PATTERN_NAMES,
    bollinger: bollinger, macd: macd, fibonacci: fibonacci,
    detectFVG: detectFVG, detectOrderBlock: detectOrderBlock,
    liquiditySweep: liquiditySweep, candlePatterns: candlePatterns,
    detectHarmonic: detectHarmonic, HARMONIC_DEFS: HARMONIC_DEFS,
    detectElliott: detectElliott,
    swingStructure: swingStructure, volatilityRegime: volatilityRegime,
    buildConfluence: buildConfluence,
    buildZonaSignal: buildZonaSignal, computeZona: computeZona,
    zonaMatchesTf: zonaMatchesTf, zonaForTf: zonaForTf,
    selectEvidenceLayers: selectEvidenceLayers,
    entryDisabledForTf: entryDisabledForTf, zonaVisibleTf: zonaVisibleTf,
    computeSignalScore: computeSignalScore, buildEntryNarrative: buildEntryNarrative,
    isDeepTf: isDeepTf, higherTfContext: higherTfContext,
    premiumDiscount: premiumDiscount, liquidityLevels: liquidityLevels,
    buildDeepAnalysis: buildDeepAnalysis, buildPlan: buildPlan,
    marketRegime: marketRegime, momentumRead: momentumRead,
    structureQuality: structureQuality,
    sessionContext: sessionContext,
    buildFilteredPlan: buildFilteredPlan,
    detectFilteredPlanSignal: detectFilteredPlanSignal,
    applyFilteredSignal: applyFilteredSignal,
    applyServerFilteredSignal: applyServerFilteredSignal,
    planTouchStatus: planTouchStatus,
    applyMainPlanStatus: applyMainPlanStatus,
    applyFilteredPlanStatus: applyFilteredPlanStatus,
    refreshPlanStatuses: refreshPlanStatuses,
    planLevelLines: planLevelLines,
    makePlanLock: makePlanLock,
    findPlanOrigin: findPlanOrigin,
    annotateFilteredPlanOrigin: annotateFilteredPlanOrigin,
    validatePlanLock: validatePlanLock,
    mergePlanLockCandles: mergePlanLockCandles,
    refreshLockedPlan: refreshLockedPlan,
    PLAN_LOCK_TIMEOUT_BARS: PLAN_LOCK_TIMEOUT_BARS,
    zonaFromDashboard: zonaFromDashboard,
    SUPPORTED_SYMBOLS: SUPPORTED_SYMBOLS,
    normalizeSymbol: normalizeSymbol,
    isSupportedSymbol: isSupportedSymbol,
    BTC_UNTESTED_NOTE: BTC_UNTESTED_NOTE,
    filteredPlanLabel: filteredPlanLabel,
    filteredSignalLabel: filteredSignalLabel,
    FILTERED_SIGNAL_LABEL: FILTERED_SIGNAL_LABEL,
    isConfirmationCandle: isConfirmationCandle,
    FILTERED_PLAN_LABEL: FILTERED_PLAN_LABEL,
    pullbackFib: pullbackFib,
    SIGNAL_SCORE_THRESHOLD: SIGNAL_SCORE_THRESHOLD,
    zonaStatusLabel: zonaStatusLabel,
    augmentDeepReport: augmentDeepReport, gradeFromLedger: gradeFromLedger,
    buildTopDown: buildTopDown, buildLevelMap: buildLevelMap,
    elliottBreached: elliottBreached, elliottInvalidSide: elliottInvalidSide,
    marketSession: marketSession, newsContext: newsContext
  };
  global.MATARY_AI_ANALYST = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
