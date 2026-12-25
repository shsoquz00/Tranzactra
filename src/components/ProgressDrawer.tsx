'use client'

import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, Fuel, Loader2, Lock, X } from 'lucide-react'
import { EurcProgress } from './EurcProgress'
import { ProgressTracker } from './ProgressTracker'
import { TokenIcon, TxLink } from './ui'
import type { BridgeFlow } from '@/hooks/useBridgeFlow'
import type { useEurcBridge } from '@/hooks/useEurcBridge'
import { LiveConstellation } from '@/predict/LiveConstellation'
import { useNow } from '@/hooks/useNow'
import { useRefuel } from '@/hooks/useRefuel'
import { refuelAmount } from '@/lib/refuel'
import { UNISWAP_LOCKED } from '@/lib/uniswap'
import { destOf, isInFlight, tokenOf, type BridgeRecord } from '@/lib/history'
import { getBridgeChain } from '@/lib/networks'
import { fmtUsdc } from '@/lib/format'

type EurcBridge = ReturnType<typeof useEurcBridge>

const STATUS_TEXT: Record<BridgeRecord['status'], string> = {
  initiated: 'Waiting for Circle',
  attested: 'Ready to claim',
  minted: 'Delivered',
  vaulted: 'Delivered',
}

function Row({ record, onClaim }: { record: BridgeRecord; onClaim: (id: BridgeRecord['id']) => void }) {
  const src = getBridgeChain(record.srcChainId)
  const dest = getBridgeChain(destOf(record))
  const token = tokenOf(record)
  const auto = !!record.autoClaim
  return (
    <li className="glass-inner space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 font-mono text-xs font-semibold text-slate-100">
          <TokenIcon token={token} size={16} />
          <span className="tabular-nums">{fmtUsdc(BigInt(record.amount), 2)}</span>
          <span className="truncate text-slate-400">
            {src?.name ?? record.srcChainId}
          </span>
          <ArrowRight className="size-3 shrink-0 text-slate-500" aria-hidden />
          <span className="truncate text-slate-400">{dest?.name ?? destOf(record)}</span>
        </span>
        {record.status === 'attested' && !auto ? (
          <button type="button" className="btn-ghost !min-h-8 !w-auto px-3 text-xs" onClick={() => onClaim(record.id)}>
            Claim
          </button>
        ) : (
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-slate-400">
            <Loader2 className="size-3 animate-spin" aria-hidden /> {auto ? 'Circle is delivering' : STATUS_TEXT[record.status]}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <TxLink chainId={record.srcChainId} hash={record.burnTx} label="Burn transaction" />
      </div>
    </li>
  )
}

function RefuelCard({ record, refuel, nowMs }: { record: BridgeRecord; refuel: ReturnType<typeof useRefuel>; nowMs: number }) {
  const dest = getBridgeChain(destOf(record))
  if (!dest || !record.refuel) return null
  const mine = refuel.state.recordId === record.id
  const working = mine && refuel.state.step === 'working'
  const amountIn = refuelAmount(BigInt(record.amount), record.refuel.bps)
  const done = record.refuel.done || (mine && refuel.state.step === 'done')
  const tx = record.refuel.tx ?? (mine ? refuel.state.tx : undefined)
  return (
    <li className="glass-inner space-y-2 p-3">
      <p className="flex items-center gap-2 font-mono text-xs font-semibold text-white">
        <Fuel className="size-4 text-sky-300" aria-hidden /> Top up {dest.nativeSymbol} on {dest.name}
      </p>
      {done ? (
        <p className="flex flex-wrap items-center gap-2 text-xs text-green-300">
          Gas top-up done. {tx && <TxLink chainId={dest.chainId} hash={tx} label="View swap" />}
        </p>
      ) : (
        <>
          <p className="text-xs text-slate-400 text-pretty">
            Your transfer arrived. Swap {fmtUsdc(amountIn, 4)} USDC into {dest.nativeSymbol} so you are not stranded. This is one more wallet step and needs a little {dest.nativeSymbol} to sign.
          </p>
          {UNISWAP_LOCKED && (
            <p className="flex items-center gap-1.5 text-xs text-amber-200">
              <Lock className="size-3.5 shrink-0" aria-hidden /> Not ready: the gas top-up uses Uniswap V3, which is locked for now.
            </p>
          )}
          <button type="button" className="btn-primary !min-h-10" disabled={working || UNISWAP_LOCKED} onClick={() => void refuel.run(record, nowMs)}>
            {working ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden /> {refuel.state.detail ?? 'Working...'}
              </>
            ) : (
              `Convert ${fmtUsdc(amountIn, 4)} USDC to ${dest.nativeSymbol}`
            )}
          </button>
          {mine && refuel.state.step === 'error' && (
            <p role="alert" className="text-xs text-red-300">
              {refuel.state.error}
            </p>
          )}
        </>
      )}
    </li>
  )
}

/**
 * Where a transfer is: the live tracker for the one you just started, plus anything still in flight.
 * Opens from the "Transfers" button on the hub and when you start a transfer.
 */
export function ProgressDrawer({
  open,
  onClose,
  flow,
  eurc,
}: {
  open: boolean
  onClose: () => void
  flow: BridgeFlow
  eurc: EurcBridge
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const nowMs = useNow(30_000)
  const refuel = useRefuel()
  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const { burn, activeRecord } = flow
  const usdcActive = burn.step === 'approve' || burn.step === 'burn' || burn.step === 'error' || !!activeRecord
  const eurcActive = eurc.state.step !== 'idle'
  const others = flow.records.filter((r) => isInFlight(r) && r.id !== activeRecord?.id).slice(0, 8)
  // Gas top-ups that are waiting for you (the transfer has arrived), plus the one you just finished.
  const refuels = flow.records.filter((r) => r.refuel && (r.status === 'minted' ? !r.refuel.done || refuel.state.recordId === r.id : false)).slice(0, 4)

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="pointer-events-none fixed inset-0 z-50 flex justify-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          {/* A near-invisible catcher: a tap outside closes the drawer, and Bridge & Swap stays visible underneath. */}
          <div className="pointer-events-auto absolute inset-0 bg-white/5" onClick={onClose} aria-hidden />
          <motion.aside
            role="dialog"
            aria-modal="false"
            aria-labelledby="progress-title"
            className="pointer-events-auto relative flex h-dvh w-1/2 min-w-[19rem] max-w-full flex-col overflow-hidden border-l border-sky-300/60 bg-white/45 shadow-[-14px_0_44px_rgba(14,165,233,0.18)] backdrop-blur-xl"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
          >
            <LiveConstellation />
            <header className="relative z-10 flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <div>
                <h2 id="progress-title" className="display text-lg font-bold text-white">
                  Transfers
                </h2>
                <p className="font-mono text-[11px] text-slate-500">Testnet only</p>
              </div>
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                aria-label="Close transfers"
                className="flex size-10 items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              >
                <X className="size-5" aria-hidden />
              </button>
            </header>
            <div className="relative z-10 flex-1 space-y-4 overflow-y-auto p-4">
              {usdcActive && <ProgressTracker burn={burn} record={activeRecord} onChooseClaim={flow.openClaim} onDismiss={flow.dismissActive} />}
              {eurcActive && <EurcProgress state={eurc.state} onDismiss={eurc.reset} />}
              {refuels.length > 0 && (
                <section aria-label="Gas top-up" className="space-y-2">
                  <h3 className="eyebrow">Gas top-up</h3>
                  <ul className="space-y-2">
                    {refuels.map((r) => (
                      <RefuelCard key={r.id} record={r} refuel={refuel} nowMs={nowMs} />
                    ))}
                  </ul>
                </section>
              )}
              {others.length > 0 && (
                <section aria-label="Other transfers in flight" className="space-y-2">
                  <h3 className="eyebrow">Also in flight</h3>
                  <ul className="space-y-2">
                    {others.map((r) => (
                      <Row key={r.id} record={r} onClaim={flow.openClaim} />
                    ))}
                  </ul>
                </section>
              )}
              {!usdcActive && !eurcActive && others.length === 0 && refuels.length === 0 && (
                <p className="rounded-2xl border border-white/10 bg-white/5 p-6 text-center text-sm text-slate-400">
                  No transfers in progress. Finished transfers are in History.
                </p>
              )}
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
