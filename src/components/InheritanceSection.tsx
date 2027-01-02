'use client'

import { useState } from 'react'
import { CircleAlert, Hourglass, Loader2, ShieldCheck, UserRound } from 'lucide-react'
import { isAddress, type Address } from 'viem'
import { useAccount } from 'wagmi'
import { TxLink } from './ui'
import { useInheritanceActions, useInheritanceWallet, useInheritedClaims, useProtectedPositions, type ProtectedPosition } from '@/hooks/useInheritance'
import { useNow } from '@/hooks/useNow'
import { fmtUsdc, shortAddress } from '@/lib/format'
import { INHERITANCE_FACTORY_ADDRESS, ZERO_ADDRESS, formatCountdown } from '@/lib/inheritance'
import { ARC_CHAIN_ID } from '@/lib/networks'

const day = (secs: number) => new Date(secs * 1000).toLocaleDateString([], { dateStyle: 'medium' })

/** What the grace period is doing right now for one position. */
function graceText(p: ProtectedPosition, nowSec: number): string {
  if (nowSec < p.unlockTime) return `Lock ends ${day(p.unlockTime)}. The 60-day grace period starts then.`
  if (nowSec < p.eligibleAt) return `Grace period ends in ${formatCountdown(p.eligibleAt - nowSec)}. Withdraw before then to keep it yours.`
  return 'Grace period is over. The nominee can sweep this now.'
}

function ProtectedCard({ p, nowSec, actions }: { p: ProtectedPosition; nowSec: number; actions: ReturnType<typeof useInheritanceActions> }) {
  const [draft, setDraft] = useState('')
  const matured = nowSec >= p.unlockTime
  const anyBusy = actions.pending !== null
  const draftTrim = draft.trim()
  const draftOk = draftTrim === '' || isAddress(draftTrim, { strict: false })
  return (
    <li className="glass-inner space-y-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-white">
          #{String(p.id)} · <span className="tabular-nums">{fmtUsdc(p.principal)}</span> USDC · {p.lockDays} days
        </p>
        {p.collected && <span className="rounded-full border border-green-400/40 bg-green-400/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-green-300">Collected</span>}
      </div>

      {!p.collected && (
        <>
          <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
            <div className="rounded-lg bg-white/[0.04] px-2.5 py-2">
              <dt className="flex items-center gap-1 text-slate-500">
                <UserRound className="size-3.5" aria-hidden /> Nominee
              </dt>
              <dd className="font-mono text-slate-200">{p.nominee ? shortAddress(p.nominee) : 'None'}</dd>
            </div>
            <div className="rounded-lg bg-white/[0.04] px-2.5 py-2">
              <dt className="flex items-center gap-1 text-slate-500">
                <Hourglass className="size-3.5" aria-hidden /> Auto-sweep
              </dt>
              <dd className="text-slate-200">{p.nominee ? graceText(p, nowSec) : 'Off, no nominee set.'}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center gap-2">
            {matured ? (
              <button type="button" className="btn-primary !min-h-10 !w-auto !px-4 text-xs" disabled={anyBusy} onClick={() => void actions.withdraw(p.wallet, p.id)}>
                {actions.pending?.key === `withdraw-${p.id}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Withdraw to my wallet
              </button>
            ) : (
              <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={anyBusy} onClick={() => void actions.requestEarlyUnlock(p.wallet, p.id)}>
                {actions.pending?.key === `unlock-${p.id}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Request early unlock
              </button>
            )}
            <input name="new-nominee-empty-removes" autoComplete="off"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="New nominee (empty removes)"
              aria-label={`Change nominee for position ${p.id}`}
              spellCheck={false}
              className="min-h-10 min-w-[10rem] flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 font-mono text-xs text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60"
            />
            <button
              type="button"
              className="btn-ghost !min-h-10 !px-3 text-xs"
              disabled={anyBusy || !draftOk || (draftTrim === '' && !p.nominee)}
              onClick={() => void actions.setNominee(p.wallet, p.id, (draftTrim || ZERO_ADDRESS) as Address).then((ok) => ok && setDraft(''))}
            >
              {actions.pending?.key === `nominee-${p.id}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} {draftTrim === '' ? 'Remove nominee' : 'Set nominee'}
            </button>
          </div>
        </>
      )}
    </li>
  )
}

/** Inheritance in the vault popup: your protected positions with nominee and grace countdown, and positions you can inherit. */
export function InheritanceSection() {
  const { isConnected } = useAccount()
  const nowSec = Math.floor(useNow(30_000) / 1000)
  const { wallet, refetch: refetchWallet } = useInheritanceWallet()
  const mine = useProtectedPositions(wallet)
  const inherited = useInheritedClaims()
  const actions = useInheritanceActions(() => {
    void refetchWallet()
    mine.refetch()
    inherited.refetch()
  })

  if (!INHERITANCE_FACTORY_ADDRESS || !isConnected) return null
  const hasMine = mine.positions.length > 0
  const hasClaims = inherited.claims.length > 0
  if (!hasMine && !hasClaims && !actions.error) return null

  return (
    <section className="space-y-3" aria-label="Inheritance">
      {hasMine && (
        <div className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck className="size-4 text-sky-300" aria-hidden /> Protected positions
          </h3>
          <p className="text-xs text-slate-400 text-pretty">Locked through your inheritance wallet. If you do not withdraw within 60 days after the lock ends, your nominee can sweep the funds.</p>
          <ul className="space-y-2">
            {mine.positions.map((p) => (
              <ProtectedCard key={String(p.id)} p={p} nowSec={nowSec} actions={actions} />
            ))}
          </ul>
        </div>
      )}

      {hasClaims && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-white">You are a nominee</h3>
          <ul className="space-y-2">
            {inherited.claims.map((c) => (
              <li key={`${c.wallet}-${c.id}`} className="glass-inner space-y-2 p-3">
                <p className="text-sm text-white">
                  <span className="tabular-nums font-semibold">{fmtUsdc(c.principal)}</span> USDC locked by <span className="font-mono">{shortAddress(c.wallet)}</span> (position #{String(c.id)})
                </p>
                <p className="text-xs text-slate-400">{nowSec >= c.eligibleAt ? 'You can sweep this now.' : `You can sweep in ${formatCountdown(c.eligibleAt - nowSec)}, if the owner has not withdrawn by then.`}</p>
                <button type="button" className="btn-primary !min-h-10 !w-auto !px-4 text-xs" disabled={nowSec < c.eligibleAt || actions.pending !== null} onClick={() => void actions.sweep(c.wallet, c.id)}>
                  {actions.pending?.key === `sweep-${c.id}` ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Sweep to my wallet
                </button>
              </li>
            ))}
          </ul>
        </div>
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
    </section>
  )
}
