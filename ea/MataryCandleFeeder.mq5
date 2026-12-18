//+------------------------------------------------------------------+
//| MataryCandleFeeder.mq5                                           |
//| Mengirim candle M1/M5/M15/M30/H1 ke Worker MATARY              |
//| (POST /api/candles). v1.21 hemat request: kiriman rutin semua   |
//| timeframe digabung SATU POST batch (dulu 5 POST tiap interval). |
//| untuk chart MATARY AI Analyst di zonaa1.matary.id.               |
//|                                                                  |
//| EA ini TIDAK trading: tidak ada OrderSend/posisi sama sekali.   |
//| Tugasnya cuma membaca rates dan POST JSON berkala.               |
//|                                                                  |
//| Pasang:                                                          |
//|  1) Copy file ini ke MQL5/Experts/, compile F7.                 |
//|  2) Tools > Options > Expert Advisors > centang                  |
//|     "Allow WebRequest for listed URL" dan tambahkan:             |
//|     https://zona-a1-signal-api.landungprakoso14.workers.dev      |
//|  3) Attach ke chart XAUUSD (timeframe bebas), isi InpApiKey      |
//|     dengan nilai yang sama seperti secret Worker                 |
//|     (CANDLES_API_KEY / ZONES_API_KEY / API_SECRET).              |
//+------------------------------------------------------------------+
#property copyright "MATARY"
#property version   "1.21"
#property strict

input string InpWorkerUrl     = "https://zona-a1-signal-api.landungprakoso14.workers.dev/api/candles"; // URL endpoint candle
input string InpApiKey        = "";        // API key (sama dengan secret Worker) — WAJIB diisi
input string InpSymbol        = "";        // Simbol (kosong = simbol chart, mis. XAUUSDm)
input int    InpBars          = 240;       // Bar kiriman pertama / setelah gap, per TF (M1: 240 bar = 4 jam)
input int    InpBarsH1        = 6000;      // Bar H1 kiriman pertama: bahan resample H4/D1 (240 D1 = 5.760 H1). Dikirim berchunk 500. Butuh riwayat chart cukup (Tools > Options > Charts > Max bars in chart besar)
input int    InpSendSeconds   = 30;        // Interval kirim (detik); 30 cukup untuk M1 (2x per bar), 10-15 lebih segar tapi request lebih banyak
input bool   InpSendM1        = true;      // Kirim M1
input bool   InpSendM5        = true;      // Kirim M5
input bool   InpSendM15       = true;      // Kirim M15
input bool   InpSendM30       = true;      // Kirim M30
input bool   InpSendH1        = true;      // Kirim H1
input double InpUtcOffsetHours = 999;      // Offset server dari UTC (jam). 999 = deteksi otomatis

string   g_symbol;
int      g_digits;
datetime g_lastBarSent[5];   // waktu buka bar terakhir yang terkirim per TF
bool     g_firstDone[5];

ENUM_TIMEFRAMES g_tfs[5]   = {PERIOD_M1, PERIOD_M5, PERIOD_M15, PERIOD_M30, PERIOD_H1};
string          g_names[5] = {"M1", "M5", "M15", "M30", "H1"};

bool TfEnabled(const int i)
  {
   if(i == 0) return InpSendM1;
   if(i == 1) return InpSendM5;
   if(i == 2) return InpSendM15;
   if(i == 3) return InpSendM30;
   return InpSendH1;
  }

// Offset waktu server broker terhadap UTC, dalam detik.
// Bar time MT5 adalah waktu server; endpoint mengharapkan epoch UTC.
// Otomatis: selisih TimeCurrent() (server) vs TimeGMT() (UTC), dibulatkan
// ke 15 menit terdekat. Override manual lewat InpUtcOffsetHours bila perlu
// (mis. server UTC+3 -> isi 3). JANGAN jalankan EA ini di Strategy Tester:
// TimeGMT() di tester adalah waktu nyata, offsetnya jadi kacau.
long ServerOffsetSeconds()
  {
   if(InpUtcOffsetHours < 900)
      return (long)MathRound(InpUtcOffsetHours * 3600.0);
   long diff = (long)TimeCurrent() - (long)TimeGMT();
   return (long)MathRound(diff / 900.0) * 900;
  }

