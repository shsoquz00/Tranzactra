# Launchpad hosting on Railway (second service)

The memecoin launchpad has its own small server (`server/launchpad`): it indexes the launchpad contract into Postgres, stores uploaded coin images and descriptions, and serves the REST API under `/api/launchpad`. It runs beside the Predict.live backend. Arc Testnet only.

## What you deploy

| Part | Where | Config in this repo |
| --- | --- | --- |
| Launchpad contract | Arc Testnet (already deployed, see AGENTS.md) | `contracts/MemeLaunchpad.sol` |
| Launchpad API and indexer | A Railway service | `Dockerfile.launchpad`, `railway.launchpad.json`, `deploy/launchpad.env.template` |
| Database | Railway Postgres (a separate database from Predict.live) | `LAUNCHPAD_DATABASE_URL` |
| Frontend | Any static host (same build as the rest of the app) | `deploy/frontend.env.template` |

Railway's free plan allows 3 services per project. Predict.live backend, launchpad server and Postgres use all three, and the combined load may exceed the free $5 credit. Check the Usage page; Hobby ($5 a month) is the realistic plan.

## Steps

1. In your Railway project, add a service from the same GitHub repo. Open its Settings and set **Config as code file** to `railway.launchpad.json` (the default `railway.json` belongs to the Predict.live service).
2. Use the same Postgres service, or add a second one. Create a separate database for the launchpad (for example `launchpad`) and set `LAUNCHPAD_DATABASE_URL` to its connection string. The server creates its own `lp_` tables on first start.
3. Set the variables from `deploy/launchpad.env.template`: `LAUNCHPAD_ADDRESS`, `LAUNCHPAD_DEPLOY_BLOCK`, `LAUNCHPAD_DATABASE_URL`, `LAUNCHPAD_ADMIN_TOKEN` (long random value), `LAUNCHPAD_CORS_ORIGINS` (your frontend origin), `LAUNCHPAD_PUBLIC_URL` (this service's public address) and, recommended, `LAUNCHPAD_RPC_URL` with your own Arc Testnet RPC. Do not set `PORT`.
4. Generate a public domain for the service and open `https://YOUR-DOMAIN/api/launchpad/health`. It should show `"ok":true` and `blocksBehind` near 0. The first scan starts at the deploy block.
5. Build the frontend with `NEXT_PUBLIC_LAUNCHPAD_API_URL` set to that domain (no trailing slash), plus `NEXT_PUBLIC_LAUNCHPAD_ADDRESS` and `NEXT_PUBLIC_LAUNCHPAD_DEPLOY_BLOCK`.

## Moderation

- Anyone can report a coin from its page. List reports: `curl -H "Authorization: Bearer $LAUNCHPAD_ADMIN_TOKEN" https://YOUR-DOMAIN/api/launchpad/admin/reports`.
- Hide a coin from the app: `curl -X POST -H "Authorization: Bearer $LAUNCHPAD_ADMIN_TOKEN" -H "content-type: application/json" -d '{"token":"0x...","hidden":true,"reason":"impersonation"}' https://YOUR-DOMAIN/api/launchpad/admin/hide`. Hiding only removes it from this site. The token still exists onchain.
- The contract owner can pause new launches but cannot stop trading, touch curve or pool funds, or change a coin.

## Things to know

- Run one instance only. Two indexers would both write to the same tables.
- Images live in Postgres (256 KB each, 20,000 at most). Move them to object storage before a large public launch.
- `LAUNCHPAD_PUBLIC_URL` matters: the metadata link recorded onchain is built from it. If it is empty the link is relative and only works on the site that serves the API.
- Always keep the indexer's start at the contract's deploy block. Never start it from block 0.
- Testnet USDC has no value and the public RPC rate limits: expect thin volume and use your own RPC.
