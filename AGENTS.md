# Tranzactra

> Built with Arc Studio - money-powered apps in minutes

This is the **project memory** - what Arc Studio remembers about building this app. It helps future agents (or humans) understand and extend the project.

---

## What This App Does

Bridges testnet USDC to Arc Testnet via Circle CCTP V2 (burn, Iris attestation, mint) and lets the user claim to their wallet. The post-bridge modal offers only 'Claim to Wallet'; depositing into the time-locked ArcVault (7/30/90 days, early-unlock request with 5% penalty) is a separate step on the Vault page. The contract's claim-and-deposit route (`claimAndDeposit`, +1% bridge bonus) still exists but the UI no longer calls it.

### Design decisions

- Navigation: `src/App.tsx` switches between home (hero only) and the tool views with pushState/popstate (`?view=bridge|vault|payments|agent|portfolio`); the bridge flow hook and claim modal stay mounted across views. `?view=bridge` holds three tabs (`components/BridgeHub.tsx`, `?tool=cctp|universal|uniswap`): all three cards stay mounted and are only hidden, so state survives tab switches. Old `?view=universal` and `?view=uniswap` links map to the tabs. The header History button opens the Swap & Bridge log on the Universal tab and in the agent, and the CCTP log elsewhere.
- Routes: any-to-any between Ethereum Sepolia, Arbitrum Sepolia, Base Sepolia and Arc Testnet (`BRIDGE_CHAINS` in `src/lib/networks.ts`). BNB Chain is excluded: CCTP supports it for USYC only and the registry has no BNB testnet USDC.
- Into Arc the claim goes through `vault.claimToWallet` (burns there name the vault as destinationCaller). Other destinations claim straight to the wallet through `receiveMessage` on the destination MessageTransmitter, and their burns use an open `destinationCaller`.
- History records carry `destChainId`; older records without it are treated as Arc.
- Gas pricing: `src/lib/fees.ts` prices every write from the latest block (`maxFeePerGas = baseFee x 2 + tip`, 0.001 gwei tip floor, legacy chains get a buffered gas price); `runTx` retries once with 4x headroom if a node says the fee is under the base fee. approve and depositForBurn also get a node gas estimate plus 20%. If the RPC does not answer within 6s the wallet prices the tx itself.
- On Arc, Max keeps a gas reserve because gas is paid in USDC.
- Arc is CCTP V2 only: attestations come from `GET https://iris-api-sandbox.circle.com/v2/messages/{domain}?transactionHash=`, not the legacy v1 route.
- Every burn into Arc sets `destinationCaller` to the vault, so only the vault can relay the message (no front-running). Wallet claims go through `ArcVault.claimToWallet`, which mints straight to the user. Vault claims use `claimAndDeposit` after a USDC approval.
- Rewards are best-effort from a funded reward pool; principal is always paid in full at maturity.
- Transfer history is stored per wallet in localStorage and resumed by polling Iris for unfinished burns.

### Multi-token and Multi Payment