// Kirim `count` bar terakhir satu timeframe, berchunk maks 500 bar
// per POST (batas batch Worker). Return true bila semua chunk HTTP 200.
bool SendTf(const int idx, const int count)
  {
   MqlRates rates[];
   ArraySetAsSeries(rates, false); // urut naik: lama -> baru
   int copied = CopyRates(g_symbol, g_tfs[idx], 0, count, rates);
   if(copied <= 0)
     {
      PrintFormat("[CandleFeeder] CopyRates %s %s gagal, error %d",
                  g_symbol, g_names[idx], GetLastError());
      return false;
     }

   long offset = ServerOffsetSeconds();
   string headers = "Content-Type: application/json\r\nX-API-Key: " + InpApiKey + "\r\n";
   for(int start = 0; start < copied; start += 500)
     {
      int end = MathMin(start + 500, copied);
      string json = "{\"symbol\":\"" + g_symbol + "\",\"tf\":\"" + g_names[idx] +
                    "\",\"candles\":[";
      for(int i = start; i < end; i++)
        {
         long tMs = ((long)rates[i].time - offset) * 1000;
         if(i > start) json += ",";
         json += StringFormat("{\"t\":%I64d,\"o\":%s,\"h\":%s,\"l\":%s,\"c\":%s}",
                              tMs,
                              DoubleToString(rates[i].open,  g_digits),
                              DoubleToString(rates[i].high,  g_digits),
                              DoubleToString(rates[i].low,   g_digits),
                              DoubleToString(rates[i].close, g_digits));
        }
      json += "]}";

      char post[];
      StringToCharArray(json, post, 0, StringLen(json), CP_UTF8);
      char result[];
      string resultHeaders;
      ResetLastError();
      int code = WebRequest("POST", InpWorkerUrl, headers, 5000, post, result, resultHeaders);
      if(code == 200) continue;
      // Gagal di chunk ini: laporkan, jangan tandai selesai agar
      // kiriman berikutnya mengulang dari awal (upsert idempoten).
      if(code == -1)
        {
         int err = GetLastError();
         PrintFormat("[CandleFeeder] WebRequest %s gagal, error %d. "
                     "Error 4060 = URL belum di-whitelist: Tools > Options > "
                     "Expert Advisors > Allow WebRequest, tambahkan URL Worker.",
                     g_names[idx], err);
        }
      else
        {
         PrintFormat("[CandleFeeder] POST %s HTTP %d: %s",
                     g_names[idx], code, CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8));
         if(code == 401)
            Print("[CandleFeeder] 401 = InpApiKey tidak sama dengan secret Worker.");
        }
      return false;
     }
   g_lastBarSent[idx] = rates[copied - 1].time;
   g_firstDone[idx] = true;
   PrintFormat("[CandleFeeder] %s %s terkirim %d bar (offset server %I64d dtk)",
               g_symbol, g_names[idx], copied, offset);
   return true;
  }

