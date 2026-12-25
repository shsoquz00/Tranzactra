'use client'

import { Fuel } from 'lucide-react'
import { REFUEL_PRESETS_BPS } from '@/lib/refuel'
import type { RefuelQuote } from '@/lib/refuel'
import { fmtUsdc } from '@/lib/format'
import { feeLabel } from '@/lib/uniswap'

/** Gas top-up: turn a small share of the transfer into destination gas so you are not stranded without it. */
export function RefuelOption({
  on,
  onChange,
  bps,
  onBps,
  disabled,
  destName,
  nativeSymbol,
  amountIn,
  quote,
  loading,
}: {
  on: boolean
  onChange: (next: boolean) => void
  bps: number
  onBps: (next: number) => void
  disabled: boolean
  destName: string
  nativeSymbol: string
  amountIn: bigint | null
  /** undefined: not asked yet; null: no Uniswap pool with liquidity. */
  quote: RefuelQuote | null | undefined
  loading: boolean
}) {
  const noPool = on && !loading && quote === null
  return (
    <div className="space-y-2 border-t border-white/10 pt-2" aria-label="Gas top-up">
      <div className="flex items-start gap-3">
        <Fuel className="mt-0.5 size-4 shrink-0 text-sky-300" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs font-semibold text-white">Top up {nativeSymbol} on {destName}</p>
          <p className="text-[11px] text-slate-400 text-pretty">Swap a small share of what arrives into {nativeSymbol}. It runs as a second step after arrival and needs a little {nativeSymbol} to sign.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`Top up ${nativeSymbol} on ${destName}`}
          disabled={disabled}
          onClick={() => onChange(!on)}
          className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50 ${on ? 'border-sky-400 bg-sky-400/80' : 'border-white/20 bg-white/10'}`}
        >
          <span className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
        </button>
      </div>
      {on && (
        <div className="space-y-2 pl-7">
          <div role="radiogroup" aria-label="Share to convert" className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400">Convert</span>
            {REFUEL_PRESETS_BPS.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={bps === p}
                disabled={disabled}
                onClick={() => onBps(p)}
                className={`min-h-8 rounded-full border px-2.5 font-mono text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-50 ${bps === p ? 'border-sky-400/60 bg-sky-400/15 text-sky-200' : 'border-white/10 bg-white/5 text-slate-300'}`}
              >
                {p / 100}%
              </button>
            ))}
          </div>
          <p className={`text-[11px] tabular-nums ${noPool ? 'text-amber-200' : 'text-slate-400'}`} aria-live="polite">
            {amountIn === null
              ? 'Enter an amount to see the swap.'
              : loading
                ? 'Checking the Uniswap price...'
                : noPool
                  ? `No Uniswap pool with liquidity for USDC and ${nativeSymbol} on ${destName} right now. Turn this off to continue.`
                  : quote
                    ? `Swaps ${fmtUsdc(amountIn, 4)} USDC for about ${(Number(quote.gasOut) / 1e18).toFixed(6)} ${nativeSymbol} (pool ${feeLabel(quote.fee)}). The price is checked again when you run it.`
                    : ''}
          </p>
        </div>
      )}
    </div>
  )
}
