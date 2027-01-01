# Memecoin launchpad: status and next steps

## Status by phase

| Phase | State | Evidence |
| --- | --- | --- |
| 1. Spec and parameters | Done | `docs/launchpad-design.md`. Open: moderation policy, long-term image storage, a different fee wallet if wanted. |
| 2. Contracts (token, launch, curve, fees, locked pool) | Done | `MemeToken` and `MemeLaunchpad`. Balanced review clean, Slither timestamp notes only, 224 Foundry tests including fuzz and invariants. |
| 3. Onchain config and deploy | Done | Arc Testnet `0xf022d4f4f4ab622403a1e8b034b27a988e8e1a2c`, block 80354968. Owner, fee recipient, USDC, curve size and fee read back and match. |
| 4. Atomic graduation | Done | The buy that fills the curve moves the coin into its pool in the same transaction. Unit tests and the local-chain test cover it. |
| 5. Indexer and API | Done | `server/launchpad`, running on port 3002. `bun run launchpad:e2e` passes 20 checks on a local chain. |
| 6. Frontend | Built, not visually checked | Explore, coin page, chart, trade box, launch form, My coins. Lint, typecheck, build pass. Nobody has seen it rendered. |
| 7. Fork test against real Arc USDC | Not done | The sandbox has no Arc-aware anvil, so the real USDC path is untested. |
| 8. Hosting | Files ready, not deployed | `Dockerfile.launchpad`, `railway.launchpad.json`, `docs/launchpad-hosting.md`. |

## Why the preview kept failing

The Next.js dev server is the largest process in the sandbox: about 2.0 to 2.6 GB resident after it compiles the app, in a machine with about 3.9 GB. The sandbox's memory guard has ended it four times (the log shows next-server killed at 2.0 to 2.6 GB). Each kill happened while another heavy command ran next to it (a production build, `tsc`, Slither, a Docker build or Foundry). A killed dev server leaves no error, and the preview simply stops loading. Restarting it (as now) brings the preview back until the next heavy command.

Tried and rejected: capping the JavaScript heap (no effect on resident memory) and Next's webpack memory option (it raised usage to 2.8 GB), both reverted.

What keeps it alive:
- Do not run builds, `tsc`, Foundry, Slither or Docker builds while the preview is open. Stop the dev server first (`pkill -f next-server`), run the job, then `bun run dev`.
- If the preview goes blank, restart with `bun run dev` and wait for the first page load (about 20 seconds).

## Remaining steps: UI

1. Open `?view=launchpad` in the preview and go through Explore (empty state), Launch (form and validation), and a coin page once a coin exists. Send screenshots of anything wrong.
2. Review on a phone width: coin page two-column layout, trades table scroll, trade box tap targets (44 px).
3. Known small gaps to fix: the image preview object URL is never released; keyboard focus order in the coin tabs; long names in cards; the Hero now has six buttons and may wrap.
4. Check the console after a full run for React key or hook warnings.

## Remaining steps: live trading with real testnet USDC

1. Fund a wallet (Get test USDC in the sidebar, or the faucet tool with your consent).
2. Launch one coin with a small first buy (up to about 2 USDC at launch price), buy and sell in the first minute and after it, then fill the curve with a second wallet and trade in the pool. Record the transactions.
3. Confirm the server indexed each step (`/api/launchpad/health`, coin page holders and trades).
4. Run the post-deploy integration checks against the live contract (needs a Circle API key and entity secret) or repeat step 2 as the manual test.
5. Set a dedicated Arc Testnet RPC for the indexer (`LAUNCHPAD_RPC_URL`); the public one rate limits.
6. Host it (second Railway service plus a database) following `docs/launchpad-hosting.md`. Set `LAUNCHPAD_PUBLIC_URL` before the first public launch, so the metadata links stored onchain are absolute.
7. Decide moderation (who watches reports, when to hide a coin) and keep `LAUNCHPAD_ADMIN_TOKEN` private.
8. Before any real-money use: a paid third-party audit, legal advice, and your own mainnet deploy outside Arc Studio.
