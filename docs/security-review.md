# Security review: ArcVault changes and fresh deployment

Date: 25 Dec 2026. Network: Arc Testnet.

This is a best-effort review using automated analysis, a functional review and unit tests. It is not a substitute for a paid third-party audit before any mainnet use.

## Scope

- `ArcVault` was changed and reviewed in three rounds, then deployed fresh. 177 vault and nominee-lock tests pass (unit, fuzz, invariant, reentrancy).
- `InheritanceFactory`, `TreasuryFactory` (with `TreasuryMultisig`), `BatchPayment`, `MilestoneEscrow` and `PredictEscrow` were redeployed from unchanged source. They were not re-reviewed in this pass.

## Fixed in ArcVault

1. **Bridge-deposit messages are now bound to the canonical CCTP V2 token messenger.** The vault takes the token messenger address at construction and rejects any message whose header recipient is not that address. `claimAndDeposit` also requires that the caller's USDC balance rose by at least the claimed amount, so a mint of any other token cannot earn the bridge bonus.
2. **Bridge deposits can no longer be front-run.** `claimAndDeposit` now requires the message's destination caller to be the vault itself. `claimToWallet` still accepts open messages, because it carries no bonus.
3. Errors now carry context values, and `Withdrawn` is emitted before the token transfer.

Behaviour change: a transfer whose message does not name the vault as its only allowed caller can still be claimed to a wallet, but can no longer be deposited into the vault with the bridge bonus. Transfers made by this app always name the vault.

## Open items and accepted risks

- **Issuer blocklist (Medium, accepted).** All positions share the vault's USDC balance. If the USDC issuer blocklisted the vault, every withdrawal would fail. No contract change can bypass an issuer restriction; it is documented in the contract.
- **Slither High on `claimAndDeposit` (judged a false positive).** The detector flags reading a balance around an external call. The read is the intended before/after check, the function is reentrancy-guarded, and the only external callee is Circle's message transmitter.
- **Two Low items left after the round cap:** the bridge-fee error carries no context values, and `getPositionIds` returns a whole history in one call (unpaginated).
- **Rewards are not guaranteed.** They are paid from a voluntarily funded pool, as documented.
- **The unit tests use a mock transmitter.** Real CCTP behaviour (the transmitter's destination-caller check and the real mint) has not been exercised on a fork or live.

## Earlier review items, carried over unchanged

- `MilestoneEscrow`: a payer blocklisted by the token issuer after funding cannot receive refunds (Low, accepted).
- `BatchPayment`: custom errors lack context values (Low, informational).

## Predict escrow trust model

The operator posts entry and exit prices and is trusted to report them faithfully. No oracle verification is performed. The owner can pause new predictions, change the operator and withdraw accrued fees; claims always work. This is acceptable on testnet and would need a real oracle or multi-party signing for mainnet.
