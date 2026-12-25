'use client'

import { PayrollRiskGate } from './PayrollRiskGate'
import { useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import { CalendarClock, CircleAlert, ChevronDown, Info, Loader2, Pause, Pencil, Play, SkipForward, Trash2 } from 'lucide-react'
import { useAccount } from 'wagmi'
import { TokenIcon, TxLink } from './ui'
import { useBatchPayment } from '@/hooks/useBatchPayment'
import { useNow } from '@/hooks/useNow'
import { fmtUsdc, shortAddress } from '@/lib/format'
import { ARC, ARC_CHAIN_ID, tokenAddress } from '@/lib/networks'
import {
  deletePayroll,
  describeSchedule,
  formatWhen,
  isDue,
  nextRunAfter,
  patchPayroll,
  periodLabel,
  recordRun,
  summarize,
  usePayrolls,
  type Payroll,
} from '@/lib/payroll'

function Badge({ tone, children }: { tone: 'due' | 'active' | 'paused'; children: React.ReactNode }) {
  const style = {
    due: 'border-amber-400/50 bg-amber-400/15 text-amber-200',
    active: 'border-green-400/40 bg-green-400/10 text-green-300',
    paused: 'border-white/15 bg-white/5 text-slate-400',
  }[tone]
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${style}`}>{children}</span>
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-slate-500">{label}</dt>
      <dd className="truncate text-sm font-semibold tabular-nums text-white">{children}</dd>
    </div>
  )
}

/** Read-only roster and run history for one payroll. Scrolls sideways on small screens like the editable table. */
function Details({ payroll }: { payroll: Payroll }) {
  return (
    <div className="space-y-3">
      <div role="region" aria-label="Roster, scrolls sideways on small screens" tabIndex={0} className="max-h-60 overflow-auto rounded-xl border border-white/10 bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="sticky top-0 bg-white/80 font-mono uppercase tracking-wide text-slate-500 backdrop-blur-sm">
            <tr>
              <th className="px-3 py-2 font-medium">Employee</th>
              <th className="px-3 py-2 font-medium">Wallet</th>
              <th className="px-3 py-2 font-medium">Role</th>
              <th className="px-3 py-2 text-right font-medium">{payroll.token}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10 text-slate-200">
            {payroll.recipients.map((r, i) => (
              <tr key={`${r.address}-${i}`}>
                <td className="px-3 py-2">{r.name || '-'}</td>
                <td className="px-3 py-2 font-mono">{shortAddress(r.address as `0x${string}`)}</td>
                <td className="px-3 py-2">{r.role || '-'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.amount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <p className="eyebrow mb-1">Run history</p>
        {payroll.runs.length === 0 ? (
          <p className="text-xs text-slate-500">No runs yet.</p>
        ) : (
          <ul className="space-y-1">
            {payroll.runs.map((run) => (
              <li key={run.at} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-3 py-1.5 text-xs">
                <span className="text-slate-300">
                  {run.period} · {formatWhen(run.at)}
                </span>
                <span className="flex items-center gap-3">
                  {run.status === 'paid' ? (
                    <span className="tabular-nums text-green-300">
                      Paid {run.paid} · {fmtUsdc(BigInt(run.total), 2)} {payroll.token}
                      {run.skipped > 0 ? ` · ${run.skipped} skipped` : ''}
                    </span>
                  ) : (
                    <span className="text-slate-400">{run.status === 'skipped' ? 'Skipped' : (run.error ?? 'Failed')}</span>
                  )}
                  {run.tx && <TxLink chainId={ARC_CHAIN_ID} hash={run.tx} label="View" />}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** Saved recurring payrolls: due state, run, skip, pause, edit and cancel. Stored in this browser, per wallet. */
export function PayrollManager({ onEdit, onGoBatch }: { onEdit: (payroll: Payroll) => void; onGoBatch: () => void }) {
  const { address, isConnected } = useAccount()
  const payrolls = usePayrolls(address)
  const now = useNow()
  const payment = useBatchPayment()
  const [activeId, setActiveId] = useState<string>()
  const [expanded, setExpanded] = useState<string>()
  const [confirmDelete, setConfirmDelete] = useState<string>()
  const [localError, setLocalError] = useState<{ id: string; message: string }>()

  const busy = payment.state.step === 'approve' || payment.state.step === 'send'
  const dueCount = payrolls.filter((p) => isDue(p, now)).length

  const run = async (p: Payroll) => {
    if (!address) return
    const tokenAddr = tokenAddress(ARC, p.token)
    const sum = summarize(p.recipients)
    setLocalError(undefined)
    setActiveId(p.id)
    if (!tokenAddr || sum.good.length === 0 || sum.errorCount > 0) {
      setLocalError({ id: p.id, message: 'This roster has rows that need fixing. Edit the payroll first.' })
      return
    }
    const due = isDue(p, Date.now())
    const res = await payment.execute({
      token: tokenAddr,
      recipients: sum.good.map((c) => c.address),
      amounts: sum.good.map((c) => c.amount),
      skipFailed: p.skipFailed,
    })
    if (!res) return
    patchPayroll(address, p.id, (cur) =>
      recordRun(
        { ...cur, nextRunAt: due ? nextRunAfter(cur.day, cur.time, Date.now()) : cur.nextRunAt },
        { at: Date.now(), period: due ? periodLabel(cur.nextRunAt) : 'Manual', status: 'paid', tx: res.tx, paid: res.paid, total: res.total.toString(), skipped: res.skipped.length },
      ),
    )
  }

  const skipCycle = (p: Payroll) => {
    if (!address) return
    patchPayroll(address, p.id, (cur) =>
      recordRun({ ...cur, nextRunAt: nextRunAfter(cur.day, cur.time, Date.now()) }, { at: Date.now(), period: periodLabel(cur.nextRunAt), status: 'skipped', paid: 0, total: '0', skipped: 0 }),
    )
  }

  const togglePause = (p: Payroll) => {
    if (!address) return
    patchPayroll(address, p.id, (cur) =>
      cur.status === 'active' ? { ...cur, status: 'paused' } : { ...cur, status: 'active', nextRunAt: nextRunAfter(cur.day, cur.time, Date.now()) },
    )
  }

  if (!isConnected) {
    return (
      <div className="glass-inner space-y-3 p-4 text-sm text-slate-400">
        <p>Connect your wallet to see the payrolls saved for it.</p>
        <ConnectKitButton.Custom>
          {({ show }) => (
            <button type="button" className="btn-primary" onClick={show}>
              Connect Wallet
            </button>
          )}
        </ConnectKitButton.Custom>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <p className="glass-inner flex items-start gap-2 p-3 text-xs text-slate-400">
        <Info className="mt-0.5 size-4 shrink-0 text-sky-300" aria-hidden />
        <span className="text-pretty">
          Payrolls are saved in this browser for this wallet. When one comes due, open this page and confirm the transaction in your wallet: a closed browser cannot sign payments. Funds stay in your wallet until then, and missed months are not paid automatically.
        </span>
      </p>

      {dueCount > 0 && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-sm font-semibold text-amber-200">
          <CalendarClock className="size-4 shrink-0" aria-hidden />
          {dueCount === 1 ? '1 payroll is due.' : `${dueCount} payrolls are due.`} Run it below.
        </p>
      )}

      {payrolls.length === 0 ? (
        <div className="glass-inner space-y-3 p-5 text-center text-sm text-slate-400">
          <p>No recurring payrolls yet.</p>
          <p className="text-pretty">Fill in the recipient table on the Batch Payment tab, then choose "Save as Recurring Payroll".</p>
          <button type="button" className="btn-ghost mx-auto" onClick={onGoBatch}>
            Go to Batch Payment
          </button>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Recurring payrolls">
          {payrolls.map((p) => {
            const due = isDue(p, now)
            const sum = summarize(p.recipients)
            const isActive = activeId === p.id
            const open = expanded === p.id
            return (
              <li key={p.id} className="glass-inner space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <TokenIcon token={p.token} size={20} />
                    <h3 className="display truncate text-base font-bold text-white">{p.name}</h3>
                  </div>
                  {due ? <Badge tone="due">Due now</Badge> : p.status === 'active' ? <Badge tone="active">Active</Badge> : <Badge tone="paused">Paused</Badge>}
                </div>

                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat label="Schedule">{describeSchedule(p)}</Stat>
                  <Stat label="Recipients">{sum.good.length}</Stat>
                  <Stat label="Per month">
                    {fmtUsdc(sum.total, 2)} {p.token}
                  </Stat>
                  <Stat label="Next run">{p.status === 'paused' ? 'Paused' : formatWhen(p.nextRunAt)}</Stat>
                </dl>

                {sum.errorCount > 0 && (
                  <p role="alert" className="text-xs text-red-300">
                    {sum.errorCount} roster row{sum.errorCount === 1 ? ' needs' : 's need'} fixing before this can run.
                  </p>
                )}

                <PayrollRiskGate payroll={p}>
                  {(blocked) => (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={due ? 'btn-primary !w-auto px-4' : 'btn-ghost'} disabled={busy || blocked} onClick={() => void run(p)}>
                    {busy && isActive ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />}
                    {busy && isActive ? (payment.state.detail ?? 'Working...') : due ? 'Run payroll' : 'Run now'}
                  </button>
                  {due && (
                    <button type="button" className="btn-ghost" disabled={busy} onClick={() => skipCycle(p)}>
                      <SkipForward className="size-4" aria-hidden /> Skip this month
                    </button>
                  )}
                  <button type="button" className="btn-ghost" disabled={busy} onClick={() => togglePause(p)}>
                    {p.status === 'active' ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
                    {p.status === 'active' ? 'Pause' : 'Resume'}
                  </button>
                  <button type="button" className="btn-ghost" disabled={busy} onClick={() => onEdit(p)}>
                    <Pencil className="size-4" aria-hidden /> Edit
                  </button>
                  {confirmDelete === p.id ? (
                    <button
                      type="button"
                      className="btn-ghost !border-red-400/50 !text-red-300"
                      onClick={() => {
                        if (address) deletePayroll(address, p.id)
                        setConfirmDelete(undefined)
                      }}
                    >
                      <Trash2 className="size-4" aria-hidden /> Confirm cancel
                    </button>
                  ) : (
                    <button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirmDelete(p.id)} aria-label={`Cancel payroll ${p.name}`}>
                      <Trash2 className="size-4" aria-hidden /> Cancel
                    </button>
                  )}
                </div>
                  )}
                </PayrollRiskGate>

                {isActive && localError?.id === p.id && (
                  <p role="alert" className="text-xs text-red-300">
                    {localError.message}
                  </p>
                )}
                {isActive && payment.state.step === 'error' && (
                  <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1">{payment.state.error}</span>
                    <button type="button" onClick={payment.reset} className="shrink-0 text-xs font-semibold underline">
                      Dismiss
                    </button>
                  </p>
                )}
                {isActive && payment.state.step === 'done' && payment.state.result && (
                  <p className="text-sm text-green-300">
                    Paid {payment.state.result.paid} recipient{payment.state.result.paid === 1 ? '' : 's'}, {fmtUsdc(payment.state.result.total, 2)} {p.token}.{' '}
                    <TxLink chainId={ARC_CHAIN_ID} hash={payment.state.result.tx} label="View transaction" />
                  </p>
                )}

                <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? undefined : p.id)} className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 underline-offset-2 hover:underline">
                  <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
                  {open ? 'Hide roster and history' : 'Show roster and history'}
                </button>
                {open && <Details payroll={p} />}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
