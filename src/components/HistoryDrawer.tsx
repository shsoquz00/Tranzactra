'use client'

import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { History, X } from 'lucide-react'
import { HistoryPanel } from './HistoryPanel'
import type { BridgeRecord } from '@/lib/history'

/** Right-hand drawer (full screen on phones) listing the connected wallet's cross-chain transfers. */
export function HistoryDrawer({
  open,
  records,
  connected,
  onClaim,
  onClose,
}: {
  open: boolean
  records: readonly BridgeRecord[]
  connected: boolean
  onClaim: (id: BridgeRecord['id']) => void
  onClose: () => void
}) {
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
            aria-labelledby="history-title"
            className="relative flex h-dvh w-full flex-col border-l border-sky-500/30 bg-slate-950/95 shadow-2xl backdrop-blur-md sm:max-w-lg"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
          >
            <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <History className="size-5 text-sky-300" aria-hidden />
                <h2 id="history-title" className="display text-lg font-bold text-white">
                  Transaction history
                </h2>
              </div>
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                aria-label="Close history"
                className="flex size-10 items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              >
                <X className="size-5" aria-hidden />
              </button>
            </header>
            <div className="flex-1 overflow-y-auto p-4">
              <HistoryPanel records={records} connected={connected} onClaim={onClaim} />
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
