// Twelve Data adapter — real-market (forex) candles for the owner's own
// testing account. Docs: https://twelvedata.com/docs#time-series
// GET https://api.twelvedata.com/time_series?symbol=EUR/USD&interval=1min
//     &outputsize=100&apikey=<key>
// Response: { values: [{datetime,open,high,low,close}], status: "ok" }
// (newest first). Errors: { code, message, status: "error" }.
// The free plan is for personal/internal testing only (small limits:
// ~8 requests/minute, 800/day) — not for showing to other users.
// The API key is only ever sent server-side and never echoed back.

import { LiveDataError, type CandleResult } from "./otcharts.ts";

const INTERVALS: Record<number, string> = {
  60: "1min",
  300: "5min",
  900: "15min",
  1800: "30min",
  3600: "1h",
  14400: "4h",
  86400: "1day",
};

// Twelve Data symbol format: EUR/USD, BTC/USD, XAU/USD.
// Forex pairs already use that display name; other pairs derive it from the
// OTCharts forex symbol (BTCUSD -> BTC/USD). Symbols without a USD leg
// (UKOIL, USOIL, NATGAS) are passed through and may return a clear no-data error.
export function twelveDataSymbol(pairName: string, forexSymbol: string): string {
  if (pairName.includes("/")) return pairName;
  if (/^[A-Z]{3,4}USD$/.test(forexSymbol)) return `${forexSymbol.slice(0, -3)}/USD`;
  return forexSymbol;
}

function errorFor(code: number, message: string): LiveDataError {
  const hint =
    code === 401 ? "Twelve Data API key ঠিক নেই বা মেয়াদ শেষ। Admin dashboard-এ key-টা আবার বসাও।"
    : code === 429 ? "Twelve Data free plan-এর request limit শেষ (মিনিটে/দিনে সীমা আছে) — একটু পরে আবার চেষ্টা করো।"
    : code === 403 ? "এই pair/timeframe তোমার Twelve Data plan-এ খোলা নেই।"
    : code === 404 ? "এই pair-এর real-market data পাওয়া যায়নি।"
    : code === 400 ? "এই pair/timeframe Twelve Data-তে পাওয়া যায়নি। অন্য pair বা timeframe চেষ্টা করো।"
    : "Real-market live data পাওয়া যাচ্ছে না, আবার চেষ্টা করো।";
  // Safe summary only: strip anything key-like before showing upstream text.
  const summary = message
    .replace(/apikey=[^&\s]+/gi, "apikey=[key]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  return new LiveDataError(`FEED_${code}`, summary ? `${hint} (Twelve Data: ${summary})` : hint);
}

export async function fetchTwelveDataCloses(
  apiKey: string,
  pairName: string,
  forexSymbol: string,
  tfSeconds: number,
  outputsize = 100,
): Promise<CandleResult> {
  const interval = INTERVALS[tfSeconds];
  if (!interval) {
    throw new LiveDataError(
      "TF_NOT_SUPPORTED",
      "এই timeframe Twelve Data-তে নেই। Real market-এ 1m, 5m, 15m, 30m, 1h, 4h বা 1d ব্যবহার করো।",
    );
  }
  const url = new URL("https://api.twelvedata.com/time_series");
  url.searchParams.set("symbol", twelveDataSymbol(pairName, forexSymbol));
  url.searchParams.set("interval", interval);
  url.searchParams.set("outputsize", String(outputsize));
  url.searchParams.set("apikey", apiKey);

  let res: Response;
  try {
    res = await fetch(url.toString(), { headers: { Accept: "application/json" } });
  } catch {
    throw new LiveDataError("FEED_UNREACHABLE", "Real-market live data পাওয়া যাচ্ছে না, আবার চেষ্টা করো।");
  }
  const data: any = await res.json().catch(() => null);
  if (!res.ok || data?.status === "error") {
    const code = Number(data?.code) || res.status || 500;
    throw errorFor(code, typeof data?.message === "string" ? data.message : "");
  }
  const values: any[] = Array.isArray(data?.values) ? data.values : [];
  // Twelve Data returns newest first; signal engine wants oldest -> newest.
  const candles = values
    .map((v) => ({ open: Number(v.open), high: Number(v.high), low: Number(v.low), close: Number(v.close) }))
    .filter((c) => [c.open, c.high, c.low, c.close].every((n) => Number.isFinite(n) && n > 0))
    .reverse();
  const closes = candles.map((c) => c.close);
  if (closes.length < 30) {
    throw new LiveDataError("NOT_ENOUGH_DATA", "Real-market live data যথেষ্ট পাওয়া যায়নি, আবার চেষ্টা করো।");
  }
  return {
    closes,
    candles,
    open: null,
    source: "Twelve Data — real forex feed (free plan, personal testing)",
  };
}

// Lightweight connection test for the admin dashboard: one small time_series
// request. Returns a Bengali result message; never reveals the key.
export async function testTwelveDataKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  const url = new URL("https://api.twelvedata.com/time_series");
  url.searchParams.set("symbol", "EUR/USD");
  url.searchParams.set("interval", "1min");
  url.searchParams.set("outputsize", "1");
  url.searchParams.set("apikey", apiKey);
  let res: Response;
  try {
    res = await fetch(url.toString(), { headers: { Accept: "application/json" } });
  } catch {
    return { ok: false, message: "❌ Twelve Data-তে connect করা যাচ্ছে না। Internet/server সমস্যা হতে পারে, আবার চেষ্টা করো।" };
  }
  const data: any = await res.json().catch(() => null);
  if (res.ok && data?.status !== "error" && Array.isArray(data?.values) && data.values.length) {
    return { ok: true, message: "✅ Twelve Data connection ঠিক আছে — Forex / Real Market data আসতেছে।" };
  }
  const code = Number(data?.code) || res.status || 500;
  const base =
    code === 401 ? "❌ Twelve Data API key ঠিক নেই বা মেয়াদ শেষ। নতুন key বসাও।"
    : code === 429 ? "⚠ Twelve Data free plan-এর request limit শেষ — পরে আবার test করো।"
    : code === 403 ? "❌ এই key-র plan-এ এই data খোলা নেই।"
    : "❌ Twelve Data connection test fail হয়েছে, আবার চেষ্টা করো।";
  const summary = typeof data?.message === "string"
    ? data.message.replace(/apikey=[^&\s]+/gi, "apikey=[key]").replace(/\s+/g, " ").trim().slice(0, 160)
    : "";
  return { ok: false, message: summary ? `${base} (Twelve Data: ${summary})` : base };
}
