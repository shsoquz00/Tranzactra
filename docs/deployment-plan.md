# Deployment plan: Supabase database + Render backend and frontend

Arc Testnet only. Everything below is a manual step on your accounts; the repo already has the configs (`render.yaml`, `deploy/supabase-rls.sql`, `deploy/backend.env.template`, `deploy/frontend.env.template`). Never paste a key or connection string into chat.

## Current state

- Contracts are deployed on Arc Testnet and set in `.env` (see `AGENTS.md` for the list).
- The Predict escrow owner and the Predict.live admin wallet are `0x1607aEcf882667AeF14204bd50C7815A3A8d4552`. The operator wallet is `0xe05F5f2ca1677AE0fff70DB8d2327141C3fEDF11`; its key is only in the sandbox `.env`.
- In the sandbox, a Postgres container (fresh password) and the backend run locally, and the preview talks to them.

## 1. Before you start

1. **Fund the operator wallet** with a little Arc Testnet USDC (Arc pays gas in USDC): use "Get test USDC" in the sidebar or Circle's faucet. Without gas, rounds with stakes cannot lock or settle and become refundable after an hour.
2. **Rotate the operator for hosting (recommended).** The sandbox key has lived in a shared environment. Make a new key locally with `bun run scripts/predict-operator.ts`, fund its address, then from the owner wallet call `setOperator(newAddress)` on the escrow. Put the new key only in Render's secrets.
3. Put the project in a GitHub repository (`.env` is gitignored). In Arc Studio, open the Integrations menu in the workbench header (or the + menu in the chat toolbar) and choose the GitHub push option.

## 2. Supabase (database)

1. Create a project and save the database password.
2. Open Connect and copy the **Session pooler** string (port 5432): this is `DATABASE_URL`. Do not use the Transaction pooler (6543): the backend uses prepared statements and locked transactions. Add `?sslmode=require` if a connection is refused. The direct host is IPv6-only on the free tier, so the Session pooler is the safer choice.
3. The backend creates its 12 `predict_*` tables on first start. After that first start, run `deploy/supabase-rls.sql` in the SQL editor. It turns on row-level security with no policies and removes access for Supabase's public API roles; the backend connects as `postgres` and is unaffected. Do not add `force row level security`.

## 3. Render: backend

Use New > Blueprint and pick the repo, or create a Web Service by hand: Docker, root `Dockerfile`, one instance, a paid always-on plan, health check `/api/predict/health`. A free web service spins down after 15 minutes without requests, which stops price polling and settlement.

Values the Blueprint asks for (secrets stay in Render):

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase Session pooler string (secret) |
| `PREDICT_OPERATOR_PRIVATE_KEY` | the operator key, 0x-prefixed (secret) |
| `PREDICT_RPC_URL` | your own Arc Testnet RPC URL (recommended; the public one rate-limits the indexer) |
| `PREDICT_CORS_ORIGINS` | the static site's origin, set in step 5 |

Already filled in by `render.yaml`: `PREDICT_ESCROW_ADDRESS`, `PREDICT_ESCROW_DEPLOY_BLOCK`, `PREDICT_ADMIN_ADDRESSES`. Do not set `PORT`. Check `https://YOUR-BACKEND/api/predict/health` returns `"ok":true,"feedHealthy":true`.

## 4. Render: frontend (static site)

Blueprint or by hand: build command `bun install && bun run build:client`, publish directory `out`. Bun is available because the repo has `bun.lock` and `.bun-version`. The contract addresses are filled in by `render.yaml`. Set `NEXT_PUBLIC_PREDICT_API_URL` to your backend URL (no path), then deploy. Keep `NEXT_PUBLIC_GEMINI_API_KEY` empty on a public site. Never add a database string or operator key to the static site; the build fails if a server secret ends up in the bundle.

## 5. Link and check

1. Set `PREDICT_CORS_ORIGINS` on the backend to the static site's exact origin (no trailing slash or path) and redeploy the backend.
2. Open the site: Predict.live should show prices and the chart, not the "not available" card.
3. With a wallet holding testnet USDC, stake a small amount and watch it under My predictions.
4. Sign in to the Admin tab with the admin wallet.
5. Watch the backend logs for repeated RPC errors, and check the operator wallet still has gas after a few rounds.

## Troubleshooting

- **"Not available" card:** the backend URL is wrong or was not baked into the build, or `PREDICT_CORS_ORIGINS` does not match the site origin exactly.
- **Backend exits with "DATABASE_URL is not set":** the variable is missing on the Render service.
- **Database connection refused or hangs:** use the Session pooler string, add `?sslmode=require`, check the password.
- **Rounds never lock or settle:** the operator key is missing, is not the escrow's current operator, or has no USDC for gas.
- **Prices unhealthy:** the host cannot reach Coinbase or Kraken from its region.

## Costs

Supabase free database, a Render static site (free), and a paid Render Web Service for the backend. Confirm current prices on the Render pricing page.
