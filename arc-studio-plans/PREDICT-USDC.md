## Implementation Plan: Predict.live Arc Testnet USDC mode

### Summary
Adds a second way to play Predict.live. Alongside virtual points, players can stake real Arc Testnet USDC through a new escrow contract. Rounds settle with the live Coinbase price and refunds are claimable. Everything stays on Arc Testnet; chain settings come from env variables so a later move to mainnet changes values, not code.

Decisions from the user: fee stays 3% of the losing side in both modes; contract owner is the user's own wallet address (ask before deploying; never the shared platform wallet); refunds are a Claim Refund button only (plus a permissionless stale-round refund); operator key is generated in the sandbox, kept only in server .env (never printed), and funded from the testnet faucet with the user's consent.

### Architecture
- Blockchain: Arc Testnet (5042002). USDC is the 6-decimal token from the chain registry. Gas is USDC too.
- Contract: new PredictEscrow. Rounds are identified by (lane = asset + duration, epoch idx); the contract derives lock and end times itself, so no round registration is needed and only rounds with predictions cost the operator gas. predict(lane, idx, side, amount) pulls exact USDC, only during the open round, closes 3 s before the lock, one prediction per user per round. The operator key posts lockRound (entry price) and settleRound (exit price), prices as integers scaled by 1e8. Winners get stake plus their share of the losing pool minus 3%; fees accrue in the contract and only the owner can withdraw the accrued amount. A lock with an empty side makes the round Refunded (Nobody took the other side); a tie also refunds. claim(lane, idx) returns exact stakes or pays winners, once. refundStale is callable by anyone 1 hour after the end if the operator never settled. Operator or owner can pause new predictions; only the owner can unpause; claims always work. Full security review, unit, fuzz and invariant tests and static analysis before deploy.
- Server: additive tables only (predict_usdc_rounds, predict_usdc_predictions, predict_chain_cursor); the virtual-points tables are untouched. A settler loop posts lock and settle prices from the stored feed ticks, checking on-chain state first (idempotent, ordered nonces). An indexer reads contract events in chunks of up to 2000 blocks into the database. New routes under /api/predict/usdc. Admin Pause also pauses the contract.
- Frontend: Virtual points / Arc Testnet USDC toggle with a persistent Arc Testnet USDC badge; live wallet USDC balance; network switch prompt; approve then stake with Approving, Confirming, Placed, Failed states and explorer links built from config; My predictions gets USDC columns and Claim buttons.
- Wallet: ConnectKit and wagmi.

Rules: one shared env-driven src/predict/chainConfig.ts (network, chainId, rpcUrl, usdcContractAddress, decimals, blockExplorerUrl, escrowContractAddress) used by browser and server, Arc Testnet defaults, comments only for mainnet, no mainnet values written. No balance, price or hash is invented; a failing wallet, RPC or price feed shows an error and disables staking. The operator posts prices on chain (a trust assumption, labelled); a real oracle or multi-signer is needed before mainnet use.

### Files to Create/Modify
1. contracts/PredictEscrow.sol (new)
2. contracts/test/PredictEscrow.*.t.sol and contracts/test-helpers/ (new): unit, fuzz, invariant, malicious-token reentrancy tests
3. src/predict/chainConfig.ts (new): shared env-driven chain and contract config
4. src/predict/usdcAbi.ts (new)
5. server/predict/chain.ts (new): viem clients and operator signer from the shared config
6. server/predict/usdcSync.ts (new): lock and settle poster
7. server/predict/usdcIndexer.ts (new): event indexer
8. server/predict/usdc.ts (new): queries for USDC rounds, pools, predictions
9. server/predict/db.ts (modify, additive): new tables
10. server/predict/http.ts, server/predict/index.ts (modify): new routes, start settler and indexer
11. server/predict/service.ts, server/predict/scheduler.ts (modify, minimal): public state gains a usdc block, admin gains chain status, Pause also pauses the contract
12. scripts/predict-operator.ts (new): generate operator key into .env, print only the address
13. src/predict/useUsdc.ts (new): balance, allowance, network check, approve/stake/claim with transaction states
14. src/predict/UsdcBetSheet.tsx, ModeSwitch.tsx, TxStatus.tsx (new)
15. src/predict/Markets.tsx, PredictPage.tsx, Dashboard.tsx, AdminPanel.tsx, types.ts, usePredict.ts (modify): mode toggle, USDC bet sheet, round results (entry, settlement price, fee, payout), USDC history with Claim buttons, operator status
16. .env, src/vite-env.d.ts, README.md, AGENTS.md (modify)

### Build Sequence
1. Write PredictEscrow, run the security review, static analysis and full test suite, fix every finding.
2. Ask the user for the owner address. Generate the operator key without printing it, fund it from the faucet, deploy to Arc Testnet, store the escrow address and deploy block in .env.
3. Add chainConfig.ts, chain.ts and the additive database migration.
4. Add the settler and indexer and verify end to end on a local test chain with a funded test wallet: both sides, settle, one-sided refund, tie, stale round, claims.
5. Add the USDC API routes, the usdc state block, admin chain status and on-chain Pause.
6. Add the frontend: mode toggle and badge, USDC bet sheet with approve and stake states, balance and network prompt, claims, history and result views.
7. Confirm virtual mode and existing pages are unchanged; lint, typecheck, production build. With consent, run one live Arc Testnet round with a throwaway wallet.
8. Update README and AGENTS.md.

### Done When
- [ ] PredictEscrow passes its security review with no unresolved High or Critical findings and all tests pass.
- [ ] One env-driven config drives browser and server, Arc Testnet defaults, no mainnet values.
- [ ] A wallet sees its real Arc Testnet USDC balance, is prompted to switch network, and can approve and stake UP or DOWN with Approving, Confirming, Placed, Failed states and working explorer links.
- [ ] A round with an empty side shows Refunded: Nobody took the other side and the user can claim back exactly their stake; a tie also refunds.
- [ ] A completed round settles with the real Coinbase price and shows entry price, settlement price, the 3% fee and the USDC payout; winners can claim.
- [ ] A round the operator never settles becomes refundable after the timeout.
- [ ] My predictions shows USDC stake, payout, refund status and transaction links beside existing columns, with Claim buttons where they apply.
- [ ] The Arc Testnet USDC badge is always visible in USDC mode; Virtual points mode and all existing pages are unchanged.
- [ ] Lint, typecheck and the production build pass; docs updated.
