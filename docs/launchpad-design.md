# Launchpad design (Arc Testnet)

Two contracts: `MemeToken` (plain ERC-20, fixed supply) and `MemeLaunchpad` (factory + bonding curve + built-in pool). All money is the USDC ERC-20 view (6 decimals). Tokens are 18 decimals.

## Parameters (constructor, validated, immutable)

| Name | Default | Meaning |
| --- | --- | --- |
| usdc | Arc Testnet USDC | quote asset (ERC-20 view only) |
| owner | your admin wallet | `Ownable2Step` owner |
| feeRecipient | your admin wallet | receives protocol fees |
| createFee | 1,000,000 (1 USDC) | paid per launch |
| tradeFeeBps | 100 (1%) | curve trades, charged on USDC |
| graduationFeeBps | 200 (2%) | of the USDC collected at graduation |
| poolFeeBps | 30 (0.3%) | pool swaps, stays in pool reserves |
| virtualUsdc | 170,000,000 (170 USDC) | virtual USDC reserve |
| virtualTokens | 1,073,000,000e18 | virtual token reserve |
| curveTokens | 800,000,000e18 | tokens sold on the curve |
| createCooldown | 30 seconds | min gap between launches per creator |
| earlyWindow | 60 seconds | anti-sniping window after a launch |
| earlyCapBps | 200 | max share of curveTokens one wallet may buy in the window |

Constants: `TOTAL_SUPPLY = 1,000,000,000e18`. Pool seed tokens = `TOTAL_SUPPLY - curveTokens`.

## Token

`MemeToken(name, symbol, metadataURI, metadataHash, launchpad)`: mints `TOTAL_SUPPLY` to the launchpad once, no owner, no mint, no burn function, no pause, no hooks, no transfer fees. Stores `metadataHash` (immutable bytes32) and `metadataURI` (set once). Launchpad is the only creator.

## Curve

Per token: `usdcReserve` (real USDC held for the curve), `tokenReserve` (real tokens left on the curve, starts at `curveTokens`), `graduated`, `creator`, `createdAt`.
Virtual reserves: `x = virtualUsdc + usdcReserve`, `y = virtualTokens - (curveTokens - tokenReserve)`. Constant product.

- **Buy** `buy(token, maxUsdcIn, minTokensOut, deadline)`: `fee = gross * tradeFeeBps / 10000` (floor), `net = gross - fee`, `out = y * net / (x + net)` (floor). If `out >= tokenReserve`, buy exactly `tokenReserve`: `netNeeded = ceil(x * tokenReserve / (y - tokenReserve))`, `gross = ceil(netNeeded * 10000 / (10000 - tradeFeeBps))`, pull only that gross (no refund needed). Revert if `out < minTokensOut`. The buy that empties the curve graduates it in the same transaction.
- **Sell** `sell(token, tokensIn, minUsdcOut, deadline)`: `grossOut = x * tokensIn / (y + tokensIn)` (floor), `fee = grossOut * tradeFeeBps / 10000`, seller gets `grossOut - fee`. Revert if below `minUsdcOut` or `grossOut > usdcReserve`.
- **Early cap:** while `block.timestamp < createdAt + earlyWindow`, a wallet's cumulative curve purchases of that token may not exceed `curveTokens * earlyCapBps / 10000`; revert `EarlyBuyCap`.
- Rounding always favours the curve. Fees accrue in `accruedFees` and are paid to `feeRecipient` by `withdrawFees()` (callable by anyone).

## Graduation (built-in pool)

When `tokenReserve == 0`: `fee = usdcReserve * graduationFeeBps / 10000` goes to `accruedFees`; the rest of `usdcReserve` plus `TOTAL_SUPPLY - curveTokens` tokens seed a constant-product pool stored in the launchpad. There is no function to remove liquidity, so the liquidity is permanently locked. `graduated = true`; curve buy/sell revert afterwards.
Pool swaps: `poolBuy(token, usdcIn, minTokensOut, deadline)` and `poolSell(token, tokensIn, minUsdcOut, deadline)`, Uniswap-V2 style with `poolFeeBps` kept in the reserves; reserves are updated from the actual amounts.

## Launching

`createToken(name, symbol, metadataURI, metadataHash, initialBuyUsdc)`: pays `createFee` (to `accruedFees`), enforces `createCooldown` per sender, name 1 to 32 bytes, symbol 1 to 10 bytes, URI at most 200 bytes, non-zero hash, launches not paused. If `initialBuyUsdc > 0` the creator buys in the same call (same early cap). Emits `TokenCreated`.

## Admin (owner only)

`setFeeRecipient`, `setLaunchesPaused(bool)`, `setCreateFee`, `setTradeFeeBps` (max 300), `setGraduationFeeBps` (max 500). The owner can never touch curve or pool funds, cannot pause trading, and cannot stop a sell. Moderation (hide or delist) is off-chain in the API and app.

## Events

- `TokenCreated(token indexed, creator indexed, name, symbol, metadataURI, metadataHash, createdAt)`
- `Trade(token indexed, trader indexed, isBuy, usdcAmount, tokenAmount, fee, usdcReserve, tokenReserve, timestamp)`: usdcAmount is gross for buys and gross-out for sells; reserves are the real reserves after the trade
- `Graduated(token indexed, poolUsdc, poolTokens, graduationFee)`
- `PoolSwap(token indexed, trader indexed, isBuy, usdcAmount, tokenAmount, poolUsdc, poolTokens, timestamp)`

## Views

`curveOf(token)`, `poolOf(token)`, `quoteBuy(token, usdcIn) returns (usdcUsed, tokensOut, fee, graduates)`, `quoteSell(token, tokensIn) returns (usdcOut, fee)`, `poolQuoteBuy`, `poolQuoteSell`, `priceOf(token)` (USDC per whole token, 18-decimal fixed point), `allTokensLength`, `tokenAt(i)`.

## Safety rules

- `ReentrancyGuard` on every state-changing function; checks-effects-interactions.
- `SafeERC20` for USDC; amounts in USDC are ERC-20 units only. Never read or send native value.
- Solvency invariant: the launchpad's USDC balance is at least the sum of all `usdcReserve`, all pool USDC and `accruedFees`.
- Accepted issuer-trust risk: if the USDC issuer blocklists the launchpad, trades and withdrawals freeze. Document in the contract.
