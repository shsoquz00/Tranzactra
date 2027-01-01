# Railway deployment checklist

Three Railway services in one project (the free plan allows 3): **Postgres**, **predict-backend** (Predict.live) and **launchpad** (memecoin API and indexer). The frontend is a static site on another host (Arc Studio's Netlify, Vercel or Hugging Face deploy), built from this project.

Everything below is on your accounts. Arc Studio cannot create Railway services or set Railway variables for you. Never paste a secret into chat: type it into Railway or `.env` yourself.

## 0. Before you start

- [ ] All project files are committed and pushed to GitHub (Arc Studio: Integrations menu or the + menu, then the GitHub push option). New files Railway needs: `Dockerfile.launchpad`, `railway.launchpad.json`, `server/launchpad/`, plus `railway.json` and `Dockerfile.backend`. `.env` must not be in the repo.
- [ ] `PREDICT_OPERATOR_PRIVATE_KEY` in your sandbox `.env` is a full 66-character key (`0x` plus 64 hex) for the operator wallet. Back it up outside the sandbox.
- [ ] The operator wallet has testnet USDC for gas (Arc pays gas in USDC). Without it, rounds with stakes cannot lock or settle.
- [ ] You have a dedicated Arc Testnet RPC URL from a node provider (strongly recommended: the public one rate limits). It usually contains a key: set it only in Railway, never in a `NEXT_PUBLIC_` variable.
- [ ] Decide your frontend address (for example `https://your-site.netlify.app`). CORS needs its exact origin: no path, no trailing slash.

## 1. Project and database

- [ ] Railway, New Project, Empty Project.
- [ ] Add PostgreSQL (Create, Database, Add PostgreSQL). Keep its service name exactly `Postgres`, because the variables below reference it by that name.
- [ ] Both servers create their own tables on first start (`predict_*` and `lp_*`), so one database can serve both. Nothing to run by hand.

## 2. Predict.live backend service

- [ ] Create, GitHub Repo, pick this repository. Name the service `predict-backend`. Leave Root Directory empty.
- [ ] Settings: Config-as-code file path `railway.json` (the default). It sets the Dockerfile to `Dockerfile.backend`, health check `/api/predict/health`, one replica, restart on failure. If Railway picks another Dockerfile, add `RAILWAY_DOCKERFILE_PATH=Dockerfile.backend`.
- [ ] Variables tab, exact keys:

| Key | Value | Secret |
| --- | --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | yes (reference) |
| `PREDICT_OPERATOR_PRIVATE_KEY` | your operator key, 66 characters | yes |
| `PREDICT_ESCROW_ADDRESS` | `0xd0309483dec61cf54b6bb05d96625061fbe977e8` | no |
| `PREDICT_ESCROW_DEPLOY_BLOCK` | `79231729` | no |
| `PREDICT_ADMIN_ADDRESSES` | `0x1607aEcf882667AeF14204bd50C7815A3A8d4552` | no |
| `PREDICT_RPC_URL` | your dedicated Arc Testnet RPC URL (or `https://rpc.testnet.arc.io`) | treat as secret if it has a key |
| `PREDICT_CORS_ORIGINS` | your frontend origin (set in step 5) | no |

- [ ] Do not set `PORT`, `PREDICT_PORT` or `PREDICT_HOST`: Railway supplies the port and the image binds to all interfaces.
- [ ] Settings, Networking, Generate Domain. Note it (for example `https://predict-backend-production.up.railway.app`).
- [ ] After the deploy: open `https://PREDICT-DOMAIN/api/predict/health`. Expect `"ok":true` and `"feedHealthy":true`.
- [ ] Logs show `USDC mode on` with the escrow address. If you see `cannot read escrow rules`, the RPC is for the wrong network or the address is wrong (see Troubleshooting).

## 3. Launchpad service

- [ ] Create, GitHub Repo, same repository again. Name it `launchpad`. Leave Root Directory empty.
- [ ] Settings, Config-as-code, set the file path to `/railway.launchpad.json`. It sets `Dockerfile.launchpad`, health check `/api/launchpad/health`, one replica.
- [ ] Settings, Networking, Generate Domain first, so the public address exists before you set `LAUNCHPAD_PUBLIC_URL`.
- [ ] Variables tab, exact keys:

| Key | Value | Secret |
| --- | --- | --- |
| `LAUNCHPAD_ADDRESS` | `0xf022d4f4f4ab622403a1e8b034b27a988e8e1a2c` | no |
| `LAUNCHPAD_DEPLOY_BLOCK` | `80354968` | no |
| `LAUNCHPAD_DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | yes (reference) |
| `LAUNCHPAD_RPC_URL` | your dedicated Arc Testnet RPC URL | treat as secret if it has a key |
| `LAUNCHPAD_ADMIN_TOKEN` | a new long random value (for example 48 hex characters) | yes |
| `LAUNCHPAD_PUBLIC_URL` | `https://YOUR-LAUNCHPAD-DOMAIN` (no trailing slash), or `https://${{RAILWAY_PUBLIC_DOMAIN}}` if your dashboard offers that variable | no |
| `LAUNCHPAD_CORS_ORIGINS` | your frontend origin (set in step 5) | no |

- [ ] Do not set `PORT`, `LAUNCHPAD_PORT` or `LAUNCHPAD_HOST`.
- [ ] `LAUNCHPAD_PUBLIC_URL` must be right before the first public launch. Coins store their metadata link onchain forever, and a link built without it is a relative path that only works on the same origin.
- [ ] Do not reuse the local sandbox admin token.
- [ ] After the deploy: `https://LAUNCHPAD-DOMAIN/api/launchpad/health` should show `"ok":true` and `"blocksBehind":0` (it may take a minute to catch up from the deploy block). `https://LAUNCHPAD-DOMAIN/api/launchpad/config` should list your contract address.

## 4. Frontend (static site)

The Arc Studio deploy builds from the sandbox `.env`. Put these in `.env` (no quotes), restart the dev server, then deploy. Names only for the ones already set; values are in your `.env`.

- [ ] `NEXT_PUBLIC_PREDICT_API_URL=https://PREDICT-DOMAIN` (no trailing slash or path)
- [ ] `NEXT_PUBLIC_LAUNCHPAD_API_URL=https://LAUNCHPAD-DOMAIN`
- [ ] Already in `.env`: `NEXT_PUBLIC_LAUNCHPAD_ADDRESS`, `NEXT_PUBLIC_LAUNCHPAD_DEPLOY_BLOCK`, `NEXT_PUBLIC_PREDICT_ESCROW_ADDRESS`, `NEXT_PUBLIC_PREDICT_ESCROW_DEPLOY_BLOCK`, `NEXT_PUBLIC_ARC_VAULT_ADDRESS`, `NEXT_PUBLIC_BATCH_PAYMENT_ADDRESS`, `NEXT_PUBLIC_BATCH_PAYMENT_DEPLOY_BLOCK`, `NEXT_PUBLIC_TREASURY_FACTORY_ADDRESS`, `NEXT_PUBLIC_MILESTONE_ESCROW_ADDRESS`, `NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK`, `NEXT_PUBLIC_INHERITANCE_FACTORY_ADDRESS`, `NEXT_PUBLIC_INHERITANCE_DEPLOY_BLOCK`, `NEXT_PUBLIC_EURC_ARC_TESTNET`, `NEXT_PUBLIC_EURC_ETHEREUM_SEPOLIA`, `NEXT_PUBLIC_EURC_BASE_SEPOLIA`, `NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES`.
- [ ] Leave `NEXT_PUBLIC_GEMINI_API_KEY` empty for a public site (`bun run build:client` blanks it and fails if a server secret ends up in the bundle). Anything with a `NEXT_PUBLIC_` prefix is visible to every visitor.
- [ ] Build check: `bun run build:client` finishes with "Bundle check passed".
- [ ] Deploy (Integrations menu). Note the site address.

## 5. Connect the three

- [ ] predict-backend: set `PREDICT_CORS_ORIGINS` to the site origin. Railway redeploys.
- [ ] launchpad: set `LAUNCHPAD_CORS_ORIGINS` to the same origin. Railway redeploys.
- [ ] Several origins are comma separated, for example `https://a.example,https://b.example`. Each must match exactly, with `https://`.

## 6. Verify

- [ ] Predict.live page shows live BTC and ETH prices, not the "not available" card.
- [ ] Memecoins page loads Explore. Launch a coin with a small first buy (about 2 USDC or less), buy and sell, and watch it appear in the list and on the coin page.
- [ ] `curl https://LAUNCHPAD-DOMAIN/api/launchpad/tokens` returns your coin and its image loads.
- [ ] Hide test: `curl -X POST https://LAUNCHPAD-DOMAIN/api/launchpad/admin/hide -H "authorization: Bearer YOUR_TOKEN" -H "content-type: application/json" -d '{"token":"0xCOIN","hidden":true,"reason":"test"}'`, then repeat with `false`.
- [ ] Both services are healthy in Railway with one replica each.
- [ ] Stop the sandbox copies of the Predict and launchpad servers so the same operator key is not posting from two places.

## 7. Free plan limits

- The free plan gives $5 of usage a month and up to 3 services per project. This setup uses all 3 (Postgres plus two servers). The servers poll the chain and price feeds constantly, so they should stay awake, but two servers and a database are likely to use more than $5. Watch the Usage page daily at first, and move to Hobby ($5 a month plus usage) if it runs short.
- When the credit runs out, services stop until the next cycle.

## 8. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `cannot read escrow rules ... returned no data ("0x")` | RPC is for a different network, or wrong address | Set `PREDICT_RPC_URL` to an Arc Testnet RPC, remove `PREDICT_CHAIN_ID`, check the escrow address |
| `LAUNCHPAD_ADDRESS is not set` or `cannot read the launchpad contract` | Missing address, or RPC for the wrong network | Check both variables; the log names the chain it expects |
| `"blocksBehind"` keeps growing | Public RPC rate limit | Set `LAUNCHPAD_RPC_URL` to your own endpoint |
| Browser console shows a CORS error | Origin mismatch | Use the exact site origin in `PREDICT_CORS_ORIGINS` and `LAUNCHPAD_CORS_ORIGINS`, then redeploy |
| Page shows "server cannot be reached" | API URL missing or stale at build time | Set both `NEXT_PUBLIC_..._API_URL` values in `.env`, rebuild, redeploy |
| Coin images missing after a launch | `LAUNCHPAD_PUBLIC_URL` unset when the coin was created | Set it; the page still finds the image by hash, but new coins should not use relative links |
| Build runs out of memory | Railway build limits | Retry; tell me the error and I can slim the image |
| Round does not lock or settle | Operator wallet has no gas, or its key is invalid | Fund the operator; check the key is 66 characters |
