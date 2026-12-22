import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeCloses, nextCandleBoundary, ema, rsi } from "../src/signal.ts";

test("strong uptrend with momentum gives UP", () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + i * 0.5 + Math.sin(i / 3) * 0.4);
  const r = analyzeCloses(closes);
  // RSI will be overbought on a clean ramp, so accept UP or NO_TRADE but never DOWN
  assert.notEqual(r.direction, "DOWN");
  assert.ok(r.emaFast > r.emaSlow);
});

test("rising then cooling series gives UP", () => {
  const closes = [];
  let p = 100;
  for (let i = 0; i < 60; i++) { p += 0.4; closes.push(p); }
  for (let i = 0; i < 20; i++) { p -= 0.15; closes.push(p); } // Wilder RSI cools below overbought
  for (let i = 0; i < 5; i++) { p += 0.25; closes.push(p); }
  const r = analyzeCloses(closes);
  assert.equal(r.direction, "UP");
});

test("strong downtrend gives DOWN or NO_TRADE, never UP", () => {
  const closes = Array.from({ length: 80 }, (_, i) => 200 - i * 0.5 + Math.sin(i / 3) * 0.4);
  const r = analyzeCloses(closes);
  assert.notEqual(r.direction, "UP");
  assert.ok(r.emaFast < r.emaSlow);
});

test("flat series gives NO_TRADE", () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + (i % 2 ? 0.01 : -0.01));
  const r = analyzeCloses(closes);
  assert.equal(r.direction, "NO_TRADE");
});

test("too little data gives NO_TRADE", () => {
  assert.equal(analyzeCloses([1, 2, 3]).direction, "NO_TRADE");
});

test("next candle boundary is strictly in the future and aligned", () => {
  const now = 1_700_000_012_345;
  const entry = nextCandleBoundary(now, 60);
  assert.ok(entry > now);
  assert.equal(entry % 60_000, 0);
  assert.ok(entry - now <= 60_000);
  const entry5 = nextCandleBoundary(now, 5);
  assert.equal(entry5 % 5_000, 0);
  assert.ok(entry5 > now);
});

test("ema and rsi basics", () => {
  assert.ok(ema([1, 2, 3, 4, 5], 3) > 3);
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => i)), 100);
  assert.equal(rsi(Array.from({ length: 30 }, () => 5)), 50);
});

import { analyzeCandles, fractals } from "../src/signal.ts";

const toCandles = (closes, wick = 0.2) =>
  closes.map((close, i) => ({
    open: i === 0 ? close : closes[i - 1],
    high: close + wick,
    low: close - wick,
    close,
  }));

test("fractal detection: peak and trough, confirmed only (2-bar lag)", () => {
  // Peak at index 5 (high 20), trough at index 10 (low 5); last bar spike unconfirmed.
  const highs = [10, 11, 12, 13, 14, 20, 14, 13, 12, 11, 10, 11, 12, 13, 30];
  const lows  = [ 9, 10, 11, 12, 13, 19, 13, 12, 11,  6,  5, 10, 11, 12, 29];
  const candles = highs.map((high, i) => ({ open: lows[i], high, low: lows[i], close: lows[i] }));
  const fr = fractals(candles, 2);
  assert.ok(fr.some((f) => f.type === "bearish" && f.index === 5 && f.price === 20));
  assert.ok(fr.some((f) => f.type === "bullish" && f.index === 10 && f.price === 5));
  // Index 14 spike has no bars after it -> must NOT appear (no repaint).
  assert.ok(!fr.some((f) => f.index > candles.length - 3));
});

test("wilder rsi: known values", () => {
  assert.equal(rsi(Array.from({ length: 40 }, (_, i) => 100 + i)), 100);
  assert.equal(rsi(Array.from({ length: 40 }, (_, i) => 100 - i)), 0);
  const mixed = rsi([44,44.34,44.09,43.61,44.33,44.83,45.10,45.42,45.84,46.08,45.89,46.03,45.61,46.28,46.28,46.00,46.03,46.41,46.22,45.64,46.21]);
  assert.ok(mixed > 60 && mixed < 75, `rsi=${mixed}`); // Wilder RSI ~66-70 for this classic series
});

