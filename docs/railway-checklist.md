# Railway deployment checklist

Two Railway services in one project: **Postgres** and **predict-backend** (Predict.live). The frontend is a static site on another host (Arc Studio's Netlify, Vercel or Hugging Face deploy), built from this project.

Everything below is on your accounts. Arc Studio cannot create Railway services or set Railway variables for you. Never paste a secret into chat: type it into Railway or `.env` yourself.

## 0. Before you start

- [ ] All project files are committed and pushed to GitHub (Arc Studio: Integrations menu or the + menu, then the GitHub push option). Railway needs `railway.json` and `Dockerfile`. `.env` must not be in the repo.
- [ ] `PREDICT_OPERATOR_PRIVATE_KEY` in your sandbox `.env` is a full 66-character key (`0x` plus 64 hex) for the operator wallet. Back it up outside the sandbox.
- [ ] The operator wallet has testnet USDC for gas (Arc pays gas in USDC). Without it, rounds with stakes cannot lock or settle.
- [ ] You have a dedicated Arc Testnet RPC URL from a node provider (strongly recommended: the public one rate limits). It usually contains a key: set it only in Railway, never in a `NEXT_PUBLIC_` variable.
- [ ] Decide your frontend address (for example `https://your-site.netlify.app`). CORS needs its exact origin: no path, no trailing slash.

## 1. Project and database

- [ ] Railway, New Project, Empty Project.
- [ ] Add PostgreSQL (Create, Database, Add PostgreSQL). Keep its service name exactly `Postgres`, because the variables below reference it by that name.
- [ ] The backend creates its own tables (`predict_*`) on first start. Nothing to run by hand.

## 2. Predict.live backend service

- [ ] Create, GitHub Repo, pick this repository. Name the service `predict-backend`. Leave Root Directory empty.
- [ ] Settings: Config-as-code file path `railway.json` (the default). It sets the Dockerfile to `Dockerfile` (builds the frontend and the server into one image), health check `/api/predict/health`, one replica, restart on failure. If Railway picks another Dockerfile, add `RAILWAY_DOCKERFILE_PATH=Dockerfile.backend`.
- [ ] Variables tab, exact keys:

| Key | Value | Secret |
| --- | --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | yes (reference) |
| `PREDICT_OPERATOR_PRIVATE_KEY` | your operator key, 66 characters | yes |
| `PREDICT_ESCROW_ADDRESS` | `0xd0309483dec61cf54b6bb05d96625061fbe977e8` | no |
| `PREDICT_ESCROW_DEPLOY_BLOCK` | `79231729` | no |
| `PREDICT_ADMIN_ADDRESSES` | `0x1607aEcf882667AeF14204bd50C7815A3A8d4552` | no |
| `PREDICT_RPC_URL` | your dedicated Arc Testnet RPC URL (or `https://rpc.testnet.arc.io`) | treat as secret if it has a key |

- [ ] Do not set `PORT`, `PREDICT_PORT` or `PREDICT_HOST`: Railway supplies the port and the image binds to all interfaces.
- [ ] Settings, Networking, Generate Domain. Note it (for example `https://predict-backend-production.up.railway.app`).
- [ ] After the deploy: open `https://PREDICT-DOMAIN/api/predict/health`. Expect `"ok":true` and `"feedHealthy":true`.
- [ ] Logs show `USDC mode on` with the escrow address. If you see `cannot read escrow rules`, the RPC is for the wrong network or the address is wrong (see Troubleshooting).

## 3. The app is served by the same service

The root `Dockerfile` builds the frontend into the image and the Predict.live server serves it, so the site and the API share one address. Nothing else to host.

- [ ] Do not set `PREDICT_CORS_ORIGINS`, `NEXT_PUBLIC_PREDICT_API_URL`, `PREDICT_PORT` or `PORT`. Railway supplies `PORT`.
- [ ] The contract addresses the browser needs are baked into the image from defaults in the `Dockerfile` (`ARG NEXT_PUBLIC_*`). To change one, add a variable with the same name on the service and redeploy. `NEXT_PUBLIC_GEMINI_API_KEY` is not passed, so the AI agent uses its built-in parser.
- [ ] The build compiles Next.js, which needed roughly 2 GB of memory in the sandbox. If the Railway build stops with exit code 137 or "out of memory", the build ran out of memory: switch `dockerfilePath` back to `Dockerfile.backend` and host the frontend separately.

## 4. Verify

- [ ] `https://YOUR-RAILWAY-DOMAIN/` opens the app (not a JSON error), and the Predict.live page shows live BTC and ETH prices.
- [ ] `https://YOUR-RAILWAY-DOMAIN/api/predict/health` returns `"ok":true`.
- [ ] Both services are healthy in Railway with one replica each.
- [ ] Stop the sandbox copy of the Predict server so the same operator key is not posting from two places.

## 5. Free plan limits

- The free plan gives $5 of usage a month. The Predict server polls the chain and price feeds constantly, so it should stay awake, and Postgres stays awake with it. Watch the Usage page daily at first, and move to Hobby ($5 a month plus usage) if it runs short.
- When the credit runs out, services stop until the next cycle.

## 6. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `cannot read escrow rules ... returned no data ("0x")` | RPC is for a different network, or wrong address | Set `PREDICT_RPC_URL` to an Arc Testnet RPC, remove `PREDICT_CHAIN_ID`, check the escrow address |
| `/` shows `{"error":{"code":"not_found"...}}` | The service is built from `Dockerfile.backend` (API only) | Set `dockerfilePath` to `Dockerfile` in `railway.json`, push, redeploy |
| Build runs out of memory | Railway build limits | Retry; tell me the error and I can slim the image |
| Round does not lock or settle | Operator wallet has no gas, or its key is invalid | Fund the operator; check the key is 66 characters |
