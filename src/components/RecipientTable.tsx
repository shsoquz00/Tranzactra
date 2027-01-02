'use client'

import { Copy, Plus, Trash2 } from 'lucide-react'
import { MAX_BATCH_RECIPIENTS, type CheckedRow, type PayRow } from '@/lib/batch'
import { sanitizeAmountInput } from '@/lib/format'

interface Props {
  rows: readonly CheckedRow[]
  symbol: string
  /** The uniform amount currently applied to all rows, or null when the bulk option is off. Rows that differ are tagged "custom". */
  uniform: string | null
  disabled: boolean
  onChange: (id: string, patch: Partial<Omit<PayRow, 'id'>>) => void
  onRemove: (id: string) => void
  onAdd: () => void
}

const fieldClass =
  'min-h-10 w-full min-w-0 rounded-lg border bg-white/[0.04] px-2.5 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-sky-300/60 disabled:opacity-60'

/** One shared column template, so the header and every row line up identically on mobile and desktop. */
const COLUMNS = 'grid grid-cols-[1.75rem_minmax(8rem,1fr)_minmax(14rem,1.7fr)_minmax(8rem,1fr)_6.5rem_2.5rem] items-center gap-2'

/**
 * Editable row-by-row recipient table: employee name, wallet address, job title and amount, with add and remove.
 * The table keeps the same structure at every screen size. On narrow screens it scrolls sideways inside its own
 * container instead of reflowing, so columns never overlap or wrap.
 */
export function RecipientTable({ rows, symbol, uniform, disabled, onChange, onRemove, onAdd }: Props) {
  const atLimit = rows.length >= MAX_BATCH_RECIPIENTS
  return (
    <div className="flex min-h-0 flex-col gap-2 sm:block sm:space-y-2">
      <div
        role="region"
        aria-label="Recipients table, scrolls sideways on small screens"
        tabIndex={0}
        className="max-h-[max(7.5rem,calc(100dvh-37rem))] overflow-auto rounded-xl sm:max-h-[22rem] border border-white/10 bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
      >
        <div className="min-w-[700px]">
          <div
            aria-hidden
            className={`${COLUMNS} sticky top-0 z-10 border-b border-white/10 bg-white/80 px-2 py-1.5 font-mono sm:py-2 text-[11px] uppercase tracking-wide text-slate-500 backdrop-blur-sm`}
          >
            <span className="text-center">#</span>
            <span>Employee name</span>
            <span>Wallet address</span>
            <span>Job title / role</span>
            <span className="text-right">{symbol}</span>
            <span />
          </div>

          <ul aria-label="Recipients" className="divide-y divide-white/10">
            {rows.map((c, index) => {
              const { row } = c
              const addressBad = !c.empty && !!c.addressError
              const amountBad = !c.empty && !!c.amountError
              const custom = uniform !== null && row.amount.trim() !== '' && row.amount.trim() !== uniform
              const error = c.empty ? null : (c.addressError ?? c.amountError ?? null)
              return (
                <li key={row.id} className="px-2 py-1.5 sm:py-2">
                  <div className={COLUMNS}>
                    <span className="text-center font-mono text-xs tabular-nums text-slate-500">{index + 1}</span>
                    <input name="employee-name"
                      value={row.name}
                      disabled={disabled}
                      onChange={(e) => onChange(row.id, { name: e.target.value })}
                      aria-label={`Employee name, recipient ${index + 1}`}
                      placeholder="Employee name"
                      autoComplete="off"
                      className={`${fieldClass} border-white/10`}
                    />
                    <input name="0x-wallet-address"
                      value={row.address}
                      disabled={disabled}
                      onChange={(e) => onChange(row.id, { address: e.target.value.trim() })}
                      aria-label={`Wallet address, recipient ${index + 1}`}
                      aria-invalid={addressBad}
                      placeholder="0x wallet address"
                      autoComplete="off"
                      spellCheck={false}
                      className={`${fieldClass} font-mono text-xs ${addressBad ? 'border-red-400/70' : 'border-white/10'}`}
                    />
                    <input name="job-title-role"
                      value={row.role}
                      disabled={disabled}
                      onChange={(e) => onChange(row.id, { role: e.target.value })}
                      aria-label={`Job title or role, recipient ${index + 1}`}
                      placeholder="Job title / role"
                      autoComplete="off"
                      className={`${fieldClass} border-white/10`}
                    />
                    <div>
                      <input name="recipienttable-input-4" autoComplete="off"
                        value={row.amount}
                        disabled={disabled}
                        inputMode="decimal"
                        onChange={(e) => {
                          const next = sanitizeAmountInput(e.target.value)
                          if (next !== null) onChange(row.id, { amount: next })
                        }}
                        aria-label={`${symbol} amount, recipient ${index + 1}`}
                        aria-invalid={amountBad}
                        placeholder="0.00"
                        className={`${fieldClass} text-right tabular-nums ${amountBad ? 'border-red-400/70' : 'border-white/10'}`}
                      />
                      {custom && <span className="mt-0.5 block whitespace-nowrap text-right text-[10px] font-semibold text-sky-300">custom amount</span>}
                    </div>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onRemove(row.id)}
                      aria-label={`Remove recipient ${index + 1}`}
                      className="btn-ghost !min-h-10 !w-10 shrink-0 !p-0"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  </div>
                  {(error || c.duplicate) && (
                    <p className="mt-1.5 flex items-center gap-1.5 pl-9 text-[11px]" role={error ? 'alert' : undefined}>
                      {error ? (
                        <span className="text-red-300">
                          Row {index + 1}: {error}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-300">
                          <Copy className="size-3" aria-hidden /> Row {index + 1}: this address appears more than once
                        </span>
                      )}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </div>
            <button type="button" disabled={disabled || atLimit} onClick={onAdd} className="btn-ghost w-full shrink-0 border-dashed font-mono text-sm max-sm:!min-h-9">
        <Plus className="size-4" aria-hidden /> Add Recipient Row
        <span className="text-xs text-slate-500">
          {rows.length} / {MAX_BATCH_RECIPIENTS}
        </span>
      </button>
    </div>
  )
}
