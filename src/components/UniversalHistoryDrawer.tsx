'use client'

import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Bot, History, X } from 'lucide-react'
import { ChainIcon, TxLink } from './ui'
import { fmtUsdc, timeAgo } from '@/lib/format'
import { getUChain, type URecord } from '@/lib/universal'

const TONE: Record<URecord['status'], string> = {
  pending: 'border-sky-400/40 bg-sky-400/10 text-sky-200',
  completed: 'border-green-400/30 bg-green-400/10 text-green-200',
  failed: 'border-red-400/30 bg-red-400/10 text-red-200',
}

/** Right-hand drawer listing swaps and bridges made in the Universal Swap & Bridge section and by the AI agent. */
export function UniversalHistoryDrawer({ open, records, connected, onClose }: { open: boolean; records: readonly URecord[]; connected: boolean; onClose: () => void }) {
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
            aria-labelledby="uhistory-title"
            className="relative flex h-dvh w-full flex-col border-l border-sky-500/30 bg-slate-950/95 shadow-2xl backdrop-blur-md sm:max-w-lg"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
          >
            <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <History className="size-5 text-sky-300" aria-hidden />
                <h2 id="uhistory-title" className="display text-lg font-bold text-white">
                  Swap and bridge history
                </h2>
              </div>
              <button ref={closeRef} type="button" onClick={onClose} aria-label="Close history" className="flex size-10 items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
                <X className="size-5" aria-hidden />
              </button>
            </header>
            <div className="flex-1 overflow-y-auto p-4">
              {!connected ? (
                <p className="py-10 text-center text-sm text-slate-400">Connect your wallet to see your swaps and bridges.</p>
              ) : records.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-400">Nothing yet. Swaps and bridges you make here, or through the AI agent, will appear in this list.</p>
              ) : (
                <ul className="space-y-2">
                  {records.map((r) => {
                    const from = getUChain(r.fromChainId)
                    const to = getUChain(r.toChainId)
                    return (
                      <li key={r.id} className="space-y-2 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
                            {r.kind === 'swap' ? 'Swap' : 'Bridge'}
                            {r.source === 'agent' && <Bot className="size-3.5 text-sky-300" aria-label="Made by the AI agent" />}
                          </p>
                          <span className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${TONE[r.status]}`}>{r.status}</span>
                        </div>
                        <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
                          <span className="tabular-nums">{fmtUsdc(BigInt(r.amountIn), 2)} {r.tokenIn}</span>
                          <span aria-hidden>on</span>
                          <ChainIcon chainId={r.fromChainId} size={14} /> {from?.name ?? r.fromChainId}
                          <span aria-hidden>to</span>
                          <ChainIcon chainId={r.toChainId} size={14} /> {to?.name ?? r.toChainId} {r.tokenOut}
                        </p>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>{timeAgo(r.createdAt)}</span>
                          {r.explorerUrl ? (
                            <a href={r.explorerUrl} target="_blank" rel="noopener noreferrer" className="text-sky-300 underline underline-offset-2">View transaction</a>
                          ) : (
                            r.tx && <TxLink chainId={r.fromChainId} hash={r.tx} />
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
