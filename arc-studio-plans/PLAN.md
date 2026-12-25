## Implementation Plan: Tranzactra Bridge & Swap Hub v2

### Summary
Restructure the existing "Bridge & Swap" section of Tranzactra (testnet-only dApp for moving USDC or EURC between Arc, Ethereum, Arbitrum and Base testnets) into a routing-aware hub: an intent bar that recommends a tool, a Best Route and gas comparison, shared slippage presets with fee breakdown, destination gas refuel, a recipient selector (My Wallet or Custom Address), a transfer progress drawer, and an optional one-click Auto-claim through Circle's Forwarding Service. Everything stays testnet only.

Decisions from the user:
- Vault: the Arc Vault is NOT in the recipient selector (My Wallet and Custom Address only). Depositing stays a separate step on the Vault page.
- Forwarding fee: deducted from the amount that arrives (about 0.06 USDC live on testnet plus the fast-transfer fee when Fast is chosen), quoted live before confirming. No fee-paying burn contract or signed quote.
- Refuel: Uniswap swap of USDC into native gas as a second wallet step after arrival. Not offered on Arc (USDC is the gas token). Needs a little gas on the destination.
- Claim mode: manual claim is the default. Auto-claim (Circle relayer) and the existing paymaster "Gasless claim" are optional switches, Auto-claim listed first. They are mutually exclusive.

### Architecture
- Blockchain: Arc Testnet, Ethereum Sepolia, Arbitrum Sepolia, Base Sepolia (Optimism not routable). Testnet only.
- Contracts: no new contracts; existing app contracts untouched. New calls on existing third-party contracts:
  - Circle TokenMessengerV2 `depositForBurnWithHook(amount, destinationDomain, mintRecipient, burnToken, destinationCaller, maxFee, minFinalityThreshold, hookData)` with static hook data `0x636374702d666f72776172640000000000000000000000000000000000000000` (cctp-forward, version 0, length 0). Forwarding Service is a supported destination on Arc, Arbitrum, Base, Ethereum (and their testnets). Fee quote: `GET https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/{src}/{dst}?forward=true` returns per-tier `minimumFee` (bps) and `forwardFee` low/med/high (USDC base units); use med or higher; maxFee must cover protocol fee plus forward fee or the transfer silently becomes Standard + forwarding. Status via `GET /v2/messages/{srcDomain}?transactionHash=` fields `forwardState` (PENDING, FAILED, ...) and `forwardTxHash`.
  - Uniswap SwapRouter02 `multicall(deadline, [exactInputSingle(recipient = router address(2)), unwrapWETH9(min, recipient)])` for refuel (addresses already in VITE_UNISWAP_V3_TESTNET_ADDRESSES).
- Frontend: React + Tailwind glass styling, wagmi/viem, React Query, Circle App Kit for EURC. New components: IntentBar, RouteComparison, GasEstimator, SlippageControl, RecipientSelector, ProgressDrawer, refuel panel.
- Wallet: ConnectKit (unchanged).

Rules the build must enforce:
- Auto-claim, paymaster gasless and custom-recipient-with-gasless cannot be combined. Auto-claim + custom recipient is allowed. Refuel requires My Wallet and is hidden on Arc and with gasless.
- Custom address: existing RiskScanner/useRiskScan; critical findings require acknowledgement. Burns to a custom recipient use an open destinationCaller so the user can submit the claim (funds can only go to the recipient).
- EURC keeps Circle's own relayer (CCTPx); Custom Address is USDC-only in the first pass.
- ETAs are Circle's documented guidance, labelled as estimates. Destination claim gas is a labelled planning figure.
- Refuel is shown only if a WETH pool with liquidity exists on the destination at runtime.
- No guessed addresses: values come from .env, the facts registry, or Circle/Uniswap docs.

