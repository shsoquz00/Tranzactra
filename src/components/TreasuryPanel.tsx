'use client'

import { useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import { CircleAlert, Copy, Loader2, Lock, Wallet } from 'lucide-react'
import { useAccount } from 'wagmi'
import { TreasuryCreate } from './TreasuryCreate'
import { TreasuryNewProposal } from './TreasuryNewProposal'
import { TreasuryProposals } from './TreasuryProposals'
import { Skeleton, TxLink } from './ui'
import { useMyTreasuries, useTreasuryActions, useTreasuryData } from '@/hooks/useTreasury'
import { fmtUsdc, sanitizeAmountInput, shortAddress, tryParseUsdc } from '@/lib/format'
import { ARC, ARC_CHAIN_ID, tokenAddress, type TokenSymbol } from '@/lib/networks'
import { TREASURY_FACTORY_ADDRESS } from '@/lib/treasury'
import type { Address } from 'viem'

/** Multi-sig treasury: create an M-of-N treasury, fund it, and run payments or vault actions only after enough owners approve. */
export function TreasuryPanel() {
  const { address, isConnected } = useAccount()
  const mine = useMyTreasuries()
  const [selected, setSelected] = useState<Address>()
  const treasury = selected ?? mine.treasuries[mine.treasuries.length - 1]
  const data = useTreasuryData(treasury)
  const actions = useTreasuryActions(treasury, () => {
    data.refetchAll()
    void mine.refetch()
  })
  const [fundText, setFundText] = useState('')
  const [fundToken, setFundToken] = useState<TokenSymbol>('USDC')

  if (!TREASURY_FACTORY_ADDRESS) {
    return <p className="glass-inner p-4 text-sm text-slate-400">The treasury factory is not configured for this app.</p>
  }
  if (!isConnected) {
    return (
      <div className="glass-inner space-y-3 p-4">
        <p className="text-sm text-slate-300">Connect your wallet to create or manage a multi-sig treasury.</p>
        <ConnectKitButton.Custom>
          {({ show }) => (
            <button type="button" className="btn-primary" onClick={show}>
              Connect Wallet
            </button>
          )}
        </ConnectKitButton.Custom>
      </div>
    )
  }

  const creating = actions.pending === 'create'
  const fundAmount = tryParseUsdc(fundText)
  const fundAddr = tokenAddress(ARC, fundToken)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-sky-300">
          <Lock className="size-3.5" aria-hidden /> Arc Testnet only · approvals enforced onchain
        </span>
        {mine.treasuries.length > 1 && (
          <select name="choose-a-treasury"
            value={treasury}
            onChange={(e) => setSelected(e.target.value as Address)}
            aria-label="Choose a treasury"
            className="min-h-9 rounded-lg border border-white/10 bg-white/[0.04] px-2 font-mono text-xs text-white outline-none focus:border-sky-300/60"
          >
            {mine.treasuries.map((t) => (
              <option key={t} value={t}>
                {shortAddress(t)}
              </option>
            ))}
          </select>
        )}
      </div>

      {mine.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <>
          {treasury && data.owners && data.threshold ? (
            <section className="glass-inner space-y-3 p-3" aria-label="Treasury overview">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="eyebrow">Treasury</p>
                  <button type="button" onClick={() => void navigator.clipboard.writeText(treasury)} className="inline-flex items-center gap-1.5 font-mono text-sm text-white" aria-label="Copy treasury address">
                    {shortAddress(treasury)} <Copy className="size-3.5 text-slate-500" aria-hidden />
                  </button>
                </div>
                <span className="rounded-full border border-sky-400/40 bg-sky-400/10 px-3 py-1 font-mono text-xs font-semibold text-sky-300">
                  {data.threshold}-of-{data.owners.length} approvals
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-xl bg-white/[0.04] px-3 py-2">
                  <dt className="text-[11px] text-slate-500">USDC held</dt>
                  <dd className="font-semibold tabular-nums text-white">{fmtUsdc(data.usdcBalance)}</dd>
                </div>
                <div className="rounded-xl bg-white/[0.04] px-3 py-2">
                  <dt className="text-[11px] text-slate-500">EURC held</dt>
                  <dd className="font-semibold tabular-nums text-white">{data.eurcBalance === undefined ? '--' : fmtUsdc(data.eurcBalance)}</dd>
                </div>
              </dl>

              <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Owners">
                {data.owners.map((o) => (
                  <li key={o} className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-slate-300">
                    {shortAddress(o)}
                    {address && o.toLowerCase() === address.toLowerCase() ? ' (you)' : ''}
                  </li>
                ))}
              </ul>

              <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor="fund-amount">
                  Amount to deposit into the treasury
                </label>
                <input
                  id="fund-amount"
                  inputMode="decimal"
                  value={fundText}
                  onChange={(e) => {
                    const next = sanitizeAmountInput(e.target.value)
                    if (next !== null) setFundText(next)
                  }}
                  placeholder="Amount"
                  className="min-h-10 w-28 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-right text-sm tabular-nums text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60"
                />
                <select name="token-to-deposit" value={fundToken} onChange={(e) => setFundToken(e.target.value as TokenSymbol)} aria-label="Token to deposit" className="min-h-10 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-sm text-white outline-none">
                  <option value="USDC">USDC</option>
                  {tokenAddress(ARC, 'EURC') && <option value="EURC">EURC</option>}
                </select>
                <button
                  type="button"
                  className="btn-ghost !min-h-10 !px-3 text-xs"
                  disabled={actions.pending !== null || !fundAmount || !fundAddr}
                  onClick={() => fundAddr && fundAmount && void actions.fund(fundAddr, fundAmount).then((ok) => ok && setFundText(''))}
                >
                  {actions.pending === 'fund' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Wallet className="size-4" aria-hidden />} Deposit to treasury
                </button>
              </div>
            </section>
          ) : treasury ? (
            <Skeleton className="h-24 w-full" />
          ) : null}

          {treasury && data.isOwner && data.threshold && (
            <TreasuryNewProposal
              busy={actions.pending === 'propose'}
              treasury={treasury}
              threshold={data.threshold}
              positions={data.positions}
              onSubmit={(calls, note) => actions.propose(calls, note)}
            />
          )}
          {treasury && data.threshold !== undefined && (
            <section aria-label="Proposals" className="space-y-2">
              <h3 className="display text-base font-bold text-white">Proposals</h3>
              <TreasuryProposals
                proposals={data.proposals}
                threshold={data.threshold}
                isOwner={data.isOwner}
                me={address}
                pending={actions.pending}
                onConfirm={(id) => void actions.confirm(id)}
                onRevoke={(id) => void actions.revoke(id)}
                onCancel={(id) => void actions.cancel(id)}
                onExecute={(id) => void actions.execute(id)}
              />
            </section>
          )}

          <TreasuryCreate busy={creating} onCreate={(owners, threshold) => void actions.createTreasury(owners, threshold).then((created) => typeof created === 'string' && setSelected(created))} />
        </>
      )}

      {actions.error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{actions.error}</span>
          <button type="button" onClick={actions.dismiss} className="shrink-0 text-xs font-semibold underline">
            Dismiss
          </button>
        </p>
      )}
      {actions.lastTx && !actions.error && (
        <p className="text-xs text-slate-400">
          Confirmed. <TxLink chainId={ARC_CHAIN_ID} hash={actions.lastTx} />
        </p>
      )}
    </div>
  )
}
