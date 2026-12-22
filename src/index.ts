import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { analyzeCandles, analyzeCloses, nextCandleBoundary, volatilityPips, type Candle } from "./signal.ts";
import { PAIRS, findPair } from "./pairs.ts";
import { verifyPassword, hashPassword, newSessionToken, hashToken } from "./auth.ts";
import { fetchCloses, LiveDataError, testOtchartsKey } from "./otcharts.ts";
import { fetchTwelveDataCloses, testTwelveDataKey } from "./twelvedata.ts";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  OTCHARTS_API_KEY?: string;
  TWELVEDATA_API_KEY?: string; // optional env fallback; normally set from admin dashboard
  MOCK_DATA?: string; // "1" = dev-only mock mode, clearly labelled TEST
  TURNSTILE_SITE_KEY?: string; // public var (wrangler.toml [vars]); empty = human check off
  TURNSTILE_SECRET_KEY?: string; // secret (wrangler secret put); never commit
}

const SESSION_COOKIE = "foxza_session";
const SESSION_DAYS = 7;

const TF_SECONDS: Record<string, number> = {
  "5s": 5, "15s": 15, "30s": 30, "1m": 60, "2m": 120, "3m": 180, "5m": 300, "10m": 600,
  M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400,
};

const app = new Hono<{ Bindings: Env; Variables: { userId: number; username: string; role: string } }>();

async function currentUser(c: any) {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await hashToken(token);
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.role, u.enabled FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(tokenHash, Date.now()).first();
  const r = row as any; if (!r || r.enabled === 0) return null; return r as { id: number; username: string; role: string };
}

async function requireAuth(c: any, next: any) {
  const user = await currentUser(c);
  if (!user) return c.json({ error: "লগইন করা নেই। আবার প্রবেশ করো।" }, 401);
  c.set("userId", user.id);
  c.set("username", user.username);
  c.set("role", user.role || "user");
  await next();
}

// ---------- Admin settings (DB-stored, e.g. OTCharts API key) ----------
// The owner can paste the OTCharts key in the admin dashboard instead of using
// terminal/secret commands. The stored key is only ever used server-side and
// is never returned by any API (masked status only: set/not-set + last 4).
const OTCHARTS_KEY_SETTING = "otcharts_api_key";
const TWELVEDATA_KEY_SETTING = "twelvedata_api_key";

async function getSetting(env: Env, key: string): Promise<{ value: string; updated_at: number } | null> {
  try {
    const row = await env.DB.prepare("SELECT value, updated_at FROM settings WHERE key = ?")
      .bind(key).first<any>();
    if (!row || !String(row.value || "").trim()) return null;
    return { value: String(row.value).trim(), updated_at: Number(row.updated_at) || 0 };
  } catch {
    return null; // settings table not migrated yet — fall back to env secret
  }
}

// DB-stored key first, env secret as fallback.
async function resolveOtchartsKey(env: Env): Promise<string | undefined> {
  const stored = await getSetting(env, OTCHARTS_KEY_SETTING);
  return stored?.value || env.OTCHARTS_API_KEY?.trim() || undefined;
}

async function resolveTwelveDataKey(env: Env): Promise<string | undefined> {
  const stored = await getSetting(env, TWELVEDATA_KEY_SETTING);
  return stored?.value || env.TWELVEDATA_API_KEY?.trim() || undefined;
}

app.get("/api/health", async (c) => {
  const [otchartsKey, twelveDataKey] = await Promise.all([
    resolveOtchartsKey(c.env),
    resolveTwelveDataKey(c.env),
  ]);
  return c.json({
    ok: true,
    service: "foxza-ai",
    liveDataConfigured: Boolean(otchartsKey || twelveDataKey),
    otcConfigured: Boolean(otchartsKey),
    forexConfigured: Boolean(twelveDataKey || otchartsKey),
    mockMode: c.env.MOCK_DATA === "1",
    turnstileEnabled: turnstileEnabled(c.env),
    time: new Date().toISOString(),
  });
});

// ---------- Cloudflare Turnstile human check ----------
// Enabled only when BOTH keys are configured. If either is missing, login and
// setup work exactly as before (graceful) so local dev never breaks.
function turnstileEnabled(env: Env): boolean {
  return Boolean(env.TURNSTILE_SITE_KEY?.trim() && env.TURNSTILE_SECRET_KEY?.trim());
}

