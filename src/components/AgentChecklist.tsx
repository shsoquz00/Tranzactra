'use client'

import { Check, CircleDashed, Info, X } from 'lucide-react'

export type CheckState = 'ok' | 'fail' | 'pending' | 'info'
export interface CheckItem {
  label: string
  state: CheckState
  detail?: string
}

const STYLE: Record<CheckState, { icon: typeof Check; cls: string }> = {
  ok: { icon: Check, cls: 'border-green-400/40 bg-green-400/10 text-green-300' },
  fail: { icon: X, cls: 'border-red-400/40 bg-red-400/10 text-red-300' },
  pending: { icon: CircleDashed, cls: 'border-white/15 bg-white/5 text-slate-300' },
  info: { icon: Info, cls: 'border-amber-400/40 bg-amber-400/10 text-amber-200' },
}

/** Short pre-signing checks shown inside the transaction preview. */
export function AgentChecklist({ items }: { items: readonly CheckItem[] }) {
  return (
    <section aria-label="Safety checklist" className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
      <h3 className="eyebrow mb-1.5">Safety checklist</h3>
      <ul className="space-y-1.5">
        {items.map((item) => {
          const { icon: Icon, cls } = STYLE[item.state]
          return (
            <li key={item.label} className="flex items-start gap-2 text-xs">
              <span className={`mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border ${cls}`} aria-hidden>
                <Icon className="size-2.5" />
              </span>
              <span className="min-w-0 text-slate-200">
                <span className="sr-only">{item.state === 'ok' ? 'Passed: ' : item.state === 'fail' ? 'Failed: ' : item.state === 'pending' ? 'Checking: ' : 'Note: '}</span>
                {item.label}
                {item.detail && <span className="block text-[11px] text-slate-400">{item.detail}</span>}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
