'use client'

import { motion } from 'framer-motion'
import { Check, CircleAlert, Loader2 } from 'lucide-react'
import { TxLink } from './ui'
import type { EurcState } from '@/hooks/useEurcBridge'

const STEPS = ['1. Approve EURC', '2. Send EURC', '3. Circle Attestation', '4. Relayer Delivers'] as const
const ORDER: Record<EurcState['step'], number> = { idle: -1, approve: 0, transfer: 1, attestation: 2, forward: 3, done: 4, error: -1 }

/** Progress for an EURC transfer. Circle's relayer mints on the destination, so there is no claim step. */
export function EurcProgress({ state, onDismiss }: { state: EurcState; onDismiss: () => void }) {
  const current = ORDER[state.step]
  const failed = state.step === 'error'
  const done = state.step === 'done'
  const detail = failed
    ? (state.error ?? 'The transfer failed.')
    : done
      ? 'EURC delivered to your wallet on the destination chain.'
      : state.step === 'approve'
        ? 'Confirm the approval and the transfer in your wallet.'
        : state.step === 'attestation'
          ? 'EURC sent. Waiting for Circle to attest the transfer.'
          : 'Circle is delivering your EURC. You can leave this page open or check History later.'

  return (
    <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} aria-label="EURC transfer progress" className="glass-inner p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="eyebrow">Transfer progress</span>
        {(done || failed) && (
          <button type="button" onClick={onDismiss} className="rounded text-xs font-semibold text-slate-400 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
            {done ? 'Start a new bridge' : 'Dismiss'}
          </button>
        )}
      </div>
      <ol className="grid grid-cols-4 gap-2">
        {STEPS.map((title, i) => {
          const complete = done || i < current
          const active = !failed && !done && i === current
          return (
            <li key={title} className="flex flex-col items-center gap-1.5 text-center" aria-current={active ? 'step' : undefined}>
              <span
                className={`flex size-8 items-center justify-center rounded-full border text-xs font-bold ${
                  complete
                    ? 'border-green-400/50 bg-green-400/15 text-green-300'
                    : active
                      ? 'border-sky-300/60 bg-sky-400/15 text-sky-300 shadow-[0_0_18px_rgba(56,189,248,0.45)]'
                      : failed && i === Math.max(current, 0)
                        ? 'border-red-400/50 bg-red-400/15 text-red-300'
                        : 'border-white/10 bg-white/5 text-slate-500'
                }`}
              >
                {complete ? <Check className="size-4" aria-hidden /> : active ? <Loader2 className="size-4 animate-spin" aria-hidden /> : failed && i === Math.max(current, 0) ? <CircleAlert className="size-4" aria-hidden /> : i + 1}
              </span>
              <span className="font-mono text-[11px] font-semibold leading-tight text-slate-100">{title}</span>
            </li>
          )
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
        <p className={`min-w-0 flex-1 text-xs text-pretty ${failed ? 'text-red-300' : 'text-slate-400'}`}>{detail}</p>
        <div className="flex items-center gap-3">
          {state.transferTx && state.from && <TxLink chainId={state.from} hash={state.transferTx} label="Send tx" />}
          {state.forwardTx && state.to && <TxLink chainId={state.to} hash={state.forwardTx} label="Delivery tx" />}
        </div>
      </div>
    </motion.section>
  )
}
