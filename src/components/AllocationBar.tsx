'use client'

export interface AllocationSegment {
  id: number
  label: string
  color: string
  usd: number
}

/** Segmented bar of how the estimated value splits across chains. */
export function AllocationBar({ segments }: { segments: readonly AllocationSegment[] }) {
  const total = segments.reduce((s, x) => s + x.usd, 0)
  const live = segments.filter((s) => s.usd > 0)
  const pct = (usd: number) => (total > 0 ? (usd / total) * 100 : 0)
  const summary = live.length ? live.map((s) => `${s.label} ${pct(s.usd).toFixed(1)}%`).join(', ') : 'no priced assets yet'

  return (
    <section className="glass-inner space-y-2 p-3 sm:space-y-2.5 sm:p-4" aria-label="Chain allocation">
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow">Allocation by chain</span>
      </div>
      <div role="img" aria-label={`Allocation by chain: ${summary}`} className="flex h-3 w-full overflow-hidden rounded-full bg-white/10">
        {live.map((s) => (
          <span key={s.id} title={`${s.label} ${pct(s.usd).toFixed(1)}%`} className="h-full transition-[width] duration-500" style={{ width: `${pct(s.usd)}%`, background: s.color, boxShadow: `0 0 10px ${s.color}88` }} />
        ))}
      </div>
      <ul className="grid grid-cols-3 gap-x-2 gap-y-1 sm:gap-x-3 sm:gap-y-1.5 lg:grid-cols-5">
        {segments.map((s) => (
          <li key={s.id} className="flex items-center gap-1.5 font-mono text-[11px] text-slate-300">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.color, opacity: s.usd > 0 ? 1 : 0.35 }} aria-hidden />
            <span className="truncate">{s.label}</span>
            <span className="ml-auto tabular-nums text-slate-200">{s.usd > 0 ? `${pct(s.usd).toFixed(1)}%` : '0%'}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
