/* MATARY AI Analyst — modul gambar teknikal otomatis.
   Self-contained: tanpa CDN, tanpa library eksternal.
   SINYAL / trade idea / paper HANYA dari zona BR1/BR2 (ZonaA1Engine):
   aktif bila arah zona BUY/SELL dan close terakhir di dalam zonanya.
   KHUSUS M1: entry dimatikan (keputusan user 15 Des 2026) — M1 hanya
   timeframe pantau: chart/zona/pola/harmonic tetap tampil, tapi tidak
   ada sinyal BUY/SELL, trade idea, garis entry/stop/target, maupun
   pencatatan paper baru dari M1. TF lain tidak berubah.
   GERBANG SKOR: sinyal BUY/SELL + trade idea + paper hanya muncul bila
   harga close di dalam BR1/BR2 searah bias DAN skor sinyal > 70
   (tepat 70 = belum sinyal). Skor 0-100 transparan dari komponen
   pendukung (lihat computeSignalScore) — skor kualitas setup, BUKAN
   probabilitas menang. Pola/harmonic hanya komponen pendukung skor,
   sumber sinyal tetap zona BR1/BR2.
   Pola wedge/triangle/channel/Wolfe, harmonic pattern, + layer teknikal
   lain tetap digambar sebagai INFO deskriptif saja — tidak menentukan sinyal.
   Bukan "AI" probabilistik dan bukan rekomendasi investasi.
   API: window.MATARY_AI_ANALYST.mount(el, opts) — lihat README.md. */
