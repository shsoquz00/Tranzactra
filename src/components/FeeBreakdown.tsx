'use client'

import type { ReactNode } from 'react'

export interface FeeRow {
  label: string
  value: ReactNode
}

/** Where every fee goes, ending with the least you can receive. Used by both swap tools. */
export function FeeBreakdown({ rows, minimum, caption }: { rows: readonly FeeRow[]; minimum?: FeeRow; caption?: string }) {
  return (
    <section className="glass-inner space-y-1.5 p-3" aria-label="Fee breakdown">
      <div className="flex items-center justify-between">
        <span className="eyebrow">Fee breakdown</span>
        {caption && <span className="font-mono text-[11px] text-slate-500">{caption}</span>}
      </div>
      <dl className="space-y-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3 text-xs">
            <dt className="text-slate-400">{r.label}</dt>
            <dd className="text-right tabular-nums text-slate-200">{r.value}</dd>
          </div>
        ))}
      </dl>
      {minimum && (
        <div className="flex items-baseline justify-between gap-3 border-t border-white/10 pt-2 text-xs">
          <span className="font-semibold text-slate-200">{minimum.label}</span>
          <span className="text-right font-mono font-semibold tabular-nums text-sky-200">{minimum.value}</span>
        </div>
      )}
    </section>
  )
}