async function verifyTurnstile(c: any, token: unknown): Promise<boolean> {
  if (!turnstileEnabled(c.env)) return true;
  const response = typeof token === "string" ? token.trim() : "";
  if (!response) return false;
  try {
    const form = new FormData();
    form.append("secret", c.env.TURNSTILE_SECRET_KEY!.trim());
    form.append("response", response);
    const ip = c.req.header("CF-Connecting-IP");
    if (ip) form.append("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
    });
    const data: any = await res.json().catch(() => null);
    return data?.success === true;
  } catch {
    return false;
  }
}

const TURNSTILE_ERROR = {
  error: "মানুষ যাচাই (human check) সম্পন্ন হয়নি। নিচের চেকবক্সটা টিক দিয়ে আবার চেষ্টা করো।",
  code: "TURNSTILE_FAILED",
};

// Public config for the frontend (site key is public by design; secret never leaves the server).
app.get("/api/config", (c) =>
  c.json({
    turnstileEnabled: turnstileEnabled(c.env),
    turnstileSiteKey: turnstileEnabled(c.env) ? c.env.TURNSTILE_SITE_KEY!.trim() : null,
  }),
);

// ---------- First-admin setup (browser, no terminal) ----------
// Only works while the users table is completely empty. The INSERT ... SELECT
// ... WHERE NOT EXISTS guard makes it atomic: once any user exists (even if
// two setup requests race), setup is permanently disabled.
app.get("/api/setup/status", async (c) => {
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<any>();
  return c.json({ needsSetup: (row?.n ?? 0) === 0 });
});

app.post("/api/setup", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username = String(body.username || "admin").trim().toLowerCase();
  const password = String(body.password || "");
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
    return c.json({ error: "Username ৩–৩২ অক্ষরের হতে হবে (a-z, 0-9, _ . -)।" }, 400);
  }
  if (password.length < 6) return c.json({ error: "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের দাও।" }, 400);
  if (!(await verifyTurnstile(c, body.turnstileToken ?? body["cf-turnstile-response"]))) {
    return c.json(TURNSTILE_ERROR, 403);
  }
  const { hash, salt } = await hashPassword(password);
  const ins = await c.env.DB.prepare(
    `INSERT INTO users (username, password_hash, password_salt, role, enabled, created_at)
     SELECT ?, ?, ?, 'admin', 1, ?
     WHERE NOT EXISTS (SELECT 1 FROM users)`,
  ).bind(username, hash, salt, Date.now()).run();
  if (!ins.meta.changes) {
    return c.json(
      { error: "সেটআপ আগেই সম্পন্ন হয়েছে। এখন লগইন করো।", code: "SETUP_DONE" },
      409,
    );
  }
  return c.json({ ok: true, username, role: "admin" }, 201);
});

app.post("/api/login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username = String(body.username || "admin").trim().toLowerCase();
  const password = String(body.password || "");
  if (!password) return c.json({ error: "পাসওয়ার্ড দাও।" }, 400);
  if (!(await verifyTurnstile(c, body.turnstileToken ?? body["cf-turnstile-response"]))) {
    return c.json(TURNSTILE_ERROR, 403);
  }

  const user = await c.env.DB.prepare(
    "SELECT id, username, password_hash, password_salt, role, enabled FROM users WHERE username = ?",
  ).bind(username).first<any>();
  // Same error for unknown user / wrong password.
  if (!user || !(await verifyPassword(password, user.password_hash, user.password_salt))) {
    return c.json({ error: "ভুল পাসওয়ার্ড! আবার চেষ্টা করুন।" }, 401);
  }
  if (user.enabled === 0) return c.json({ error: "তোমার অ্যাকাউন্ট বন্ধ করা হয়েছে। অ্যাডমিনের সাথে যোগাযোগ করো।", code: "ACCOUNT_DISABLED" }, 403);
  const token = newSessionToken();
  const expires = Date.now() + SESSION_DAYS * 24 * 3600 * 1000;
  await c.env.DB.prepare(
    "INSERT INTO sessions (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)",
  ).bind(user.id, await hashToken(token), expires, Date.now()).run();
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true, secure: true, sameSite: "Lax", path: "/",
    maxAge: SESSION_DAYS * 24 * 3600,
  });
  return c.json({ ok: true, username: user.username, role: user.role || "user" });
});

