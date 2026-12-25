# Hosting Predict.live outside Arc Studio

Written from the code as it is today. Everything here is Arc Testnet USDC (testnet only).

## 0. Why it does not work on a static host today

Three facts in the current code, all fixable:

1. **The browser calls a relative path.** `src/predict/api.ts` sends every request to `/api/predict/...` on the same origin. In the Arc Studio preview, Next.js rewrites that path to `127.0.0.1:3001` in development (`next.config.mjs`). On a static host the site has no backend, so the path returns the app's `index.html`, which the client treats as "server not available". The whole Predict.live page then shows its unavailable card, including the chart.
2. **The server only listens on loopback.** `server/predict/index.ts` calls `Bun.serve({ hostname: '127.0.0.1' })`, so a host cannot reach it.
3. **The server sends no CORS headers and ignores `OPTIONS`.** A browser on your frontend origin calling another domain would be blocked (the app sends an `Authorization` header, which triggers a preflight).

A static or serverless host cannot run the server: it is a long-running process (price polling, round scheduler, operator transactions, event indexer), not a request/response function.

## 1. What runs (inventory)

One Bun process, `server/predict/index.ts`, plus a Postgres database. No separate worker, queue or WebSocket server.

| File | What it does |
|---|---|
| `index.ts` | Startup: runs migrations, starts the price feed, the round scheduler, the USDC indexer and settler, then the HTTP server. Stops cleanly on SIGINT/SIGTERM. |
| `config.ts` | Port, database URL, admin wallet list, timing and feed-health limits. |
| `db.ts` | `Bun.sql` connection and migrations (all `create ... if not exists`, run on every boot). |
| `feed.ts` | Polls Coinbase every 1 s (primary) and Kraken every 5 s (cross-check), stores ticks, decides if prices are healthy. |
| `scheduler.ts`, `settlement.ts`, `ledger.ts`, `interfaces.ts` | Round creation, locking and settlement for the old virtual-points tables (kept in the database, no longer used by the UI), and the interfaces for later versions. |
| `chain.ts` | Reads the chain settings and builds the viem clients and the operator signer. |
| `usdcSync.ts` | The settler: every 2 s posts `lockRound` (entry price) and `settleRound` (exit price) to the escrow, only for rounds that have stakes. Needs the operator key and gas. |
| `usdcIndexer.ts` | Every 2 s reads escrow events in 2,000-block chunks and mirrors them into `predict_usdc_*` tables. |
| `usdc.ts` | Queries behind the USDC routes. |
| `auth.ts` | Wallet sign-in (nonce, signature check, sessions) and admin check. |
| `marketinfo.ts` | Token info (CoinGecko) and network status (Coinbase) with caching. |
| `service.ts`, `http.ts` | Public state, admin overview, and the HTTP routes. |
| `selftest.ts`, `usdc-e2e.ts`, `usdc-live.ts` | Test scripts. Not needed in production. |

### API routes (all under `/api/predict`)

| Route | Auth | Purpose |
|---|---|---|
| `GET /health` | none | Liveness and feed health. |
| `GET /state` | none | Prices, rules, USDC settings and recent USDC rounds. The page polls it every 1 s. |
| `GET /usdc/predictions?address=` | none (public chain data) | A wallet's USDC predictions. Polled every 4 s. |
| `GET /ticks?asset=&seconds=` | none | Stored price ticks. |
| `GET /rules` | none | Public rules. |
| `GET /market/info?asset=`, `GET /market/network?asset=` | none | Info and Network tabs. |
| `POST /auth/nonce`, `POST /auth/verify` | none | Wallet sign-in. Only used for the Admin tab now. |
| `GET /me` | bearer | Shows whether the wallet is an admin. |
| `GET /admin/overview`, `POST /admin/pause`, `POST /admin/resume` | bearer + admin | Admin tab. Pause also pauses the escrow on chain. |
| `/bet`, `/refill`, `/predictions` | bearer | Return 410. Virtual points were removed. |

### Live updates: what streams and what polls

- **The server has no WebSocket or SSE.** The page polls `/state` every second and `/usdc/predictions` every 4 seconds.
- **The candlestick chart, order book, depth and trades come straight from Coinbase in the browser**: REST for candles and trades history, and the Coinbase WebSocket (`wss://ws-feed.exchange.coinbase.com`) for live data. They do not touch your server, so they work from any origin as long as the visitor's browser can reach Coinbase.
- **Wallet balance, allowance and staking** use the browser's own RPC connection (`NEXT_PUBLIC_PREDICT_RPC_URL`, default the public Arc Testnet RPC) and the wallet.
- **The Info and Network tabs** go through your server (`/market/info`, `/market/network`).

