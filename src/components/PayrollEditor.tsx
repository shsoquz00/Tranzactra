'use client'

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CalendarClock, CircleAlert, Loader2, ShieldCheck, X } from 'lucide-react'
import { erc20Abi } from 'viem'
import { useConfig } from 'wagmi'
import { writeContract } from 'wagmi/actions'
import { RecipientTable } from './RecipientTable'
import { TokenIcon } from './ui'
import { MAX_BATCH_RECIPIENTS, checkRows, emptyRow, isPayable, type PayRow } from '@/lib/batch'
import { fmtUsdc } from '@/lib/format'
import { ARC, ARC_CHAIN_ID, BATCH_PAYMENT_ADDRESS, TOKEN_SYMBOLS, tokenAddress, type TokenSymbol } from '@/lib/networks'
import { DEFAULT_TIME, describeSchedule, type PayrollRecipient } from '@/lib/payroll'
import { describeError, isUserRejection, runTx } from '@/lib/tx'

export interface PayrollFormValues {
  name: string
  token: TokenSymbol
  recipients: PayrollRecipient[]
  day: number
  time: string
  skipFailed: boolean
  allowanceCycles: number
}

interface Props {
  open: boolean
  mode: 'create' | 'edit'
  initial: PayrollFormValues
  onSave: (values: PayrollFormValues) => void
  onClose: () => void
}

const DAYS = [...Array.from({ length: 28 }, (_, i) => i + 1), 0]
const CYCLE_OPTIONS = [0, 1, 3, 6, 12]
const field =
  'min-h-10 w-full min-w-0 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-sm text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60 disabled:opacity-60'

/** Create or edit a recurring payroll: roster, monthly day and time, asset, and an optional allowance for the coming runs. */
export function PayrollEditor({ open, mode, initial, onSave, onClose }: Props) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden />
          <EditorPanel mode={mode} initial={initial} onSave={onSave} onClose={onClose} />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// Mounted only while open, so the form always starts from `initial`.
