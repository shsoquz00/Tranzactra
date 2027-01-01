## Implementation Plan: Direct Uniswap V3 Swaps (no routing APIs)

### Summary
The existing Uniswap code already works without any routing API or aggregator. This plan turns it on, adds checks that the configured addresses are the real Uniswap contracts, and keeps the file layout the same.

### Architecture
- Chains: Base Sepolia (84532), Arbitrum Sepolia (421614), Ethereum Sepolia (11155111). No Uniswap is listed for Arc Testnet in the project's chain registry, so Arc swaps stay on the Universal swap (Circle App Kit).
- Trade path: browser reads the chain's RPC (Factory.getPool for four fee tiers, Pool.liquidity, QuoterV2.quoteExactInputSingle, best price wins); wallet approves the exact input amount to SwapRouter02; dry-run simulation; one SwapRouter02.multicall(deadline, [exactInputSingle...]). Recipient is always the user's wallet, deadline 20 minutes, amountOutMinimum from the chosen slippage.
- Not used: Universal Router, Uniswap routing API, 1inch or any aggregator. No trade data goes to a third-party server.
- Config: addresses come from NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES (JSON).
- Wallet: unchanged (ConnectKit and wagmi).

Official addresses (from Uniswap's deployment docs; re-verified onchain in build step 1):
- Base Sepolia: factory 0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24, QuoterV2 0xC5290058841028F1614F3A6F0F5816cAd0df5E27, SwapRouter02 0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4, WETH 0x4200000000000000000000000000000000000006
- Arbitrum Sepolia: factory 0x248AB79Bbb9bC29bB72f7Cd42F17e054Fc40188e, QuoterV2 0x2779a0CC1c3e0E44D2542EC3e79e3864Ae93Ef0B, SwapRouter02 0x101F443B4d1b059569D643917553c771E1b9663E, WETH 0x980B62Da83eFf3D4576C647993b0c1D7faf17c73
- Ethereum Sepolia: factory 0x0227628f3F023bb0B980b67D528571c95c6DaC1c, QuoterV2 0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3, SwapRouter02 0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E, WETH 0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14

### Files to Create/Modify
1. src/lib/uniswap.ts: replace the hard UNISWAP_LOCKED = true with a lock derived from config; add verifyDeployment() reading router.factory(), router.WETH9(), quoter.factory(), quoter.WETH9() and requiring a match.
2. src/hooks/useUniswap.ts: run verifyDeployment once per chain (cached) before quoting or swapping; refuse on mismatch. Keep exact approval, dry-run, deadline and minOut.
3. src/lib/uniswap.ts and src/components/BridgeHub.tsx: split the gas top-up lock from the swap lock.
4. src/components/UniswapSwapCard.tsx: clear "no pool with liquidity" state; show chosen fee tier next to the quote.
5. scripts/verify-uniswap.ts (new): read-only check of contracts, USDC/WETH pools in all tiers, sample quote.
6. Dockerfile and deploy/frontend.env.template: add NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES as a build setting.
7. .env: add the JSON for the three chains.
8. README.md and AGENTS.md: replace "locked" notes with how the direct path works.

### Build Sequence
1. Put the three addresses in .env; verify them onchain with the getters above; stop if any check fails.
2. Run scripts/verify-uniswap.ts to see which chains have real USDC/WETH liquidity.
3. Change uniswap.ts: derived lock, verifyDeployment, separate gas top-up lock.
4. Wire verification into useUniswap.ts and the card's messages; add a code check that no Uniswap file calls fetch.
5. Update Dockerfile, template and docs.
6. Run lint, typecheck and a static build; test on the Sepolia testnets with a funded wallet.

### Done When
- [ ] The three deployments verify onchain.
- [ ] A quote and a swap on at least one chain work with a funded wallet.
- [ ] Fee tier, minimum received and deadline show before signing.
- [ ] A wrong address in the env shows an error instead of trading.
- [ ] The Uniswap files make no HTTP calls.
- [ ] Universal bridge and CCTP bridge behave as before.

### Risks and manual steps
- Testnet pools often have no liquidity; the card then says "no pool". Seeding a pool is a separate plan.
- Funding: test ETH per chain for gas, test USDC from Circle's faucet.
- Single hop only; two-hop via WETH is possible later without an API.
- Not covered: native ETH swaps (use WETH) and Arc Testnet.
- Router and quoter getters were not read onchain in Plan mode; build step 1 does this first.