app.post("/api/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
      .bind(await hashToken(token)).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/api/me", async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ loggedIn: false }, 401);
  return c.json({ loggedIn: true, username: user.username, role: user.role || "user" });
});

app.get("/api/pairs", requireAuth, (c) => {
  const market = c.req.query("market") || "otc";
  const pairs = PAIRS
    .filter((p) => (market === "real" ? p.forexSymbol : p.otcSymbol))
    .map((p) => ({ name: p.name, category: p.category }));
  return c.json({ market, pairs });
});

function isWeekendBD(now = new Date()): boolean {
  const d = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", weekday: "short" }).format(now);
  return d === "Sat" || d === "Sun";
}

// Dev-only mock closes. Only used when MOCK_DATA=1, always labelled TEST.
function mockCloses(seedText: string): number[] {
  let seed = 0;
  for (const ch of seedText) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let price = 100;
  const out: number[] = [];
  for (let i = 0; i < 80; i++) {
    price += (rand() - 0.47) * 0.6;
    out.push(price);
  }
  return out;
}

// Dev-only mock OHLC derived from mock closes (TEST mode only).
function mockCandles(seedText: string): Candle[] {
  const closes = mockCloses(seedText);
  return closes.map((close, i) => {
    const open = i === 0 ? close : closes[i - 1];
    return { open, high: Math.max(open, close) + 0.15, low: Math.min(open, close) - 0.15, close };
  });
}

