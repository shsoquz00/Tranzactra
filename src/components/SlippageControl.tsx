'use client'

import { SLIPPAGE_PRESETS, formatBps, type SlippageChoice } from '@/lib/slippage'

/**
 * Clickable slippage presets (0.1%, 0.5%, 1.0%) plus Auto. Auto shows the value it resolves to for the current pair.
 * A tighter tolerance protects the price but makes the swap more likely to fail when the market moves.
 */
export function SlippageControl({
  value,
  onChange,
  autoBps,
  disabled,
}: {
  value: SlippageChoice
  onChange: (next: SlippageChoice) => void
  autoBps: number
  disabled?: boolean
}) {
  const choices: SlippageChoice[] = [...SLIPPAGE_PRESETS, 'auto']
  return (
    <div role="radiogroup" aria-label="Slippage tolerance" className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs text-slate-400">Slippage</span>
      {choices.map((choice) => {
        const selected = value === choice
        return (
          <button
            key={choice}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(choice)}
            className={`min-h-9 rounded-full border px-3 font-mono text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-50 ${
              selected ? 'border-sky-400/60 bg-sky-400/15 text-sky-200' : 'border-white/10 bg-white/5 text-slate-300 hover:border-sky-400/30'
            }`}
          >
            {choice === 'auto' ? `Auto ${formatBps(autoBps)}` : formatBps(choice)}
          </button>
        )
      })}
    </div>
  )
}
