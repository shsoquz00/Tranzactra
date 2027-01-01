# Memecoin launchpad on Arc: what it takes

Scope: a pump.fun-style app on Arc Testnet. Anyone creates a token, it trades on a bonding curve priced in USDC, and when it reaches a target it "graduates" to a normal pool. Testnet only until you do your own review and mainnet deploy (Arc Studio never deploys to mainnet for you).

## 1. How it works

1. **Create:** a creator pays a small USDC fee, enters a name, symbol, image and description. A factory deploys a plain ERC-20 with a fixed supply (for example 1 billion, 18 decimals), no owner, no mint, no pause, no hooks. All of it goes to the bonding curve.
2. **Trade:** buyers pay USDC and receive tokens along a curve (constant product with virtual reserves, like pump.fun). Sellers return tokens for USDC. Each trade pays a fee. Price rises as more is bought.
3. **Graduate:** when the curve has collected a target amount of USDC, trading on the curve stops. The remaining tokens and the collected USDC seed a pool, and the LP position is burned or locked so nobody can pull it.
4. **Explore:** a site lists new, trending and about-to-graduate coins, with a chart, trades list, holders and a trade box.

## 2. Decisions I need from you

| Decision | Why it matters |
| --- | --- |
| Curve shape, supply, target size | Sets starting price, how fast it pumps, how much USDC graduation needs. On a testnet a small target (hundreds of USDC) is more usable than pump.fun's. |
| Fees: creation, trade, graduation, who gets them | Needs a fee recipient wallet that is yours. The shared platform wallet must never be the treasury. |
| Graduation target | See blocker 1: there is no known DEX on Arc to graduate into. Either I build a small built-in pool, or you tell me which DEX exists. |
| Owner/admin wallets | One address you control for admin (fee withdrawal, pause of new launches). Never share its key in chat. |
| Moderation policy | Hide or delist tokens, takedown for illegal or impersonating content. |
| Image and metadata storage | Pinned IPFS or an object store. You create the account; the key goes in `.env` or Railway. |

## 3. What I can do

- **Contracts (Solidity, Foundry):** token, factory, bonding-curve market, built-in graduation pool, fee handling, events. I also write unit, fuzz and invariant tests, run a security review and static analysis, and fix findings.
- **Deploy to Arc Testnet** with the platform tooling, using your owner and fee addresses as constructor arguments, then read back the settings onchain.
- **Backend:** an event indexer into Postgres (tokens, trades, holders), a REST API, OHLC candles built from trades, rate limits, image upload endpoint and a basic report/delist flow. It reuses the existing Bun backend patterns and can run as a second Railway service.
- **Frontend in the existing app:** Explore (new, trending, graduating), coin page with `lightweight-charts` (already in the project), buy/sell box with slippage, Create-coin form, My coins and portfolio, activity feed. Wallet connect, USDC balance and transactions use the app's current wallet stack.
- **Docs and config:** env templates, Railway config, deployment plan, tests for the frontend build.
- **Funding for testing:** I can drip testnet USDC to a wallet if you agree (the faucet tool is limited per day).

## 4. What only you can do

- Choose the parameters and the moderation policy above.
- Provide your owner/admin/fee wallet addresses (addresses only, never keys).
- Create accounts: image storage, a node provider for a dedicated Arc Testnet RPC (strongly recommended), and Railway (already chosen). Add their secrets to `.env` and Railway yourself.
- Push to GitHub and click deploy on Railway and your static host.
- Get legal advice for your jurisdiction before any public launch, and a third-party audit plus your own mainnet deploy for anything with real money.
- Operate it: monitor the indexer, respond to takedown reports, keep the RPC and database paid up.

## 5. Blockers and challenges

1. **No DEX to graduate into.** The project's chain registry lists no AMM or DEX on Arc (only CCTP and Gateway), and the existing Uniswap tab covers other chains. I haven't searched beyond that registry. The safe default is a small constant-product pool I write, test and review as part of the launchpad. A pool nobody else knows about means no outside liquidity or aggregator routing.
2. **USDC specifics on Arc.** USDC is both the gas token and an ERC-20. The contracts must use only the ERC-20 view (6 decimals) and never mix in the native balance. An issuer blocklist of a contract address would freeze everything held there; this is an accepted issuer-trust risk, documented in each contract.
3. **Math and exploit surface.** Rounding at 6 decimals vs 18-decimal tokens, price manipulation, sandwiching, first-block sniping, and reentrancy on buy/sell. Needs max-buy limits in early blocks, minimum-out checks, invariant tests on reserves, and a thorough review round. No review replaces a paid audit.
4. **Abuse.** Launchpads attract scams, impersonation of brands, illegal or explicit images and spam launches. Even on a testnet you need rate limits per wallet, image checks and a delist tool. On mainnet this is also a legal risk (securities, gambling, consumer protection) that varies by country.
5. **Testnet realism.** Testnet USDC has no value and is faucet-limited, so volume will be thin or botted unless you seed it. Charts and "trending" need enough trades to look alive.
6. **RPC and indexing load.** Many tokens means many event logs. The public Arc RPC already rate-limited the current backend, so a dedicated RPC is close to required. The indexer must start from the factory's deploy block, never from block 0.
7. **Realtime.** The current backend has no WebSocket; the first version can poll every few seconds. Live-feeling charts and a trades ticker are better with SSE or WebSockets, which I can add.
8. **Hosting limits.** Railway's free plan ($5 monthly credit, services sleep when idle, 3 services per project) is tight for an indexer plus API plus the existing backend, and a trades table grows fast. Plan for Hobby ($5 a month) or more.
9. **Image and metadata.** Pinning, size limits and content checks cost Here is the English prompt you can use: "I want to implement a pump .fun-style memecoin exploration and trading feature natively on the Arc blockchain. Please provide a detailed breakdown of what I need, what you can handle, what manual steps I must take, and any potential blockers or challenges we might face and need keys; metadata should be hashed and referenced from the token so it can't be swapped silently.
10. **Mainnet.** Arc Studio can write and test the code but will not deploy to or transact on mainnet. You would review, deploy and operate that yourself.

## 6. Suggested phases

1. **Spec and parameters** (you decide the table in section 2). I write a short design doc.
2. **Contracts + tests + review** on Arc Testnet, with a built-in graduation pool.
3. **Indexer + API** (second Railway service, own RPC).
4. **Frontend:** Explore, coin page, create, trade, portfolio.
5. **Hardening:** rate limits, moderation, monitoring, docs, deploy plan.
6. **Public testnet beta**, then your decision on audit and mainnet.

Rough effort: phases 1 to 4 are several focused sessions of work; phase 5 and the review/fix loops are where most of the time goes.
