'use client'

import { useState } from 'react'
import { CheckCircle2, ExternalLink, Loader2 } from 'lucide-react'
import { isAddressEqual, type Address } from 'viem'
import type { useEscrowActions } from '@/hooks/useEscrow'
import { safeProofUrl, type EscrowMilestone, type EscrowView, type MilestoneStatus } from '@/lib/escrow'
import { fmtUsdc, shortAddress } from '@/lib/format'
import { tokenName } from '@/lib/payoutReport'

type Actions = ReturnType<typeof useEscrowActions>

const TONE: Record<MilestoneStatus, string> = {
  Pending: 'border-slate-400/40 bg-slate-400/10 text-slate-300',
  Submitted: 'border-sky-400/40 bg-sky-400/10 text-sky-300',
  Released: 'border-green-400/40 bg-green-400/10 text-green-300',
  Refunded: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
}

const day = (secs: number) => new Date(secs * 1000).toLocaleDateString([], { dateStyle: 'medium' })

function MilestoneRow({ e, m, index, role, nowSec, reviewPeriod, claimWindow, actions }: { e: EscrowView; m: EscrowMilestone; index: number; role: { payer: boolean; contributor: boolean; arbiter: boolean }; nowSec: number; reviewPeriod: number; claimWindow: number; actions: Actions }) {
  const [proof, setProof] = useState('')
  const [reason, setReason] = useState('')
  const key = (kind: string) => `${kind}-${e.id}-${index}`
  const busy = (kind: string) => actions.pending?.key === key(kind)
  const anyBusy = actions.pending !== null
  const url = safeProofUrl(m.proof)
  const symbol = tokenName(e.token)

  const reviewEnds = m.submittedAt + reviewPeriod
  const expiresAt = reviewEnds + claimWindow
  const canSubmit = role.contributor && m.status === 'Pending' && nowSec <= m.resubmitUntil
  const inReview = m.status === 'Submitted' && nowSec < reviewEnds
  const afterReview = m.status === 'Submitted' && nowSec >= reviewEnds && nowSec < expiresAt
  const expired = m.status === 'Submitted' && nowSec >= expiresAt
  const hasArbiter = !isAddressEqual(e.arbiter, '0x0000000000000000000000000000000000000000')

  const spinner = (kind: string) => (busy(kind) ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null)

  return (
    <li className="space-y-2 rounded-xl border border-white/10 bg-white/[0.04] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white">
            {index + 1}. {m.title}
          </p>
          <p className="text-xs tabular-nums text-slate-400">
            {fmtUsdc(m.amount, 2)} {symbol}
          </p>
        </div>
        <span className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${TONE[m.status]}`}>{m.status}</span>
      </div>

      {m.proof && (
        <p className="break-all text-xs text-slate-300">
          Proof:{' '}
          {url ? (
            <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sky-300 underline underline-offset-2">
              {m.proof} <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : (
            <span className="font-mono">{m.proof}</span>
          )}
        </p>
      )}
      {m.status === 'Pending' && <p className="text-xs text-slate-500">Submit by {day(m.resubmitUntil)}.</p>}
      {inReview && <p className="text-xs text-slate-500">Review period ends {day(reviewEnds)}.</p>}
      {afterReview && (
        <p className="text-xs text-amber-300">
          {hasArbiter ? 'Review period over. The arbiter can settle this now.' : 'Review period over. The contributor can claim this milestone.'} Refund to the payer opens {day(expiresAt)}.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {canSubmit && (
          <>
            <input name="link-to-your-work-github-pr-figma-report" autoComplete="off"
              value={proof}
              onChange={(e2) => setProof(e2.target.value)}
              placeholder="Link to your work (GitHub PR, Figma, report)"
              aria-label={`Proof for milestone ${index + 1}`}
              className="min-h-10 min-w-[12rem] flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-sm text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60"
            />
            <button type="button" className="btn-primary !min-h-10 !w-auto !px-4 text-xs" disabled={anyBusy || !proof.trim() || new TextEncoder().encode(proof.trim()).length > 300} onClick={() => void actions.submitProof(e.id, index, proof.trim()).then((ok) => ok && setProof(''))}>
              {spinner('submit')} Submit proof
            </button>
          </>
        )}

        {role.payer && m.status === 'Submitted' && (
          <>
            <button type="button" className="btn-primary !min-h-10 !w-auto !px-4 text-xs" disabled={anyBusy} onClick={() => void actions.approve(e.id, index)}>
              {busy('approve') ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />} Approve &amp; Release
            </button>
            {inReview && (
              <>
                <input name="reason-to-reject" autoComplete="off" value={reason} onChange={(e2) => setReason(e2.target.value)} placeholder="Reason to reject" aria-label={`Rejection reason for milestone ${index + 1}`} className="min-h-10 min-w-[8rem] flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-sm text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60" />
                <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy || !reason.trim()} onClick={() => void actions.reject(e.id, index, reason.trim()).then((ok) => ok && setReason(''))}>
                  {spinner('reject')} Reject
                </button>
              </>
            )}
            {expired && (
              <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy} onClick={() => void actions.expire(e.id, index)}>
                {spinner('expire')} Refund me (unclaimed)
              </button>
            )}
          </>
        )}
        {role.payer && m.status === 'Pending' && nowSec > m.resubmitUntil && (
          <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy} onClick={() => void actions.reclaim(e.id, index)}>
            {spinner('reclaim')} Reclaim funds
          </button>
        )}

        {role.contributor && afterReview && !hasArbiter && (
          <button type="button" className="btn-primary !min-h-10 !w-auto !px-4 text-xs" disabled={anyBusy} onClick={() => void actions.claim(e.id, index)}>
            {spinner('claim')} Claim milestone
          </button>
        )}
        {role.contributor && (m.status === 'Pending' || m.status === 'Submitted') && (
          <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy} onClick={() => void actions.waive(e.id, index)}>
            {spinner('waive')} Waive (return to payer)
          </button>
        )}

        {role.arbiter && afterReview && (
          <>
            <button type="button" className="btn-primary !min-h-10 !w-auto !px-4 text-xs" disabled={anyBusy} onClick={() => void actions.resolve(e.id, index, true)}>
              {spinner('resolve')} Release to contributor
            </button>
            <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy} onClick={() => void actions.resolve(e.id, index, false)}>
              Refund payer
            </button>
          </>
        )}
      </div>
    </li>
  )
}

/** One escrow with its milestones and the actions the connected wallet's role allows. */
export function EscrowCard({ escrow, me, nowSec, reviewPeriod, claimWindow, actions }: { escrow: EscrowView; me: Address | undefined; nowSec: number; reviewPeriod: number; claimWindow: number; actions: Actions }) {
  const is = (a: Address) => !!me && isAddressEqual(a, me)
  const role = { payer: is(escrow.payer), contributor: is(escrow.contributor), arbiter: is(escrow.arbiter) }
  const total = escrow.milestones.reduce((s, m) => s + m.amount, 0n)
  const released = escrow.milestones.filter((m) => m.status === 'Released').reduce((s, m) => s + m.amount, 0n)
  const symbol = tokenName(escrow.token)
  const roles = [role.payer && 'You pay', role.contributor && 'You deliver', role.arbiter && 'You arbitrate'].filter(Boolean).join(' · ')

  return (
    <li className="glass-inner space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="display text-base font-bold text-white">Escrow #{String(escrow.id)}</h3>
        <span className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-sky-300">{roles}</span>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-slate-500">Payer</dt>
          <dd className="font-mono text-slate-200">{role.payer ? 'You' : shortAddress(escrow.payer)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Contributor</dt>
          <dd className="font-mono text-slate-200">{role.contributor ? 'You' : shortAddress(escrow.contributor)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Released</dt>
          <dd className="tabular-nums text-slate-200">
            {fmtUsdc(released, 2)} / {fmtUsdc(total, 2)} {symbol}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Deadline</dt>
          <dd className="text-slate-200">{day(escrow.deadline)}</dd>
        </div>
      </dl>
      <ul className="space-y-2" aria-label={`Milestones of escrow ${escrow.id}`}>
        {escrow.milestones.map((m, i) => (
          <MilestoneRow key={i} e={escrow} m={m} index={i} role={role} nowSec={nowSec} reviewPeriod={reviewPeriod} claimWindow={claimWindow} actions={actions} />
        ))}
      </ul>
    </li>
  )
}
