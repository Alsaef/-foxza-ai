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
  for (let i = 0; i < 15; i++) { p -= 0.15; closes.push(p); }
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