### Database schema

Created automatically by `migrate()` in `db.ts`. Tables:

- Used now (USDC mode): `predict_usdc_rounds`, `predict_usdc_predictions`, `predict_chain_cursor`, `predict_ticks` (price history; also used to find entry and exit prices), `predict_feed_status`, `predict_settings` (the pause flag), `predict_nonces`, `predict_sessions` (admin sign-in).
- Kept from virtual points, not used by the UI: `predict_users`, `predict_rounds`, `predict_predictions`, `predict_ledger`. The scheduler still creates and closes empty virtual rounds every second, which costs some database writes. Ask for it to be switched off if you want a leaner host.

There is no migration tool: the SQL is idempotent. If you start with an empty database, the indexer rebuilds the USDC history from the chain, starting at `PREDICT_ESCROW_DEPLOY_BLOCK` (<ESCROW_DEPLOY_BLOCK> for the current escrow). Round and prediction history is therefore not lost by starting fresh.

## 2. Environment variables

### Server (backend host only, never `NEXT_PUBLIC_`)

| Variable | Required | Secret | What it does |
|---|---|---|---|
| `DATABASE_URL` | yes | **yes** | Postgres connection string. Use a managed database with `?sslmode=require`. |
| `PREDICT_OPERATOR_PRIVATE_KEY` | yes, to post prices | **yes** | Key of the operator wallet that posts entry and exit prices to the escrow. It also needs a little USDC for gas. Without it, rounds cannot lock or settle and become refundable after one hour. |
| `PREDICT_ADMIN_ADDRESSES` | for Admin | no | Comma-separated wallet addresses that may open the Admin tab. Empty means nobody can. |
| `PREDICT_ESCROW_ADDRESS` | yes | no | The deployed PredictEscrow. USDC mode stays off without it. Current: `<ESCROW_ADDRESS>`. |
| `PREDICT_ESCROW_DEPLOY_BLOCK` | yes | no | Where the indexer starts. Current: `<ESCROW_DEPLOY_BLOCK>`. |
| `PREDICT_CHAIN_ID`, `PREDICT_RPC_URL`, `PREDICT_USDC_ADDRESS`, `PREDICT_USDC_DECIMALS`, `PREDICT_EXPLORER_URL`, `PREDICT_NETWORK_NAME` | no | no | Default to Arc Testnet from the chain registry. Set them only to point at another network. A private RPC URL with an API key is fine here because it stays on the server. |
| `PREDICT_PORT` | no | no | Default `3001`. If unset, the standard `PORT` variable that most container hosts provide is used. |
| `PREDICT_HOST` | **yes on a host** | no | The interface to bind. Default `127.0.0.1` (private, what the preview uses). Set `0.0.0.0` on a hosted server. |
| `PREDICT_CORS_ORIGINS` | no | no | Extra browser origins allowed to call the API, comma separated, exact `https://host` (no path). Set it to your frontend origin; add preview URLs, a custom domain, or `http://localhost:5173` as needed. |

### Browser (baked into the bundle at build time, so assume public)

| Variable | What it does |
|---|---|
| `NEXT_PUBLIC_PREDICT_API_URL` | The backend's public base URL, for example `https://predict-api.example.com`. A trailing slash or a pasted `/api/predict` is handled. Empty keeps the relative `/api/predict` path the preview proxy serves. |
| `NEXT_PUBLIC_PREDICT_ESCROW_ADDRESS`, `NEXT_PUBLIC_PREDICT_ESCROW_DEPLOY_BLOCK` | Same values as the server. The app compares them with what the server reports and turns USDC predictions off on a mismatch. |
| `NEXT_PUBLIC_PREDICT_CHAIN_ID`, `NEXT_PUBLIC_PREDICT_RPC_URL`, `NEXT_PUBLIC_PREDICT_USDC_ADDRESS`, `NEXT_PUBLIC_PREDICT_USDC_DECIMALS`, `NEXT_PUBLIC_PREDICT_EXPLORER_URL`, `NEXT_PUBLIC_PREDICT_NETWORK_NAME` | Optional overrides, same names as the server without `NEXT_PUBLIC_`. Do not put RPC keys in `NEXT_PUBLIC_PREDICT_RPC_URL`: anyone can read it. |
| The other `NEXT_PUBLIC_*` values in `.env` (vault, batch payment, EURC, treasury, inheritance, escrow, Uniswap, paymaster, bundler) | Public contract addresses for the rest of the app. They must be present when you build, or those pages lose their settings. |
| `NEXT_PUBLIC_GEMINI_API_KEY` | **Leave empty on a public static host.** It is a browser variable: if set, anyone can read it from the JavaScript. The first-page AI Agent then uses its built-in parser. If you want Gemini online, either restrict the key to your site in Google AI Studio and set a low quota, or ask for a small server route that holds the key (not built yet). |

