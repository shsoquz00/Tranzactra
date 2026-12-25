'use client'

import { CheckCircle2, Loader2, ShieldAlert, Undo2, XCircle } from 'lucide-react'
import type { Address } from 'viem'
import type { TreasuryActionKey } from '@/hooks/useTreasury'
import type { TreasuryProposal } from '@/hooks/useTreasury'
import { shortAddress, timeAgo } from '@/lib/format'
import { describeCall } from '@/lib/treasury'

interface Props {
  proposals: readonly TreasuryProposal[]
  threshold: number
  isOwner: boolean
  me: Address | undefined
  pending: TreasuryActionKey | null
  onConfirm: (id: bigint) => void
  onRevoke: (id: bigint) => void
  onCancel: (id: bigint) => void
  onExecute: (id: bigint) => void
}

function statusOf(p: TreasuryProposal, threshold: number) {
  if (p.executed) return { label: 'Executed', tone: 'border-green-400/40 bg-green-400/10 text-green-300' }
  if (p.cancelled) return { label: 'Cancelled', tone: 'border-slate-400/40 bg-slate-400/10 text-slate-300' }
  if (p.confirmations >= threshold) return { label: 'Ready to execute', tone: 'border-sky-400/40 bg-sky-400/10 text-sky-300' }
  const need = threshold - p.confirmations
  return { label: `Needs ${need} more approval${need === 1 ? '' : 's'}`, tone: 'border-amber-400/40 bg-amber-400/10 text-amber-300' }
}

/** Open and past treasury proposals. Each line is decoded from the calldata, not from the proposer's note. */
export function TreasuryProposals({ proposals, threshold, isOwner, me, pending, onConfirm, onRevoke, onCancel, onExecute }: Props) {
  if (proposals.length === 0) {
    return <p className="glass-inner p-4 text-sm text-slate-400">No proposals yet. Create the first one above.</p>
  }
  return (
    <ul className="space-y-3" aria-label="Treasury proposals">
      {proposals.map((p) => {
        const status = statusOf(p, threshold)
        const open = !p.executed && !p.cancelled
        const ready = p.confirmations >= threshold
        const busy = (key: TreasuryActionKey) => pending === key
        const anyBusy = pending !== null
        return (
          <li key={String(p.id)} className="glass-inner space-y-3 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="display font-bold text-white">Proposal #{String(p.id)}</span>
                <span className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${status.tone}`}>{status.label}</span>
              </div>
              <span className="text-xs text-slate-500">
                by {me && p.proposer.toLowerCase() === me.toLowerCase() ? 'you' : shortAddress(p.proposer)} · {timeAgo(p.createdAt * 1000)}
              </span>
            </div>

            <ol className="space-y-1 text-sm text-slate-200" aria-label="What this proposal does">
              {p.calls.map((c, i) => (
                <li key={i} className="flex gap-2">
                  <span className="font-mono text-xs text-slate-500">{i + 1}.</span>
                  <span className="min-w-0 text-pretty">{describeCall(c)}</span>
                </li>
              ))}
            </ol>
            {p.description && <p className="text-xs text-slate-500">Note from proposer: {p.description}</p>}
            {p.calls.some((c) => describeCall(c).startsWith('Unrecognized')) && (
              <p className="flex items-start gap-1.5 text-xs text-amber-300">
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> This proposal contains a call the app cannot explain. Only approve it if you know exactly what it does.
              </p>
            )}

            <div className="flex items-center gap-2" aria-label={`${p.confirmations} of ${threshold} approvals`}>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-sky-400 transition-all" style={{ width: `${Math.min(100, (p.confirmations / threshold) * 100)}%` }} />
              </div>
              <span className="font-mono text-xs tabular-nums text-slate-400">
                {p.confirmations}/{threshold}
              </span>
            </div>

            {open && isOwner && (
              <div className="flex flex-wrap gap-2">
                {!p.confirmedByMe ? (
                  <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy} onClick={() => onConfirm(p.id)}>
                    {busy(`confirm-${p.id}`) ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />} Approve
                  </button>
                ) : (
                  <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy} onClick={() => onRevoke(p.id)}>
                    {busy(`revoke-${p.id}`) ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} Revoke my approval
                  </button>
                )}
                <button type="button" className="btn-primary !min-h-10 !w-auto !px-4 text-xs" disabled={anyBusy || !ready} onClick={() => onExecute(p.id)}>
                  {busy(`execute-${p.id}`) ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Execute
                </button>
                {me && p.proposer.toLowerCase() === me.toLowerCase() && (
                  <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy} onClick={() => onCancel(p.id)}>
                    {busy(`cancel-${p.id}`) ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <XCircle className="size-4" aria-hidden />} Cancel proposal
                  </button>
                )}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