(function (global) {
  'use strict';

  /* ================= util & indikator (murni, bisa dites di Node) ================= */

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function fmt(n, d) {
    if (!isNum(n)) return '-';
    return n.toLocaleString('en-US', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d });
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

  /* Entry hanya untuk M5/M15/M30/H1. M1 = pantau saja. */
  function entryDisabledForTf(tf) { return tf === 'M1'; }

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
     terasa lebih ketat/longgar dari v1 — pantau dulu lewat paper. */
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

  function buildZonaSignal(price, zona, opts) {
    opts = opts || {};
    var entryDisabled = !!(opts.entryDisabled || entryDisabledForTf(opts.tf));
    var out = {
      state: entryDisabled ? 'MONITOR' : 'WAIT', bias: null,
      waitedDirection: null, trade: null, entryDisabled: entryDisabled,
      activeZone: null, nearest: null, zones: [], reason: '', note: '',
      score: null, scoreBreakdown: [], scoreThreshold: SIGNAL_SCORE_THRESHOLD
    };
    if (!isNum(price) || !zona || !zona.ready || !zona.zones) {
      out.reason = (entryDisabled ? 'M1 hanya pantau — entry dimatikan. ' : '') +
        'Zona BR1/BR2 belum tersedia (engine zona belum termuat / data kurang).';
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
        key: key, name: key.toUpperCase(), bottom: bottom, top: top,
        buySide: !!z.buySide, valid: valid, inZone: inZone,
        distance: distance, status: status,
        statusLabel: zonaStatusLabel(status, inZone)
      };
    }).filter(function (r) { return r.valid; });
    out.zones = rows;
    if (!rows.length) {
      out.reason = (entryDisabled ? 'M1 hanya pantau — entry dimatikan. ' : '') +
        'Batas zona BR1/BR2 tidak valid.';
      return out;
    }
    var nearest = rows.slice().sort(function (a, b) {
      return a.distance - b.distance;
    })[0];
    out.nearest = nearest;

    if (entryDisabled) {
      // M1 pantau: konteks zona tetap dihitung (bias, zona yang sedang
      // dimasuki harga, zona terdekat + jarak) tapi TIDAK pernah jadi
      // sinyal/trade — bias sinyal dikosongkan, trade tetap null.
      var activeRow = rows.filter(function (r) { return r.inZone; })[0] || null;
      out.activeZone = activeRow;
      var ctx;
      if (direction && activeRow &&
          (direction === 'BUY' ? activeRow.buySide : !activeRow.buySide)) {
        var scM = computeSignalScore(Object.assign({}, opts.scoreContext, {
          direction: direction, price: price, zone: activeRow
        }));
        out.score = scM.total;
        out.scoreBreakdown = scM.components;
        ctx = 'Harga sedang di dalam ' + activeRow.name + ' (' +
          fmt(activeRow.bottom) + ' – ' + fmt(activeRow.top) + ') searah bias ' +
          'struktur ' + direction + ', skor setup ' + scM.total + '/100 — ' +
          'konteks pantau saja, bukan sinyal/entry (entry M1 tetap dimatikan ' +
          'berapa pun skornya).';
      } else if (direction) {
        ctx = 'Bias struktur ' + direction + '; zona terdekat ' + nearest.name +
          ' (' + fmt(nearest.bottom) + ' – ' + fmt(nearest.top) + '), jarak ' +
          fmt(nearest.distance) + ' — konteks pantau saja, bukan sinyal/entry.';
      } else {
        ctx = 'Bias struktur netral; zona terdekat ' + nearest.name + ' (' +
          fmt(nearest.bottom) + ' – ' + fmt(nearest.top) + '), jarak ' +
          fmt(nearest.distance) + '.';
      }
      out.reason = 'M1 hanya pantau — entry dimatikan, tidak ada sinyal/' +
        'trade idea/paper baru dari M1. ' + ctx;
      return out;
    }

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
      source: 'ZONA', zone: active.name, pattern: 'ZONA ' + active.name,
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

  /* Hitung zona via ZonaA1Engine bila tersedia. swingLength per-TF sama
     seperti sebelumnya: M1=50, M5=30, M15/M30/H1=20 (240 bar). */
  function computeZona(candles, tf, swingOverride) {
    var engine = global.ZonaA1Engine;
    if (!engine || typeof engine.compute !== 'function' || !candles || !candles.length) return null;
    try {
      var mapped = candles.map(function (c) {
        return { time: Math.floor(c.t / 1000), open: c.o, high: c.h, low: c.l, close: c.c };
      });
      var swingLen = swingOverride || ({ M1: 50, M5: 30 })[tf] || 20;
      var z = engine.compute(mapped, { swingLength: swingLen });
      return z && z.ready ? z : null;
    } catch (e) {
      return null;
    }
  }

  /* Identitas setup zona untuk dedupe paper per sesi: arah + BR1/BR2 +
     batas zona dibulatkan ke dolar terdekat. Entry yang bergeser tiap
     refresh di excursion zona yang sama menghasilkan key yang sama. */
  function paperKeyForTrade(symbol, tf, trade) {
    if (!trade) return '';
    return [symbol, tf, trade.bias, trade.pattern || trade.name || '',
      Math.round(trade.zoneBottom), Math.round(trade.zoneTop)].join('|');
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
     probabilitas. Hasil tidak pernah mengubah sinyal/paper BR1/BR2. */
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
    if (zona && a.entryDisabled) {
      var sigM = a.zonaSignal;
      rows.push({
        label: 'Zona BR1/BR2 (M1 pantau)',
        bias: zona.bias === 1 ? 'Bullish' : zona.bias === -1 ? 'Bearish' : 'Netral',
        value: 'entry M1 dimatikan — hanya pantau' +
          (sigM && sigM.waitedDirection ? ' • bias struktur ' + sigM.waitedDirection : ' • bias netral') +
          (sigM && sigM.score != null ? ' • skor setup konteks ' + sigM.score + '/100' : '') +
          (sigM && sigM.nearest ? ' • terdekat ' + sigM.nearest.name + ' jarak ' + fmt(sigM.nearest.distance) : '')
      });
    } else if (zona) {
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
     WAIT di luar zona: apa yang ditunggu. M1 (pantau) = null. Bukan
     rekomendasi investasi, bukan probabilitas menang. */
  function buildEntryNarrative(a) {
    if (!a || !a.ok || !a.zonaSignal || a.entryDisabled) return null;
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

  /* Analisa utama. candles: [{t(epoch ms),o,h,l,c}] urut naik.
     Sinyal (result.trade) HANYA dari zona BR1/BR2: opts.zona (output
     ZonaA1Engine) atau opts.tf agar zona dihitung di sini. Tanpa zona,
     result.trade = null (WAIT) — pola tidak pernah jadi sinyal.
     opts.tf='M1' => entry dimatikan: zonaSignal.state='MONITOR',
     result.trade selalu null walau harga di dalam zona searah bias.
     result.top/patterns tetap diisi sebagai info deskriptif. */
  function analyze(candles, opts) {
    opts = opts || {};
    var result = {
      ok: false, candles: candles || [], patterns: [], top: null, trade: null,
      tf: opts.tf || null, entryDisabled: entryDisabledForTf(opts.tf),
      zona: null, zonaSignal: null, harmonic: null,
      swings: [], sr: { support: null, resistance: null }, divergence: null,
      reasons: [], trend: 'sideways'
    };
    if (!candles || candles.length < 60) { result.error = 'Data candle kurang dari 60 bar.'; return result; }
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
    result.divergence = detectDivergence(candles, result.swings, rsiArr);
    // Suite teknikal tambahan (deskriptif, bukan sinyal).
    result.bollinger = bollinger(candles, 20, 2);
    result.macd = macd(closes);
    result.fibo = fibonacci(result.swings, price);
    result.smc = {
      fvg: detectFVG(candles),
      orderBlock: detectOrderBlock(candles, result.swings),
      sweep: liquiditySweep(candles, result.swings)
    };
    result.candlePatterns = candlePatterns(candles, 12);
    result.harmonic = detectHarmonic(result.swings, price, atrVal, lastI);
    result.structure = swingStructure(result.swings);
    result.volatility = volatilityRegime(atrArr, atrVal);

    var patterns = detectLinePatterns(candles, result.swings, atrVal, trendUp)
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
    result.zona = opts.zona !== undefined ? opts.zona
      : (opts.tf ? computeZona(candles, opts.tf, opts.zonaSwingLength) : null);
    result.zonaSignal = buildZonaSignal(price, result.zona, {
      tf: opts.tf,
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
    result.trade = result.entryDisabled ? null : result.zonaSignal.trade;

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
    } else if (sig.state === 'MONITOR') {
      result.reasons.push(sig.reason);
    } else {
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
        fmt(hm.distance) + (result.entryDisabled
          ? '. Di M1 harmonic hanya konteks pantau; entry M1 dimatikan.'
          : '. Sinyal tetap menunggu BR1/BR2.'));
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
    result.narrative = buildEntryNarrative(result);
    return result;
  }

  /* ---- status paper terbuka vs sinyal chart terkini ----
     Paper adalah snapshot saat trade idea pertama tercatat (satu posisi
     terbuka per timeframe); chart dianalisa ulang tiap refresh, jadi
     keduanya wajar berbeda. Helper murni ini dipakai panel + gambar
     chart, dan diuji unit. */
  function paperFloatingR(paper, price) {
    if (!paper || !isNum(paper.entry) || !isNum(paper.stop) || !isNum(price)) return null;
    var risk = Math.abs(paper.entry - paper.stop);
    if (!(risk > 0)) return null;
    var dir = paper.bias === 'SELL' ? -1 : 1;
    return dir * (price - paper.entry) / risk;
  }
  /* sourceName = nama sumber sinyal chart saat ini ("ZONA BR1"/"ZONA BR2").
     Paper lama berlabel nama pola tidak akan pernah "SAMA" dengan sinyal
     zona baru — badge-nya jujur SEARAH/BEDA ARAH/CHART WAIT. */
  function comparePaper(paper, trade, sourceName) {
    if (!paper) return null;
    if (!trade) return { code: 'CHART_WAIT', label: 'CHART WAIT' };
    if (trade.bias !== paper.bias) return { code: 'BEDA_ARAH', label: 'BEDA ARAH' };
    var risk = Math.abs(paper.entry - paper.stop);
    var samePattern = !!sourceName && sourceName === paper.pattern;
    var entryClose = risk > 0 && Math.abs(trade.entry - paper.entry) <= 0.1 * risk;
    if (samePattern && entryClose) return { code: 'SAMA', label: 'SAMA' };
    // Sekuensial BR2 -> BR1: paper BR2 masih terbuka, chart kini sinyal
    // BR1 searah. Itu beda zona/sumber, bukan sekadar angka geser.
    if (sourceName && paper.pattern && sourceName !== paper.pattern &&
        /^ZONA BR[12]$/.test(sourceName) && /^ZONA BR[12]$/.test(paper.pattern)) {
      return { code: 'BEDA_ZONA', label: 'BEDA ZONA' };
    }
    return { code: 'SEARAH_GESER', label: 'SEARAH, ANGKA GESER' };
  }

  /* ================= UI / renderer canvas ================= */

  var TF_MINUTES = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60 };
  var STEPS = [
    'Membaca candle & menghitung ATR/RSI/EMA',
    'Mencari swing & zona BR1/BR2',
    'Menggambar pola + harmonic (info) + zona BR1/BR2',
    'Menggambar sinyal zona / WAIT'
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
    var state = {
      symbol: opts.symbol || 'XAUUSD',
      tf: opts.tf || 'M30',
      candles: [],
      analysis: null,
      layers: { pola: true, zona: true, swing: true, ema: true, rsi: true, sr: true, fibo: true, smc: true, harmonic: true, bb: false, macd: false },
      zona: null,
      hoverI: null,
      // Viewport zoom/pan: {start, end} indeks candle terlihat [start, end).
      // null = jendela bawaan (bar terakhir, 120 di HP / 170 di layar lebar).
      view: null,
      anim: null,
      sourceLabel: opts.sourceLabel || '',
      busy: false,
      // true HANYA bila candle terakhir datang dari endpoint live dan
      // tidak basi. Gerbang pencatatan paper trade: data demo/basi
      // tidak boleh pernah tercatat sebagai performa.
      dataLive: false,
      paperKeys: {},
      // Status paper terbuka dari server (semua TF; panel menyaring TF
      // aktif). paperLoaded=false sampai fetch pertama berhasil.
      paperTrades: [],
      paperLoaded: false,
      paperLastFetch: 0,
      // Nomor urut muatan candle: klik TF cepat / auto-refresh yang
      // responsnya datang terlambat tidak boleh menimpa TF terakhir.
      loadSeq: 0
    };

    root.innerHTML = '';
    root.classList.add('maa');
    var head = el('div', 'maa-head');
    var title = el('div', 'maa-title');
    title.innerHTML = '<strong>MATARY AI ANALYST</strong><span>Sinyal dari zona BR1/BR2 + skor konfluensi (SMC, candle, Fibo, MACD, S/R) — M1 hanya pantau</span>';
    var badge = el('span', 'maa-badge', state.symbol + ' • ' + state.tf);
    head.appendChild(title); head.appendChild(badge);

    var sourceBar = el('div', 'maa-source');
    sourceBar.setAttribute('role', 'status');

    var controls = el('div', 'maa-controls');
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
    var viewHint = el('span', 'maa-view-hint', '');
    viewHint.setAttribute('aria-live', 'polite');
    zoomGroup.appendChild(viewHint);
    var analyzeBtn = el('button', 'maa-btn maa-analyze', 'Analisa AI');
    analyzeBtn.type = 'button';
    analyzeBtn.addEventListener('click', function () { runAnalysis(true, true); });
    controls.appendChild(tfGroup); controls.appendChild(layerGroup);
    controls.appendChild(zoomGroup); controls.appendChild(analyzeBtn);

    var stepsBox = el('ol', 'maa-steps');
    stepsBox.setAttribute('aria-live', 'polite');
    STEPS.forEach(function (s) { stepsBox.appendChild(el('li', '', s)); });
    function refreshStepsText() {
      var items = stepsBox.querySelectorAll('li');
      if (items[3]) items[3].textContent = entryDisabledForTf(state.tf)
        ? 'Menampilkan konteks zona M1 (pantau — tanpa entry)'
        : STEPS[3];
    }
    refreshStepsText();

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

    var disclaimer = el('p', 'maa-disclaimer',
      'Analisa teknikal otomatis untuk edukasi, bukan rekomendasi investasi. Sinyal hanya dari zona BR1/BR2 ' +
      '(aktif saat close di dalam zona searah struktur); pola wedge/triangle/channel/Wolfe hanya info deskriptif, ' +
      'bukan sumber sinyal, dan skor pola bukan probabilitas menang. Harmonic pattern juga hanya info area pantau reaksi, ' +
      'bukan jaminan pantulan/sinyal. Sinyal hanya muncul bila skor sinyal di atas 70/100 ' +
      '(skor kualitas setup, bukan probabilitas menang). Timeframe M1 hanya pantau: tidak ada entry/sinyal/paper baru dari M1. ' +
      'Target 1R adalah referensi paper, bukan janji. ' +
      'Selalu pakai manajemen risiko.');

    root.appendChild(head); root.appendChild(sourceBar); root.appendChild(controls);
    root.appendChild(stepsBox); root.appendChild(chartWrap); root.appendChild(panel);
    root.appendChild(disclaimer);

    function setSource(label, isWarn) {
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
    setSource(state.sourceLabel, /DEMO/i.test(state.sourceLabel));

    function demoCandles(tf) {
      if (opts.dataByTf && opts.dataByTf[tf]) return opts.dataByTf[tf];
      // M1 demo WAJIB dari sampel M1 asli (opts.demoM1). Sampel demo dasar
      // adalah data M5; me-resample-nya ke 1 menit = mengarang bar, jadi
      // tanpa demoM1 kembalikan [] dan panel jujur bilang data kurang.
      if (tf === 'M1') return (opts.demoM1 && opts.demoM1.length) ? opts.demoM1 : [];
      if (opts.demoM5 && opts.demoM5.length) return resample(opts.demoM5, TF_MINUTES[tf]);
      if (opts.candles) return opts.candles;
      return [];
    }

    function loadCandles(tf, seq) {
      var isCurrent = function () { return seq == null || seq === state.loadSeq; };
      if (opts.apiUrl && !opts.demoOnly && typeof fetch === 'function') {
        var url = opts.apiUrl + '?symbol=' + encodeURIComponent(state.symbol) +
          '&tf=' + encodeURIComponent(tf) + '&limit=240';
        return fetch(url, { cache: 'no-store' }).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (data) {
          var arr = Array.isArray(data) ? data : data.candles;
          if (!arr || arr.length < 60) throw new Error('data candle kosong');
          var candles = arr.map(function (c) {
            return { t: +c.t, o: +c.o, h: +c.h, l: +c.l, c: +c.c };
          });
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
              setSource('Data candle live dari server (' + state.symbol + ' ' + tf +
                ') • update terakhir ' + fmtTime(upd) + ' WIB.', false);
            }
          }
          return candles;
        }).catch(function () {
          if (isCurrent()) {
            state.dataLive = false;
            setSource('DATA DEMO HISTORIS — endpoint candle belum tersedia / gagal dimuat. Bukan harga live.', true);
          }
          return demoCandles(tf);
        });
      }
      if (isCurrent()) state.dataLive = false;
      return Promise.resolve(demoCandles(tf));
    }

    function setTf(tf) {
      // Klik TF adalah aksi eksplisit user — termasuk klik TF yang sama,
      // yang berperilaku seperti klik Analisa AI (animasi diulang).
      // Animasi lama dibatalkan bersih; muatan lama yang datang terlambat
      // diabaikan lewat loadSeq, jadi TF terakhir yang menang.
      if (state.anim) cancelAnimation();
      state.busy = false;
      analyzeBtn.disabled = false;
      var seq = ++state.loadSeq;
      state.tf = tf;
      refreshStepsText();
      fetchPaperStatus(true); // status paper TF baru, lewati throttle
      badge.textContent = state.symbol + ' • ' + tf;
      tfGroup.querySelectorAll('button').forEach(function (b) {
        var on = b.dataset.tf === tf;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      loadCandles(tf, seq).then(function (candles) {
        if (seq !== state.loadSeq) return; // sudah diganti TF lagi
        state.candles = candles;
        state.view = null; // ganti TF/sumber data: zoom kembali ke bawaan
        state.hoverI = null;
        // Animasi drawing penuh seperti klik Analisa AI, juga untuk data
        // demo/basi yang ditampilkan (label jujurnya tidak berubah).
        // Candle < 60 bar: tidak ada yang bisa digambar, langsung final
        // dengan pesan data kurang. opts.animate=false tetap dihormati
        // di runAnalysis.
        if (candles.length >= 60) runAnalysis(true, true);
        else runAnalysis(false);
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
    /* Pencatatan paper trade ke /api/ai-performance/record (Performa
       Analis AI di Trade Performance). Fire-and-forget: kegagalan tidak
       pernah mengganggu chart. Syarat ketat:
       - hanya data LIVE segar (state.dataLive) — demo/basi tidak dicatat;
       - hanya bila sinyal ZONA BR1/BR2 aktif (pola tidak pernah dicatat);
       - sekali per setup zona per sesi mount (key = arah+BR1/BR2+batas
         zona dibulatkan, bukan entry yang bergeser tiap refresh) agar
         auto-refresh 60 detik tidak spam; server juga menegakkan satu
         posisi terbuka per tf + cooldown.
       Label paper "ZONA BR1"/"ZONA BR2", score = skor sinyal aktual
       (>70, gerbang skor; server menolak score <=70/kosong untuk zona).
       M1 tidak pernah dicatat (entry M1 dimatikan).
       Matikan via opts.paperRecord=false; endpoint override via
       opts.paperUrl (default: apiUrl /api/candles -> .../record). */
    function maybeRecordPaper() {
      try {
        // Entry M1 dimatikan: paper baru tidak pernah dicatat dari M1
        // (server juga menolak tf=M1 sebagai pertahanan kedua).
        if (entryDisabledForTf(state.tf)) return;
        if (opts.paperRecord === false || opts.demoOnly || !state.dataLive) return;
        if (typeof fetch !== 'function') return;
        var a = state.analysis;
        if (!a || !a.trade || a.trade.source !== 'ZONA') return;
        // Satu paper terbuka per TF: sinyal chart BR1 yang muncul saat
        // paper BR2 masih terbuka tetap tampil di chart/panel, tapi tidak
        // dicatat menimpa paper yang berjalan (server juga menegakkan
        // open_exists bila status paper belum termuat di sini).
        if (state.paperLoaded && currentPaper()) return;
        var url = opts.paperUrl || null;
        if (!url && opts.apiUrl) {
          url = String(opts.apiUrl).replace(/\/api\/candles.*$/, '/api/ai-performance/record');
          if (url === String(opts.apiUrl)) return; // apiUrl tak dikenal, jangan tebak
        }
        if (!url) return;
        var t = a.trade;
        var key = paperKeyForTrade(state.symbol, state.tf, t);
        if (state.paperKeys[key]) return;
        state.paperKeys[key] = true;
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: state.symbol, tf: state.tf, pattern: t.pattern,
            score: t.score, bias: t.bias,
            entry: t.entry, stop: t.stop, target: t.target
          })
        }).then(function (r) {
          // Server menolak karena data basi/entry bergeser: izinkan coba
          // lagi pada analisa berikutnya dengan harga yang lebih baru.
          if (r && (r.status === 409 || r.status === 422)) delete state.paperKeys[key];
          // Segarkan status paper terbuka agar ide yang baru tercatat
          // (atau yang sudah terbuka) langsung tampil di panel chart.
          else if (r && r.ok) fetchPaperStatus(true);
        }).catch(function (e) {
          delete state.paperKeys[key];
          if (typeof console !== 'undefined' && console.debug) {
            console.debug('paper record gagal (diabaikan):', e && e.message);
          }
        });
      } catch (e) { /* pencatatan tidak boleh mengganggu analisa */ }
    }
    /* Status paper terbuka untuk panel chart: GET /api/ai-performance
       (endpoint diturunkan dari apiUrl seperti record; override via
       opts.paperStatusUrl, matikan via opts.paperStatus=false).
       Fire-and-forget, kegagalan diam. Demo tidak pernah fetch.
       Throttle 20 detik kecuali force (mount/ganti TF/setelah record). */
    function paperStatusUrl() {
      if (opts.paperStatusUrl) return opts.paperStatusUrl;
      if (!opts.apiUrl) return null;
      var url = String(opts.apiUrl).replace(/\/api\/candles.*$/,
        '/api/ai-performance?symbol=' + encodeURIComponent(state.symbol));
      return url === String(opts.apiUrl) ? null : url;
    }
    function currentPaper() {
      for (var i = 0; i < state.paperTrades.length; i++) {
        if (state.paperTrades[i].tf === state.tf) return state.paperTrades[i];
      }
      return null;
    }
    function fetchPaperStatus(force) {
      try {
        if (opts.demoOnly || opts.paperStatus === false) return;
        if (typeof fetch !== 'function') return;
        var now = Date.now();
        if (!force && now - state.paperLastFetch < 20000) return;
        var url = paperStatusUrl();
        if (!url) return;
        state.paperLastFetch = now;
        fetch(url, { cache: 'no-store' }).then(function (r) {
          if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
          return r.json();
        }).then(function (data) {
          var list = data && Array.isArray(data.open_trades) ? data.open_trades : [];
          state.paperTrades = list.filter(function (p) {
            return p && p.tf && (p.bias === 'BUY' || p.bias === 'SELL') &&
              isNum(+p.entry) && isNum(+p.stop) && isNum(+p.target);
          }).map(function (p) {
            return {
              tf: p.tf, bias: p.bias, pattern: p.pattern || '',
              entry: +p.entry, stop: +p.stop, target: +p.target,
              rr: isNum(+p.rr) ? +p.rr : null,
              score: p.score, entry_t: isNum(+p.entry_t) ? +p.entry_t : null
            };
          });
          state.paperLoaded = true;
          if (state.analysis) renderPanel();
          draw(state.anim ? state.anim.progress : 1);
        }).catch(function () { /* status paper gagal dimuat: diam saja */ });
      } catch (e) { /* tidak boleh mengganggu chart */ }
    }
    function runAnalysis(animate, explicit) {
      if (state.busy) {
        // Analisa baru saat animasi jalan: batalkan yang lama, mulai lagi.
        if (animate && state.anim) cancelAnimation();
        else return Promise.resolve();
      }
      state.zona = computeZona(state.candles, state.tf, opts.zonaSwingLength);
      state.analysis = analyze(state.candles, { tf: state.tf, zona: state.zona });
      maybeRecordPaper();
      fetchPaperStatus(false);
      var duration = isNum(opts.animationMs) ? clamp(opts.animationMs, 0, 10000) : 4200;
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
      return { start: end - count, end: end, count: count, total: total };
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
    function resetZoom() {
      state.view = null;
      draw(state.anim ? state.anim.progress : 1);
    }
    function updateViewHint(v) {
      if (!v.total) { viewHint.textContent = ''; return; }
      var fmtDay = function (t) {
        return new Date(t).toLocaleDateString('id-ID',
          { day: '2-digit', month: 'short', timeZone: 'Asia/Jakarta' });
      };
      var text = v.count + ' bar • ' + fmtDay(state.candles[v.start].t) +
        ' – ' + fmtDay(state.candles[v.end - 1].t) +
        (v.end < v.total ? ' • riwayat' : '');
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
      var candles = state.candles, a = state.analysis;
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
        ctx.fillText('Tidak ada data candle.', 16, 32);
        return;
      }
      var view = effectiveView();
      var start = view.start, end = view.end, visible = view.count;
      var atLatest = end >= candles.length;
      updateViewHint(view);
      // Ruang proyeksi di kanan menyusut mengikuti zoom agar saat zoom
      // masuk penuh (24 bar) chart tidak separuh kosong.
      var future = clamp(Math.round(visible / 6), 4, 20);
      var axisW = 62, timeH = 20, padL = 6, padT = 10;
      var plotW = wrapW - axisW - padL;
      var paneCount = (state.layers.rsi ? 1 : 0) + (state.layers.macd ? 1 : 0);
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
      // Garis paper terbuka yang beda dari sinyal chart: levelnya ikut
      // masuk skala agar tidak terpotong clip (hanya di tepi terbaru).
      var paper = currentPaper();
      var paperCmp = paper && a ? comparePaper(paper, a.trade, a.trade && a.trade.pattern) : null;
      var showPaperLines = !!(paper && atLatest && paperCmp && paperCmp.code !== 'SAMA');
      if (showPaperLines) {
        minP = Math.min(minP, paper.stop, paper.target);
        maxP = Math.max(maxP, paper.stop, paper.target);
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
      // Kamera sinematik (hanya selama animasi): skala harga mengerucut ke
      // zona aktif/terdekat + level trade, lalu melebar lagi ke skala penuh.
      if (prog < 1 && a && a.zonaSignal && atLatest && state.layers.zona && isNum(a.atr)) {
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
      // Semua gambar plot di-clip ke persegi plot: garis pola/fibo/zona/
      // label tidak boleh tumpah ke sumbu harga, pane, atau sumbu waktu
      // saat zoom/pan. Label sumbu & harga terakhir digambar di luar clip.
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, plotW, plotH);
      ctx.clip();
      if (state.layers.zona && state.zona) drawZona(ctx, state.zona, x, y, start, end - 1, padL, plotW, padT, plotH, minP, maxP, phase(p3, 0, 0.7));
      var zones = global.MATARY_AI_ZONES;
      if (Array.isArray(zones)) {
        zones.forEach(function (z) {
          if (!isNum(z.top) || !isNum(z.bottom)) return;
          var zw = plotW * phase(p3, 0, 0.7);
          if (zw <= 0) return;
          ctx.fillStyle = /BR1/i.test(z.label || '') ? 'rgba(241,197,107,.13)' : 'rgba(66,217,237,.12)';
          ctx.fillRect(padL, y(z.top), zw, Math.max(2, y(z.bottom) - y(z.top)));
          ctx.globalAlpha = phase(p3, 0.4, 1);
          ctx.fillStyle = '#d6e5ee';
          ctx.fillText((z.label || 'ZONA') + ' ' + fmt(z.bottom) + '–' + fmt(z.top), padL + 6, y(z.top) - 4);
          ctx.globalAlpha = 1;
        });
      }

      // SMC: FVG + Order Block (kotak di bawah candle, fase 3 wipe)
      if (a && state.layers.smc && a.smc) drawSmc(ctx, a, x, y, start, padL, plotW, p3);

      // zona risiko/reward + garis pola (di bawah candle agar candle tetap terbaca)
      if (a && a.top && state.layers.pola) drawPattern(ctx, a, x, y, start, lastI, future, padL, plotW, p3, phase(prog, 0.92, 1));

      // candle (selama fase scan: yang belum disapu redup, menyala saat dilewati pita)
      var bw = Math.max(1, Math.min(9, stepX * 0.68));
      var scanX = padL + plotW * p1;
      var revealing = prog < 1 && p1 < 1;
      for (i = start; i < end; i++) {
        c = candles[i];
        ctx.globalAlpha = revealing ? 0.14 + 0.86 * clamp((scanX - x(i)) / 36, 0, 1) : 1;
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

      if (a && state.layers.sr) {
        drawLevel(ctx, a.sr.support, '#2ebd85', 'S', x, y, start, lastI + future, padL, plotW, phase(p3, 0.45, 1));
        drawLevel(ctx, a.sr.resistance, '#e5484d', 'R', x, y, start, lastI + future, padL, plotW, phase(p3, 0.6, 1));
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
      if (a && state.layers.pola && a.candlePatterns) {
        drawCandlePatterns(ctx, a, candles, x, y, start, end, phase(prog, 0.4, 0.75));
      }
      if (a && state.layers.smc && a.smc && a.smc.sweep) {
        drawSweep(ctx, a.smc.sweep, x, y, start, end, phase(p3, 0.5, 1));
      }

      if (a && state.layers.harmonic) {
        drawHarmonic(ctx, a, x, y, start, end, lastI, future, padL, plotW,
          phase(p3, 0.1, 1), phase(prog, 0.9, 1));
      }

      // Sinyal zona menempel di bar terakhir: hanya digambar bila jendela
      // mencapai bar terakhir, agar labelnya tidak melayang saat pan.
      // Mengikuti layer BR1/BR2 (sumber sinyal), bukan layer Pola.
      if (a && a.trade && state.layers.zona && atLatest) {
        drawTrade(ctx, a, x, y, lastI, future, padL, plotW, p4);
        drawConfluenceChips(ctx, a, padL, padT, plotW, p4);
        drawSignalFx(ctx, a, candles[lastI], x, y, lastI, padL, plotW, padT, plotH, prog, p4);
      }
      if (showPaperLines) drawPaperLines(ctx, paper, padL, plotW, y, p4);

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
      state._geom = { start: start, end: end, count: visible, total: candles.length, stepX: stepX, padL: padL, plotW: plotW };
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

    function drawZona(ctx, z, x, y, start, lastI, padL, plotW, padT, plotH, minP, maxP, prog) {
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
        ctx.fillText(row[0] + ' ' + fmt(zone.bottom) + '–' + fmt(zone.top), padL + 6, y(zone.top) - 4);
        ctx.globalAlpha = 1;
      });
      // marker break struktur (BOS/CHoCH) terakhir yang terlihat
      ctx.font = '9px ui-monospace, monospace';
      (z.breaks || []).slice(-6).forEach(function (b) {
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

    /* Garis entry/stop/target paper terbuka: tipis, putus-putus, warna
       redup, label PAPER di kiri — beda jelas dari garis trade chart
       (solid, label kanan). Hanya digambar bila beda dari sinyal chart
       (badge != SAMA) dan jendela menempel bar terakhir; ikut fase 4
       animasi. Tanpa toggle: selalu tampil samar. */
    function drawPaperLines(ctx, p, padL, plotW, y, prog) {
      var pr = prog == null ? 1 : prog;
      if (pr <= 0 || !p) return;
      var x1 = padL + plotW;
      ctx.save();
      ctx.setLineDash([3, 5]);
      ctx.lineWidth = 1;
      [['PAPER ENTRY ' + fmt(p.entry), p.entry, 'rgba(214,229,238,.75)', phase(pr, 0.1, 0.65)],
       ['PAPER STOP ' + fmt(p.stop), p.stop, 'rgba(255,154,165,.8)', phase(pr, 0.3, 0.85)],
       ['PAPER TARGET ' + fmt(p.target), p.target, 'rgba(143,240,198,.8)', phase(pr, 0.5, 1)]]
      .forEach(function (row) {
        if (row[3] <= 0) return;
        ctx.strokeStyle = row[2];
        ctx.globalAlpha = 0.85;
        partialSeg(ctx, padL, y(row[1]), x1, y(row[1]), row[3]);
        var la = phase(row[3], 0.7, 1);
        if (la > 0) {
          ctx.globalAlpha = la;
          ctx.fillStyle = row[2];
          ctx.font = 'bold 9px ui-monospace, monospace';
          ctx.fillText(row[0], padL + 6, y(row[1]) - 3);
        }
      });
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
      var fvg = a.smc.fvg || {};
      smcBox(ctx, fvg.bullish, 'FVG Bull', 'rgba(46,189,133,.14)', '#2ebd85',
        x, y, start, padL, plotW, phase(pr, 0, 0.75));
      smcBox(ctx, fvg.bearish, 'FVG Bear', 'rgba(229,72,77,.14)', '#e5484d',
        x, y, start, padL, plotW, phase(pr, 0.15, 0.9));
      var ob = a.smc.orderBlock;
      if (ob) {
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
      var list = (a.candlePatterns || []).filter(function (cp) { return cp.i >= start && cp.i < end; });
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
    /* Kartu Analisa Entri: narasi kenapa entri / ragu / batal / rencana.
       Bagian muncul bertahap (CSS animation-delay lewat --d). */
    function entryNarrativeHtml(a) {
      var n = a && a.narrative;
      if (!n) return '';
      var html = '<div class="maa-card maa-narr ' +
        (n.tone === 'buy' ? 'is-buy' : n.tone === 'sell' ? 'is-sell' : '') + '">' +
        '<div class="maa-trade-head"><strong>Analisa Entri</strong>' +
        '<span class="maa-score">konfluensi multi-faktor</span></div>' +
        '<p class="maa-narr-head">' + esc(n.headline) + '</p>';
      n.sections.forEach(function (sc, si) {
        html += '<div class="maa-narr-sec maa-narr-' + sc.kind + '" style="--d:' + (si * 110) + 'ms">' +
          '<h4>' + esc(sc.title) + '</h4><ul>' +
          sc.items.map(function (it) { return '<li>' + esc(it) + '</li>'; }).join('') +
          '</ul></div>';
      });
      return html + '<p class="maa-narr-foot">Narasi deskriptif dari skor & bacaan chart — bukan rekomendasi investasi, bukan probabilitas menang.</p></div>';
    }

    function scoreBreakdownHtml(sig) {
      if (!sig || sig.score == null || !sig.scoreBreakdown || !sig.scoreBreakdown.length) return '';
      return '<p><b>Skor sinyal <span class="maa-count" data-count="' + sig.score + '">' + sig.score + '</span>/100</b> (syarat sinyal: di atas ' +
        SIGNAL_SCORE_THRESHOLD + '; skor kualitas setup, bukan probabilitas menang).</p>' +
        '<ul class="maa-candidates">' +
        sig.scoreBreakdown.map(function (c) {
          return '<li><span>' + esc(c.label) + ' — ' + esc(c.note) + '</span>' +
            '<span>' + c.points + '/' + c.max + '</span></li>';
        }).join('') + '</ul>';
    }

    /* Kartu status paper terbuka TF aktif, tepat di bawah trade idea
       chart, agar beda snapshot paper vs bacaan chart terkini terlihat. */
    function paperPanelHtml(a) {
      var head = '<div class="maa-card maa-paper"><div class="maa-trade-head">' +
        '<strong>Paper Terbuka • ' + esc(state.tf) + '</strong>';
      if (opts.demoOnly) {
        return head + '</div><p>Mode demo — paper tidak dicatat.' +
          (entryDisabledForTf(state.tf)
            ? ' Entry M1 juga dimatikan: M1 hanya pantau, tidak ada paper baru dari M1.' : '') +
          '</p></div>';
      }
      if (opts.paperStatus === false || !paperStatusUrl()) {
        return head + '</div><p>Status paper tidak tersedia (endpoint tidak dikonfigurasi).</p></div>';
      }
      if (!state.paperLoaded) {
        return head + '</div><p>Memuat status paper…</p></div>';
      }
      var p = currentPaper();
      if (!p) {
        if (entryDisabledForTf(state.tf)) {
          return head + '</div><p>Tidak ada paper terbuka di M1. Entry M1 ' +
            'dimatikan — M1 hanya pantau, jadi tidak ada sinyal/paper baru ' +
            'yang akan tercatat dari timeframe ini.</p></div>';
        }
        var note = 'Tidak ada paper terbuka di ' + esc(state.tf) +
          ' — sinyal zona BR1/BR2 live berikutnya akan tercatat otomatis.';
        if (a.trade && state.dataLive) {
          note += ' Chart saat ini punya sinyal zona aktif; pencatatan bisa tertunda ' +
            'cooldown setelah paper sebelumnya close.';
        }
        return head + '</div><p>' + note + '</p></div>';
      }
      // Paper M1 lama: badge tidak boleh mengesankan ada sinyal M1 baru.
      var cmp = entryDisabledForTf(state.tf)
        ? { code: 'ENTRY_OFF', label: 'ENTRY M1 DIMATIKAN' }
        : comparePaper(p, a.trade, a.trade && a.trade.pattern);
      var badgeCls = cmp.code === 'SAMA' ? 'is-same'
        : cmp.code === 'BEDA_ARAH' ? 'is-opposite'
        : (cmp.code === 'CHART_WAIT' || cmp.code === 'ENTRY_OFF') ? 'is-wait' : 'is-shift';
      var buy = p.bias === 'BUY';
      var html = head +
        '<span class="maa-paper-badge ' + badgeCls + '">' + cmp.label + '</span></div>' +
        '<p><b>' + p.bias + '</b> • ' + esc(p.pattern || 'sumber tidak tercatat') +
        (p.entry_t ? ' • tercatat ' + fmtTime(p.entry_t) + ' WIB (umur ~' +
          fmtAge(Date.now() - p.entry_t) + ')' : '') + '</p>' +
        '<div class="maa-levels">' +
        '<div><span>Entry paper</span><b>' + fmt(p.entry) + '</b></div>' +
        '<div><span>Stop paper</span><b class="is-red">' + fmt(p.stop) + '</b></div>' +
        '<div><span>Target paper</span><b class="is-green">' + fmt(p.target) + '</b></div>' +
        '<div><span>R:R paper</span><b>' + (p.rr != null ? fmt(p.rr) : '—') + '</b></div></div>';
      var lastClose = state.candles.length ? state.candles[state.candles.length - 1].c : null;
      var floating = state.dataLive ? paperFloatingR(p, lastClose) : null;
      if (floating != null) {
        var prog = floating >= 0 && p.rr > 0
          ? ' • ' + fmt(Math.min(100, floating / p.rr * 100), 0) + '% perjalanan ke target'
          : floating < 0
            ? ' • ' + fmt(Math.min(100, Math.abs(floating) * 100), 0) + '% perjalanan ke stop'
            : '';
        html += '<p>Floating <b class="' + (floating >= 0 ? 'maa-bull' : 'maa-bear') + '">' +
          (floating >= 0 ? '+' : '') + fmt(floating) + 'R</b> dari harga terakhir ' +
          fmt(lastClose) + ' (belum close)' + prog + '.</p>';
      } else {
        html += '<p>Floating R tidak dihitung: harga live segar tidak tersedia.</p>';
      }
      html += entryDisabledForTf(state.tf)
        ? '<p>Paper M1 ini sisa versi sebelumnya dan dibiarkan selesai apa ' +
          'adanya (TP/SL/timeout). Entry M1 sekarang dimatikan — M1 hanya ' +
          'pantau, tidak ada sinyal/paper baru dari M1.</p></div>'
        : '<p>Paper adalah snapshot saat tercatat; chart analisa ulang tiap refresh. ' +
          'Sinyal zona baru tercatat setelah paper ini close. Paper lama berlabel nama pola ' +
          'adalah sisa mesin pola sebelumnya dan dibiarkan selesai apa adanya.</p></div>';
      return html;
    }

    /* Kartu Harmonic Pattern: info deskriptif saja, sejajar Fibo/SMC.
       Tidak ikut hitungan konfluensi dan tidak mengubah sinyal/paper. */
    function harmonicPanelHtml(a) {
      var head = '<div class="maa-card maa-harmonic"><div class="maa-trade-head">' +
        '<strong>Harmonic Pattern (info saja — bukan sumber sinyal)</strong>';
      var h = a.harmonic;
      if (!h || h.status === 'none') {
        return head + '</div><p>Tidak ada pola harmonic yang memenuhi rasio ' +
          '(Gartley/Bat/Butterfly/Crab/Shark/Cypher/ABCD) pada swing terakhir.</p>' +
          '<p>Harmonic hanya area pantau reaksi, bukan jaminan pantulan/sinyal — ' +
          (entryDisabledForTf(state.tf)
            ? 'di M1 ini hanya konteks pantau, entry M1 dimatikan.'
            : 'sinyal tetap menunggu close masuk BR1/BR2.') + '</p></div>';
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
        '<p>Harmonic hanya area pantau reaksi, bukan jaminan pantulan/sinyal — ' +
        (entryDisabledForTf(state.tf)
          ? 'di M1 ini hanya konteks pantau, entry M1 dimatikan.'
          : 'sinyal tetap menunggu close masuk BR1/BR2 searah struktur.') + '</p></div>';
    }

    function renderPanel() {
      var a = state.analysis;
      if (!a || !a.ok) {
        panel.innerHTML = '<div class="maa-card"><strong>Analisa belum bisa jalan.</strong><p>' +
          esc(a && a.error ? a.error : 'Data candle belum tersedia.') + '</p></div>' +
          paperPanelHtml({});
        return;
      }
      var html = '';
      var sig = a.zonaSignal;
      if (a.entryDisabled || entryDisabledForTf(state.tf)) {
        html += '<div class="maa-card maa-wait maa-monitor"><strong>M1 hanya pantau — entry dimatikan.</strong>';
        if (sig && sig.nearest) {
          html += '<p>Konteks zona: bias struktur <b>' +
            (sig.waitedDirection || 'netral') + '</b> • zona terdekat <b>' +
            sig.nearest.name + ' ' + fmt(sig.nearest.bottom) + ' – ' +
            fmt(sig.nearest.top) + '</b> (' + esc(sig.nearest.statusLabel) +
            '), harga ' + fmt(a.price) + ', jarak ke zona <b>' +
            fmt(sig.nearest.distance) + '</b>.</p>';
        }
        if (sig && sig.reason) html += '<p>' + esc(sig.reason) + '</p>';
        html += scoreBreakdownHtml(sig);
        html += '<p>Tidak ada sinyal BUY/SELL, trade idea, atau paper baru dari M1 — ' +
          'chart, zona BR1/BR2, pola, dan harmonic tetap tampil sebagai pantauan/info.' +
          (a.top ? ' Pola ' + esc(a.top.name) + ' terdeteksi sebagai info saja.' : '') +
          (a.harmonic && a.harmonic.status !== 'none'
            ? ' Harmonic ' + esc(a.harmonic.name) + ' ' + esc(a.harmonic.direction) + ' ' +
              esc(a.harmonic.statusLabel.toLowerCase()) + ' juga hanya info.'
            : '') +
          '</p></div>';
      } else if (a.trade) {
        var t = a.trade, buy = t.bias === 'BUY';
        html += '<div class="maa-card maa-trade ' + (buy ? 'is-buy' : 'is-sell') + '">' +
          '<div class="maa-trade-head"><span class="maa-bias">' + t.bias + '</span>' +
          '<strong>ZONA ' + esc(t.zone) + '</strong>' +
          '<span class="maa-score">Skor sinyal <span class="maa-count" data-count="' + t.score + '">' + t.score + '</span>/100 • ' +
          esc(t.zoneStatusLabel) + '</span></div>' +
          '<div class="maa-levels">' +
          '<div><span>Entry referensi (close)</span><b>' + fmt(t.entry) + '</b></div>' +
          '<div><span>Stop</span><b class="is-red">' + fmt(t.stop) + '</b></div>' +
          '<div><span>Target referensi 1R</span><b class="is-green">' + fmt(t.target) + '</b></div>' +
          '<div><span>R:R</span><b>' + fmt(t.rr, 1) + '</b></div></div>' +
          '<p>Sumber sinyal: zona ' + esc(t.zone) + ' ' + fmt(t.zoneBottom) + ' – ' + fmt(t.zoneTop) +
          ' (' + esc(t.zoneStatusLabel) + '), arah zona ' + t.bias + '. Stop di luar tepi jauh zona + buffer 0,1% harga.</p>' +
          scoreBreakdownHtml(sig) +
          (t.note ? '<p>' + esc(t.note) + '</p>' : '') +
          '<p class="maa-invalid">Invalidasi: batal jika candle close ' + (buy ? 'di bawah' : 'di atas') +
          ' <b>' + fmt(t.invalidation) + '</b>.</p>' +
          '<p>Pola teknikal &amp; harmonic di chart hanya info deskriptif — tidak menentukan sinyal ini.</p></div>';
      } else {
        var waitTitle = sig && sig.score != null && sig.activeZone
          ? 'WAIT — sudah di zona ' + sig.activeZone.name + ', skor sinyal ' +
            sig.score + '/100 belum di atas ' + SIGNAL_SCORE_THRESHOLD + '.'
          : sig && sig.waitedDirection
            ? 'WAIT — menunggu harga masuk zona ' + sig.waitedDirection + '.'
            : 'WAIT — belum ada setup zona aktif.';
        html += '<div class="maa-card maa-wait"><strong>' + waitTitle + '</strong>';
        if (sig && sig.nearest) {
          html += '<p>Zona terdekat: <b>' + sig.nearest.name + ' ' + fmt(sig.nearest.bottom) +
            ' – ' + fmt(sig.nearest.top) + '</b> (' + esc(sig.nearest.statusLabel) +
            '), harga ' + fmt(a.price) + ', jarak ke zona <b>' + fmt(sig.nearest.distance) + '</b>.</p>';
        }
        if (sig && sig.reason) html += '<p>' + esc(sig.reason) + '</p>';
        html += scoreBreakdownHtml(sig);
        html += '<p>Sinyal hanya aktif saat close masuk BR1/BR2 searah struktur ' +
          'dan skor sinyal di atas ' + SIGNAL_SCORE_THRESHOLD + '/100.' +
          (a.top ? ' Pola ' + esc(a.top.name) + ' terdeteksi, tapi itu hanya info — tidak mengubah WAIT jadi sinyal.' : '') +
          (a.harmonic && a.harmonic.status !== 'none'
            ? ' Harmonic ' + esc(a.harmonic.name) + ' ' + esc(a.harmonic.direction) + ' ' +
              esc(a.harmonic.statusLabel.toLowerCase()) + ' juga hanya info — tidak mengubah WAIT jadi sinyal.'
            : '') +
          '</p></div>';
      }
      html += entryNarrativeHtml(a);
      html += paperPanelHtml(a);
      if (state.zona) {
        var z = state.zona;
        var zoneRows = sig && sig.zones && sig.zones.length ? sig.zones : [
          { name: 'BR1', bottom: z.zones.br1.bottom, top: z.zones.br1.top, statusLabel: '—' },
          { name: 'BR2', bottom: z.zones.br2.bottom, top: z.zones.br2.top, statusLabel: '—' }
        ];
        // Urutan tampil BR1 lalu BR2.
        zoneRows = zoneRows.slice().sort(function (x, y) { return x.name < y.name ? -1 : 1; });
        var m1Pantau = entryDisabledForTf(state.tf);
        html += '<div class="maa-card"><strong>ZONA A1 (BR1/BR2)' +
          (m1Pantau ? ' — konteks pantau M1' : ' — sumber sinyal') + '</strong>' +
          '<p>Bias struktur: ' + esc(z.biasLabel) + ' • Arah zona: ' +
          (z.bias === 1 ? 'BUY' : z.bias === -1 ? 'SELL' : 'netral') +
          (m1Pantau
            ? ' • entry M1 dimatikan (pantau saja)'
            : sig && sig.state === 'ACTIVE' && sig.trade
              ? ' • sinyal aktif di ' + sig.trade.zone + ' (' + esc(sig.trade.zoneStatusLabel) +
                '), skor sinyal ' + sig.score + '/100'
              : sig && sig.score != null && sig.activeZone
                ? ' • sudah di ' + sig.activeZone.name + ' tapi skor ' + sig.score +
                  '/100 belum di atas ' + SIGNAL_SCORE_THRESHOLD
                : sig && sig.waitedDirection
                  ? ' • ditunggu: harga masuk zona untuk ' + sig.waitedDirection : '') + '</p>' +
          '<ul class="maa-candidates">' +
          zoneRows.map(function (r) {
            return '<li><span>' + r.name + ' ' + fmt(r.bottom) + ' – ' + fmt(r.top) + '</span>' +
              '<span>' + esc(r.statusLabel) + '</span></li>';
          }).join('') +
          '</ul><p>Zona dihitung dari candle yang sama oleh zona-chart-engine.js. ' +
          (m1Pantau
            ? 'Di M1 zona ini hanya konteks pantau — tidak ada entry/sinyal/paper baru dari M1; pola di chart hanya info.'
            : 'Sinyal, trade idea, dan paper hanya berasal dari zona ini; pola di chart hanya info.') +
          '</p></div>';
      }

      html += harmonicPanelHtml(a);

      // Ringkasan konfluensi deskriptif + analisa teknikal lainnya.
      var conf = buildConfluence(a, state.zona);
      var biasCls = function (b) {
        return b === 'Bullish' ? 'maa-bull' : b === 'Bearish' ? 'maa-bear' : 'maa-netral';
      };
      html += '<div class="maa-card"><strong>Ringkasan Konfluensi</strong>' +
        '<ul class="maa-candidates maa-conf">' +
        conf.rows.map(function (r) {
          return '<li><span>' + esc(r.label) + '</span>' +
            '<span class="' + biasCls(r.bias) + '">' + r.bias + '</span>' +
            '<span>' + esc(r.value) + '</span></li>';
        }).join('') + '</ul>' +
        '<p><b>' + conf.bullish + ' bullish • ' + conf.bearish + ' bearish • ' +
        conf.netral + ' netral.</b> Hitungan konfluensi deskriptif, bukan ' +
        'probabilitas menang / bukan sinyal.</p></div>';

      var techRows = [];
      if (a.fibo && a.fibo.nearest) {
        techRows.push(['Fibonacci terdekat',
          'level ' + a.fibo.nearest.ratio.toFixed(3) + ' di ' + fmt(a.fibo.nearest.price) +
          ' (leg ' + a.fibo.direction + ' ' + fmt(a.fibo.from.price) + ' → ' + fmt(a.fibo.to.price) + ')',
          'Harga ' + fmt(a.price) + ', jarak ' + fmt(Math.abs(a.price - a.fibo.nearest.price)) +
          ' dari level itu. Area pantau reaksi, bukan jaminan pantulan.']);
      } else {
        techRows.push(['Fibonacci', 'tidak ada leg swing yang cukup', 'Tunggu swing terbentuk.']);
      }
      if (a.bollinger && a.bollinger.percentB != null) {
        var bb = a.bollinger;
        techRows.push(['Bollinger Bands (20, 2σ)',
          '%B ' + fmt(bb.percentB, 2) + ' • band ' + fmt(bb.lowerVal) + ' – ' + fmt(bb.upperVal) +
          ' • bandwidth ' + fmt(bb.bandwidth * 100, 2) + '% (' + bb.state + ')',
          bb.state === 'squeeze' ? 'Band menyempit vs median — volatilitas terkompresi, waspada ekspansi arah mana pun.'
            : bb.state === 'ekspansi' ? 'Band melebar vs median — volatilitas sedang mengembang.'
            : 'Lebar band normal vs median terakhir.']);
      }
      if (a.macd && a.macd.histVal != null) {
        var md = a.macd;
        techRows.push(['MACD (12,26,9)',
          md.bias + ' • MACD ' + fmt(md.macdVal) + ' / Signal ' + fmt(md.signalVal) +
          ' / Histogram ' + fmt(md.histVal) +
          (md.histExpanding != null ? ' (' + (md.histExpanding ? 'mengembang' : 'menyusut') + ')' : ''),
          md.crossBarsAgo != null
            ? 'Cross ' + md.crossType + ' terakhir ' + md.crossBarsAgo + ' bar lalu.'
            : 'Belum ada cross pada data ini.']);
      }
      var fvg = a.smc && a.smc.fvg ? a.smc.fvg : {};
      var fvgText = [];
      if (fvg.bullish) fvgText.push('Bullish ' + fmt(fvg.bullish.bottom) + ' – ' + fmt(fvg.bullish.top) +
        ' (' + fmtTime(fvg.bullish.t) + ' WIB)');
      if (fvg.bearish) fvgText.push('Bearish ' + fmt(fvg.bearish.bottom) + ' – ' + fmt(fvg.bearish.top) +
        ' (' + fmtTime(fvg.bearish.t) + ' WIB)');
      techRows.push(['Fair Value Gap (belum terisi)',
        fvgText.length ? fvgText.join(' • ') : 'tidak ada',
        fvgText.length ? 'Celah harga yang belum ditutup penuh; sering jadi area pantau reaksi.'
          : 'Tidak ada FVG terbuka pada data ini.']);
      var ob = a.smc ? a.smc.orderBlock : null;
      techRows.push(['Order Block',
        ob ? (ob.type === 'bullish' ? 'Bullish ' : 'Bearish ') + fmt(ob.bottom) + ' – ' + fmt(ob.top) +
          ' (' + fmtTime(ob.t) + ' WIB)' : 'tidak ada',
        ob ? 'Candle berlawanan arah terakhir sebelum break struktur; area pantau, bukan jaminan.'
          : 'Tidak ada break struktur + order block yang jelas.']);
      var swp = a.smc ? a.smc.sweep : null;
      techRows.push(['Liquidity Sweep',
        swp ? 'Sweep ' + swp.type + ' di ' + fmt(swp.level) + ' (' + fmtTime(swp.t) + ' WIB)' : 'tidak ada',
        swp ? 'Wick menembus swing ' + swp.type + ' lalu close kembali ke dalam — bacaan ' +
          swp.bias.toLowerCase() + ' deskriptif.'
          : 'Tidak ada sweep dalam 30 bar terakhir.']);
      techRows.push(['Pola candle terakhir',
        a.candlePatterns && a.candlePatterns.length
          ? a.candlePatterns.map(function (cp) {
              return cp.name + ' (' + fmtTime(cp.t) + ' WIB)';
            }).join(' • ')
          : 'tidak ada pola menonjol',
        'Dari 12 bar terakhir; penanda ▲/▼/◆ di chart (layer Pola). Konteks lokasi lebih penting dari namanya.']);
      if (a.volatility) {
        techRows.push(['Volatilitas (ATR14)',
          fmt(a.atr) + ' • rezim ' + a.volatility.regime +
          (a.volatility.ratio != null ? ' (' + fmt(a.volatility.ratio, 2) + '× median 100 bar)' : ''),
          a.volatility.regime === 'tinggi' ? 'Gerakan lebih liar dari biasanya — stop sempit rawan kena noise.'
            : a.volatility.regime === 'rendah' ? 'Gerakan lebih tenang dari biasanya.'
            : 'Volatilitas di kisaran normalnya.']);
      }
      html += '<div class="maa-card"><strong>Analisa Teknikal Lainnya</strong>' +
        '<ul class="maa-tech">' +
        techRows.map(function (r) {
          return '<li><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b>' +
            '<span>' + esc(r[2]) + '</span></li>';
        }).join('') + '</ul></div>';

      if (a.reasons.length) {
        html += '<div class="maa-card"><strong>Alasan analisa (sinyal dari zona)</strong><ul class="maa-reasons">' +
          a.reasons.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul></div>';
      }
      if (a.patterns.length) {
        html += '<div class="maa-card"><strong>Kandidat pola (info saja — bukan sumber sinyal)</strong><ul class="maa-candidates">' +
          a.patterns.map(function (p) {
            return '<li><span>' + esc(p.name) + (p.bias ? ' • ' + p.bias : ' • netral') + '</span>' +
              '<span>' + p.touches + ' sentuhan • skor ' + p.score + '</span></li>';
          }).join('') + '</ul></div>';
      }
      panel.innerHTML = html;
    }

    /* Interaksi chart: hover/tap = readout OHLC; seret = pan; roda mouse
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
      var rsiVal = state.analysis && state.analysis.rsiArr ? state.analysis.rsiArr[i] : null;
      readout.textContent = fmtTime(c.t) + ' WIB • O ' + fmt(c.o) + ' H ' + fmt(c.h) +
        ' L ' + fmt(c.l) + ' C ' + fmt(c.c) + (rsiVal != null ? ' • RSI ' + fmt(rsiVal, 1) : '');
      draw();
    }
    var pointers = {};   // pointerId -> {x, y}
    var pointerCount = 0;
    var drag = null;     // {id, startX, viewStart, count, moved}
    var pinch = null;    // {dist, view, anchor}
    function pinchDist() {
      var pts = Object.keys(pointers).map(function (k) { return pointers[k]; });
      if (pts.length < 2) return 0;
      var dx = pts[0].x - pts[1].x, dy = pts[0].y - pts[1].y;
      return Math.sqrt(dx * dx + dy * dy);
    }
    function pinchMidX() {
      var pts = Object.keys(pointers).map(function (k) { return pointers[k]; });
      return pts.length < 2 ? 0 : (pts[0].x + pts[1].x) / 2;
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
        pinch = { dist: pinchDist(), view: effectiveView(), anchor: barAtX(pinchMidX()) };
      } else if (pointerCount === 1) {
        var v = effectiveView();
        drag = { id: id, startX: pos.x, viewStart: v.start, count: v.count, moved: false };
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
          zoomBy(pinch.dist / dist, pinch.anchor, pinch.view);
        }
        return;
      }
      if (drag && drag.id === id && (ev.buttons || ev.pointerType === 'touch')) {
        var dx = pos.x - drag.startX;
        if (Math.abs(dx) > 4) drag.moved = true;
        if (drag.moved) {
          canvas.classList.add('is-panning');
          var g = state._geom;
          if (g && g.stepX > 0) {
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
        if (!drag.moved) onHover(ev); // tap: readout di titik sentuh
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
    });

    var resizeTimer = null;
    global.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { draw(state.anim ? state.anim.progress : 1); }, 120);
    });

    fetchPaperStatus(true);
    var initialSeq = state.loadSeq;
    loadCandles(state.tf, initialSeq).then(function (candles) {
      if (initialSeq !== state.loadSeq) return; // user sudah ganti TF
      state.candles = candles;
      draw();
      // Autoplay animasi drawing sekali saat pertama tampil, supaya gaya
      // analisanya langsung terlihat tanpa harus klik dulu.
      runAnalysis(true, false);
    });

    // Auto-refresh data live tiap 60 detik: hanya saat tab terlihat dan
    // section masih ada di halaman, tidak tumpang tindih, dan analisa ulang
    // hanya bila candle/sumber benar-benar berubah (termasuk pulih dari
    // fallback demo begitu endpoint candle mulai terisi).
    var refreshTimer = null;
    var refreshing = false;
    function candleSignature(candles) {
      if (!candles.length) return '0';
      var last = candles[candles.length - 1];
      return candles.length + '|' + last.t + '|' + last.c + '|' + state.sourceLabel;
    }
    if (opts.apiUrl && !opts.demoOnly && typeof fetch === 'function' &&
        typeof setInterval === 'function') {
      refreshTimer = setInterval(function () {
        if (refreshing) return;
        if (typeof document !== 'undefined') {
          if (document.hidden) return;
          if (document.contains && !document.contains(root)) return;
        }
        refreshing = true;
        fetchPaperStatus(false);
        var before = candleSignature(state.candles);
        var refreshSeq = state.loadSeq;
        var refreshTf = state.tf;
        loadCandles(refreshTf, refreshSeq).then(function (candles) {
          refreshing = false;
          // User ganti TF saat refresh berjalan: hasil refresh TF lama
          // dibuang, animasi TF baru tidak diganggu.
          if (refreshSeq !== state.loadSeq || refreshTf !== state.tf) return;
          if (candleSignature(candles) === before) return;
          if (state.anim) cancelAnimation(); // data baru: lompat ke final
          // Zoom: bila jendela menempel bar terakhir, ikuti candle baru
          // (jumlah bar tetap); bila sedang menggeser riwayat, posisi
          // dipertahankan apa adanya.
          var oldView = effectiveView();
          var wasAtLatest = oldView.end >= state.candles.length;
          state.candles = candles;
          if (state.view && wasAtLatest) {
            state.view = { start: candles.length - oldView.count, end: candles.length };
          }
          draw();
          runAnalysis(false);
        }, function () { refreshing = false; });
      }, 60000);
    }

    return {
      setTf: setTf,
      analyze: function () { return runAnalysis(true, true); },
      getState: function () { return state; },
      getView: function () { return effectiveView(); },
      zoomIn: function () { zoomBy(0.75); },
      zoomOut: function () { zoomBy(1.33); },
      resetZoom: resetZoom,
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
    zigzag: zigzag, resample: resample, computeRR: computeRR,
    linreg: linreg, PATTERN_NAMES: PATTERN_NAMES,
    bollinger: bollinger, macd: macd, fibonacci: fibonacci,
    detectFVG: detectFVG, detectOrderBlock: detectOrderBlock,
    liquiditySweep: liquiditySweep, candlePatterns: candlePatterns,
    detectHarmonic: detectHarmonic, HARMONIC_DEFS: HARMONIC_DEFS,
    swingStructure: swingStructure, volatilityRegime: volatilityRegime,
    buildConfluence: buildConfluence,
    buildZonaSignal: buildZonaSignal, computeZona: computeZona,
    entryDisabledForTf: entryDisabledForTf,
    computeSignalScore: computeSignalScore, buildEntryNarrative: buildEntryNarrative,
    pullbackFib: pullbackFib,
    SIGNAL_SCORE_THRESHOLD: SIGNAL_SCORE_THRESHOLD,
    zonaStatusLabel: zonaStatusLabel, paperKeyForTrade: paperKeyForTrade,
    paperFloatingR: paperFloatingR, comparePaper: comparePaper
  };
  global.MATARY_AI_ANALYST = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
