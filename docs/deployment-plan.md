# Deployment plan: backend and database on Railway, frontend as a static site

For the full step-by-step checklist with every variable, including the launchpad service, use `docs/railway-checklist.md`.

Arc Testnet only. The steps below happen on your accounts. The repo already has the configs: `railway.json`, `Dockerfile.backend` and the variable templates in `deploy/`.

## Current state

- Contracts are deployed on Arc Testnet. Their addresses are listed in `AGENTS.md` and are the defaults inside the root `Dockerfile`. They are public values, not secrets.
- Predict escrow: `0xd0309483dec61cf54b6bb05d96625061fbe977e8`, deploy block `79231729`. Owner and Predict.live admin wallet: `0x1607aEcf882667AeF14204bd50C7815A3A8d4552`. Operator wallet: `0xcc12f71b73AF602a5783AA9CD272e9B4163Fed8a`; its key is `PREDICT_OPERATOR_PRIVATE_KEY` in the sandbox `.env`.
- In the sandbox, a local Postgres container and the backend run for the preview, and `DATABASE_URL` in `.env` points at that container. Railway does not read `.env`: you enter its variables in Railway.

## Will the Railway free plan work?

For testing and light use, very likely. For permanent use, it is tight. These are the figures behind that:

- Free plan limits (Railway docs, checked 28 Dec 2026): $5 of usage each month, no card, 1 project with up to 3 services of up to 0.5 GB RAM, a one-click Postgres with a 0.5 GB volume, and a free `*.up.railway.app` address. Free services sleep after 5 to 10 minutes without outbound traffic, but the backend sends outbound traffic every second (price polling) and keeps a database connection open, so it should stay awake. That is Railway's documented behaviour, and I have not run it on Railway. When the $5 is used up, services stop until the next month.
- Measured here in the sandbox (idle, no visitors): the backend uses about 88 MB of memory and about 3% of one CPU on average; Postgres uses about 68 MB. At Railway's rates ($10 per GB-month of memory, $20 per vCPU-month) that is roughly $2.4 a month for both services plus the volume.
- Not measured, and the real risk: network egress ($0.05 per GB). The backend's own requests to the price feeds and the Arc RPC add up, and every open Predict.live tab polls the backend every second. A few visitors should fit; many will not.
- Check the Usage page in Railway daily at first. If the credit runs short, the Hobby plan is $5 a month with $5 of usage included.

## 1. Before you start

1. Send a little Arc Testnet USDC to the operator wallet (Arc pays gas in USDC): the "Get test USDC" button in the sidebar, or Circle's faucet. Without gas, rounds with stakes cannot lock or settle.
2. Back up the operator key outside this sandbox (a password manager). Copy it from `.env` yourself; never paste it in chat.
3. Push the project to GitHub (`.env` is gitignored): Integrations menu in the workbench header (or the + menu in the chat toolbar), then the GitHub push option. Railway deploys from the repository, so every file in this plan must be committed.
4. Create a Railway account at railway.com. No card is needed for the Free plan.

## 2. Railway: database and backend

1. Create a project (New Project, then Empty Project).
2. Add the database: Create, Database, PostgreSQL. It is private to the project by default.
3. Add the backend: Create, GitHub Repo, and pick your repository. Railway reads `railway.json`, which sets the builder to `Dockerfile.backend`, the health check path to `/api/predict/health`, one replica and restart on failure. If Railway uses a different Dockerfile, add the variable `RAILWAY_DOCKERFILE_PATH=Dockerfile.backend`.
4. In the backend service, open Variables and add:

| Variable | Value |
|---|---|
| `DATABASE_URL` | the reference `${{Postgres.DATABASE_URL}}` (pick the Postgres service in the variable picker) |
| `PREDICT_OPERATOR_PRIVATE_KEY` | the operator key, as a secret |
| `PREDICT_ESCROW_ADDRESS` | `0xd0309483dec61cf54b6bb05d96625061fbe977e8` |
| `PREDICT_ESCROW_DEPLOY_BLOCK` | `79231729` |
| `PREDICT_ADMIN_ADDRESSES` | `0x1607aEcf882667AeF14204bd50C7815A3A8d4552` |
| `PREDICT_RPC_URL` | your own Arc Testnet RPC URL (recommended; the public one rate-limits the indexer) |
| `PREDICT_CORS_ORIGINS` | added in step 3 below, once the site exists |

   Do not set `PORT` or `PREDICT_PORT`: Railway provides `PORT` and the backend follows it.
