'use client'

import { useEffect, useRef, useState } from 'react'
import { Activity, History, Menu, X } from 'lucide-react'

/**
 * Header menu button (left side). It holds History and Activity only; the vault positions button stays outside it.
 */
export function NavMenu({ onHistory, onActivity, pendingClaims }: { onHistory: () => void; onActivity: () => void; pendingClaims: number }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const choose = (action: () => void) => {
    setOpen(false)
    action()
  }

  const item =
    'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left font-mono text-sm font-medium text-slate-100 transition hover:bg-white/10 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300'

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={pendingClaims > 0 ? `Menu, ${pendingClaims} transfer ready to claim` : 'Menu'}
        onClick={() => setOpen((v) => !v)}
        className="relative inline-flex size-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
      >
        {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
        {pendingClaims > 0 && !open && (
          <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-green-400 font-mono text-[10px] font-bold text-slate-950 shadow-[0_0_12px_rgba(74,222,128,0.6)]">
            {pendingClaims}
          </span>
        )}
      </button>

      {open && (
        <div role="menu" aria-label="Menu" className="absolute left-0 z-50 mt-2 w-56 rounded-2xl border border-white/10 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur-md">
          <button type="button" role="menuitem" onClick={() => choose(onHistory)} className={item}>
            <History className="size-4 shrink-0" aria-hidden />
            <span className="flex-1">History</span>
            {pendingClaims > 0 && (
              <span className="rounded-full bg-green-400 px-2 py-0.5 text-[11px] font-bold text-slate-950" aria-label={`${pendingClaims} ready to claim`}>
                {pendingClaims}
              </span>
            )}
          </button>
          <button type="button" role="menuitem" onClick={() => choose(onActivity)} className={item}>
            <Activity className="size-4 shrink-0" aria-hidden />
            <span className="flex-1">Activity</span>
          </button>
        </div>
      )}
    </div>
  )
}
