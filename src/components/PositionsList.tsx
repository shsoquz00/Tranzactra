'use client'

import { useEffect, useState } from 'react'
import { CalendarClock, Loader2, LockKeyhole, Sparkles } from 'lucide-react'
import type { VaultPosition } from '@/hooks/useVaultData'
import type { VaultActionKey } from '@/hooks/useVaultActions'
import { fmtUsdc } from '@/lib/format'
import { MetricBadge, UsdcIcon } from './ui'

const fmtDate = (unixSeconds: number) =>
  new Date(unixSeconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

type PositionPhase = 'locked' | 'early-pending' | 'early-ready' | 'matured' | 'withdrawn'

function phaseOf(p: VaultPosition, now: number): PositionPhase {
  if (p.withdrawn) return 'withdrawn'
  if (now >= p.unlockTime) return 'matured'
  if (p.earlyUnlockAt === 0) return 'locked'
  return now >= p.earlyUnlockAt ? 'early-ready' : 'early-pending'
}

interface Props {
  positions: VaultPosition[]
  penaltyBps: number | undefined
  pendingKey: VaultActionKey | undefined
  onRequestEarly: (id: bigint) => void
  onWithdraw: (id: bigint) => void
}

export function PositionsList({ positions, penaltyBps, pendingKey, onRequestEarly, onWithdraw }: Props) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15_000)
    return () => clearInterval(t)
  }, [])

  if (positions.length === 0) {
    return (
      <div className="glass-inner flex flex-col items-center gap-2 px-4 py-8 text-center">
        <LockKeyhole className="size-6 text-slate-500" aria-hidden />
        <p className="text-sm font-medium text-slate-300">No vault positions yet</p>
        <p className="max-w-xs text-xs text-slate-500 text-pretty">Lock USDC above, or choose "Deposit into Arc Vault" after bridging.</p>
      </div>
    )
  }

  return (
    <ul className="space-y-3">
      {positions.map((p) => {
        const phase = phaseOf(p, now)
        const key = String(p.id)
        const unlocking = pendingKey === `unlock-${key}`
        const withdrawing = pendingKey === `withdraw-${key}`
        const penalty = penaltyBps !== undefined ? (p.principal * BigInt(penaltyBps)) / 10_000n : undefined
        return (
          <li key={key} className={`glass-inner p-4 ${phase === 'withdrawn' ? 'opacity-60' : ''}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <UsdcIcon size={18} />
                  <span className="display text-xl font-bold tabular-nums text-white">{fmtUsdc(p.principal)}</span>
                  <span className="text-xs text-slate-500">USDC</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="tabular-nums">{p.lockDays}-day lock</span>
                  {p.viaBridge && (
                    <MetricBadge>
                      <Sparkles className="size-3" aria-hidden /> Bridge bonus
                    </MetricBadge>
                  )}
                </div>
              </div>
              <div className="text-right text-xs">
                <div className="text-slate-500">Reward at maturity</div>
                <div className="font-semibold tabular-nums text-sky-300">+{fmtUsdc(p.reward, 4)}</div>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-400">
              <CalendarClock className="size-3.5" aria-hidden />
              {phase === 'locked' && `Locked until ${fmtDate(p.unlockTime)}`}
              {phase === 'early-pending' && `Emergency unlock opens ${fmtDate(p.earlyUnlockAt)}`}
              {phase === 'early-ready' && 'Emergency unlock is open. Rewards are forfeited.'}
              {phase === 'matured' && 'Matured. Ready to withdraw with rewards.'}
              {phase === 'withdrawn' && 'Withdrawn'}
            </div>

            {(phase === 'locked' || phase === 'early-ready' || phase === 'matured') && (
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                {phase === 'locked' && (
                  <button type="button" className="btn-ghost flex-1 hover:!border-sky-300/60" disabled={!!pendingKey} onClick={() => onRequestEarly(p.id)}>
                    {unlocking ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                    Request Emergency Unlock
                  </button>
                )}
                {(phase === 'matured' || phase === 'early-ready') && (
                  <button type="button" className="btn-primary !min-h-11 flex-1" disabled={!!pendingKey} onClick={() => onWithdraw(p.id)}>
                    {withdrawing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                    {phase === 'matured' ? 'Withdraw' : `Withdraw early${penalty !== undefined ? ` (-${fmtUsdc(penalty, 2)})` : ''}`}
                  </button>
                )}
              </div>
            )}
            {phase === 'locked' && penaltyBps !== undefined && (
              <p className="mt-2 text-[11px] text-slate-500 text-pretty">
                Emergency unlock waits a few days, forfeits rewards, and costs {(penaltyBps / 100).toFixed(0)}% of principal.
              </p>
            )}
          </li>
        )
      })}
    </ul>
  )
}
