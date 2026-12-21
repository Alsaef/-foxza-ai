// Pure signal engine — no I/O, unit-testable with plain Node.
// EMA(5) vs EMA(21) trend + RSI(14) momentum. Weak/conflicting => NO_TRADE.

export type Direction = "UP" | "DOWN" | "NO_TRADE";

export interface SignalResult {
  direction: Direction;
  strength: "strong" | "medium" | "weak";
  score: number;
  rsi: number;
  emaFast: number;
  emaSlow: number;
  reasons: string[];
}

export function ema(values: number[], period: number): number {
  if (!values.length) return NaN;
  const k = 2 / (period + 1);
  let e = values[0];
  for (let i = 1; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}

export function rsi(values: number[], period = 14): number {
  if (values.length < period + 1) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  const rs = gain / loss;
  return 100 - 100 / (1 + rs);
}

export function analyzeCloses(closes: number[]): SignalResult {
  const clean = closes.filter((n) => Number.isFinite(n) && n > 0);
  if (clean.length < 30) {
    return {
      direction: "NO_TRADE",
      strength: "weak",
      score: 0,
      rsi: 50,
      emaFast: NaN,
      emaSlow: NaN,
      reasons: ["পর্যাপ্ত ডাটা নেই (কমপক্ষে ৩০টি ক্যান্ডেল দরকার)"],
    };
  }
  const fast = ema(clean.slice(-30), 5);
  const slow = ema(clean.slice(-60), 21);
  const r = rsi(clean, 14);
  let score = 0;
  const reasons: string[] = [];

  const trendGap = slow !== 0 ? Math.abs(fast - slow) / Math.abs(slow) : 0;
  if (trendGap < 0.0002) {
    reasons.push("EMA(5) ≈ EMA(21) : ট্রেন্ড নেই (ফ্ল্যাট মার্কেট)");
  } else if (fast > slow) {
    score += 1;
    reasons.push("EMA(5) > EMA(21) : আপট্রেন্ড");
  } else if (fast < slow) {
    score -= 1;
    reasons.push("EMA(5) < EMA(21) : ডাউনট্রেন্ড");
  } else {
    reasons.push("EMA(5) = EMA(21) : ট্রেন্ড নেই");
  }

  if (r < 35) {
    score += 1;
    reasons.push(`RSI ${r.toFixed(0)} : ওভারসোল্ড`);
  } else if (r > 65) {
    score -= 1;
    reasons.push(`RSI ${r.toFixed(0)} : ওভারবট`);
  } else {
    reasons.push(`RSI ${r.toFixed(0)} : নিউট্রাল`);
  }

  // Momentum confirmation: last close vs 5 bars ago.
  const momentum = clean[clean.length - 1] - clean[clean.length - 6];
  if (momentum > 0 && score > 0) {
    score += 1;
    reasons.push("সাম্প্রতিক মোমেন্টাম উপরের দিকে");
  } else if (momentum < 0 && score < 0) {
    score -= 1;
    reasons.push("সাম্প্রতিক মোমেন্টাম নিচের দিকে");
  }

  let direction: Direction = "NO_TRADE";
  if (score >= 2) direction = "UP";
  else if (score <= -2) direction = "DOWN";
  else reasons.push("সিগন্যাল দুর্বল/দ্বন্দ্বপূর্ণ — এখন ট্রেড না করাই ভালো (NO TRADE)");

  const strength = Math.abs(score) >= 3 ? "strong" : Math.abs(score) === 2 ? "medium" : "weak";
  return { direction, strength, score, rsi: r, emaFast: fast, emaSlow: slow, reasons };
}

/** Next candle boundary strictly after `nowMs`, for a timeframe in seconds. */
export function nextCandleBoundary(nowMs: number, tfSeconds: number): number {
  const tfMs = tfSeconds * 1000;
  return Math.floor(nowMs / tfMs) * tfMs + tfMs;
}

/** Simple ATR-like volatility from closes, for FX SL/TP pips estimate. */
export function volatilityPips(closes: number[], pipSize: number): number {
  if (closes.length < 15 || pipSize <= 0) return 0;
  const diffs: number[] = [];
  for (let i = closes.length - 14; i < closes.length; i++) {
    diffs.push(Math.abs(closes[i] - closes[i - 1]));
  }
  const avg = diffs.reduce((a, b) => a + b, 0) / diffs.length;
  return Math.max(1, Math.round(avg / pipSize));
}