### Files to Create/Modify
1. src/lib/intent.ts: pure function (from chain, to chain, token in, token out) -> recommended tool + reason.
2. src/components/IntentBar.tsx: route selector at the top of the hub with a "Suggested: ..." chip that switches the tab; a manual tab choice sticks until the intent changes.
3. src/components/BridgeHub.tsx (modify): host intent bar, "Transfers" badge button, ProgressDrawer; pass initial values to each tool.
4. src/lib/forward.ts: hook data constant, forward-fee quote helper, burn-with-hook builder with a maxFee covering both fees.
5. src/lib/abis.ts (modify): add depositForBurnWithHook.
6. src/lib/iris.ts (modify): parse forwardState/forwardTxHash; fetch forward fee tiers.
7. src/lib/history.ts (modify): record fields recipient?, autoClaim?, refuel? ({bps, done, tx}); validate on load.
8. src/hooks/useBridgeFlow.ts (modify): bridge() accepts recipient and autoClaim; custom recipient sets mintRecipient with open destinationCaller; autoClaim sends the hook burn; poll marks record minted when forwardTxHash appears and failed on FAILED; existing manual and gasless claim code unchanged.
9. src/lib/routes.ts + src/hooks/useRouteOptions.ts: options CCTP Standard, CCTP Fast, and each with Auto-claim; net output, ETA, source gas, destination gas, USD totals; badges Fastest, Cheapest, Best net.
10. src/components/RouteComparison.tsx: option list with badges and a select action that sets speed and Auto-claim.
11. src/hooks/useDestGas.ts + src/components/GasEstimator.tsx: source gas, destination claim gas (planning figure), USD equivalents (public ETH reference quote; Arc gas as USDC); hosts the gas top-up (refuel) toggle.
12. src/lib/refuel.ts: swap-and-unwrap call builder, WETH pool/quote check, minimum-received guard.
13. src/components/RefuelPanel.tsx: fraction presets 2/5/10 percent capped at 25 percent; second step appears in the drawer once the record is minted; checks destination native balance first.
14. src/components/SlippageControl.tsx: presets 0.1%, 0.5%, 1.0%, Auto (0.5% for USDC/EURC pairs, 1.0% otherwise); shared fee-breakdown block with minimum guaranteed output.
15. src/components/UniversalSwapCard.tsx and src/components/UniswapSwapCard.tsx (modify): use SlippageControl and the fee breakdown (pool fee, router or forward fee, network gas, minimum received).
16. src/components/RecipientSelector.tsx: My Wallet / Custom Address control replacing the helper text in the "To" panel; address validation, risk scan, acknowledgement.
17. src/components/BridgeCard.tsx (modify): wire recipient selector, Auto-claim and gasless switches, route comparison, gas estimator, refuel; remove inline trackers and open the drawer on submit; keep existing balance, fee, EURC and validation logic.
18. src/components/ProgressDrawer.tsx: collapsible drawer hosting ProgressTracker and EurcProgress, claim buttons, Auto-claim status, refuel step, explorer links; header badge shows in-flight count.
19. src/components/ClaimModal.tsx (modify): copy for custom recipients and a refuel prompt after a claim.
20. src/App.tsx (modify): drawer state; History badge reflects in-flight transfers.
21. README.md and AGENTS.md: document Auto-claim, refuel, recipient options, estimates.

### Build Sequence
1. Foundation: depositForBurnWithHook ABI, Iris forward fee and state parsing, forward.ts, routes.ts. Check against Circle's live fee endpoint (forward=true) and by encoding/simulating the burn. Typecheck.
2. Progress drawer: move trackers into ProgressDrawer plus the badge (behavior-neutral first change).
3. Recipient selector and custom recipient: selector, open destinationCaller, record fields with validation; self claims keep working exactly as now.
4. Auto-claim: hook burn from useBridgeFlow, poll for forwardTxHash/forwardState, live forward fee display, mutual-exclusion rules with clear messages.
5. Route comparison and gas estimator: options, badges, destination gas planning figures, USD equivalents, net-output math.
6. Slippage and fee breakdown: shared control; update both swap tools.
7. Refuel: call builder, runtime pool check and quote, post-arrival step in the drawer, minimum-received guard; simulate router multicall to confirm it reaches the transfer step; confirm unwrapWETH9 on the deployed routers.
8. Intent bar: routing function and bar, tab auto-switch with manual override, prefill for the tools.
9. Docs and final checks: README, AGENTS.md, lint, typecheck, production build.

### Done When
- [ ] One section with three tabs and an intent bar that recommends and switches the tool; a manual tab pick is respected.
- [ ] Cross-chain USDC route comparison shows each option with net output, ETA and costs, with Fastest, Cheapest and Best net badges that update with amount and chains.
- [ ] Estimator shows source gas, destination gas and USD equivalents, plus a gas top-up (refuel) toggle hidden on Arc and when no usable pool exists.
- [ ] Slippage presets 0.1%, 0.5%, 1.0%, Auto work in both swap tools with a fee breakdown and minimum guaranteed output.
- [ ] "To" panel offers My Wallet and Custom Address; the custom address is risk-scanned; invalid or critical entries cannot proceed unacknowledged.
- [ ] Auto-claim sends a hook burn, shows the live forward fee, and completes with no destination signature; manual and gasless claims still work when it is off.
- [ ] Transfer progress, claims and the refuel step live in the drawer; the form has no inline tracker; the badge counts in-flight transfers.
- [ ] Lint, typecheck and production build pass; README and AGENTS.md updated.
- [ ] Everything labelled testnet only; final report states which pieces were verified offline (fee endpoint, burn encoding, router simulation) and which need a funded wallet (full Auto-claim and refuel round trips).

## Ready to build?