- USDC bridges through the direct CCTP V2 flow (burn, Iris attestation, claim). EURC cannot: Circle moves it through CCTPx, so `src/hooks/useEurcBridge.ts` uses App Kit (`estimateBridge` and `bridge` with token `EURC`), loaded on demand. Circle's relayer mints on the destination, and routes are validated by the kit, never hardcoded.
- EURC addresses come from `NEXT_PUBLIC_EURC_*` (Circle's list; Arc Testnet verified onchain as EURC, 6 decimals). No EURC on Arbitrum Sepolia.
- History records carry `token`; EURC records are kept out of the USDC attestation polling.
- Payment page: row table in `RecipientTable.tsx`, import parsing in `lib/batch.ts`.
- `contracts/BatchPayment.sol` (non-custodial, 100 recipients max): `batchTransfer(token, recipients, amounts, skipFailed)` pays straight from the payer. Atomic by default; `skipFailed` skips recipients that cannot receive and emits `TransferSkipped`.

- Recurring payroll (frontend only, no contract change): `lib/payroll.ts` stores schedules per wallet in localStorage; `PaymentsPage.tsx` holds the Batch and Recurring tabs, `PayrollEditor.tsx` creates/edits, `PayrollManager.tsx` runs, skips, pauses and cancels. A closed browser cannot sign, so a due payroll is run by the user while the page is open; true unattended runs would need a keeper and a scheduling contract.

- Treasury (multi-sig): `TreasuryFactory` creates fixed-owner M-of-N `TreasuryMultisig` wallets; proposals hold plain calls (for example ERC-20 approve plus BatchPayment.batchTransfer, or ArcVault deposit/withdraw), decoded from calldata in the UI. Vault positions the treasury creates belong to the treasury; positions owned by a person cannot be moved under multi-sig. Owners and threshold cannot change after creation.
- Analytics reads BatchSent events through the Arc Testnet explorer's log API (the public RPC accepts 2,000-block ranges only and rate-limits parallel scans, measured). Gas Station reuses the batch contract to top wallets up in USDC (Arc gas token).


- Inheritance (nominee sweep): the ArcVault is immutable, so nominee locks go through a per-user `InheritanceWallet` (made by `InheritanceFactory`) that owns the vault position; after unlockTime + 60 days the nominee can call `sweep`, the owner can always `withdraw`. Frontend: `lib/inheritance.ts`, `hooks/useInheritance.ts`, `NomineeField` in `VaultCard`, `InheritanceSection` in `PositionsDrawer`. Nominees are found through the factory's `NomineeAnnounced` events via the explorer log API.
- MilestoneEscrow: payer funds milestones, contributor submits proof text (links render only for http/https), payer approves. Optional arbiter; without one the contributor can claim after 14 days of payer silence; unclaimed Submitted milestones can be refunded to the payer after a further 60 days. Escrows are discovered through EscrowCreated logs (explorer API), fine for testnet volumes.
- Universal Swap & Bridge (testnet only): `lib/universal.ts` (own chain list, route mode, own history log), `hooks/useUniversalRoute.ts` (quote and execute through Circle App Kit: swaps on Arc Testnet, bridges for USDC via the forwarding service when available, EURC via CCTPx), `UniversalSwapCard`, `UniversalSelect`, `UniversalHistoryDrawer`. It reuses only the generic `lib/kit.ts` adapter helpers and never touches the CCTP bridge flow or its history.
- AI agent: `lib/agent.ts` (Gemini Interactions REST call plus a regex fallback), `hooks/useAgentExecute.ts`, `AgentPage`, `AgentOrb` (canvas 3D neural core with idle, thinking and ready states). Safety rules: the model only fills a form; any address or amount it returns must appear literally in what the user typed or the intent is rejected; execution happens only from the Confirm & Sign button; recipients go through the existing risk scanner. `NEXT_PUBLIC_GEMINI_API_KEY` is bundled into the browser, so it must be referrer-restricted.
- Portfolio (`PortfolioPage`, `hooks/usePortfolioAssets.ts`, `lib/pins.ts`, `lib/portfolioExport.ts`): one batched read per chain (native token except on Arc, USDC, EURC and any pinned ERC-20), each read has a 10 s timeout (`lib/withTimeout.ts`) so a busy public node only fails its own rows. Pins live in localStorage per wallet and are verified on chain (decimals, symbol) before saving. Optimism Sepolia is in the wagmi config for balances only; the app cannot bridge or swap on it. Prices come from a public Coinbase spot quote (EUR-USD, ETH-USD), USDC is $1, pinned tokens are unpriced. Bridge and Swap row shortcuts set `bridgePrefill` / `swapPrefill` in `App.tsx`; a counter used as the card `key` remounts the card with the chosen chain and token. Swap shortcuts exist for Arc rows only (Circle's testnet swap routes).
- Landing-page agent: `AgentConsole` (variant `page` | `hero`) holds the whole prompt, preview, checklist, risk scan and confirm flow; `AgentPage` renders it with the 3D core and `Hero` embeds the compact variant below the buttons; the Hero has no AI Agent button, but `?view=agent` still opens `AgentPage`. In `hero` mode balances are only read after the first request (`usePortfolioAssets(pins, enabled)`).
- Uniswap V3 locks (`lib/uniswap.ts`): `UNISWAP_LOCKED` is derived, true only when `NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES` holds no valid deployment; `getDeployment` serves swaps. The gas top-up has its own switch, `REFUEL_LOCKED` (true), served by `getRefuelDeployment`; `hasDeployment` only explains why. Swaps are direct: `verifyDeployment` checks that router and quoter use the configured factory and WETH before any quote or signature, then the hook reads pools and QuoterV2 and sends one SwapRouter02 `multicall`. No routing API. Check addresses with `bun run scripts/verify-uniswap.ts` (set `VERIFY_RPC_<chainId>` if a public RPC is rate limited; Ethereum Sepolia's registry RPC returned 429 in testing).
- Bridge hub v2: there is no route bar (removed); chains and tokens are chosen in the FROM/TO panels only. `BridgeCard` keeps `token` (source) and `tokenOutPick` (destination, falls back to the source token when the destination chain does not list it); when they differ (`mixed`) the bridge-only UI is hidden and `TwoStepRoute` explains the two steps (swap on Arc, then bridge, or bridge, then swap on Arc) and opens the swap tool through `onOpenSwap` (App.swapFromPortfolio). `lib/forward.ts` + `lib/iris.ts` (`fetchForwardTiers`, `fetchForwardStatus`) implement Auto-claim: `depositForBurnWithHook` with the static `cctp-forward` hook data, destinationCaller zero, maxFee = protocol fee + forward fee (med); fee is deducted from the burned amount; record.autoClaim; poll marks minted on `forwardTxHash`, falls back to manual on `forwardState` FAILED. Custom recipient: mintRecipient override with open destinationCaller (record.recipient). Refuel (`lib/refuel.ts`, `useRefuel`): SwapRouter02 multicall [exactInputSingle(recipient = address(2)), unwrapWETH9], run from the Transfers drawer after arrival (record.refuel). `lib/routes.ts` computes the route options and badges; ETAs are Circle guidance, gas is planning units (`useGasUsd`). `SlippageControl`/`lib/slippage.ts` shared by both swap tools. Verified offline: forward fee endpoint, burn-with-hook encoding (reverts at allowance), refuel multicall (reverts at STF on unfunded account). Not verified: a funded Auto-claim or refuel round trip.
- Gasless claim (`lib/aa.ts`, `hooks/useGaslessClaim.ts`, `GaslessClaimToggle`): optional ERC-4337 path for the CCTP bridge. With the toggle on, `depositForBurn` mints to the user's Circle smart account (same address on every chain, derived from the wallet), the record stores `gasless.account`, and `useBridgeFlow.claim` sends one sponsored user operation [receiveMessage or vault.claimToWallet, then USDC.transfer to the wallet] through a bundler and ERC-7677 paymaster set by `NEXT_PUBLIC_PAYMASTER_RPC_URL`. Hidden when unset. Not available for EURC or the vault option; Arc is off by default (`NEXT_PUBLIC_AA_CHAIN_IDS`). Verified offline up to bundler submission only: no sponsor key was available to run a real sponsored claim.
- Uniswap V3 (`lib/uniswap.ts`, `hooks/useUniswap.ts`, `UniswapSwapCard`): testnets only (Base, Arbitrum, Ethereum Sepolia). Addresses come from `NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES`, copied from Uniswap's deployments page and confirmed onchain (router and quoter factory() and WETH9() match). Quotes: factory.getPool per fee tier, skip empty pools, QuoterV2 simulate, best output wins. Swap: exact-amount approve, simulate, then SwapRouter02 `multicall(deadline, exactInputSingle[])` with recipient = connected wallet; one leg is a single swap, several legs are a batch (all or nothing). Native ETH is not wrapped (use WETH). Only ERC-20 pairs with a pool that has liquidity can be swapped.
- Activity (`lib/activity.ts`, `ActivityDrawer`): merges the CCTP bridge records and the Universal records, newest first, with samples (labelled Simulated) only when nothing real exists. RPC health (`hooks/useRpcHealth.ts`): one `getBlockNumber` per chain every 30 s, slow at 1.5 s, down at 6 s or on error; shown in `NetworkSwitcher`.
- Agent (`lib/agent.ts`, `AgentPage`): the local parser also handles balance questions (`action: 'balance'`) and `amountMode` all or half, which `AgentPage` resolves from the wallet's balance on the source chain (Arc keeps 0.1 USDC for gas). Gemini 'unknown' answers fall back to the local parser. `lib/agentHistory.ts` keeps the last 8 commands in localStorage.
- Risk scanner (`lib/risk.ts`, `RiskScanner`): rule-based checks, not an ML model. Critical findings need an acknowledgement before the parent allows the payment (PaymentCard, PayrollRiskGate, TreasuryNewProposal, VaultCard nominee, EscrowCreate). Payment history baseline comes from the explorer `tokentx` endpoint.
- Paystubs (`lib/paystub.ts`): fingerprint = keccak256 of canonical JSON of the payment facts; optional EIP-191 signature by the employee wallet; QR (package `qrcode`) points to the explorer transaction. Received payroll is recognised by a BatchSent event in the same transaction.

### Deployments

Fresh deployment on Arc Testnet (25 Dec 2026), also set in `.env` as `NEXT_PUBLIC_*`:
- ArcVault: 0x20cddcb361deb5d8564e0b6081f3b30737f1d26b (takes USDC, MessageTransmitterV2 and TokenMessengerV2 at construction; claim messages are bound to the token messenger and claimAndDeposit requires the vault as destinationCaller)
- InheritanceFactory (nominee locks): 0xa729f4767969eca3c594751bb4e1a25443d4e927
- TreasuryFactory: 0x9c167615387935bfa241eb84f2f0b1dd1a44e0fd
- BatchPayment (Multi Payment, Payroll): 0xd9089a294c47ab2be9f36de6c4c7466b693fa589
- MilestoneEscrow: 0x09147a12868718aaf24e4d1070bb50a2efdca9bb
- PredictEscrow: 0xd0309483dec61cf54b6bb05d96625061fbe977e8 (deploy block 79231729, owner and admin 0x1607aEcf882667AeF14204bd50C7815A3A8d4552, operator 0xcc12f71b73AF602a5783AA9CD272e9B4163Fed8a)
- Only the Predict escrow has an owner. The others have no admin role. Analytics is a frontend feature with no contract.
- Deployment records are in `contracts/contract-metadata/`; review notes in `docs/security-review.md`; hosting steps in `docs/deployment-plan.md`.



## Tech Stack

- Frontend: Next.js 16 (App Router, webpack), React 19, TypeScript, Tailwind CSS. The whole dApp is one client-side app: `src/app/layout.tsx` (metadata, globals.css), `src/app/page.tsx` -> `client-root.tsx` (next/dynamic, ssr: false) -> `providers.tsx` (wagmi, React Query, ConnectKit, Sonner, the Arc Studio watermark) -> `src/App.tsx`. Views are still `?view=` query routes inside `App.tsx`. Env vars are `NEXT_PUBLIC_*` (each named in full, since Next only inlines static references); server secrets are never prefixed. `next.config.mjs` holds the dev-only `/api/predict` rewrite, `allowedDevOrigins` for the Arc Studio preview, webpack aliases for optional wallet-SDK packages, and `NEXT_OUTPUT=export` for the static build (`out/`). `next build` runs TypeScript 7 through Next 16.2+.
- Web3: wagmi v2, viem v2, ConnectKit
- Contracts: Solidity 0.8.28 + Foundry. Sources in `contracts/`, unit tests in `contracts/test/*.t.sol`. Build with `bun run contracts:build` (`forge build`), test with `bun run contracts:test` (`forge test`).
- Wallet: injected (MetaMask, etc.)
- Chain: Arc Testnet (Chain ID: 5042002, imported from `viem/chains`)
- Token: USDC (6 decimals) (Address: 0x3600000000000000000000000000000000000000, Chain: Arc Testnet)
- Toasts: Sonner

## Key Files

- `src/App.tsx` - Layout shell (top bar, tabs, history, claim modal)
- `src/hooks/useBridgeFlow.ts` - approve, burn, attestation polling, claim
- `src/lib/` - networks, ABIs, Iris client, history store, tx helpers
- `contracts/ArcVault.sol` - time-locked vault
- `src/components/` - UI components
- `src/config.ts` - wagmi config (chains, connectors, transports)

## Share links

- Starter apps already ship `getShareBase`, `buildShareLink` and `installShareSync` in `src/lib/share.ts`; import them instead of rewriting them.
- Keep shareable state in the URL path or query, not in the `#fragment`.
- Never put a secret (private key, claim secret, seed phrase, session token, API key) in the URL path or query, encoded or not: every in-app path and query is mirrored to the visitor's studio.arc.io address bar and browser history and reaches servers. A bearer claim secret goes only in the `#fragment` appended to the share link (`` `${await buildShareLink('/claim')}#${secret}` ``) and is read from `location.hash` on load. A link to the app's own share URL shown inside the app must be copy-only or open in a new tab with `target="_blank" rel="noopener noreferrer"`.
- Build every link a user copies or sends with `buildShareLink()` from `src/lib/share.ts`.
- Keep the `installShareSync()` call in `src/app/providers.tsx` when editing it; it keeps the Studio address bar in step with in-app navigation.
- Navigate inside the app with relative links.

## To Run

```bash
bun install
bun run dev   # scripts/dev.ts: starts `next dev` and accepts the Vite-style --host/--port/--strictPort flags Arc Studio's preview restart appends
```

## Predict.live

- Additive module. Frontend in `src/predict/` (PredictPage, Markets, UsdcBetSheet, UsdcPanels, UsdcDashboard, UsdcAdmin, AdminPanel), backend in `server/predict/` (Bun + Postgres, tables prefixed `predict_`). Existing pages were only touched to add the `predict` view (Hero button, App routing, Next.js dev-only `/api/predict` rewrite).
- USDC only. Predictions are staked in real Arc Testnet USDC in the `PredictEscrow` contract listed under Deployments (3% fee, stake 0.1 to 100 USDC). The sandbox runs the backend (`bun run predict:server`) against a local Postgres container (`predict-pg`, port 5433); the sandbox `.env` `DATABASE_URL` points at it.
- One chain config, `src/predict/chainConfig.ts`, resolves every network, USDC, explorer and escrow setting from env for both the browser (`NEXT_PUBLIC_` prefix, `chainEnv.ts`) and the server (`server/predict/chain.ts`). Switching networks later is an env change.
- Round identity is (lane, epoch): lane = asset x 5/10/15 minutes, idx = floor(time / duration). The contract derives the times; it needs no registration. The server's `usdcSync.ts` (operator key in server `.env` only) posts `lockRound` with the entry price and `settleRound` with the exit price from the stored real Coinbase ticks, only for rounds that have stakes. `usdcIndexer.ts` mirrors contract events into `predict_usdc_*` tables (2,000-block chunks). Refunds (no opposition, tie, stale after 1 hour) are claimed by the user with a Claim button; nothing is pushed.
- Prices are real (Coinbase primary, Kraken cross-check). If prices are stale or the exchanges disagree by more than 1%, new predictions are refused and the operator does not post prices. There is no simulated price anywhere in production code.
- `interfaces.ts` keeps the seams (`PriceFeed`, `WalletLedger`, `RoundSettlement`). Checks: `server/predict/selftest.ts` (virtual-points tables) and `server/predict/usdc-e2e.ts` (local anvil chain end to end), `server/predict/usdc-live.ts` (real Arc Testnet round with throwaway wallets).
- Predict.live layout: one row of small buttons (icon-only BTC/ETH dropdown, Info, My predictions, Admin for admins); there is no Markets tab or info strip. Below it the candlestick chart (watermarked "Powered by Coinbase / Tranzactra") with the small timeframe and indicator buttons directly under it, then the staking section (round-length picker, pools, UP/DOWN buttons with the countdown inside) with the Order Book / Depth / Trades / Network tabs right under the stake buttons. Info replaces the chart when open. Candles are merged into `localStorage` (`market/candleCache.ts`, saved every 30s and when the page hides) so a reload keeps the history. The Transfers drawer on Bridge & Swap is a half-width glass slide-over.
- API base: `src/predict/api.ts` tries `NEXT_PUBLIC_PREDICT_API_URL` first; in dev/preview it falls back to the relative `/api/predict` proxy when that server is down or blocks the origin (status shown by `useApiStatus`). No data is ever invented.
- Hosting outside the preview: `NEXT_PUBLIC_PREDICT_API_URL` (browser) points the app at the server; the server reads `PREDICT_HOST`, `PORT`/`PREDICT_PORT` and `PREDICT_CORS_ORIGINS` and answers CORS preflights. See `docs/predict-hosting.md`. `bun run build:client` builds without the Gemini key and checks the bundle for secrets.
- Hosting: the backend and its Postgres run on Railway (backend-only image `Dockerfile.backend`, config `railway.json`); the frontend is a static export hosted separately and calls the backend through `NEXT_PUBLIC_PREDICT_API_URL` (CORS: `PREDICT_CORS_ORIGINS`). The root `Dockerfile` still builds frontend and backend into one image (`server/predict/static.ts` serves `out/` when `PREDICT_STATIC_DIR` is set) for single-service hosts. Steps in `docs/deployment-plan.md`.
- Run: Postgres container `predict-pg` (port 5433), then `bun run predict:server`. Not part of the static frontend deploy.

- Predict.live market data: `src/predict/market/` (Coinbase REST/WebSocket provider, indicators, lightweight-charts candlestick chart, order book, depth, trades). Server reference data: `server/predict/marketinfo.ts` (CoinGecko, Coinbase currencies). Dependency added: `lightweight-charts`.



## Memecoin launchpad (Arc Testnet)

- Contract `MemeLaunchpad` at `0xf022d4f4f4ab622403a1e8b034b27a988e8e1a2c` (deploy block 80354968). Owner and fee recipient `0x1607aEcf882667AeF14204bd50C7815A3A8d4552` (assumed from the earlier owner wallet; change with `setFeeRecipient` / ownership transfer). USDC ERC-20 view only, 6 decimals; tokens have 18 decimals and a fixed 1B supply.
- Curve: virtual 170 USDC and 1.073B tokens, 800M sold on the curve, graduation at about 498 USDC collected, fees 1% trade, 2% graduation, 0.3% pool, 1 USDC to launch. Owner can pause new launches and set fees within caps; it cannot stop trading or touch funds.
- Review: balanced review clean, Slither only timestamp notes, 224 Foundry tests pass. Not a substitute for a paid audit.
- Server: `server/launchpad` (`bun run launchpad:server`, port 3002, database `launchpad` in the local Postgres container). `bun run launchpad:e2e` runs a full local-chain test. Hosting: `docs/launchpad-hosting.md`, `Dockerfile.launchpad`, `railway.launchpad.json`.
- Frontend: `src/launchpad/*`, opened from the home button or `?view=launchpad` (`&coin=0x...` for a coin). Dev proxy `/api/launchpad` in `next.config.mjs`.
- Known limits: the first-minute buy cap is per wallet (many wallets get around it); a creator's first buy is capped at about 2 USDC; images are stored in Postgres; USDC issuer blocklisting of the contract would freeze funds.
- Not yet run against real Arc USDC with a funded wallet; only the local-chain test and unit tests.
