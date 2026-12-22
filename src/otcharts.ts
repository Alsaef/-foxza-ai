// OTCharts adapter — third-party read-only market data (not Pocket Option official).
// Docs: https://otcharts.com/api  |  Auth: Authorization: Bearer <key>
// GET /v1/candles?venue=otc&symbol=EURUSD_otc&tf=60&limit=80
// Response: { candles: [{open,high,low,close,volume,time}], count, open?, gaps? }
// Note: Pocket Option OTC bar times are stamped UTC+2; closes order is what matters here.

import type { Candle } from "./signal.ts";

export interface CandleResult {
  closes: number[];
  candles: Candle[]; // OHLC, oldest -> newest (Fractal needs highs/lows)
  open: boolean | null;
  source: string;
}

export class LiveDataError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// OTCharts sits behind Cloudflare, which rejects non-browser User-Agents
// (error 1010), so send a browser-compatible one.
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Extract a short, safe summary from an upstream error body: prefer the JSON
// `error`/`message` field, strip markup/control chars and anything key-like,
// and truncate. Never echoes credentials back to the client.
async function upstreamSummary(res: Response): Promise<string> {
  let text = "";
  try {
    text = await res.text();
  } catch {
    return "";
  }
  let raw = "";
  try {
    const data: any = JSON.parse(text);
    raw = typeof data?.error === "string" ? data.error
      : typeof data?.message === "string" ? data.message
      : "";
  } catch {
    raw = text.replace(/<[^>]*>/g, " ");
  }
  return raw
    .replace(/otc_live_[A-Za-z0-9_-]+/g, "[key]")
    .replace(/Bearer\s+\S+/gi, "Bearer [key]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export async function fetchCloses(
  apiKey: string | undefined,
  venue: "otc" | "forex",
  symbol: string,
  tfSeconds: number,
  limit = 80,
): Promise<CandleResult> {
  if (!apiKey) {
    throw new LiveDataError(
      "NO_API_KEY",
      "Live data এখনো কানেক্ট করা হয়নি (OTCharts API key সেট করা নেই)।",
    );
  }
  const url = new URL("https://otcharts.com/v1/candles");
  url.searchParams.set("venue", venue);
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("tf", String(tfSeconds));
  url.searchParams.set("limit", String(limit));

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${apiKey}`, "User-Agent": BROWSER_USER_AGENT },
    });
  } catch {
    throw new LiveDataError("FEED_UNREACHABLE", "Live data পাওয়া যাচ্ছে না, আবার চেষ্টা করো।");
  }
  if (!res.ok) {
    const summary = await upstreamSummary(res);
    // 402 seen live 2026-12-21: free API tier paused due to high traffic;
    // only paid plans (Lite $15/month and up) keep working.
    const hint =
      res.status === 402 ? "OTCharts-এর free API tier এখন বন্ধ (বেশি traffic-এর কারণে সাময়িকভাবে pause করা)। Live data পেতে paid Lite plan ($15/month) লাগবে, নাহলে free tier আবার চালু হওয়া পর্যন্ত অপেক্ষা করতে হবে।"
      : res.status === 401 ? "API key ঠিক নেই বা মেয়াদ শেষ।"
      : res.status === 403 ? "এই pair/book তোমার OTCharts plan-এ খোলা নেই।"
      : res.status === 429 ? "OTCharts request limit শেষ — পরে আবার চেষ্টা করো।"
      : res.status === 404 ? "এই pair এই market-এ পাওয়া যায়নি।"
      : "Live data পাওয়া যাচ্ছে না, আবার চেষ্টা করো।";
    throw new LiveDataError(
      `FEED_${res.status}`,
      summary ? `${hint} (OTCharts: ${summary})` : hint,
    );
  }
  const data: any = await res.json().catch(() => null);
  const raw: any[] = Array.isArray(data?.candles) ? data.candles : [];
  const candles: Candle[] = raw
    .map((c) => ({ open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) }))
    .filter((c) => [c.open, c.high, c.low, c.close].every((n) => Number.isFinite(n) && n > 0));
  const closes = candles.map((c) => c.close);
  if (closes.length < 30) {
    throw new LiveDataError("NOT_ENOUGH_DATA", "Live data যথেষ্ট পাওয়া যায়নি, আবার চেষ্টা করো।");
  }
  return {
    closes,
    candles,
    open: typeof data.open === "boolean" ? data.open : null,
    source: venue === "otc" ? "OTCharts — Pocket Option OTC live feed" : "OTCharts — real forex feed",
  };
}

// Lightweight connection test for the admin dashboard: one small candles
// request. Returns a Bengali result message; never reveals the key.
export async function testOtchartsKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  const url = new URL("https://otcharts.com/v1/candles");
  url.searchParams.set("venue", "otc");
  url.searchParams.set("symbol", "EURUSD_otc");
  url.searchParams.set("tf", "60");
  url.searchParams.set("limit", "1");
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${apiKey}`, "User-Agent": BROWSER_USER_AGENT },
    });
  } catch {
    return { ok: false, message: "❌ OTCharts-এ connect করা যাচ্ছে না। Internet/server সমস্যা হতে পারে, আবার চেষ্টা করো।" };
  }
  if (res.ok) return { ok: true, message: "✅ OTCharts connection ঠিক আছে — live data আসতেছে।" };
  const summary = await upstreamSummary(res);
  const base =
    res.status === 402 ? "⚠ Key ঠিক আছে, কিন্তু OTCharts free tier এখন বন্ধ — live data পেতে Lite plan লাগবে, নাহলে free চালু হওয়া পর্যন্ত অপেক্ষা।"
    : res.status === 401 ? "❌ OTCharts API key ঠিক নেই বা মেয়াদ শেষ। নতুন key বসাও।"
    : res.status === 403 ? "❌ এই key-র plan-এ Pocket Option OTC book খোলা নেই।"
    : res.status === 429 ? "⚠ OTCharts request limit শেষ — পরে আবার test করো।"
    : "❌ OTCharts connection test fail হয়েছে, আবার চেষ্টা করো।";
  return { ok: false, message: summary ? `${base} (OTCharts: ${summary})` : base };
}