function EditorPanel({ mode, initial, onSave, onClose }: Omit<Props, 'open'>) {
  const config = useConfig()
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(initial.name)
  const [token, setToken] = useState<TokenSymbol>(initial.token)
  const [day, setDay] = useState(initial.day)
  const [time, setTime] = useState(initial.time || DEFAULT_TIME)
  const [skipFailed, setSkipFailed] = useState(initial.skipFailed)
  const [cycles, setCycles] = useState(initial.allowanceCycles)
  const [rows, setRows] = useState<PayRow[]>(() => (initial.recipients.length ? initial.recipients.map((r) => emptyRow(r)) : [emptyRow()]))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    nameRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !saving && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  const checked = checkRows(rows)
  const active = checked.filter((c) => !c.empty)
  const good = checked.filter(isPayable)
  const errorCount = active.length - good.length
  const total = good.reduce((sum, c) => sum + c.amount, 0n)
  const tokenAddr = tokenAddress(ARC, token)

  const validation = ((): string | null => {
    if (!name.trim()) return 'Give this payroll a name'
    if (!BATCH_PAYMENT_ADDRESS) return 'Batch payments are not configured'
    if (!tokenAddr) return `${token} is not available on Arc Testnet`
    if (!/^\d{2}:\d{2}$/.test(time)) return 'Pick a time'
    if (active.length === 0) return 'Add at least one recipient'
    if (errorCount > 0) return `Fix ${errorCount} row${errorCount === 1 ? '' : 's'} with errors`
    if (good.length > MAX_BATCH_RECIPIENTS) return `Max ${MAX_BATCH_RECIPIENTS} recipients`
    return null
  })()

  const save = async () => {
    if (validation || !tokenAddr || !BATCH_PAYMENT_ADDRESS) return
    setError(undefined)
    setSaving(true)
    try {
      // Optional: let the batch contract pull the next few monthly runs, so each run is a single transaction.
      if (cycles > 0) {
        const batch = BATCH_PAYMENT_ADDRESS
        await runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, { ...fx, address: tokenAddr, abi: erc20Abi, functionName: 'approve', args: [batch, total * BigInt(cycles)], chainId: ARC_CHAIN_ID }),
        )
      }
      onSave({
        name: name.trim(),
        token,
        day,
        time,
        skipFailed,
        allowanceCycles: cycles,
        recipients: active.map((c) => ({ name: c.row.name.trim(), address: c.row.address.trim(), role: c.row.role.trim(), amount: c.row.amount.trim() })),
      })
    } catch (e) {
      if (!isUserRejection(e)) setError(describeError(e))
      setSaving(false)
    }
  }

  return (
    <motion.section
      role="dialog"
      aria-modal="true"
      aria-labelledby="payroll-editor-title"
      className="glass-card relative flex max-h-[92dvh] w-full flex-col overflow-hidden !rounded-b-none bg-slate-900/90 shadow-2xl sm:max-w-4xl sm:!rounded-3xl"
      initial={{ y: 40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 40, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 380, damping: 38 }}
    >
      <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2">
          <CalendarClock className="size-5 text-sky-300" aria-hidden />
          <h2 id="payroll-editor-title" className="display text-lg font-bold text-white">
            {mode === 'create' ? 'Save as Recurring Payroll' : 'Edit payroll'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          aria-label="Close"
          className="flex size-10 items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
        >
          <X className="size-5" aria-hidden />
        </button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs text-slate-400">
            Payroll name
            <input name="engineering-team" autoComplete="off" ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Engineering team" className={field} />
          </label>
          <div className="space-y-1 text-xs text-slate-400">
            Pay in
            <div role="radiogroup" aria-label="Payment asset" className="glass-inner grid grid-cols-2 gap-1 p-1">
              {TOKEN_SYMBOLS.map((symbol) => {
                const selected = token === symbol
                return (
                  <button
                    key={symbol}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={saving || !tokenAddress(ARC, symbol)}
                    onClick={() => setToken(symbol)}
                    className={`flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 font-mono text-sm font-semibold disabled:opacity-40 ${selected ? 'bg-sky-400/10 text-white ring-1 ring-sky-400/40' : 'text-slate-400'}`}
                  >
                    <TokenIcon token={symbol} size={16} /> {symbol}
                  </button>
                )
              })}
            </div>
          </div>
          <label className="space-y-1 text-xs text-slate-400">
            Day of the month
            <select name="payrolleditor-select-1" value={day} onChange={(e) => setDay(Number(e.target.value))} className={field}>
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {d === 0 ? 'Last day of the month' : `Day ${d}`}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs text-slate-400">
            Time ({Intl.DateTimeFormat().resolvedOptions().timeZone})
            <input name="payrolleditor-time-1" autoComplete="off" type="time" value={time} onChange={(e) => setTime(e.target.value)} className={field} />
          </label>
        </div>
        <p className="text-xs text-sky-300">{describeSchedule({ day, time })}</p>

        <section className="space-y-2" aria-label="Roster">
          <p className="eyebrow">Roster</p>
          <RecipientTable
            rows={checked}
            symbol={token}
            uniform={null}
            disabled={saving}
            onChange={(id, patch) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)))}
            onRemove={(id) => setRows((cur) => (cur.length <= 1 ? [emptyRow()] : cur.filter((r) => r.id !== id)))}
            onAdd={() => setRows((cur) => (cur.length >= MAX_BATCH_RECIPIENTS ? cur : [...cur, emptyRow()]))}
          />
        </section>

        <section className="glass-inner space-y-2 p-3" aria-label="Allowance">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-sky-300" aria-hidden />
            <div className="min-w-0 flex-1 text-xs text-slate-300">
              <p className="font-semibold text-white">Allowance for upcoming runs</p>
              <p className="mt-0.5 text-pretty text-slate-400">
                Funds stay in your wallet until each run. Pre-approving lets the batch contract pull each month's payment, so a run is one confirmation. You can change or revoke this from your wallet at any time.
              </p>
            </div>
          </div>
          <label className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            Pre-approve
            <select name="months-of-allowance" value={cycles} onChange={(e) => setCycles(Number(e.target.value))} className={`${field} !w-auto`} aria-label="Months of allowance">
              {CYCLE_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c === 0 ? 'Nothing (approve at each run)' : `${c} monthly run${c === 1 ? '' : 's'}`}
                </option>
              ))}
            </select>
            {cycles > 0 && (
              <span className="tabular-nums text-slate-400">
                = {fmtUsdc(total * BigInt(cycles), 2)} {token}
              </span>
            )}
          </label>
        </section>

        <label className="flex items-start gap-2 text-xs text-slate-300">
          <input name="payrolleditor-checkbox-1" type="checkbox" checked={skipFailed} disabled={saving} onChange={(e) => setSkipFailed(e.target.checked)} className="mt-0.5 size-4 accent-sky-500" />
          <span className="text-pretty">Skip recipients that cannot receive {token} and pay the rest. Off means all or nothing.</span>
        </label>

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3 sm:px-6">
        <p className="text-sm tabular-nums text-slate-300">
          {good.length} recipient{good.length === 1 ? '' : 's'} · {fmtUsdc(total, 2)} {token} per month
        </p>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-primary !w-auto px-5" disabled={!!validation || saving} onClick={() => void save()}>
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden /> {cycles > 0 ? 'Approving...' : 'Saving...'}
              </>
            ) : (
              (validation ?? (mode === 'create' ? 'Save payroll' : 'Save changes'))
            )}
          </button>
        </div>
      </footer>
    </motion.section>
  )
}

