'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface UOption<T extends string | number> {
  value: T
  label: string
  icon?: ReactNode
  hint?: string
  disabled?: boolean
}

interface Props<T extends string | number> {
  label: string
  value: T
  options: readonly UOption<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}

/** Compact dropdown with icons, used for chain and token pickers in the Universal Swap & Bridge section. */
export function UniversalSelect<T extends string | number>({ label, value, options, onChange, disabled, className = '' }: Props<T>) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const listId = useId()
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-left text-sm font-semibold text-white transition hover:border-sky-400/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-50"
      >
        {current?.icon}
        <span className="min-w-0 flex-1 truncate">{current?.label ?? 'Select'}</span>
        <ChevronDown className={`size-4 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute left-0 right-0 z-30 mt-1 max-h-64 overflow-auto rounded-xl border border-sky-500/30 bg-slate-900/95 p-1 shadow-2xl backdrop-blur-md">
          {options.map((o) => (
            <li key={String(o.value)} role="option" aria-selected={o.value === value} aria-disabled={o.disabled}>
              <button
                type="button"
                disabled={o.disabled}
                onClick={() => {
                  onChange(o.value)
                  setOpen(false)
                }}
                className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm text-slate-200 transition hover:bg-sky-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-40"
              >
                {o.icon}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-white">{o.label}</span>
                  {o.hint && <span className="block truncate text-[11px] text-slate-500">{o.hint}</span>}
                </span>
                {o.value === value && <Check className="size-4 text-sky-400" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
