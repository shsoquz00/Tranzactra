# Tranzactra

Bridge testnet USDC between Ethereum Sepolia, Arbitrum Sepolia, Base Sepolia and Arc Testnet with Circle CCTP. Landing on Arc lets you claim to your wallet or lock the USDC in a time-locked vault that pays a bonus rate on bridged deposits.

Built with [Arc Studio](https://studio.arc.io)

## What you can do

- Bridge USDC in any direction between Ethereum Sepolia, Arbitrum Sepolia, Base Sepolia and Arc Testnet, with fast or standard speed, a gas estimate and a Max button. BNB Chain is not offered because Circle's CCTP supports it for USYC only, not USDC.
- Bridge EURC as well as USDC wherever Circle lists a route. EURC is delivered by Circle's relayer, so there is nothing to claim.
- Multi Payment: pay 20 to 100 wallets in one batch on Arc Testnet, in USDC or EURC. Build the list row by row (employee name, wallet address, job title, amount), apply one amount to everyone with Bulk Equal Amount, or paste or upload a CSV. Recipients, total, estimated gas and per-row errors update live before sending.
- Recurring Payroll: save a roster as a monthly payroll (day, time, asset, optional allowance for the coming months), then run, skip, pause, edit or cancel it from the Recurring Payroll tab. Payrolls are stored in the browser for the connected wallet, and each run is confirmed in the wallet when the page is open.
- Ask the AI Agent from the first page: a prompt box under the headline reads a plain-language request (send, stake, swap, bridge, or a balance check), shows the same transaction preview, safety checklist and risk scan as the AI Agent page, and only signs after you press Confirm & Sign. It sits below the home buttons (Bridge & Swap, Explore Vault, Multi Payment, Portfolio); there is no separate AI Agent button, though the full page with the 3D core is still reachable at `?view=agent`. Testnet only.
- Bridge & Swap section: the home button "Bridge & Swap" opens one section with three tabs, CCTP Bridge, Universal Bridge (Swap & Bridge) and Uniswap V3. Each tab keeps its state when you switch, and the tab is kept in the address (`?view=bridge&tool=universal`), so links and the Back button work.
- Uniswap V3 swaps are direct (testnet only): the tab reads Uniswap's pools and QuoterV2 onchain and your wallet signs one SwapRouter02 call, with no routing service or API in between. The tab is locked only when no Uniswap addresses are configured. The gas top-up after a bridge (which also swaps through Uniswap) stays locked until it is enabled separately. CCTP Bridge and Universal Bridge are unaffected.
- Universal Cross-Chain Swap & Bridge (testnet only): one card to swap USDC and EURC on Arc Testnet, or bridge USDC or EURC between Arc, Base, Arbitrum and Ethereum test networks, with its own history drawer. Routing and quotes come from Circle's App Kit. Tokens beyond USDC and EURC, and mainnet routes, are not included.
- AI Execution Agent: type a plain-language request (send, stake in the vault, swap, bridge), review a 3D transaction preview with a risk check on the recipient, then confirm and sign in your wallet. Gemini reads the request when a key is set; otherwise a built-in parser handles simple commands. Nothing is ever signed without your confirmation.
- Portfolio (testnet only): everything your connected wallet holds across Arc, Ethereum, Arbitrum, Base and Optimism test networks (USDC, EURC, each chain's gas token and any ERC-20 you pin by contract address), with a total estimated value, an allocation bar by chain, chain filters, search, a refresh button, one-click JSON or CSV export, and Bridge and Swap shortcuts on each asset that open the matching page with the chain and token pre-selected. USDC counts as $1; EURC and ETH use a public reference quote, and test tokens have no real value. Other test tokens are not scanned.
- Smarter routing (testnet only): the FROM and TO panels are the one place to pick chains and tokens. The CCTP Bridge has a token picker on both sides; with the same token on both sides it is a direct bridge, and with different tokens (for example EURC on Arc to USDC on Ethereum Sepolia) it shows the two steps it takes, because CCTP moves a token as it is and Circle's swaps run on Arc Testnet, with a button to open the swap for each step. With an amount entered, a direct bridge compares Standard, Fast and each with Auto-claim, showing what arrives, the estimated time and fees plus gas in dollars, with Fastest, Cheapest and Best net badges. Times and gas are estimates.
- Auto-claim (optional, testnet only): Circle's Forwarding Service mints on the destination for you, so there is no claim signature and no destination gas. Circle's fee (about 0.02 USDC on testnet, shown live) comes out of the amount. If Circle cannot deliver it, the transfer falls back to a normal claim.
- Recipient and gas top-up (testnet only): send USDC to My Wallet or a Custom Address (risk-scanned first). A gas top-up switch (currently locked) swaps 2, 5 or 10 percent of the transfer into the destination gas token through Uniswap V3 as a second step after arrival; it is not offered on Arc, where USDC is the gas token. Transfer progress and that second step live in the Transfers drawer.
- Slippage (Uniswap V3 and Universal swaps): presets 0.1%, 0.5%, 1.0% and Auto, with a fee breakdown and the minimum you are guaranteed to receive.
- Gasless claims (optional, testnet only): when a paymaster is configured, a switch on the CCTP Bridge mints your USDC to a smart account owned by your wallet. The claim on Base, Arbitrum or Ethereum Sepolia is then paid by the gas sponsor and the USDC is moved to your wallet in the same step, so you need no gas funds on the destination chain. It does not apply to EURC (Circle's relayer already delivers it). Without the settings below the switch is hidden and claims work exactly as before.
- Memecoin launchpad (testnet only): anyone can launch a plain fixed-supply coin with a name, image and description. It trades in USDC on a bonding curve, and when the curve fills it moves into a permanently locked pool. Explore new, trending and graduating coins, open a coin page with a live chart, trades and holders, buy and sell with slippage protection, and see the coins you launched. Every coin's description and image are checked against a hash recorded onchain. A limit on first-minute buys and a report button help against abuse; the launchpad owner can pause new launches but cannot stop trading or touch funds.
- Uniswap V3 swap (testnet only): swap WETH, USDC, EURC or a token you add by address on Base, Arbitrum or Ethereum Sepolia through Uniswap V3. Prices are live (checked in every fee tier's pool, best one used), approvals are for exactly the amount you swap, and swaps expire after 20 minutes. Add more swaps to run them as one batch transaction. Test pools can be thin, so always read the quote.
- Activity drawer (testnet only): recent CCTP bridges, swaps and bridges from this browser with Submitted, Confirmed or Failed badges and testnet explorer links. A labelled sample list shows when there is nothing yet.
- Network pill: the header network switcher shows RPC health (ok, slow, down, with latency) for each test network and switches the wallet's network.
- AI agent extras: balance questions ("Show my balance on Base"), "all" or "half" of your balance for bridges and swaps, a safety checklist in every preview, and a recent-commands strip (up arrow recalls the last command).
- Risk scanner: before a batch, a saved payroll run, a treasury batch, a milestone escrow or a nominee lock, recipients are checked for duplicates, burn or protocol addresses, the token issuer's blocklist, your own watchlist, and amounts that jump or drop against what that wallet has paid before. Rule-based, not a machine-learning model.
- Escrow tab: lock USDC or EURC for a contributor in milestones. The contributor submits proof links (GitHub PR, Figma, report), you approve and release, and an optional arbiter settles disputes.
- My Pay tab (employee portal): payroll received by the connected wallet, with a verifiable paystub for each payment (fingerprint hash, optional wallet signature, QR code to the Arc explorer, printable as PDF).
- Nominee inheritance: add an optional nominee when locking in the vault. The lock is held by your personal inheritance wallet, and if you do not withdraw within 60 days after it ends, the nominee can sweep it. The existing vault contract is unchanged.
- Gas Station (in the Recurring Payroll tab): tops up payroll wallets to a minimum USDC balance in one batch, because Arc fees are paid in USDC.
- Analytics: totals, monthly volume and running-total charts for batches paid from your wallet and treasuries, with CSV export (summary or one row per recipient) and a printable PDF report.
- Treasury: create a multi-sig treasury (for example 2-of-3 owners), fund it, and run batch payments, vault deposits, vault withdrawals and transfers only after enough owners approve.
- Switch the wallet network from the header and see your USDC balance next to your address.
- Follow each transfer through burning, Circle attestation and claiming. Unfinished transfers resume after a reload.
- Claim to your wallet on any destination. To earn yield on USDC that arrived on Arc, deposit it into the Arc Vault later from the Vault page (7, 30 or 90 days).
- See total locked value, projected APY and reward, request an emergency (early) unlock, and withdraw at maturity.
- Review recent transfers with status badges: Initiated, Circle Attested, Minted, Vault Deposited.

Rewards are paid from the vault's funded reward pool and are not guaranteed. Principal is always returned at maturity. Early withdrawal forfeits rewards and costs 5% of principal.

- Predict.live (Arc Testnet USDC): short BTC and ETH rounds of 5, 10 and 15 minutes, staked in real Arc Testnet USDC through an escrow contract. Pick UP or DOWN from the price locked when predictions close; winners share the losing side's USDC minus a 3% fee. If nobody takes the other side, or the prices tie, everyone can claim back their exact stake. Prices come from real exchanges (Coinbase, cross-checked with Kraken). My predictions shows stake, payout, refund status and transaction links, with Claim buttons. An admin view (for the wallets in `PREDICT_ADMIN_ADDRESSES` and the contract owner) monitors rounds, the price feed and the price operator. It needs its own server (see Predict.live server below), so it works in the Arc Studio preview but not on a static host. Virtual points were removed; their database tables are kept.

## Tech stack

Next.js (App Router), React, TypeScript, Tailwind CSS, wagmi, viem, ConnectKit, Framer Motion, Lucide icons, Solidity (Foundry).

## Development

Prerequisites: [Bun](https://bun.sh) and [Foundry](https://book.getfoundry.sh) (only needed for the contract).

```bash
bun install
bun run dev
```

Other commands:

```bash
bun run check            # lint and typecheck
bun run contracts:build  # compile contracts/ArcVault.sol
bun run contracts:test   # run Foundry tests
bun run verify:uniswap   # read-only check of the configured Uniswap V3 addresses and USDC/WETH pools
bun run check:uniswap-direct  # confirms the Uniswap files make no HTTP calls
bun run launchpad:server # launchpad API and indexer (needs LAUNCHPAD_* variables and a Postgres database)
bun run launchpad:e2e    # end-to-end launchpad test on a local chain (needs anvil and the local Postgres)
```

To host the app, see `docs/deployment-plan.md`; environment variable templates are in `deploy/`.

### Environment variables

- `NEXT_PUBLIC_GEMINI_API_KEY` (optional): Gemini API key for the AI agent. Next.js bundles it into the browser app, so anyone using the site can read it: restrict the key to your site's address and set a low quota in Google AI Studio. `NEXT_PUBLIC_GEMINI_MODEL` (optional) overrides the model id.
- `NEXT_PUBLIC_PAYMASTER_RPC_URL` (optional): ERC-7677 paymaster endpoint of your account abstraction provider (Pimlico, Alchemy, ZeroDev and others). `{chainId}` is replaced with the chain id. It usually contains a provider key and is bundled into the browser app, so restrict it to your site's address and set a spending cap on the sponsorship policy. Enables gasless claims.
- `NEXT_PUBLIC_BUNDLER_RPC_URL` (optional): ERC-4337 bundler endpoint. Defaults to the paymaster URL. `NEXT_PUBLIC_PAYMASTER_POLICY_ID` (optional): sponsorship policy id sent to the paymaster. `NEXT_PUBLIC_AA_CHAIN_IDS` (optional): comma-separated chain ids where gasless claims are offered, default `84532,421614,11155111`.
- `NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES`: JSON map of chain id to the Uniswap V3 factory, QuoterV2, SwapRouter02 and WETH addresses on each test network, taken from Uniswap's published deployments (public values). Required for the Uniswap page.
- `NEXT_PUBLIC_INHERITANCE_FACTORY_ADDRESS`, `NEXT_PUBLIC_INHERITANCE_DEPLOY_BLOCK`: inheritance factory and its deployment block on Arc Testnet (public values). Required for nominee locks.
- `NEXT_PUBLIC_MILESTONE_ESCROW_ADDRESS`, `NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK`: milestone escrow contract and its deployment block (public values). Required for the Escrow tab.
- `NEXT_PUBLIC_TREASURY_FACTORY_ADDRESS`: address of the deployed TreasuryFactory on Arc Testnet (public value). Required for Treasury.
- `NEXT_PUBLIC_BATCH_PAYMENT_DEPLOY_BLOCK`: block the batch payment contract was deployed in (public value). Analytics starts reading history here.
- `NEXT_PUBLIC_BATCH_PAYMENT_ADDRESS`: address of the deployed BatchPayment contract on Arc Testnet (public value). Required for Multi Payment.
- `NEXT_PUBLIC_EURC_ARC_TESTNET`, `NEXT_PUBLIC_EURC_ETHEREUM_SEPOLIA`, `NEXT_PUBLIC_EURC_BASE_SEPOLIA`: EURC token addresses from Circle's published list (public values). EURC is unavailable on a chain without one.
- `NEXT_PUBLIC_ARC_VAULT_ADDRESS`: address of the deployed ArcVault contract on Arc Testnet (public value). Required for the vault tab and the vault claim option.
- `DATABASE_URL`, `PREDICT_PORT`, `PREDICT_ADMIN_ADDRESSES` (server only, never exposed to the browser): Postgres connection string for Predict.live, the server's port (default 3001), and a comma-separated list of wallet addresses that may open the admin dashboard (empty means nobody can).
- `PREDICT_STATIC_DIR` (server only, optional): folder of the static frontend export (`out/`) that the Predict.live server also serves, so one Web Service can host the whole app. The Docker image sets it. See `docs/deployment-plan.md`.
- `PREDICT_HOST`, `PREDICT_CORS_ORIGINS` (server only): the interface the Predict.live server binds (default `127.0.0.1`, set `0.0.0.0` on a host; the standard `PORT` is used when `PREDICT_PORT` is unset), and extra browser origins allowed to call it. Set it to your frontend origin when the server is hosted separately.
- `NEXT_PUBLIC_PREDICT_API_URL` (browser, public): base URL of an external Predict.live server, for example `https://predict-api.example.com` (a bare host is accepted and assumed https). Unset keeps the relative `/api/predict` path that the preview proxies. In the preview, if the configured server does not answer, the page falls back to the local server and says so; a deployed site never falls back. Never put a secret in it.
- `PREDICT_OPERATOR_PRIVATE_KEY` (server only, secret): the key that posts entry and exit prices to the escrow. Generate it with `bun run scripts/predict-operator.ts` (prints only the address), fund that address with testnet USDC for gas, and never put it in a `NEXT_PUBLIC_` variable. The operator is a trust assumption on testnet; mainnet would need a real oracle or multi-party signing.
- Predict.live chain settings, one set for the server (no prefix) and one for the browser (`NEXT_PUBLIC_` prefix): `PREDICT_CHAIN_ID`, `PREDICT_RPC_URL`, `PREDICT_USDC_ADDRESS`, `PREDICT_USDC_DECIMALS`, `PREDICT_EXPLORER_URL`, `PREDICT_NETWORK_NAME`, `PREDICT_ESCROW_ADDRESS`, `PREDICT_ESCROW_DEPLOY_BLOCK`. All are optional except the escrow address; the defaults are Arc Testnet and its USDC. To point at another network later, change these values (and add the chain to `src/config.ts`) instead of changing code.
- `RPC_PROXY_BASE_URL`, `RPC_PROXY_TOKEN`, `RPC_PROXY_CHAINS`: provisioned by Arc Studio for backend RPC access. Optional outside Arc Studio; this app does not use them.

### Predict.live server

Predict.live has a small Bun server and a Postgres database, separate from the Next.js app. In development, Next.js rewrites `/api/predict` to it (`next.config.mjs`).

1. Start Postgres: `docker run -d --name predict-pg --restart unless-stopped -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=predict -v predict_pgdata:/var/lib/postgresql -p 5433:5432 postgres:18-alpine`
2. Set `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/predict` in `.env`.
3. Run `bun run predict:server`. It creates its tables, starts polling prices and creates and settles rounds.
4. To host the server elsewhere, follow `docs/predict-hosting.md`. Build the frontend with `bun run build:client`, which keeps `NEXT_PUBLIC_GEMINI_API_KEY` empty and fails if a server secret ends up in the bundle.
5. Optional checks: `DATABASE_URL=.../predict_selftest bun run server/predict/selftest.ts` runs betting and settlement checks against a scratch database.


### Using the app

Connect a browser wallet, get testnet USDC on a source chain from the Circle faucet, and keep a little ETH on that chain for gas. Gas on Arc Testnet is paid in USDC.

### Predict.live market data

The Markets view has a Chart, Order Book, Depth, Trades, Network and Info panel for the selected asset.

- **Candlestick chart:** 1s, 1m, 3m, 5m, 15m, 30m, 1h, 4h and 1D intervals, with MA, EMA, BOLL, SAR, AVL, SUPER, VWAP, VOL and MACD indicators whose intervals you can edit. History and live updates come straight from Coinbase Exchange in the browser.
- **Order book, depth and trades:** one live Coinbase WebSocket (top 50 levels per side). If it drops, the panels say so and show nothing until it reconnects.
- **Network and Info:** read through the Predict.live server from Coinbase (network status) and CoinGecko (market cap, supply, issue date, all-time high and low). The server caches them, and an unreachable source shows an error state.
- No prices are simulated. Market data sits behind a `MarketDataProvider` interface (`src/predict/market/types.ts`) and the server's `MarketReferenceProvider`, so another venue or an Arc oracle can replace Coinbase later.

## Memecoin launchpad

Contracts: `contracts/MemeToken.sol` and `contracts/MemeLaunchpad.sol` (Foundry tests in `contracts/test/MemeLaunchpad.*`). The design and rules are in `docs/launchpad-design.md`. The API and indexer live in `server/launchpad` and are hosted as a second service; see `docs/launchpad-hosting.md`.

Environment variables (names only; copy from `deploy/launchpad.env.template` and `deploy/frontend.env.template`):

- `NEXT_PUBLIC_LAUNCHPAD_ADDRESS`, `NEXT_PUBLIC_LAUNCHPAD_DEPLOY_BLOCK`: the deployed launchpad contract. The Launchpad page stays off until the address is set.
- `NEXT_PUBLIC_LAUNCHPAD_API_URL`: address of the launchpad server when it is on another host. Empty means the same origin.
- `LAUNCHPAD_ADDRESS`, `LAUNCHPAD_DEPLOY_BLOCK`: the contract the server indexes, and where its scan starts.
- `LAUNCHPAD_DATABASE_URL` (secret): Postgres database for the launchpad tables.
- `LAUNCHPAD_ADMIN_TOKEN` (secret): bearer token for hiding coins and reading reports.
- `LAUNCHPAD_CORS_ORIGINS`, `LAUNCHPAD_PUBLIC_URL`, `LAUNCHPAD_RPC_URL`, `LAUNCHPAD_PORT`, `LAUNCHPAD_HOST`, `LAUNCHPAD_CHAIN_ID`, `LAUNCHPAD_PROXY_TARGET`: optional server and dev-proxy settings.