app.post("/api/signal", requireAuth, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const mode = body.mode === "FX" ? "FX" : "BIN";
  const market = body.market === "REAL" ? "REAL" : "OTC";
  const tf = String(body.tf || (mode === "FX" ? "H1" : "1m"));
  const tfSeconds = TF_SECONDS[tf];
  if (!tfSeconds) return c.json({ error: "ভুল টাইমফ্রেম।" }, 400);

  const usesReal = mode === "FX" || market === "REAL";
  if (usesReal && isWeekendBD()) {
    return c.json({
      error: "রিয়েল মার্কেট এখন বন্ধ (শনি ও রবিবার)। সোমবার আবার চালু হবে। বাইনারিতে OTC মার্কেট ২৪/৭ চালু আছে।",
      code: "MARKET_CLOSED",
    }, 423);
  }

  const pairName = String(body.pair || "").replace(/\s+OTC$/i, "").trim();
  const pair = pairName ? findPair(pairName) : undefined;
  const userCloses: number[] = Array.isArray(body.closes)
    ? body.closes.map(Number).filter((n: number) => Number.isFinite(n) && n > 0)
    : [];

  let closes: number[];
  let candles: Candle[] | null = null;
  let source: string;
  let testMode = false;

  if (userCloses.length >= 30) {
    closes = userCloses;
    source = String(body.source || "তোমার দেওয়া ডাটা (স্ক্রিনশট/পেস্ট)");
  } else if (c.env.MOCK_DATA === "1") {
    candles = mockCandles(pairName + tf);
    closes = candles.map((k) => k.close);
    source = "TEST MODE — mock data (আসল মার্কেট ডাটা নয়)";
    testMode = true;
  } else {
    if (!pair) return c.json({ error: "পেয়ার সিলেক্ট করো অথবা স্ক্রিনশট আপলোড করো।" }, 400);
    const venue = usesReal ? "forex" : "otc";
    const symbol = usesReal ? pair.forexSymbol : pair.otcSymbol;
    if (!symbol) {
      return c.json({ error: "এই pair এই market-এ পাওয়া যায় না।", code: "PAIR_NOT_IN_MARKET" }, 404);
    }
    try {
      // Real market: Twelve Data (owner's free testing key) first when set,
      // otherwise the OTCharts forex venue. OTC always uses OTCharts.
      const twelveDataKey = usesReal ? await resolveTwelveDataKey(c.env) : undefined;
      const result = twelveDataKey
        ? await fetchTwelveDataCloses(twelveDataKey, pair.name, symbol, tfSeconds)
        : await fetchCloses(await resolveOtchartsKey(c.env), venue, symbol, tfSeconds);
      if (result.open === false) {
        return c.json({ error: "এই pair এখন broker-এ বন্ধ আছে। অন্য pair চেষ্টা করো।", code: "PAIR_CLOSED" }, 423);
      }
      closes = result.closes;
      candles = result.candles;
      source = result.source;
    } catch (e) {
      if (e instanceof LiveDataError) return c.json({ error: e.message, code: e.code }, 503);
      return c.json({ error: "Live data পাওয়া যাচ্ছে না, আবার চেষ্টা করো।", code: "FEED_ERROR" }, 503);
    }
  }

  const result =
    mode === "BIN" && market === "REAL" && candles && candles.length >= 30
      ? analyzeCandles(candles)
      : analyzeCloses(closes);
  const now = Date.now();
  const entryAt = nextCandleBoundary(now, tfSeconds);
  const expiryAt = entryAt + tfSeconds * 1000;

  let fx: { slPips: number; tp1Pips: number; tp2Pips: number; rr: string } | null = null;
  if (mode === "FX" && result.direction !== "NO_TRADE") {
    const vol = volatilityPips(closes, pair?.pipSize ?? 0.0001);
    const sl = Math.max(5, vol * 3);
    fx = { slPips: sl, tp1Pips: Math.round(sl * 1.5), tp2Pips: Math.round(sl * 2.5), rr: "1 : 2.5" };
  }

  const label = pair ? pair.name + (mode === "BIN" && market === "OTC" ? " OTC" : "") : "চার্ট স্ক্রিনশট";
  const inserted = await c.env.DB.prepare(
    `INSERT INTO signals (user_id, mode, market, pair, timeframe, direction, strength, score, rsi,
       entry_at, expiry_at, source, test_mode, reasons, outcome, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  ).bind(
    c.get("userId"), mode, market, label, tf, result.direction, result.strength,
    result.score, Math.round(result.rsi * 10) / 10, entryAt, expiryAt, source,
    testMode ? 1 : 0, JSON.stringify(result.reasons), now,
  ).run();

  return c.json({
    id: inserted.meta.last_row_id,
    pair: label,
    mode,
    market,
    timeframe: tf,
    direction: result.direction, // UP | DOWN | NO_TRADE (next-candle signal only)
    strength: result.strength,
    // score / rsi / reasons intentionally NOT returned: indicator logic is
    // backend-hidden; full detail is stored in D1 and visible to admin only.
    entryAt,
    expiryAt,
    serverNow: now,
    source,
    testMode,
    fx,
  });
});

app.get("/api/signals/history", requireAuth, async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT id, mode, market, pair, timeframe, direction, strength, entry_at, expiry_at,
            source, test_mode, outcome, created_at
     FROM signals WHERE user_id = ? ORDER BY id DESC LIMIT 50`,
  ).bind(c.get("userId")).all();
  return c.json({ signals: rows.results });
});


// ---------- Admin dashboard API (admin role only) ----------
async function requireAdmin(c: any, next: any) {
  const user = await currentUser(c);
  if (!user) return c.json({ error: "লগইন করা নেই। আবার প্রবেশ করো।" }, 401);
  if ((user.role || "user") !== "admin") {
    return c.json({ error: "এই পেজ শুধুমাত্র অ্যাডমিনের জন্য। তোমার অ্যাক্সেস নেই।", code: "ADMIN_ONLY" }, 403);
  }
  c.set("userId", user.id); c.set("username", user.username); c.set("role", user.role);
  await next();
}

// Masked status only — full keys are never sent back to the browser.
async function keyStatus(env: Env, setting: string, envKey: string | undefined) {
  const stored = await getSetting(env, setting);
  if (stored) {
    return { set: true, last4: stored.value.slice(-4), source: "dashboard" as const, updatedAt: stored.updated_at || null };
  }
  const fromEnv = envKey?.trim();
  if (fromEnv) return { set: true, last4: fromEnv.slice(-4), source: "env" as const, updatedAt: null };
  return { set: false, last4: null, source: null, updatedAt: null };
}

async function settingsStatus(env: Env) {
  const [otc, td] = await Promise.all([
    keyStatus(env, OTCHARTS_KEY_SETTING, env.OTCHARTS_API_KEY),
    keyStatus(env, TWELVEDATA_KEY_SETTING, env.TWELVEDATA_API_KEY),
  ]);
  return {
    otchartsKeySet: otc.set,
    otchartsKeyLast4: otc.last4,
    source: otc.source,
    updatedAt: otc.updatedAt,
    twelvedataKeySet: td.set,
    twelvedataKeyLast4: td.last4,
    twelvedataSource: td.source,
    twelvedataUpdatedAt: td.updatedAt,
  };
}

