'use client'

import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CircleAlert, LockKeyhole, X } from 'lucide-react'
import { useAccount } from 'wagmi'
import { InheritanceSection } from './InheritanceSection'
import { PositionsList } from './PositionsList'
import { TxLink } from './ui'
import { useVaultActions } from '@/hooks/useVaultActions'
import { useVaultData } from '@/hooks/useVaultData'
import { useUsdcBalance } from '@/hooks/useUsdcBalance'
import { fmtUsdc } from '@/lib/format'
import { ARC, ARC_CHAIN_ID } from '@/lib/networks'

/** Popup with the connected wallet's vault positions, early-unlock requests and withdrawals. */
export function PositionsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden />
          <PositionsPanel onClose={onClose} />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// Mounted only while the popup is open, so vault data is not polled in the background by it.
function PositionsPanel({ onClose }: { onClose: () => void }) {
  const { isConnected } = useAccount()
  const vault = useVaultData()
  const { refetch: refetchBalance } = useUsdcBalance(ARC.chainId, ARC.usdc)
  const actions = useVaultActions(() => {
    vault.refetchAll()
    void refetchBalance()
  })
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const active = vault.positions.filter((p) => !p.withdrawn).length

  return (
    <motion.section
      role="dialog"
      aria-modal="true"
      aria-labelledby="positions-title"
      className="glass-card relative flex max-h-[88dvh] w-full flex-col overflow-hidden !rounded-b-none bg-slate-900/90 shadow-2xl sm:max-w-lg sm:!rounded-3xl"
      initial={{ y: 40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 40, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 380, damping: 38 }}
    >
      <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2">
          <LockKeyhole className="size-5 text-sky-300" aria-hidden />
          <h2 id="positions-title" className="display text-lg font-bold text-white">
            Your positions
          </h2>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close positions"
          className="flex size-10 items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
        >
          <X className="size-5" aria-hidden />
        </button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {isConnected && (
          <div className="glass-inner grid grid-cols-2 gap-3 p-3 text-sm">
            <div>
              <div className="text-xs text-slate-500">Your locked USDC</div>
              <div className="font-semibold tabular-nums text-white">{fmtUsdc(vault.myLocked)}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Active positions</div>
              <div className="font-semibold tabular-nums text-white">{active}</div>
            </div>
          </div>
        )}

        {!isConnected ? (
          <p className="glass-inner p-4 text-sm text-slate-400">Connect your wallet to see your positions.</p>
        ) : (
          <PositionsList
            positions={vault.positions}
            penaltyBps={vault.penaltyBps}
            pendingKey={actions.pending?.key}
            onRequestEarly={(id) => void actions.requestEarlyUnlock(id)}
            onWithdraw={(id) => void actions.withdraw(id)}
          />
        )}

        <InheritanceSection />

        {actions.error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {actions.error}
          </p>
        )}
        {actions.lastTx && !actions.error && (
          <p className="text-xs text-slate-400">
            Confirmed. <TxLink chainId={ARC_CHAIN_ID} hash={actions.lastTx} />
          </p>
        )}
      </div>
    </motion.section>
  )
}
