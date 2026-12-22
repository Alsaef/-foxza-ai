// Pure signal engine — no I/O, unit-testable with plain Node.
// Binary Real Market: 3 backend-hidden indicators vote — Williams Fractal(2),
// Wilder RSI(14), EMA(5) vs EMA(21). Majority vote always gives UP/DOWN
// (no NO_TRADE); ties break by EMA trend, then RSI side. Other modes keep
// the EMA/RSI/momentum scoring (which may still return NO_TRADE).
// Indicator detail (reasons/score/rsi) stays server-side / admin-only.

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

/** Wilder-smoothed RSI (matches TradingView RSI 14). */
export function rsi(values: number[], period = 14): number {
  if (values.length < period + 1) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  const rs = gain / loss;
  return 100 - 100 / (1 + rs);
}

export interface Candle {
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface Fractal {
  index: number;
  type: "bullish" | "bearish"; // bullish = trough (▲ below low), bearish = peak (▼ above high)
  price: number;
}

/**
 * Williams Fractals, period 2 (5 bars). A fractal is only confirmed once
 * `period` bars exist on BOTH sides, so the newest possible fractal sits
 * 2 bars behind the last candle — confirmed fractals only, never repainting.
 */
export function fractals(candles: Candle[], period = 2): Fractal[] {
  const out: Fractal[] = [];
  for (let i = period; i < candles.length - period; i++) {
    let peak = true;
    let trough = true;
    for (let j = i - period; j <= i + period; j++) {
      if (j === i) continue;
      if (candles[j].high >= candles[i].high) peak = false;
      if (candles[j].low <= candles[i].low) trough = false;
    }
    if (peak) out.push({ index: i, type: "bearish", price: candles[i].high });
    if (trough) out.push({ index: i, type: "bullish", price: candles[i].low });
  }
  return out;
}

/**
 * Binary Real Market engine: Fractal + RSI + EMA, one vote each.
 * - Fractal: last close breaking above the most recent confirmed bearish
 *   fractal high votes UP; breaking below the most recent confirmed bullish
 *   fractal low votes DOWN. Inside the fractal range, price in the top 35%
 *   of the range votes UP and bottom 35% votes DOWN (buyers/sellers pushing
 *   toward a breakout); the middle 30% = no vote, so flat markets stay quiet.
 * - RSI(14) Wilder trend vote: >50 votes UP, <50 votes DOWN, =50 no vote.
 * - EMA: EMA(5) > EMA(21) votes UP, below votes DOWN, flat = no vote.
 * Majority vote always decides UP/DOWN — never NO_TRADE. On a tie
 * (including flat/no votes), EMA trend breaks it, then RSI side.
 * Only insufficient data (<30 candles) returns NO_TRADE as an error case.
 */
export function analyzeCandles(candlesIn: Candle[]): SignalResult {
  const candles = candlesIn.filter(
    (c) => [c.open, c.high, c.low, c.close].every((n) => Number.isFinite(n) && n > 0),
  );
  const closes = candles.map((c) => c.close);
  if (closes.length < 30) {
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
  const fast = ema(closes.slice(-30), 5);
  const slow = ema(closes.slice(-60), 21);
  const r = rsi(closes, 14);
  const lastClose = closes[closes.length - 1];
  let upVotes = 0;
  let downVotes = 0;
  const reasons: string[] = [];

  // 1) Fractal vote (confirmed fractals only).
  const fr = fractals(candles, 2);
  const lastBearish = [...fr].reverse().find((f) => f.type === "bearish");
  const lastBullish = [...fr].reverse().find((f) => f.type === "bullish");
  if (lastBearish && lastClose > lastBearish.price) {
    upVotes += 1;
    reasons.push("Fractal: শেষ ক্লোজ আগের bearish fractal high ভেঙে উপরে");
  } else if (lastBullish && lastClose < lastBullish.price) {
    downVotes += 1;
    reasons.push("Fractal: শেষ ক্লোজ আগের bullish fractal low ভেঙে নিচে");
  } else if (lastBearish && lastBullish && lastBearish.price > lastBullish.price) {
    // Inside the fractal range: vote by where price sits in the range.
    const pos = (lastClose - lastBullish.price) / (lastBearish.price - lastBullish.price);
    if (pos >= 0.65) {
      upVotes += 1;
      reasons.push("Fractal: প্রাইস fractal range-এর উপরের অংশে (বায়ারদের চাপ)");
    } else if (pos <= 0.35) {
      downVotes += 1;
      reasons.push("Fractal: প্রাইস fractal range-এর নিচের অংশে (সেলারদের চাপ)");
    } else {
      reasons.push("Fractal: প্রাইস fractal range-এর মাঝখানে, ভোট নেই");
    }
  } else {
    reasons.push("Fractal: পর্যাপ্ত confirmed fractal নেই, ভোট নেই");
  }

  // 2) RSI trend vote (50 line).
  if (r > 50) {
    upVotes += 1;
    reasons.push(`RSI ${r.toFixed(0)} : ৫০-এর উপরে (আপট্রেন্ড)`);
  } else if (r < 50) {
    downVotes += 1;
    reasons.push(`RSI ${r.toFixed(0)} : ৫০-এর নিচে (ডাউনট্রেন্ড)`);
  } else {
    reasons.push(`RSI ${r.toFixed(0)} : ঠিক ৫০, ভোট নেই`);
  }

  // 3) EMA vote.
  const trendGap = slow !== 0 ? Math.abs(fast - slow) / Math.abs(slow) : 0;
  if (trendGap < 0.0002) {
    reasons.push("EMA(5) ≈ EMA(21) : ট্রেন্ড নেই (ফ্ল্যাট মার্কেট)");
  } else if (fast > slow) {
    upVotes += 1;
    reasons.push("EMA(5) > EMA(21) : আপট্রেন্ড");
  } else {
    downVotes += 1;
    reasons.push("EMA(5) < EMA(21) : ডাউনট্রেন্ড");
  }

  // Majority vote always gives UP/DOWN (no NO_TRADE in Binary Real).
  // Every decision comes from the real candle data only — never random
  // or fixed. Tie/flat: EMA trend breaks it first, then RSI side, then
  // the last candle's own direction, then position in the fractal range.
  let direction: Direction;
  if (upVotes > downVotes) direction = "UP";
  else if (downVotes > upVotes) direction = "DOWN";
  else if (fast !== slow) {
    direction = fast > slow ? "UP" : "DOWN";
    reasons.push("ভোট সমান — EMA ট্রেন্ড দিয়ে সিদ্ধান্ত");
  } else if (r !== 50) {
    direction = r > 50 ? "UP" : "DOWN";
    reasons.push("ভোট সমান — RSI দিয়ে সিদ্ধান্ত");
  } else if (lastClose !== closes[closes.length - 2]) {
    direction = lastClose > closes[closes.length - 2] ? "UP" : "DOWN";
    reasons.push("ভোট সমান — শেষ ক্যান্ডেলের দিক দিয়ে সিদ্ধান্ত");
  } else if (lastBearish && lastBullish && lastBearish.price > lastBullish.price) {
    const pos = (lastClose - lastBullish.price) / (lastBearish.price - lastBullish.price);
    direction = pos >= 0.5 ? "UP" : "DOWN";
    reasons.push("ভোট সমান — fractal range-এ প্রাইসের অবস্থান দিয়ে সিদ্ধান্ত");
  } else {
    // Literally identical flat data: no directional information exists.
    direction = "UP";
    reasons.push("সম্পূর্ণ ফ্ল্যাট ডাটা — দুর্বল UP");
  }

  const score = upVotes - downVotes;
  const agreeing = Math.max(upVotes, downVotes);
  const strength =
    upVotes === downVotes ? "weak" : agreeing >= 3 ? "strong" : agreeing === 2 ? "medium" : "weak";
  return { direction, strength, score, rsi: r, emaFast: fast, emaSlow: slow, reasons };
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
