/* MATARY AI Analyst — modul gambar teknikal otomatis (prototipe).
   Self-contained: tanpa CDN, tanpa library eksternal.
   Mesin pola berbasis aturan (rule-based) dari swing/zigzag ATR.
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

  function buildTrade(candles, pattern, atrVal) {
    if (!pattern || !pattern.bias) return null;
    var lastI = candles.length - 1, entry = candles[lastI].c;
    var upNow = lineAt(pattern.upper, lastI), loNow = lineAt(pattern.lower, lastI);
    var stop, target, invalidation;
    if (pattern.bias === 'BUY') {
      stop = Math.min(loNow, entry - 0.8 * atrVal) - 0.25 * atrVal;
      if (entry - stop > 3.2 * atrVal) stop = entry - 3.2 * atrVal;
      target = entry + pattern.height * 0.9;
      invalidation = stop;
    } else {
      stop = Math.max(upNow, entry + 0.8 * atrVal) + 0.25 * atrVal;
      if (stop - entry > 3.2 * atrVal) stop = entry + 3.2 * atrVal;
      target = entry - pattern.height * 0.9;
      invalidation = stop;
    }
    var m = computeRR(entry, stop, target);
    if (!m || m.rr < 1.15) return null;
    // Proyeksi tinggi pola bisa menghasilkan R:R tidak realistis (>5).
    // Target dibatasi 5R dan ditandai, bukan ditampilkan apa adanya.
    var capped = false;
    if (m.rr > 5) {
      target = pattern.bias === 'BUY' ? entry + 5 * m.risk : entry - 5 * m.risk;
      m = computeRR(entry, stop, target);
      capped = true;
    }
    return {
      bias: pattern.bias, entry: entry, stop: stop, target: target,
      risk: m.risk, reward: m.reward, rr: m.rr, invalidation: invalidation,
      targetCapped: capped
    };
  }

  /* Analisa utama. candles: [{t(epoch ms),o,h,l,c}] urut naik. */
  function analyze(candles, opts) {
    opts = opts || {};
    var result = {
      ok: false, candles: candles || [], patterns: [], top: null, trade: null,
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

    var deviation = (opts.zigzagAtrMult || 1.1) * atrVal;
    result.deviation = deviation;
    result.swings = zigzag(candles, deviation);
    result.sr = srClusters(result.swings, atrVal, price);
    result.divergence = detectDivergence(candles, result.swings, rsiArr);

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

    if (result.top && result.top.score >= 52) {
      result.trade = buildTrade(candles, result.top, atrVal);
    }
    if (result.top) {
      var p = result.top;
      result.reasons.push(p.name + ' terdeteksi dari ' + p.touches + ' sentuhan swing, lebar pola menyempit ' +
        Math.round(Math.max(p.shrink, 0) * 100) + '% dari awal ke sekarang.');
      result.reasons.push('Tren EMA20/EMA50: ' + result.trend + ' (EMA20 ' + fmt(e20) + ', EMA50 ' + fmt(e50) + ').');
      if (result.rsi != null) result.reasons.push('RSI14 di ' + fmt(result.rsi, 1) +
        (result.rsi >= 70 ? ' (overbought, hati-hati kejar harga).' : result.rsi <= 30 ? ' (oversold, rawan pantulan).' : ' (netral).'));
      if (result.divergence) result.reasons.push(result.divergence.label + '.');
      if (result.sr.support) result.reasons.push('Support terdekat ' + fmt(result.sr.support.price) +
        ' (' + result.sr.support.touches + 'x sentuh), jarak ' + fmt(price - result.sr.support.price) + '.');
      if (result.sr.resistance) result.reasons.push('Resistance terdekat ' + fmt(result.sr.resistance.price) +
        ' (' + result.sr.resistance.touches + 'x sentuh), jarak ' + fmt(result.sr.resistance.price - price) + '.');
      result.reasons.push('ATR14 ' + fmt(atrVal) + ' — stop ditaruh di luar batas pola + buffer 0,25×ATR.');
      if (result.trade && result.trade.targetCapped) {
        result.reasons.push('Target proyeksi pola sangat jauh, dibatasi maksimal 5R agar R:R tidak menyesatkan.');
      }
    }
    result.ok = true;
    return result;
  }

  /* ================= UI / renderer canvas ================= */

  var TF_MINUTES = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60 };
  var STEPS = [
    'Membaca candle & menghitung ATR/RSI/EMA',
    'Mencari swing & zigzag (skala ATR)',
    'Mendeteksi pola teknikal',
    'Menggambar trade idea di chart'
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
      layers: { pola: true, swing: true, ema: true, rsi: true, sr: true, zona: true },
      zona: null,
      hoverI: null,
      sourceLabel: opts.sourceLabel || '',
      busy: false
    };

    root.innerHTML = '';
    root.classList.add('maa');
    var head = el('div', 'maa-head');
    var title = el('div', 'maa-title');
    title.innerHTML = '<strong>MATARY AI ANALYST</strong><span>Gambar teknikal otomatis — pola, entry, stop, target</span>';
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
    [['pola', 'Pola'], ['zona', 'BR1/BR2'], ['swing', 'Swing'], ['ema', 'EMA'], ['rsi', 'RSI'], ['sr', 'S/R']].forEach(function (pair) {
      var b = el('button', 'maa-btn maa-toggle is-active', pair[1]);
      b.type = 'button';
      b.setAttribute('aria-pressed', 'true');
      b.addEventListener('click', function () {
        state.layers[pair[0]] = !state.layers[pair[0]];
        b.classList.toggle('is-active', state.layers[pair[0]]);
        b.setAttribute('aria-pressed', state.layers[pair[0]] ? 'true' : 'false');
        draw();
      });
      layerGroup.appendChild(b);
    });
    var analyzeBtn = el('button', 'maa-btn maa-analyze', 'Analisa AI');
    analyzeBtn.type = 'button';
    analyzeBtn.addEventListener('click', function () { runAnalysis(true); });
    controls.appendChild(tfGroup); controls.appendChild(layerGroup); controls.appendChild(analyzeBtn);

    var stepsBox = el('ol', 'maa-steps');
    stepsBox.setAttribute('aria-live', 'polite');
    STEPS.forEach(function (s) { stepsBox.appendChild(el('li', '', s)); });

    var chartWrap = el('div', 'maa-chart-wrap');
    var canvas = el('canvas', 'maa-canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Chart candlestick ' + state.symbol + ' dengan gambar pola teknikal otomatis');
    var readout = el('div', 'maa-readout', 'Sentuh / arahkan ke candle untuk detail OHLC.');
    chartWrap.appendChild(canvas); chartWrap.appendChild(readout);

    var panel = el('div', 'maa-panel');
    panel.setAttribute('aria-live', 'polite');

    var disclaimer = el('p', 'maa-disclaimer',
      'Analisa teknikal otomatis untuk edukasi, bukan rekomendasi investasi. Pola bisa gagal / repaint di swing terakhir. ' +
      'Skor pola adalah skor kecocokan bentuk, bukan probabilitas menang. Selalu pakai manajemen risiko.' +
      ' Di M1/M5 pola jauh lebih berisik dan repaint lebih cepat — konfirmasi di timeframe lebih besar.');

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

    function loadCandles(tf) {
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
          if (isStale) {
            setSource('DATA LIVE BASI — candle terakhir ' + fmtTime(latestT) + ' WIB ' +
              '(umur ~' + fmtAge(Date.now() - latestT) + '). EA/chart mungkin mati atau ' +
              'market tutup; analisa dari data terakhir yang tersimpan, bukan harga sekarang.', true);
          } else {
            var upd = data && data.updated_at ? +data.updated_at : latestT;
            setSource('Data candle live dari server (' + state.symbol + ' ' + tf +
              ') • update terakhir ' + fmtTime(upd) + ' WIB.', false);
          }
          return candles;
        }).catch(function () {
          setSource('DATA DEMO HISTORIS — endpoint candle belum tersedia / gagal dimuat. Bukan harga live.', true);
          return demoCandles(tf);
        });
      }
      return Promise.resolve(demoCandles(tf));
    }

    function setTf(tf) {
      if (state.busy) return;
      state.tf = tf;
      badge.textContent = state.symbol + ' • ' + tf;
      tfGroup.querySelectorAll('button').forEach(function (b) {
        var on = b.dataset.tf === tf;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      loadCandles(tf).then(function (candles) {
        state.candles = candles;
        runAnalysis(false);
      });
    }

    function runAnalysis(animate) {
      if (state.busy) return Promise.resolve();
      state.busy = true;
      analyzeBtn.disabled = true;
      var items = stepsBox.querySelectorAll('li');
      items.forEach(function (li) { li.className = ''; });
      var chain = Promise.resolve();
      STEPS.forEach(function (_, idx) {
        chain = chain.then(function () {
          items[idx].className = 'is-running';
          return new Promise(function (res) { setTimeout(res, animate ? 340 : 60); });
        }).then(function () { items[idx].className = 'is-done'; });
      });
      return chain.then(function () {
        state.analysis = analyze(state.candles);
        state.zona = computeZona(state.candles);
        draw();
        renderPanel();
        state.busy = false;
        analyzeBtn.disabled = false;
      });
    }

    /* Zona BR1/BR2 dari frontend/zona-chart-engine.js (window.ZonaA1Engine)
       bila file itu dimuat sebelum modul ini. swingLength bawaan Pine = 50;
       di sini per-TF: M1=50 (struktur 20 bar di M1 terlalu pendek/noise),
       M5=30, M15/M30/H1=20 agar zona responsif pada 240 bar.
       Override semua TF via opts.zonaSwingLength. */
    function computeZona(candles) {
      var engine = global.ZonaA1Engine;
      if (!engine || typeof engine.compute !== 'function' || !candles.length) return null;
      try {
        var mapped = candles.map(function (c) {
          return { time: Math.floor(c.t / 1000), open: c.o, high: c.h, low: c.l, close: c.c };
        });
        var swingLen = opts.zonaSwingLength || ({ M1: 50, M5: 30 })[state.tf] || 20;
        var z = engine.compute(mapped, { swingLength: swingLen });
        return z && z.ready ? z : null;
      } catch (e) {
        return null;
      }
    }

    /* ---------- gambar chart ---------- */
    function draw() {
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
      var future = 20;
      var visible = Math.min(candles.length, wrapW < 520 ? 120 : 170);
      var start = candles.length - visible;
      var axisW = 62, timeH = 20, padL = 6, padT = 10;
      var plotW = wrapW - axisW - padL;
      var rsiH = state.layers.rsi ? Math.round(cssH * 0.17) : 0;
      var plotH = cssH - timeH - rsiH - padT - (rsiH ? 14 : 0);
      var stepX = plotW / (visible + future);
      var x = function (i) { return padL + (i - start + 0.5) * stepX; };

      var minP = Infinity, maxP = -Infinity, i, c;
      for (i = start; i < candles.length; i++) {
        minP = Math.min(minP, candles[i].l); maxP = Math.max(maxP, candles[i].h);
      }
      if (a && a.trade && state.layers.pola) {
        minP = Math.min(minP, a.trade.stop, a.trade.target);
        maxP = Math.max(maxP, a.trade.stop, a.trade.target);
      }
      var padP = (maxP - minP) * 0.07 || 1;
      minP -= padP; maxP += padP;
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
      var labelEvery = Math.ceil(visible / (wrapW < 520 ? 4 : 6));
      for (i = start; i < candles.length; i += labelEvery) {
        var d = new Date(candles[i].t);
        var lab = d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' });
        ctx.fillText(lab, Math.min(x(i) - 18, padL + plotW - 52), cssH - 6);
      }

      var lastI = candles.length - 1;
      if (state.layers.zona && state.zona) drawZona(ctx, state.zona, x, y, start, lastI, padL, plotW, padT, plotH, minP, maxP);
      var zones = global.MATARY_AI_ZONES;
      if (Array.isArray(zones)) {
        zones.forEach(function (z) {
          if (!isNum(z.top) || !isNum(z.bottom)) return;
          ctx.fillStyle = /BR1/i.test(z.label || '') ? 'rgba(241,197,107,.13)' : 'rgba(66,217,237,.12)';
          ctx.fillRect(padL, y(z.top), plotW, Math.max(2, y(z.bottom) - y(z.top)));
          ctx.fillStyle = '#d6e5ee';
          ctx.fillText((z.label || 'ZONA') + ' ' + fmt(z.bottom) + '–' + fmt(z.top), padL + 6, y(z.top) - 4);
        });
      }

      // zona risiko/reward + garis pola (di bawah candle agar candle tetap terbaca)
      if (a && a.top && state.layers.pola) drawPattern(ctx, a, x, y, start, lastI, future, padL, plotW);

      // candle
      var bw = Math.max(1, Math.min(9, stepX * 0.68));
      for (i = start; i < candles.length; i++) {
        c = candles[i];
        var up = c.c >= c.o;
        ctx.strokeStyle = up ? '#2ebd85' : '#e5484d';
        ctx.fillStyle = up ? '#2ebd85' : '#e5484d';
        ctx.beginPath(); ctx.moveTo(x(i), y(c.h)); ctx.lineTo(x(i), y(c.l)); ctx.stroke();
        var top = y(Math.max(c.o, c.c)), bot = y(Math.min(c.o, c.c));
        ctx.fillRect(x(i) - bw / 2, top, bw, Math.max(1, bot - top));
      }

      if (a && state.layers.ema) {
        drawLine(ctx, a.ema20, start, x, y, '#f5c451', 1.2);
        drawLine(ctx, a.ema50, start, x, y, '#39e8ff', 1.2);
        ctx.fillStyle = '#f5c451'; ctx.fillText('EMA20', padL + 6, padT + 12);
        ctx.fillStyle = '#39e8ff'; ctx.fillText('EMA50', padL + 52, padT + 12);
      }

      if (a && state.layers.sr) {
        drawLevel(ctx, a.sr.support, '#2ebd85', 'S', x, y, start, lastI + future, padL, plotW);
        drawLevel(ctx, a.sr.resistance, '#e5484d', 'R', x, y, start, lastI + future, padL, plotW);
      }

      if (a && state.layers.swing) {
        ctx.font = '9px ui-monospace, monospace';
        a.swings.forEach(function (s) {
          if (s.i < start) return;
          ctx.fillStyle = s.type === 'H' ? '#ff9aa5' : '#8ff0c6';
          ctx.beginPath();
          ctx.arc(x(s.i), y(s.price), 2.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillText(s.type, x(s.i) - 3, y(s.price) + (s.type === 'H' ? -7 : 14));
        });
      }

      if (a && a.trade && state.layers.pola) drawTrade(ctx, a, x, y, lastI, future, padL, plotW);

      // harga terakhir
      var lp = candles[lastI].c;
      ctx.strokeStyle = 'rgba(214,229,238,.45)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(padL, y(lp)); ctx.lineTo(padL + plotW, y(lp)); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#0f2038';
      ctx.fillRect(padL + plotW + 2, y(lp) - 9, axisW - 4, 18);
      ctx.fillStyle = '#e9faff';
      ctx.fillText(fmt(lp), padL + plotW + 6, y(lp) + 3);

      if (rsiH && a) drawRsi(ctx, a, start, x, padL, plotW, padT + plotH + 14, rsiH);

      if (state.hoverI != null && state.hoverI >= start && state.hoverI <= lastI) {
        ctx.strokeStyle = 'rgba(214,229,238,.35)';
        ctx.beginPath(); ctx.moveTo(x(state.hoverI), padT); ctx.lineTo(x(state.hoverI), padT + plotH); ctx.stroke();
      }
      state._geom = { start: start, stepX: stepX, padL: padL, plotW: plotW };
    }

    function drawLine(ctx, arr, start, x, y, color, width) {
      if (!arr) return;
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath();
      var started = false;
      for (var i = start; i < arr.length; i++) {
        if (arr[i] == null) continue;
        if (!started) { ctx.moveTo(x(i), y(arr[i])); started = true; }
        else ctx.lineTo(x(i), y(arr[i]));
      }
      ctx.stroke(); ctx.lineWidth = 1;
    }

    function drawLevel(ctx, lvl, color, tag, x, y, fromI, toI, padL, plotW) {
      if (!lvl) return;
      ctx.strokeStyle = color; ctx.globalAlpha = 0.55; ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(x(Math.max(fromI, 0)), y(lvl.price)); ctx.lineTo(padL + plotW, y(lvl.price)); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.fillText(tag + ' ' + fmt(lvl.price) + ' (' + lvl.touches + 'x)', padL + 6, y(lvl.price) - 4);
    }

    function drawZona(ctx, z, x, y, start, lastI, padL, plotW, padT, plotH, minP, maxP) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, plotW, plotH);
      ctx.clip();
      [['BR1', z.zones.br1, 'rgba(241,197,107,.15)', '#f1c56b'],
       ['BR2', z.zones.br2, 'rgba(66,217,237,.14)', '#42d9ed']].forEach(function (row) {
        var zone = row[1];
        if (!zone || zone.top < minP || zone.bottom > maxP) return;
        ctx.fillStyle = row[2];
        ctx.fillRect(padL, y(zone.top), plotW, Math.max(2, y(zone.bottom) - y(zone.top)));
        ctx.strokeStyle = row[3]; ctx.globalAlpha = 0.6;
        ctx.beginPath(); ctx.moveTo(padL, y(zone.top)); ctx.lineTo(padL + plotW, y(zone.top)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(padL, y(zone.bottom)); ctx.lineTo(padL + plotW, y(zone.bottom)); ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = row[3];
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillText(row[0] + ' ' + fmt(zone.bottom) + '–' + fmt(zone.top), padL + 6, y(zone.top) - 4);
      });
      // marker break struktur (BOS/CHoCH) terakhir yang terlihat
      ctx.font = '9px ui-monospace, monospace';
      (z.breaks || []).slice(-6).forEach(function (b) {
        if (b.index < start || b.index > lastI) return;
        var bull = b.type === 'bull';
        ctx.strokeStyle = bull ? 'rgba(46,189,133,.65)' : 'rgba(229,72,77,.65)';
        ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(x(b.index), y(b.level)); ctx.lineTo(padL + plotW, y(b.level)); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = bull ? '#8ff0c6' : '#ff9aa5';
        ctx.fillText(bull ? 'Break ↑' : 'Break ↓', x(b.index) + 3, y(b.level) - 4);
      });
      ctx.restore();
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawPattern(ctx, a, x, y, start, lastI, future, padL, plotW) {
      var p = a.top, endX = padL + plotW;
      var fromI = Math.max(p.startI, start);
      ctx.lineWidth = 1.8;
      [['upper', '#b18cff'], ['lower', '#b18cff']].forEach(function (pair) {
        var line = p[pair[0]];
        ctx.strokeStyle = pair[1];
        ctx.beginPath();
        ctx.moveTo(x(fromI), y(lineAt(line, fromI)));
        ctx.lineTo(endX, y(lineAt(line, lastI + future)));
        ctx.stroke();
      });
      if (p.wolfeLines) {
        ctx.strokeStyle = 'rgba(57,232,255,.8)'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(x(Math.max(p.startI, start)), y(lineAt(p.wolfeLines.l14, Math.max(p.startI, start))));
        ctx.lineTo(endX, y(lineAt(p.wolfeLines.l14, lastI + future)));
        ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.lineWidth = 1;
      // label pola di titik awal pola
      ctx.fillStyle = '#d9c8ff';
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.fillText(p.name + ' • skor ' + p.score, x(fromI) + 4, Math.max(16, y(lineAt(p.upper, fromI)) - 8));
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawTrade(ctx, a, x, y, lastI, future, padL, plotW) {
      var t = a.trade, x0 = x(lastI), x1 = padL + plotW;
      var buy = t.bias === 'BUY';
      // zona reward (hijau) & risiko (merah)
      ctx.fillStyle = 'rgba(46,189,133,.16)';
      ctx.fillRect(x0, Math.min(y(t.entry), y(t.target)), x1 - x0, Math.abs(y(t.target) - y(t.entry)));
      ctx.fillStyle = 'rgba(229,72,77,.16)';
      ctx.fillRect(x0, Math.min(y(t.entry), y(t.stop)), x1 - x0, Math.abs(y(t.stop) - y(t.entry)));
      // proyeksi putus-putus entry -> target
      ctx.strokeStyle = buy ? '#2ebd85' : '#e5484d';
      ctx.setLineDash([6, 5]); ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, y(t.entry));
      ctx.lineTo(x(lastI + Math.round(future * 0.7)), y(t.target));
      ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      [['TARGET ' + fmt(t.target), t.target, '#2ebd85'],
       [(buy ? 'BUY ' : 'SELL ') + fmt(t.entry), t.entry, '#e9faff'],
       ['STOP ' + fmt(t.stop), t.stop, '#e5484d']].forEach(function (row) {
        ctx.strokeStyle = row[2];
        ctx.beginPath(); ctx.moveTo(x0, y(row[1])); ctx.lineTo(x1, y(row[1])); ctx.stroke();
        ctx.fillStyle = row[2];
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillText(row[0], Math.max(padL + 4, x1 - 118), y(row[1]) - 4);
      });
      ctx.font = '10px ui-monospace, monospace';
    }

    function drawRsi(ctx, a, start, x, padL, plotW, top, height) {
      ctx.fillStyle = 'rgba(15,32,56,.55)';
      ctx.fillRect(padL, top, plotW, height);
      var ry = function (v) { return top + (1 - v / 100) * height; };
      [30, 70].forEach(function (v) {
        ctx.strokeStyle = 'rgba(127,152,169,.35)'; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(padL, ry(v)); ctx.lineTo(padL + plotW, ry(v)); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#7f98a9'; ctx.fillText(String(v), padL + plotW + 6, ry(v) + 3);
      });
      ctx.fillStyle = '#b18cff';
      ctx.fillText('RSI14' + (a.rsi != null ? ' ' + fmt(a.rsi, 1) : ''), padL + 6, top + 12);
      ctx.strokeStyle = '#b18cff'; ctx.lineWidth = 1.3;
      ctx.beginPath();
      var started = false;
      for (var i = start; i < a.rsiArr.length; i++) {
        if (a.rsiArr[i] == null) continue;
        if (!started) { ctx.moveTo(x(i), ry(a.rsiArr[i])); started = true; }
        else ctx.lineTo(x(i), ry(a.rsiArr[i]));
      }
      ctx.stroke(); ctx.lineWidth = 1;
    }

    function renderPanel() {
      var a = state.analysis;
      if (!a || !a.ok) {
        panel.innerHTML = '<div class="maa-card"><strong>Analisa belum bisa jalan.</strong><p>' +
          esc(a && a.error ? a.error : 'Data candle belum tersedia.') + '</p></div>';
        return;
      }
      var html = '';
      if (a.trade && a.top) {
        var t = a.trade, buy = t.bias === 'BUY';
        html += '<div class="maa-card maa-trade ' + (buy ? 'is-buy' : 'is-sell') + '">' +
          '<div class="maa-trade-head"><span class="maa-bias">' + t.bias + '</span>' +
          '<strong>' + esc(a.top.name) + '</strong><span class="maa-score">skor pola ' + a.top.score + '/100</span></div>' +
          '<div class="maa-levels">' +
          '<div><span>Entry referensi</span><b>' + fmt(t.entry) + '</b></div>' +
          '<div><span>Stop</span><b class="is-red">' + fmt(t.stop) + '</b></div>' +
          '<div><span>Target</span><b class="is-green">' + fmt(t.target) + '</b></div>' +
          '<div><span>R:R</span><b>' + fmt(t.rr) + '</b></div></div>' +
          '<p class="maa-invalid">Invalidasi: batal jika candle close ' + (buy ? 'di bawah' : 'di atas') +
          ' <b>' + fmt(t.invalidation) + '</b>.</p></div>';
      } else {
        html += '<div class="maa-card maa-wait"><strong>Tidak ada pola valid — WAIT.</strong>' +
          '<p>Tren EMA: ' + esc(a.trend) + ' • RSI14: ' + fmt(a.rsi, 1) + ' • ATR14: ' + fmt(a.atr) + '.' +
          (a.sr.support ? ' Support terdekat ' + fmt(a.sr.support.price) + '.' : '') +
          (a.sr.resistance ? ' Resistance terdekat ' + fmt(a.sr.resistance.price) + '.' : '') +
          ' Analis tidak memaksakan trade idea kalau bentuk pola / R:R tidak memenuhi syarat.</p></div>';
      }
      if (state.zona) {
        var z = state.zona;
        var fresh = function (f) {
          var v = Math.max(f.long || 0, f.short || 0);
          return v === 1 ? 'FRESH' : v === 2 ? 'USED' : '—';
        };
        html += '<div class="maa-card"><strong>ZONA A1 (BR1/BR2)</strong>' +
          '<p>Bias struktur: ' + esc(z.biasLabel) + ' • Aksi zona: ' + esc(z.nextAction) + '</p>' +
          '<ul class="maa-candidates">' +
          '<li><span>BR1 ' + fmt(z.zones.br1.bottom) + ' – ' + fmt(z.zones.br1.top) + '</span><span>' + fresh(z.freshness.br1) + '</span></li>' +
          '<li><span>BR2 ' + fmt(z.zones.br2.bottom) + ' – ' + fmt(z.zones.br2.top) + '</span><span>' + fresh(z.freshness.br2) + '</span></li>' +
          '</ul><p>Zona dihitung dari candle yang sama oleh zona-chart-engine.js. ' +
          'Kalau arah pola dan arah zona berbeda, itu konflik — tunggu konfirmasi, jangan dipaksakan.</p></div>';
      }
      if (a.reasons.length) {
        html += '<div class="maa-card"><strong>Alasan analisa</strong><ul class="maa-reasons">' +
          a.reasons.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul></div>';
      }
      if (a.patterns.length) {
        html += '<div class="maa-card"><strong>Kandidat pola terdeteksi</strong><ul class="maa-candidates">' +
          a.patterns.map(function (p) {
            return '<li><span>' + esc(p.name) + (p.bias ? ' • ' + p.bias : ' • netral') + '</span>' +
              '<span>' + p.touches + ' sentuhan • skor ' + p.score + '</span></li>';
          }).join('') + '</ul></div>';
      }
      panel.innerHTML = html;
    }

    canvas.addEventListener('pointermove', onHover);
    canvas.addEventListener('pointerdown', onHover);
    canvas.addEventListener('pointerleave', function () { state.hoverI = null; draw(); });
    function onHover(ev) {
      var g = state._geom;
      if (!g || !state.candles.length) return;
      var rect = canvas.getBoundingClientRect();
      var px = ev.clientX - rect.left;
      var i = g.start + Math.floor((px - g.padL) / g.stepX);
      i = clamp(i, g.start, state.candles.length - 1);
      state.hoverI = i;
      var c = state.candles[i];
      var rsiVal = state.analysis && state.analysis.rsiArr ? state.analysis.rsiArr[i] : null;
      readout.textContent = fmtTime(c.t) + ' WIB • O ' + fmt(c.o) + ' H ' + fmt(c.h) +
        ' L ' + fmt(c.l) + ' C ' + fmt(c.c) + (rsiVal != null ? ' • RSI ' + fmt(rsiVal, 1) : '');
      draw();
    }

    var resizeTimer = null;
    global.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(draw, 120);
    });

    loadCandles(state.tf).then(function (candles) {
      state.candles = candles;
      draw();
      runAnalysis(true);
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
        if (refreshing || state.busy) return;
        if (typeof document !== 'undefined') {
          if (document.hidden) return;
          if (document.contains && !document.contains(root)) return;
        }
        refreshing = true;
        var before = candleSignature(state.candles);
        loadCandles(state.tf).then(function (candles) {
          refreshing = false;
          if (candleSignature(candles) === before) return;
          state.candles = candles;
          draw();
          runAnalysis(false);
        }, function () { refreshing = false; });
      }, 60000);
    }

    return {
      setTf: setTf,
      analyze: function () { return runAnalysis(true); },
      getState: function () { return state; },
      destroy: function () {
        if (refreshTimer) clearInterval(refreshTimer);
        refreshTimer = null;
      }
    };
  }

  var api = {
    mount: mount, analyze: analyze, ema: ema, atr: atr, rsi: rsi,
    zigzag: zigzag, resample: resample, computeRR: computeRR,
    linreg: linreg, PATTERN_NAMES: PATTERN_NAMES
  };
  global.MATARY_AI_ANALYST = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