### Where each one goes

- **Backend host:** everything in the server table, set as the host's secrets or environment settings, never in a file in the image.
- **Frontend build:** every `NEXT_PUBLIC_*` value is read by `next build`, not at runtime. A static export (`out`) bakes in whatever is in `.env` at build time, so set them in your host's build environment.
- **Never in the frontend:** `DATABASE_URL`, `PREDICT_OPERATOR_PRIVATE_KEY`, `PREDICT_ADMIN_ADDRESSES`, any RPC URL that contains a key.

## 3. Code changes (done)

These were applied, and the defaults keep the preview working unchanged.

1. **`src/predict/api.ts`:** `resolveApiBase()` builds the base from `NEXT_PUBLIC_PREDICT_API_URL`, strips trailing slashes and a pasted `/api/predict`, and falls back to `/api/predict` when it is unset or not an http(s) URL.
2. **`server/predict/config.ts` and `index.ts`:** the server binds `PREDICT_HOST` (default `127.0.0.1`) and reads the port from `PREDICT_PORT`, then `PORT`, then `3001`.
3. **`server/predict/http.ts` and `config.ts`:** `OPTIONS` preflights get `204` for an allowed origin and `403` for any other. Every response, errors included, carries `Access-Control-Allow-Origin` (the matching origin, never `*`), `Vary: Origin`, and for preflights `Allow-Methods: GET, POST, OPTIONS`, `Allow-Headers: authorization, content-type` and `Max-Age: 600`. Allowed origins are the ones listed in `PREDICT_CORS_ORIGINS`.
4. **`scripts/check-bundle-secrets.ts` and `bun run build:client`:** builds with `NEXT_PUBLIC_GEMINI_API_KEY` empty and then fails if `DATABASE_URL`, `PREDICT_OPERATOR_PRIVATE_KEY` or the Gemini key appear anywhere in `dist`.

Auth uses a bearer token in a header, not cookies, so no `credentials` setting is needed and there is no CSRF cookie risk.


> **Preview behaviour:** with `NEXT_PUBLIC_PREDICT_API_URL` set, the Arc Studio preview tries your server first and, if it does not answer or blocks the preview's origin (add the preview address to `PREDICT_CORS_ORIGINS`), uses the local Predict.live server and shows a notice. A deployed site never falls back: it shows what it tried.

## 4. Step by step

