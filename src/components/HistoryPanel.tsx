'use client'

import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { destOf, tokenOf, type BridgeRecord } from '@/lib/history'
import { fmtUsdc, timeAgo } from '@/lib/format'
import { getBridgeChain } from '@/lib/networks'
import { ChainIcon, StatusBadge, TokenIcon, TxLink } from './ui'

export function HistoryPanel({
  records,
  connected,
  onClaim,
}: {
  records: readonly BridgeRecord[]
  connected: boolean
  onClaim: (id: BridgeRecord['id']) => void
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  return (
    <div>
      {!connected ? (
        <p className="glass-inner p-4 text-sm text-slate-400">Connect your wallet to see your recent cross-chain transfers.</p>
      ) : records.length === 0 ? (
        <p className="glass-inner p-4 text-sm text-slate-400">No transfers yet. Bridge some USDC and it will show up here.</p>
      ) : (
        <ul className="space-y-3">
          {records.map((r) => {
            const source = getBridgeChain(r.srcChainId)
            const dest = getBridgeChain(destOf(r))
            return (
              <li key={r.id} className="glass-inner flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                    <ChainIcon chainId={r.srcChainId} size={18} />
                    <span>{source?.name ?? `Chain ${r.srcChainId}`}</span>
                    <ArrowRight className="size-3.5 text-slate-500" aria-hidden />
                    <ChainIcon chainId={destOf(r)} size={18} />
                    <span>{dest?.name ?? `Chain ${destOf(r)}`}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1 tabular-nums text-slate-200">
                      <TokenIcon token={tokenOf(r)} size={14} /> {fmtUsdc(BigInt(r.amount))} {tokenOf(r)}
                    </span>
                    <span>{timeAgo(r.createdAt, now)}</span>
                    <TxLink chainId={r.srcChainId} hash={r.burnTx} label="Burn tx" />
                    {r.claimTx && <TxLink chainId={destOf(r)} hash={r.claimTx} label="Claim tx" />}
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:flex-col sm:items-end">
                  <StatusBadge status={r.status} />
                  {r.status === 'attested' && (
                    <button type="button" className="btn-ghost !min-h-9 border-sky-300/40 px-3 text-xs text-sky-300" onClick={() => onClaim(r.id)}>
                      Claim
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
