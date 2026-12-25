'use client'

import type { ReactNode } from 'react'

/** A labelled on/off switch in a glass panel, with room for detail underneath when it is on. */
export function SwitchRow({
  icon,
  title,
  description,
  on,
  onChange,
  disabled,
  disabledReason,
  children,
}: {
  icon: ReactNode
  title: string
  description: ReactNode
  on: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  /** Why it cannot be turned on right now; shown instead of the description. */
  disabledReason?: string
  children?: ReactNode
}) {
  return (
    <section className="glass-inner space-y-2 p-3 max-sm:space-y-1 max-sm:p-2" aria-label={title}>
      <div className="flex items-start gap-3 max-sm:items-center max-sm:gap-2">
        <span className="mt-0.5 shrink-0 text-sky-300 max-sm:mt-0">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-sm font-semibold text-white">{title}</p>
          <p className={`text-xs text-slate-400 text-pretty${disabled && disabledReason ? '' : ' max-sm:hidden'}`}>{disabled && disabledReason ? disabledReason : description}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={title}
          disabled={disabled}
          onClick={() => onChange(!on)}
          className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50 ${on ? 'border-sky-400 bg-sky-400/80' : 'border-white/20 bg-white/10'}`}
        >
          <span className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
        </button>
      </div>
      {on && children}
    </section>
  )
}