Files in the repository for this: `Dockerfile` (the server image, about 340 MB, tested: it boots, reports healthy and answers CORS preflights), `.dockerignore`, `deploy/predict/package.json` (the server's only dependency, viem), `deploy/predict/docker-compose.yml` (server plus Postgres on one machine) and `deploy/predict/.env.example` (variable names, no secrets).

1. **Pick where it runs.** It must be a host that keeps one process running all the time (no serverless, no "sleep when idle"), and it must be able to reach Coinbase, Kraken and the Arc RPC. Easiest paths: **A. a small VPS with Docker** (compose file included), or **B. a container platform** with a managed Postgres. Any host that runs a Docker image and gives you an HTTPS URL works; nothing here is specific to one provider.
2. **Make an operator wallet for the host.** On your machine run `bun run scripts/predict-operator.ts`. It writes a key to your local `.env` and prints only the address. Send that address a little Arc Testnet USDC (it pays gas in USDC). Because the current key has lived in the Arc Studio sandbox, rotate it: then use the new key on the host (the current escrow was deployed with the operator `<OPERATOR_ADDRESS>`; for any other operator, the owner calls `setOperator(newAddress)` on the escrow). Copy the key value out of that `.env` into the host's secret store, and keep it out of Git and chat.

### A. VPS with Docker Compose (database included)

3. On a machine with Docker, get the repository onto it (clone or copy the folder).
4. `cp deploy/predict/.env.example deploy/predict/.env`, then fill it in: `POSTGRES_PASSWORD` (any long random string), `PREDICT_OPERATOR_PRIVATE_KEY`, and check `PREDICT_ADMIN_ADDRESSES`, `PREDICT_ESCROW_ADDRESS` and `PREDICT_ESCROW_DEPLOY_BLOCK`. Add `https://your-frontend-origin` to `PREDICT_CORS_ORIGINS`.
5. `docker compose -f deploy/predict/docker-compose.yml --env-file deploy/predict/.env up -d --build`. The database is not published to the internet; the server listens on `127.0.0.1:3001` of the machine.
6. Put HTTPS in front. Caddy is the shortest: a `Caddyfile` with `predict-api.yourdomain.com { reverse_proxy 127.0.0.1:3001 }`, and a DNS A record for that name. A Cloudflare Tunnel also works. Do not expose port 3001 directly.
7. Logs: `docker compose -f deploy/predict/docker-compose.yml logs -f server`. You want `USDC mode on: Arc Testnet USDC` and `listening on http://0.0.0.0:3001`.

### B. Container platform

3. Create a managed Postgres and copy its connection string, with `sslmode=require` if the provider needs it.
4. Create a service from this repository using the root `Dockerfile` (or `docker build -t predict-live-server .` and push the image). Choose an always-on plan, **one instance**, port 3001.
5. Set these as the service's secrets or variables: `DATABASE_URL`, `PREDICT_OPERATOR_PRIVATE_KEY`, `PREDICT_ADMIN_ADDRESSES`, `PREDICT_ESCROW_ADDRESS`, `PREDICT_ESCROW_DEPLOY_BLOCK`, and `PREDICT_CORS_ORIGINS` if needed. The image already sets `PREDICT_HOST=0.0.0.0`; if the platform gives you a `PORT`, it is used automatically.
6. Use the platform's HTTPS URL or attach your own domain. That URL, with no path, is what you put in `NEXT_PUBLIC_PREDICT_API_URL` later.


### Both options, then

8. **Nothing to migrate by hand.** The server creates its tables on first start, and rebuilds USDC history from the chain starting at `PREDICT_ESCROW_DEPLOY_BLOCK`. (To keep the sandbox's rows, `pg_dump` and restore; it is not needed for USDC history.)
9. **Check the backend from your own machine** before touching the frontend:

   ```bash
   curl https://YOUR-API/api/predict/health
   curl -s https://YOUR-API/api/predict/state | head -c 300
   curl -i -X OPTIONS https://YOUR-API/api/predict/state \
     -H 'Origin: https://YOUR-FRONTEND' \
     -H 'Access-Control-Request-Method: GET' \
     -H 'Access-Control-Request-Headers: authorization'
   ```

   `health` should show `"feedHealthy":true`, and the preflight must return `204` with `Access-Control-Allow-Origin: https://YOUR-FRONTEND`. If prices stay unhealthy, check the host's region and outbound access to Coinbase and Kraken.
10. **Point the frontend at it.** In Arc Studio, add `NEXT_PUBLIC_PREDICT_API_URL=https://YOUR-API` to the sandbox `.env` (no trailing path needed), keep `NEXT_PUBLIC_GEMINI_API_KEY` empty, and ask me to redeploy; I build with `bun run build:client` (a static export into `out`), which fails if a server secret or the Gemini key is in the bundle. On your own host, set the same `NEXT_PUBLIC_*` values in its build environment and use `bun run build:client` as the build command.
11. **Verify on the live site:** open Predict.live; the chart, price and Order Book load; Info and Network load; connect a wallet with testnet USDC, stake a small amount and watch it appear under My predictions within a few seconds. For Admin, open the Admin tab with the wallet listed in `PREDICT_ADMIN_ADDRESSES` and sign in.

## 5. Network, auth and operations notes

- **Auth:** public routes need no login. Only the Admin tab signs in: the server issues a nonce, the wallet signs a message, the server returns a bearer token that the browser keeps in `localStorage` for 24 hours. Staking and claiming are wallet transactions and never go through the server.
- **Rate limits** are per client IP from `x-forwarded-for`. That header can be forged unless your platform strips it and sets its own; read the host's docs and, if needed, switch the key to the platform's trusted header.
- **Caching:** every response is `no-store`. A CDN in front must not cache `/api/predict/*`.
- **Load:** each open page polls `/state` every second and that query reads the database each time. A few hundred concurrent viewers is the practical limit before a short in-memory cache on `/state` is worth adding. I can add it.
- **Behaviour when the backend is down:** the whole Predict.live page shows the unavailable card, including the chart, even though the chart only needs Coinbase. Showing the chart and market data with staking disabled would be a small change.
- **Costs and funds:** the operator wallet pays gas for two transactions per round that has stakes; keep it funded. Rounds with no stakes cost nothing.
- **Do not scale to zero:** hosts that sleep an idle service would stop price polling and the indexer; rounds would miss their lock and become refundable after an hour. Use an always-on plan.
- **Backups:** the USDC history is rebuilt from the chain, but sessions and the pause flag live in the database.