app.get("/api/admin/settings", requireAdmin, async (c) => c.json(await settingsStatus(c.env)));

function saveKeyHandler(setting: string) {
  return async (c: any) => {
    const body = await c.req.json().catch(() => ({}));
    const apiKey = String(body.apiKey || "").trim();
    if (apiKey.length < 10 || apiKey.length > 200 || !/^[A-Za-z0-9._-]+$/.test(apiKey)) {
      return c.json({ error: "API key ঠিকমতো বসাও — মাঝখানে ফাঁকা জায়গা (space) থাকা যাবে না। পুরা key-টা আবার copy করে বসাও।" }, 400);
    }
    await c.env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(setting, apiKey, Date.now()).run();
    return c.json({ ok: true, ...(await settingsStatus(c.env)) });
  };
}

function clearKeyHandler(setting: string) {
  return async (c: any) => {
    await c.env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(setting).run();
    return c.json({ ok: true, ...(await settingsStatus(c.env)) });
  };
}

app.put("/api/admin/settings/otcharts-key", requireAdmin, saveKeyHandler(OTCHARTS_KEY_SETTING));
app.delete("/api/admin/settings/otcharts-key", requireAdmin, clearKeyHandler(OTCHARTS_KEY_SETTING));
app.put("/api/admin/settings/twelvedata-key", requireAdmin, saveKeyHandler(TWELVEDATA_KEY_SETTING));
app.delete("/api/admin/settings/twelvedata-key", requireAdmin, clearKeyHandler(TWELVEDATA_KEY_SETTING));

app.post("/api/admin/settings/otcharts-key/test", requireAdmin, async (c) => {
  const key = await resolveOtchartsKey(c.env);
  if (!key) return c.json({ ok: false, message: "⚠ আগে OTCharts API key সেভ করো, তারপর test করো।" });
  return c.json(await testOtchartsKey(key));
});

app.post("/api/admin/settings/twelvedata-key/test", requireAdmin, async (c) => {
  const key = await resolveTwelveDataKey(c.env);
  if (!key) return c.json({ ok: false, message: "⚠ আগে Twelve Data API key সেভ করো, তারপর test করো।" });
  return c.json(await testTwelveDataKey(key));
});

app.get("/api/admin/stats", requireAdmin, async (c) => {
  const startOfDayBD = (() => {
    const now = new Date();
    const bd = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Dhaka" }));
    bd.setHours(0, 0, 0, 0);
    return now.getTime() - (new Date(now.toLocaleString("en-US", { timeZone: "Asia/Dhaka" })).getTime() - bd.getTime());
  })();
  const q = async (sql: string, ...binds: any[]) =>
    (await c.env.DB.prepare(sql).bind(...binds).first<any>())?.n ?? 0;
  const [totalUsers, signalsToday, signalsTotal, win, loss, pending, noTrade] = await Promise.all([
    q("SELECT COUNT(*) n FROM users"),
    q("SELECT COUNT(*) n FROM signals WHERE created_at >= ?", startOfDayBD),
    q("SELECT COUNT(*) n FROM signals"),
    q("SELECT COUNT(*) n FROM signals WHERE outcome = 'win'"),
    q("SELECT COUNT(*) n FROM signals WHERE outcome = 'loss'"),
    q("SELECT COUNT(*) n FROM signals WHERE outcome = 'pending'"),
    q("SELECT COUNT(*) n FROM signals WHERE direction = 'NO_TRADE'"),
  ]);
  const byPair = (await c.env.DB.prepare(
    `SELECT pair, COUNT(*) n, SUM(outcome='win') win, SUM(outcome='loss') loss
     FROM signals GROUP BY pair ORDER BY n DESC LIMIT 10`).all()).results;
  const byTimeframe = (await c.env.DB.prepare(
    `SELECT timeframe, COUNT(*) n FROM signals GROUP BY timeframe ORDER BY n DESC`).all()).results;
  const byDirection = (await c.env.DB.prepare(
    `SELECT direction, COUNT(*) n FROM signals GROUP BY direction`).all()).results;
  return c.json({ totalUsers, signalsToday, signalsTotal, win, loss, pending, noTrade, byPair, byTimeframe, byDirection });
});

