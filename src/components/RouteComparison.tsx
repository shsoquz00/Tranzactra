'use client'

import { Check } from 'lucide-react'
import { fmtUsdc } from '@/lib/format'
import type { RouteBadge, RouteOption } from '@/lib/routes'

const BADGE: Record<RouteBadge, { label: string; tone: string }> = {
  fastest: { label: 'Fastest', tone: 'border-sky-400/40 bg-sky-400/10 text-sky-300' },
  cheapest: { label: 'Cheapest', tone: 'border-green-400/40 bg-green-400/10 text-green-300' },
  'best-net': { label: 'Best net', tone: 'border-violet-400/40 bg-violet-400/10 text-violet-300' },
}

const usd = (micro: bigint | undefined) => (micro === undefined ? '--' : `$${fmtUsdc(micro, micro < 10_000n ? 4 : 2)}`)

/**
 * The ways to send this amount, side by side: what arrives, how long it takes and what it costs in fees and gas.
 * Times are Circle's guidance and gas is a planning estimate, so both are labelled as estimates.
 */
export function RouteComparison({
  options,
  selectedId,
  onSelect,
  disabled,
  symbol = 'USDC',
}: {
  options: readonly RouteOption[]
  selectedId: string
  onSelect: (option: RouteOption) => void
  disabled: boolean
  symbol?: string
}) {
  if (options.length < 2) return null
  return (
    <section aria-label="Best route comparison" className="glass-inner space-y-2 p-3 max-sm:space-y-1.5 max-sm:p-2">
      <div className="flex items-center justify-between">
        <span className="eyebrow">Best route</span>
        <span className="font-mono text-[11px] text-slate-500"><span className="max-sm:hidden">Estimates, </span>testnet only</span>
      </div>
      <div role="radiogroup" aria-label="Route" className="space-y-1.5 max-sm:grid max-sm:grid-cols-2 max-sm:gap-1.5 max-sm:space-y-0">
        {options.map((o) => {
          const selected = o.id === selectedId
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onSelect(o)}
              className={`w-full rounded-xl border p-2.5 text-left transition max-sm:p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-50 ${
                selected ? 'border-sky-400/50 bg-sky-400/10' : 'border-white/10 bg-white/[0.03] hover:border-sky-400/30'
              }`}
            >
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-white/20 max-sm:hidden">{selected && <Check className="size-3 text-sky-300" aria-hidden />}</span>
                <span className="font-mono text-xs font-semibold text-white">{o.label}</span>
                {o.badges.map((b) => (
                  <span key={b} className={`rounded-full border px-1.5 py-px font-mono text-[10px] font-semibold ${BADGE[b].tone}`}>
                    {BADGE[b].label}
                  </span>
                ))}
                <span className="ml-auto font-mono text-xs font-semibold tabular-nums text-white">
                  {fmtUsdc(o.net, 2)} {symbol}
                </span>
              </span>
              <span className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 pl-6 text-[11px] text-slate-400 max-sm:mt-0.5 max-sm:gap-x-1 max-sm:pl-0 sm:grid-cols-4">
                <span>{o.etaLabel}</span>
                <span className="tabular-nums max-sm:hidden">Fees {fmtUsdc(o.protocolFee + o.forwardFee, 4)}</span>
                <span className="tabular-nums max-sm:hidden">Gas {usd(o.sourceGasUsd === undefined ? undefined : o.sourceGasUsd + (o.destGasUsd ?? 0n))}</span>
                <span className="text-right tabular-nums sm:text-left">Total {usd(o.totalCostUsd)}</span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
