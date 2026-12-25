'use client'

import { ConnectKitButton } from 'connectkit'
import { CircleAlert, RefreshCw } from 'lucide-react'
import { useAccount } from 'wagmi'
import { EscrowCard } from './EscrowCard'
import { EscrowCreate } from './EscrowCreate'
import { Skeleton, TxLink } from './ui'
import { useEscrowActions, useEscrows } from '@/hooks/useEscrow'
import { useNow } from '@/hooks/useNow'
import { ESCROW_ADDRESS } from '@/lib/escrow'
import { ARC_CHAIN_ID } from '@/lib/networks'

/** Milestone and proof-of-work escrow for freelancers and remote contributors, on Arc Testnet. */
export function EscrowPanel() {
  const { address, isConnected } = useAccount()
  const data = useEscrows()
  const actions = useEscrowActions(data.refetch)
  const now = useNow(30_000)

  if (!ESCROW_ADDRESS) return <p className="glass-inner p-4 text-sm text-slate-400">The escrow contract is not configured for this app.</p>
  if (!isConnected) {
    return (
      <div className="glass-inner space-y-3 p-4">
        <p className="text-sm text-slate-300">Connect your wallet to create or manage milestone escrows.</p>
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

  const creating = actions.pending?.key === 'create'
  const nowSec = Math.floor(now / 1000)

  return (
    <div className="space-y-4">
      <EscrowCreate busy={creating} detail={actions.pending?.detail} onCreate={actions.create} />

      <div className="flex items-center justify-between gap-2">
        <h3 className="display text-base font-bold text-white">Your escrows</h3>
        <button type="button" onClick={data.refetch} aria-label="Refresh escrows" className="btn-ghost !min-h-9 !px-3 text-xs">
          <RefreshCw className="size-4" aria-hidden />
        </button>
      </div>

      {data.error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {data.error}
        </p>
      )}
      {data.isLoading ? (
        <Skeleton className="h-28 w-full" />
      ) : data.escrows.length === 0 ? (
        <p className="glass-inner p-4 text-sm text-slate-400">No escrows yet. Create one above, or ask a payer to create one for your wallet.</p>
      ) : (
        <ul className="space-y-3" aria-label="Escrows">
          {data.escrows.map((e) => (
            <EscrowCard key={String(e.id)} escrow={e} me={address} nowSec={nowSec} reviewPeriod={data.reviewPeriod ?? 14 * 86_400} claimWindow={data.claimWindow ?? 60 * 86_400} actions={actions} />
          ))}
        </ul>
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