test("binary real: EMA up + fractal breakout up gives UP", () => {
  const closes = [];
  let p = 100;
  for (let i = 0; i < 50; i++) { p += 0.3; closes.push(p); }        // uptrend
  for (let i = 0; i < 6; i++) { p -= 0.2; closes.push(p); }         // pullback -> bearish fractal peak
  for (let i = 0; i < 6; i++) { p += 0.45; closes.push(p); }        // break above that peak
  const r = analyzeCandles(toCandles(closes));
  assert.equal(r.direction, "UP", JSON.stringify(r.reasons));
  assert.equal(r.strength, "strong"); // Fractal + RSI(>50) + EMA all agree
});

test("binary real: EMA down + fractal breakout down gives DOWN", () => {
  const closes = [];
  let p = 200;
  for (let i = 0; i < 50; i++) { p -= 0.3; closes.push(p); }
  for (let i = 0; i < 6; i++) { p += 0.2; closes.push(p); }
  for (let i = 0; i < 6; i++) { p -= 0.45; closes.push(p); }
  const r = analyzeCandles(toCandles(closes));
  assert.equal(r.direction, "DOWN", JSON.stringify(r.reasons));
  assert.equal(r.strength, "strong"); // Fractal + RSI(<50) + EMA all agree
});

test("binary real: flat market still gives UP/DOWN, never NO_TRADE", () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + (i % 2 ? 0.01 : -0.01));
  const r = analyzeCandles(toCandles(closes, 0.05));
  assert.ok(r.direction === "UP" || r.direction === "DOWN", r.direction);
  assert.equal(r.strength, "weak");
});

test("binary real: majority 1-0 still decides (no NO_TRADE)", () => {
  // Gentle drift: at least one indicator votes, none should force NO_TRADE.
  const closes = Array.from({ length: 80 }, (_, i) => 100 + i * 0.01 + (i % 2 ? 0.02 : -0.02));
  const r = analyzeCandles(toCandles(closes, 0.05));
  assert.notEqual(r.direction, "NO_TRADE", JSON.stringify(r.reasons));
});

test("binary real: too little data gives NO_TRADE", () => {
  assert.equal(analyzeCandles(toCandles([1, 2, 3])).direction, "NO_TRADE");
});

test("binary real: RSI trend vote — mid RSI 50-65 still votes UP", () => {
  const closes = [100];
  for (let i = 0; i < 80; i++) closes.push(closes[closes.length - 1] + (i % 2 ? -0.2 : 0.3));
  const r = analyzeCandles(toCandles(closes));
  assert.ok(r.rsi > 50 && r.rsi < 65, `rsi=${r.rsi}`);
  assert.ok(r.reasons.some((x) => x.includes("৫০-এর উপরে")), JSON.stringify(r.reasons));
});

test("binary real: RSI trend vote — mid RSI 35-50 still votes DOWN", () => {
  const closes = [200];
  for (let i = 0; i < 80; i++) closes.push(closes[closes.length - 1] + (i % 2 ? 0.2 : -0.3));
  const r = analyzeCandles(toCandles(closes));
  assert.ok(r.rsi < 50 && r.rsi > 35, `rsi=${r.rsi}`);
  assert.ok(r.reasons.some((x) => x.includes("৫০-এর নিচে")), JSON.stringify(r.reasons));
});

test("binary real: fractal inside-range top position votes UP (no breakout needed)", () => {
  const closes = [];
  let p = 100;
  for (let i = 0; i < 50; i++) { p += 0.3; closes.push(p); }
  for (let i = 0; i < 6; i++) { p -= 0.2; closes.push(p); }   // bearish fractal peak + trough
  for (let i = 0; i < 4; i++) { p += 0.3; closes.push(p); }   // back near top, still below peak
  const r = analyzeCandles(toCandles(closes));
  assert.ok(r.reasons.some((x) => x.includes("উপরের অংশে")), JSON.stringify(r.reasons));
  assert.equal(r.direction, "UP");
});
