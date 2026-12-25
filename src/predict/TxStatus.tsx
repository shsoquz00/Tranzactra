'use client'

import { ExternalLink, Loader2 } from 'lucide-react'
import { predictChain } from './chainEnv'
import { txUrl } from './chainConfig'
import type { TxStep } from './useUsdc'

const LABEL = { idle: 'Waiting', wallet: 'Confirm in wallet', confirming: 'Confirming', done: 'Done', failed: 'Failed' } as const
const TONE = {
  idle: 'border-slate-200 bg-slate-50 text-slate-500',
  wallet: 'border-sky-300 bg-sky-50 text-sky-800',
  confirming: 'border-sky-300 bg-sky-50 text-sky-800',
  done: 'border-green-400 bg-green-50 text-green-800',
  failed: 'border-red-300 bg-red-50 text-red-800',
} as const

/** Progress of a wallet transaction, one row per step, with the explorer link as soon as there is a hash. */
export function TxStatus({ steps, doneText }: { steps: TxStep[]; doneText?: string }) {
  if (steps.length === 0) return null
  const allDone = steps.every((s) => s.status === 'done')
  return (
    <ol className="space-y-1.5 font-mono text-xs" aria-live="polite" aria-label="Transaction progress">
      {steps.map((s) => (
        <li key={s.key} className={`rounded-lg border px-2.5 py-1.5 ${TONE[s.status]}`}>
          <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <span className="font-bold">{s.label}</span>
            <span className="inline-flex items-center gap-1.5">
              {(s.status === 'wallet' || s.status === 'confirming') && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {s.status === 'confirming' || s.status === 'wallet' ? LABEL[s.status] : s.status === 'done' ? (s.key === 'predict' ? 'Placed' : LABEL.done) : LABEL[s.status]}
              {s.hash && (
                <a href={txUrl(predictChain, s.hash)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-bold underline">
                  Tx <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
            </span>
          </span>
          {s.error && <span className="mt-0.5 block text-[11px]">{s.error}</span>}
        </li>
      ))}
      {allDone && doneText && <li className="px-1 text-[11px] text-green-800">{doneText}</li>}
    </ol>
  )
}
