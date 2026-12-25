'use client'

import { useState } from 'react'
import { useAccount } from 'wagmi'
import { EmployeePortal } from './EmployeePortal'
import { EscrowPanel } from './EscrowPanel'
import { GasStation } from './GasStation'
import { PayrollAnalytics } from './PayrollAnalytics'
import { PayrollEditor, type PayrollFormValues } from './PayrollEditor'
import { PayrollManager } from './PayrollManager'
import { PaymentCard, type PayrollDraft } from './PaymentCard'
import { TreasuryPanel } from './TreasuryPanel'
import { useNow } from '@/hooks/useNow'
import { DEFAULT_TIME, isDue, nextRunAfter, patchPayroll, upsertPayroll, usePayrolls, type Payroll } from '@/lib/payroll'

type Tab = 'batch' | 'payroll' | 'analytics' | 'treasury' | 'escrow' | 'portal'
type Editor = { mode: 'create'; values: PayrollFormValues } | { mode: 'edit'; payroll: Payroll } | null

const toFormValues = (p: Payroll): PayrollFormValues => ({
  name: p.name,
  token: p.token,
  recipients: p.recipients,
  day: p.day,
  time: p.time,
  skipFailed: p.skipFailed,
  allowanceCycles: p.allowanceCycles,
})

/** Multi-wallet payments: a one-off batch, saved recurring payrolls, analytics, and the multi-sig treasury. */
export function PaymentsPage() {
  const { address } = useAccount()
  const payrolls = usePayrolls(address)
  const now = useNow()
  const [tab, setTab] = useState<Tab>('batch')
  const [editor, setEditor] = useState<Editor>(null)
  const dueCount = payrolls.filter((p) => isDue(p, now)).length

  const startCreate = (draft: PayrollDraft) =>
    setEditor({
      mode: 'create',
      values: { name: 'Monthly payroll', token: draft.token, recipients: draft.recipients, day: 1, time: DEFAULT_TIME, skipFailed: draft.skipFailed, allowanceCycles: 3 },
    })

  const save = (values: PayrollFormValues) => {
    if (!address || !editor) return
    if (editor.mode === 'create') {
      const created = Date.now()
      upsertPayroll({
        ...values,
        id: crypto.randomUUID(),
        account: address,
        status: 'active',
        nextRunAt: nextRunAfter(values.day, values.time, created),
        createdAt: created,
        runs: [],
      })
      setTab('payroll')
    } else {
      patchPayroll(address, editor.payroll.id, (cur) => ({
        ...cur,
        ...values,
        // A changed day or time moves the next run; otherwise keep it, so an overdue payroll stays due.
        nextRunAt: cur.day !== values.day || cur.time !== values.time ? nextRunAfter(values.day, values.time, Date.now()) : cur.nextRunAt,
      }))
    }
    setEditor(null)
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'batch', label: 'Batch Payment' },
    { id: 'payroll', label: 'Recurring Payroll' },
    { id: 'analytics', label: 'Analytics' },
    { id: 'treasury', label: 'Treasury' },
    { id: 'escrow', label: 'Escrow' },
    { id: 'portal', label: 'My Pay' },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 sm:block sm:flex-none sm:space-y-4">
      <div role="tablist" aria-label="Payment mode" className="no-scrollbar glass-inner flex shrink-0 flex-nowrap gap-1 overflow-x-auto whitespace-nowrap p-1 sm:[&>button]:flex-1">
        {tabs.map((t) => {
          const selected = tab === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`pay-tab-${t.id}`}
              aria-selected={selected}
              aria-controls={`pay-panel-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`flex min-h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 text-center font-mono text-xs font-semibold leading-tight sm:min-h-10 sm:text-sm lg:min-h-11 lg:text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${
                selected ? 'bg-sky-400/10 text-white ring-1 ring-sky-400/40' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
              {t.id === 'payroll' && dueCount > 0 && (
                <span className="rounded-full bg-amber-400 px-1.5 text-[11px] font-bold text-slate-950" aria-label={`${dueCount} due`}>
                  {dueCount}
                </span>
              )}
            </button>
          )
        })}
      </div>

      <div role="tabpanel" id="pay-panel-batch" aria-labelledby="pay-tab-batch" hidden={tab !== 'batch'} className="min-h-0 flex-1 overflow-y-auto sm:flex-none sm:overflow-visible flex flex-col sm:block">
        {tab === 'batch' && <PaymentCard onSchedule={startCreate} />}
      </div>
      <div role="tabpanel" id="pay-panel-payroll" aria-labelledby="pay-tab-payroll" hidden={tab !== 'payroll'} className="min-h-0 flex-1 overflow-y-auto sm:flex-none sm:overflow-visible">
        {tab === 'payroll' && (
          <div className="space-y-4">
            <GasStation />
            <PayrollManager onEdit={(payroll) => setEditor({ mode: 'edit', payroll })} onGoBatch={() => setTab('batch')} />
          </div>
        )}
      </div>
      <div role="tabpanel" id="pay-panel-analytics" aria-labelledby="pay-tab-analytics" hidden={tab !== 'analytics'} className="min-h-0 flex-1 overflow-y-auto sm:flex-none sm:overflow-visible">
        {tab === 'analytics' && <PayrollAnalytics />}
      </div>
      <div role="tabpanel" id="pay-panel-treasury" aria-labelledby="pay-tab-treasury" hidden={tab !== 'treasury'} className="min-h-0 flex-1 overflow-y-auto sm:flex-none sm:overflow-visible">
        {tab === 'treasury' && <TreasuryPanel />}
      </div>
      <div role="tabpanel" id="pay-panel-escrow" aria-labelledby="pay-tab-escrow" hidden={tab !== 'escrow'} className="min-h-0 flex-1 overflow-y-auto sm:flex-none sm:overflow-visible">
        {tab === 'escrow' && <EscrowPanel />}
      </div>
      <div role="tabpanel" id="pay-panel-portal" aria-labelledby="pay-tab-portal" hidden={tab !== 'portal'} className="min-h-0 flex-1 overflow-y-auto sm:flex-none sm:overflow-visible">
        {tab === 'portal' && <EmployeePortal />}
      </div>

      <PayrollEditor
        open={editor !== null}
        mode={editor?.mode ?? 'create'}
        initial={editor?.mode === 'edit' ? toFormValues(editor.payroll) : (editor?.values ?? { name: '', token: 'USDC', recipients: [], day: 1, time: DEFAULT_TIME, skipFailed: false, allowanceCycles: 0 })}
        onSave={save}
        onClose={() => setEditor(null)}
      />
    </div>
  )
}