// v1.21 hemat request: kiriman rutin (3 bar terakhir tiap TF) digabung
// jadi SATU POST {symbol, batches:[{tf,candles},...]}. Dulu 5 POST tiap
// interval (600 request/jam pada 30 dtk), sekarang 1 POST (120/jam).
// Return false bila ada TF yang rates-nya gagal dibaca / HTTP bukan 200;
// penanda terkirim hanya diperbarui sesudah HTTP 200 (upsert idempoten,
// kiriman berikutnya mengulang apa adanya).
bool SendBatchRoutine()
  {
   long offset = ServerOffsetSeconds();
   string json = "{\"symbol\":\"" + g_symbol + "\",\"batches\":[";
   datetime lastBar[5];
   bool first = true;
   int totalBars = 0;
   for(int i = 0; i < 5; i++)
     {
      lastBar[i] = 0;
      if(!TfEnabled(i)) continue;
      MqlRates rates[];
      ArraySetAsSeries(rates, false);
      int copied = CopyRates(g_symbol, g_tfs[i], 0, 3, rates);
      if(copied <= 0)
        {
         PrintFormat("[CandleFeeder] CopyRates %s %s gagal, error %d",
                     g_symbol, g_names[i], GetLastError());
         return false;
        }
      if(!first) json += ",";
      first = false;
      json += "{\"tf\":\"" + g_names[i] + "\",\"candles\":[";
      for(int k = 0; k < copied; k++)
        {
         long tMs = ((long)rates[k].time - offset) * 1000;
         if(k > 0) json += ",";
         json += StringFormat("{\"t\":%I64d,\"o\":%s,\"h\":%s,\"l\":%s,\"c\":%s}",
                              tMs,
                              DoubleToString(rates[k].open,  g_digits),
                              DoubleToString(rates[k].high,  g_digits),
                              DoubleToString(rates[k].low,   g_digits),
                              DoubleToString(rates[k].close, g_digits));
        }
      json += "]}";
      lastBar[i] = rates[copied - 1].time;
      totalBars += copied;
     }
   json += "]}";
   if(first) return true; // tidak ada TF aktif

   string headers = "Content-Type: application/json\r\nX-API-Key: " + InpApiKey + "\r\n";
   char post[];
   StringToCharArray(json, post, 0, StringLen(json), CP_UTF8);
   char result[];
   string resultHeaders;
   ResetLastError();
   int code = WebRequest("POST", InpWorkerUrl, headers, 5000, post, result, resultHeaders);
   if(code != 200)
     {
      if(code == -1)
         PrintFormat("[CandleFeeder] WebRequest batch gagal, error %d. "
                     "Error 4060 = URL belum di-whitelist.", GetLastError());
      else
        {
         PrintFormat("[CandleFeeder] POST batch HTTP %d: %s",
                     code, CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8));
         if(code == 401)
            Print("[CandleFeeder] 401 = InpApiKey tidak sama dengan secret Worker.");
        }
      return false;
     }
   for(int i = 0; i < 5; i++)
      if(TfEnabled(i) && lastBar[i] > 0) g_lastBarSent[i] = lastBar[i];
   PrintFormat("[CandleFeeder] batch semua TF terkirim %d bar dalam 1 POST", totalBars);
   return true;
  }

void SendAll(const bool forceFull)
  {
   // Rutin tanpa gap: satu POST batch. Kiriman pertama / sesudah gap
   // tetap per TF berchunk 500 (payload riwayat panjang, sekali jalan).
   bool needFull = forceFull;
   for(int i = 0; i < 5 && !needFull; i++)
     {
      if(!TfEnabled(i)) continue;
      datetime curBar = iTime(g_symbol, g_tfs[i], 0);
      long tfSec = PeriodSeconds(g_tfs[i]);
      bool gap = g_firstDone[i] && curBar > 0 &&
                 (long)(curBar - g_lastBarSent[i]) > 2 * tfSec;
      if(!g_firstDone[i] || gap) needFull = true;
     }
   if(!needFull)
     {
      SendBatchRoutine();
      return;
     }
   for(int i = 0; i < 5; i++)
     {
      if(!TfEnabled(i)) continue;
      int fullBars = (i == 4) ? InpBarsH1 : InpBars; // H1 panjang utk H4/D1
      SendTf(i, fullBars);
     }
  }

int OnInit()
  {
   if(StringLen(InpApiKey) == 0)
     {
      Alert("[CandleFeeder] InpApiKey kosong. Isi dengan secret Worker "
            "(CANDLES_API_KEY / ZONES_API_KEY / API_SECRET) lalu attach ulang.");
      return INIT_FAILED;
     }
   g_symbol = (StringLen(InpSymbol) > 0) ? InpSymbol : _Symbol;
   if(!SymbolSelect(g_symbol, true))
     {
      PrintFormat("[CandleFeeder] Simbol %s tidak ditemukan di Market Watch.", g_symbol);
      return INIT_FAILED;
     }
   g_digits = (int)SymbolInfoInteger(g_symbol, SYMBOL_DIGITS);
   for(int i = 0; i < 5; i++)
     {
      g_lastBarSent[i] = 0;
      g_firstDone[i] = false;
     }
   int secs = (InpSendSeconds < 5) ? 5 : InpSendSeconds;
   EventSetTimer(secs);
   PrintFormat("[CandleFeeder] Mulai: %s -> %s tiap %d dtk (offset server %I64d dtk)",
               g_symbol, InpWorkerUrl, secs, ServerOffsetSeconds());
   SendAll(true); // kiriman pertama: InpBars bar per timeframe
   return INIT_SUCCEEDED;
  }

void OnTimer()
  {
   SendAll(false);
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Print("[CandleFeeder] Berhenti, reason ", reason);
  }
//+------------------------------------------------------------------+
