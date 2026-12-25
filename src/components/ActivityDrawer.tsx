'use client'

import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Activity, ExternalLink, X } from 'lucide-react'
import { ChainIcon } from './ui'
import { activityChainName, type ActivityItem, type ActivityStatus } from '@/lib/activity'
import { fmtUsdc, timeAgo } from '@/lib/format'

const TONE: Record<ActivityStatus, string> = {
  Simulated: 'border-amber-400/40 bg-amber-400/10 text-amber-200',
  Submitted: 'border-sky-400/40 bg-sky-400/10 text-sky-200',
  Confirmed: 'border-green-400/30 bg-green-400/10 text-green-200',
  Failed: 'border-red-400/30 bg-red-400/10 text-red-200',
}

/** Right-hand drawer with recent testnet swaps and bridges, status badges and explorer links. */
export function ActivityDrawer({ open, items, simulated, onClose }: { open: boolean; items: readonly ActivityItem[]; simulated: boolean; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex justify-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="activity-title"
            className="relative flex h-dvh w-full flex-col border-l border-sky-500/30 bg-slate-950/95 shadow-2xl backdrop-blur-md sm:max-w-lg"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
          >
            <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <Activity className="size-5 text-sky-300" aria-hidden />
                <h2 id="activity-title" className="display text-lg font-bold text-white">
                  Testnet activity
                </h2>
                <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-200">Testnet only</span>
              </div>
              <button ref={closeRef} type="button" onClick={onClose} aria-label="Close activity" className="flex size-10 items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
                <X className="size-5" aria-hidden />
              </button>
            </header>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {simulated && (
                <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200">
                  Testnet Mode / Simulated: nothing from this wallet yet, so these are sample rows. Real bridges and swaps will replace them.
                </p>
              )}
              <ul className="space-y-2">
                {items.map((item) => (
                  <li key={item.id} className="space-y-2 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-white">{item.kind}</p>
                      <span className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${TONE[item.status]}`}>{item.status}</span>
                    </div>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
                      <span className="font-mono tabular-nums">{fmtUsdc(item.amountRaw, 2)} {item.token}</span>
                      <ChainIcon chainId={item.fromChainId} size={14} /> {activityChainName(item.fromChainId)}
                      <span aria-label="to">→</span>
                      <ChainIcon chainId={item.toChainId} size={14} /> {activityChainName(item.toChainId)}
                    </p>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>{timeAgo(item.at)}</span>
                      {item.href ? (
                        <a href={item.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sky-300 hover:underline">
                          Explorer <ExternalLink className="size-3" aria-hidden />
                        </a>
                      ) : (
                        <span>{item.status === 'Simulated' ? 'No transaction' : 'No explorer link yet'}</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