app.get("/api/admin/users", requireAdmin, async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.role, u.enabled, u.created_at,
            (SELECT COUNT(*) FROM signals s WHERE s.user_id = u.id) AS signal_count,
            (SELECT COUNT(*) FROM signals s WHERE s.user_id = u.id AND s.outcome='win') AS win_count,
            (SELECT COUNT(*) FROM signals s WHERE s.user_id = u.id AND s.outcome='loss') AS loss_count,
            (SELECT COUNT(*) FROM signals s WHERE s.user_id = u.id AND s.direction='NO_TRADE') AS no_trade_count,
            (SELECT MAX(created_at) FROM signals s WHERE s.user_id = u.id) AS last_signal_at
     FROM users u ORDER BY u.id ASC`,
  ).all();
  return c.json({ users: rows.results });
});

app.post("/api/admin/users", requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username = String(body.username || "").trim().toLowerCase();
  const password = String(body.password || "");
  const role = body.role === "admin" ? "admin" : "user";
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return c.json({ error: "Username ৩–৩২ অক্ষরের হতে হবে (a-z, 0-9, _ . -)।" }, 400);
  if (password.length < 6) return c.json({ error: "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের দাও।" }, 400);
  const exists = await c.env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
  if (exists) return c.json({ error: "এই username আগেই আছে।" }, 409);
  const { hash, salt } = await hashPassword(password);
  const ins = await c.env.DB.prepare(
    "INSERT INTO users (username, password_hash, password_salt, role, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)",
  ).bind(username, hash, salt, role, Date.now()).run();
  return c.json({ ok: true, id: ins.meta.last_row_id, username, role }, 201);
});

app.patch("/api/admin/users/:id", requireAdmin, async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "ভুল user id।" }, 400);
  const body = await c.req.json().catch(() => ({}));
  const target = await c.env.DB.prepare("SELECT id, username, role FROM users WHERE id = ?").bind(id).first<any>();
  if (!target) return c.json({ error: "User পাওয়া যায় নাই।" }, 404);
  if (typeof body.enabled === "boolean") {
    if (id === c.get("userId") && body.enabled === false) {
      return c.json({ error: "নিজের অ্যাকাউন্ট নিজে বন্ধ করা যাবে না।" }, 400);
    }
    await c.env.DB.prepare("UPDATE users SET enabled = ? WHERE id = ?").bind(body.enabled ? 1 : 0, id).run();
    if (!body.enabled) await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
  }
  if (body.role === "admin" || body.role === "user") {
    if (id === c.get("userId") && body.role !== "admin") {
      return c.json({ error: "নিজের admin role নিজে সরানো যাবে না।" }, 400);
    }
    await c.env.DB.prepare("UPDATE users SET role = ? WHERE id = ?").bind(body.role, id).run();
  }
  if (body.password) {
    const password = String(body.password);
    if (password.length < 6) return c.json({ error: "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের দাও।" }, 400);
    const { hash, salt } = await hashPassword(password);
    await c.env.DB.prepare("UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?").bind(hash, salt, id).run();
    await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
  }
  return c.json({ ok: true });
});

app.get("/api/admin/signals", requireAdmin, async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT s.id, u.username, s.mode, s.market, s.pair, s.timeframe, s.direction,
            s.strength, s.score, s.rsi, s.reasons, s.entry_at, s.expiry_at, s.source, s.test_mode, s.outcome, s.created_at
     FROM signals s JOIN users u ON u.id = s.user_id ORDER BY s.id DESC LIMIT 100`,
  ).all();
  return c.json({ signals: rows.results });
});

// Everything else: static frontend assets. Map directory roots to their
// index.html explicitly so / and /admin/ never depend on html_handling.
app.all("*", (c) => {
  const url = new URL(c.req.url);
  if (url.pathname === "/") url.pathname = "/index.html";
  else if (url.pathname === "/admin" || url.pathname === "/admin/") url.pathname = "/admin/index.html";
  return c.env.ASSETS.fetch(new Request(url, c.req.raw));
});

export default app;
