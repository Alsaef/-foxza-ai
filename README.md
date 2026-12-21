# Foxza AI — Dynamic (Phase 1)

Bengali Pocket Option signal bot, dynamic version. Same design as the original
static `Foxza_AI_Bot.html`; password check and signal logic now run on the server.

**Stack:** Cloudflare Workers + Hono (backend) · Cloudflare D1 (database) ·
static frontend in `public/` · OTCharts read-only feed for live candles.

Pocket Option has no official API, so live data comes from the third-party
OTCharts API (read-only; it cannot place trades and needs no broker login).
Unofficial session-token (SSID) libraries are intentionally not used.

## Project structure

```
public/index.html      Frontend (original design, calls /api/*)
public/setup.html      First-admin browser setup (no terminal; auto-disabled after first user)
src/index.ts           Hono Worker: login/logout/me/pairs/signal/history/health
src/signal.ts          EMA+RSI engine, NO TRADE on weak/conflicting, candle-boundary timing
src/otcharts.ts        OTCharts adapter (/v1/candles, Bearer key from secret)
src/pairs.ts           Pair catalogue + OTCharts symbol mapping
src/auth.ts            Salted PBKDF2 password hash + session tokens
migrations/0001_init.sql  D1 schema: users, sessions, signals
scripts/create-user.mjs   Create first admin user (prints INSERT SQL)
test/signal.test.mjs      Signal engine unit tests (node --test)
```

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars   # fill OTCHARTS_API_KEY, or MOCK_DATA=1 for internal test only
npx wrangler d1 create foxza-db  # put the printed database_id into wrangler.toml
npx wrangler d1 migrations apply foxza-db --local
npm run dev
# then open http://localhost:8787/ — with an empty users table it redirects
# to /setup.html, where you create the first admin in the browser.
# (Terminal alternative: node scripts/create-user.mjs admin <password> admin,
#  then run the printed INSERT via wrangler d1 execute --local.)
npm test
npm run typecheck
```

`MOCK_DATA=1` is **only for your own internal testing**. Responses are clearly
labelled `TEST MODE`. Never enable it in production — users must never receive
mock/simulated signals. Without an API key and without mock mode, the signal
API returns a clear Bengali error instead of a simulated signal.

## OTCharts free key (Phase 2 live test)

1. Create a free account at https://otcharts.com with your own email and confirm it.
2. Account page → API keys → create a key (shown once, starts with `otc_live_`).
3. Choose the **Pocket Option OTC** book for the free tier
   (free = 1 book, 5 instruments, 200 requests in the first month, no live stream).
4. Save the key — **never send it in chat, never commit it**. Easiest way:
   log in to the admin dashboard (`/admin/`) and paste the key into the
   **OTCharts API Key** card, then press save. It is stored server-side in D1
   (`settings` table), only ever used by the backend, and never shown again
   (the dashboard only displays the last 4 characters). Terminal alternative:

```bash
npx wrangler secret put OTCHARTS_API_KEY
```

The dashboard-saved key takes priority; the env secret is the fallback.

Free tier is for integration testing only. Production needs a paid plan
(Lite $15/month at time of writing; payment is crypto, no refunds — test free first).
Docs: https://otcharts.com/api · Pricing: https://otcharts.com/pricing

> **Status checked 2026-12-21 (live test): the OTCharts free API tier is
> paused.** A free key returns HTTP 402 — "due to high traffic, the free API
> tier is paused until further notice — API Lite ($15 a month) and up keep
> working". So a free key currently cannot fetch live candles; the app shows
> a clear Bengali message for this instead of a simulated signal. Options:
> wait for the free tier to resume, or buy Lite ($15/month, crypto payment,
> no refunds) once you decide the live test is worth it. Re-check the pricing
> page before paying — this status may change.

## Twelve Data key (Forex / Real Market, personal testing)

Real-market (Forex) signals use Twelve Data when a key is set, otherwise they
fall back to the OTCharts forex venue. OTC signals always use OTCharts.

1. Create a free account at https://twelvedata.com with your own email.
2. Copy your API key from the dashboard — **never send it in chat, never commit it**.
3. Log in to the admin dashboard (`/admin/`) and paste the key into the
   **Twelve Data API Key (Forex / Real Market)** card, then press save.
   It is stored server-side in D1 (`settings` table), only used by the
   backend, and never shown again (last 4 characters only). Terminal
   alternative: `npx wrangler secret put TWELVEDATA_API_KEY` (dashboard key wins).

> **Free plan = personal/internal testing only.** Twelve Data's free tier
> (~8 requests/minute, 800/day) must not be shown to other users or used
> commercially. Use it only on your own testing account; for real users,
> buy a paid Twelve Data plan or the OTCharts forex book. Supported
> timeframes: 1m, 5m, 15m, 30m, 1h, 4h, 1d. Real market is closed Sat/Sun
> (Bangladesh time) as before.

## Human check — Cloudflare Turnstile (free)

Login (user + admin) and the first-admin setup page can show a Cloudflare
Turnstile "human check" widget so bots cannot hammer the password form.
Turnstile is **free** — no paid Cloudflare plan needed.

**Graceful by design:** the check is enabled only when **both** keys are
configured. If either key is missing/empty, no widget is shown and login/setup
work exactly as before, so local development never breaks.

Create the widget (one time):

1. Cloudflare dashboard → **Turnstile** → **Add widget**.
2. Name it e.g. `foxza`, widget mode **Managed**.
3. Add every hostname the site runs on: `localhost` (local dev),
   your `*.workers.dev` hostname, and your custom domain if you use one.
4. Create it — Cloudflare shows a **site key** (public) and a **secret key**.

Configure:

```toml
# wrangler.toml — site key is public, safe to commit
[vars]
TURNSTILE_SITE_KEY = "0x4AAAAAAA..."   # your site key
```

```bash
# secret key — never commit it, never send it in chat
npx wrangler secret put TURNSTILE_SECRET_KEY
```

For local testing, put both keys in `.dev.vars` instead (see
`.dev.vars.example`). The frontend fetches the site key from
`GET /api/config`; the Worker verifies every login/setup token server-side
via Cloudflare `siteverify` and returns a Bengali error when verification
fails. `GET /api/health` reports `turnstileEnabled: true/false`.

## Deploy (only when you decide)

```bash
npx wrangler login
npx wrangler d1 create foxza-db            # if not created yet; update wrangler.toml
npx wrangler d1 migrations apply foxza-db --remote
npx wrangler secret put OTCHARTS_API_KEY
npx wrangler secret put TURNSTILE_SECRET_KEY   # if human check is enabled (site key in wrangler.toml)
npm run deploy
# then open the Worker URL — first visit redirects to /setup.html to create
# the first admin in the browser (no terminal needed). Do this immediately
# after deploy: setup stays open until the first user exists.
```

Then open the Worker URL, log in, and verify `/api/health` shows
`liveDataConfigured: true` and `mockMode: false`.

## Notes / honest limits

- Signal ≠ profit guarantee. Weak/conflicting setups return **NO TRADE**.
- Entry time = next candle boundary (server time); expiry = entry + timeframe.
- Screenshot/paste features extract closes in the browser and send them to
  `POST /api/signal`; the analysis itself runs on the server.
- Forex SL/TP pips are estimated from recent volatility and per-pair pip size.
- Signal history is saved in D1 (`outcome` starts as `pending`; win/loss
  outcome checking is a Phase 2/3 item).
- Real market is blocked Sat/Sun (Bangladesh time); OTC runs 24/7.

## Admin dashboard (React + Vite + Tailwind)

Separate admin app in `admin/` (React + Vite + Tailwind CSS, same Foxza
dark-green theme, Bengali UI). The user dashboard (`public/index.html`) is
unchanged. Built output is committed in `public/admin/`, so deploy works
without an extra build; rebuild after admin changes with:

```bash
npm run build:admin   # installs admin deps + vite build -> public/admin/
```

Open `/admin/` on the Worker URL. It reuses the same login session;
non-admin users get a clear Bengali access-denied page. The dashboard shows
stats cards (total users, signals today/total, win/loss/pending, NO TRADE,
win rate), pair/timeframe/direction breakdowns, all users with per-user
signal + win/loss counts, create user, enable/disable, reset password, and
recent signals across all users.

Admin API (admin role only, 403 otherwise):
`GET /api/admin/stats`, `GET /api/admin/users`, `POST /api/admin/users`,
`PATCH /api/admin/users/:id` (enabled / role / password reset),
`GET /api/admin/signals`. Disabled users cannot log in and their sessions
are revoked.

### First admin setup (browser — no terminal)

After migrations are applied and the Worker is running, just open the site.
While the users table is empty, `/` redirects to `/setup.html`
(`GET /api/setup/status` → `{needsSetup:true}`), where you pick the admin
username/password and submit (`POST /api/setup`). The endpoint only works
while zero users exist — the insert is guarded atomically, so once the first
admin is created setup is permanently disabled (further attempts get 409
`SETUP_DONE`). Create the admin immediately after deploy, before sharing the
URL. Then log in at `/admin/` and create normal users from the dashboard.
Never send the admin password or API keys in chat.

Terminal alternative (optional):

```bash
npx wrangler d1 migrations apply foxza-db --remote   # applies 0001 + 0002 (role/enabled)
node scripts/create-user.mjs admin <choose-a-strong-password> admin
npx wrangler d1 execute foxza-db --remote --command "<printed SQL>"
```

## Docs

`docs/` contains the Bangla review report PDF and the dynamic build start
pack, so everything is reviewable in one place.