5. Open Settings, Networking, and choose Generate Domain. Note the `https://...up.railway.app` address.
6. Deploy and watch the logs for `USDC mode on` and `listening on http://0.0.0.0:`. The backend creates its own tables on first start; there is nothing to migrate and no row-level-security step.
7. Check `https://YOUR-RAILWAY-ADDRESS/api/predict/health`. It should return `"ok":true` and `"feedHealthy":true`.

If the private database address does not connect, open the Postgres service, enable public access under Networking, and use `${{Postgres.DATABASE_PUBLIC_URL}}` instead. Public traffic counts toward egress.

## 3. Frontend (free static host)

1. In the sandbox `.env`, add `NEXT_PUBLIC_PREDICT_API_URL=https://YOUR-RAILWAY-ADDRESS` (no trailing slash or path). Restart the dev server, because `.env` changes do not hot-reload.
2. Deploy the frontend with Arc Studio: connect Netlify, Vercel or Hugging Face from the Integrations menu, then say "deploy this". It uploads a static build that includes the contract addresses and the backend address. Leave `NEXT_PUBLIC_GEMINI_API_KEY` empty for a public site.
3. In Railway, set `PREDICT_CORS_ORIGINS` on the backend to the site's exact address (for example `https://your-site.netlify.app`, no path), so the browser may call the API. The service redeploys.

## 4. Check that it works

- The site loads and Predict.live shows live prices instead of the "not available" card.
- Connect a wallet that holds testnet USDC, stake a small amount, and watch it appear under My predictions within a few seconds.
- Sign in to the Admin tab with the admin wallet.
- The operator wallet's balance drops slightly after the first round with stakes locks and settles.

## 5. Quick check of the free plan

- Open the backend's Metrics tab: outbound traffic should be steady, which is what keeps it from sleeping.
- Open Usage: after a day, multiply the cost so far by 30 and compare with $5.
- If `/health` is slow after a quiet period, the service was asleep; if that happens repeatedly, rounds can be missed, so move to Hobby.

## 6. Keep in mind

- Run exactly one backend with this operator key. When Railway goes live, stop the sandbox backend, or both will post prices.
- Do not scale the Railway service to more than one replica.
- The Free plan allows one volume of 0.5 GB. The backend prunes old price ticks hourly, so this is enough for testing.
- Rotating the operator later: make a new key (`bun run scripts/predict-operator.ts`), fund it, and have the escrow owner call `setOperator(newAddress)` on the escrow.
- `Dockerfile` at the repo root still builds frontend and backend into one image for hosts that run a single service. Railway uses `Dockerfile.backend`.

## 7. Troubleshooting: "cannot read escrow rules ... returned no data ("0x")"

The escrow exists on Arc Testnet, so this means the backend is asking the wrong place. The log line now says which:

- `<host> is chain N, but PREDICT_CHAIN_ID is 5042002`: `PREDICT_RPC_URL` points at a different network. Set it to `https://rpc.testnet.arc.io` or your own Arc Testnet RPC URL, or delete the variable to use the default. Also delete `PREDICT_CHAIN_ID` unless it is exactly `5042002`.
- `is the right chain but has no contract at 0x...`: `PREDICT_ESCROW_ADDRESS` is wrong (expected `0xd0309483dec61cf54b6bb05d96625061fbe977e8`), or the RPC node is behind. Check for spaces, quotes or a truncated address.
- `could not be reached`: the RPC URL is wrong or down, or rate-limited. Use your own provider URL.

After changing a Railway variable, wait for the automatic redeploy and look for `USDC mode on` with no `cannot read escrow rules` line after it.
