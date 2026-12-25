'use client'

import { clock } from './format'

/** A live countdown with a progress bar. It turns orange in the last 30 seconds. */
export function Countdown({ targetMs, nowMs, totalMs, label, size = 'md' }: { targetMs: number; nowMs: number; totalMs: number; label: string; size?: 'md' | 'lg' }) {
  const remaining = Math.max(0, targetMs - nowMs)
  const urgent = remaining <= 30_000
  const fraction = totalMs > 0 ? Math.min(1, remaining / totalMs) : 0
  return (
    <div role="timer" aria-label={`${label}: ${clock(remaining)}`} className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-mono text-[11px] uppercase tracking-wide text-slate-500">{label}</span>
        <span className={`font-mono font-bold tabular-nums ${size === 'lg' ? 'text-2xl sm:text-3xl' : 'text-lg'} ${urgent ? 'text-orange-600' : 'text-sky-700'}`}>{clock(remaining)}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sky-100">
        <div className={`h-full rounded-full transition-[width] duration-300 ${urgent ? 'bg-orange-500' : 'bg-sky-500'}`} style={{ width: `${fraction * 100}%` }} />
      </div>
    </div>
  )
}
