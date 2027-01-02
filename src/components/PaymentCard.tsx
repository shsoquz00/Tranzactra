'use client'

import { useRef, useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import { CalendarClock, CircleAlert, ClipboardPaste, FileUp, Loader2, Lock, Send, Trash2 } from 'lucide-react'
import { useAccount } from 'wagmi'
import { RecipientTable } from './RecipientTable'
import { RiskScanner } from './RiskScanner'
import { ChainIcon, Skeleton, TokenIcon, TxLink } from './ui'
import { useBatchGas, useBatchPayment } from '@/hooks/useBatchPayment'
import { useRiskScan } from '@/hooks/useRiskScan'
import { useUsdcBalance } from '@/hooks/useUsdcBalance'
import { MAX_BATCH_RECIPIENTS, checkRows, emptyRow, isPayable, parseAmount, parseImport, type ImportedRow, type PayRow } from '@/lib/batch'
import { fmtUsdc, sanitizeAmountInput, shortAddress } from '@/lib/format'
import type { PayrollRecipient } from '@/lib/payroll'
import { ARC, ARC_CHAIN_ID, BATCH_PAYMENT_ADDRESS, TOKEN_SYMBOLS, tokenAddress, type TokenSymbol } from '@/lib/networks'

const MAX_UPLOAD_BYTES = 200_000

function Summary({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col justify-center rounded-xl bg-white/[0.04] px-2.5 py-1 sm:px-3 sm:py-2">
      <dt className="truncate text-[10px] leading-tight text-slate-500 sm:text-[11px]">{label}</dt>
      <dd className="truncate text-[13px] font-semibold tabular-nums text-white sm:text-sm">{children}</dd>
    </div>
  )
}

/** Multi-wallet payment: build a recipient table (or import one), then pay everyone in one transaction on Arc Testnet. */
export interface PayrollDraft {
  token: TokenSymbol
  recipients: PayrollRecipient[]
  skipFailed: boolean
}

export function PaymentCard({ onSchedule }: { onSchedule?: (draft: PayrollDraft) => void }) {
  const { isConnected, address: payerAddress } = useAccount()
  const fileRef = useRef<HTMLInputElement>(null)
  const [token, setToken] = useState<TokenSymbol>('USDC')
  const [rows, setRows] = useState<PayRow[]>(() => [emptyRow()])
  const [uniformOn, setUniformOn] = useState(false)
  const [uniformText, setUniformText] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [notice, setNotice] = useState<string>()
  const [skipFailed, setSkipFailed] = useState(false)
  const [riskAck, setRiskAck] = useState<string>()
  const [names, setNames] = useState<Record<string, string>>({})
  const payment = useBatchPayment()

  const tokenAddr = tokenAddress(ARC, token)
  const { balance, isLoading: balanceLoading, refetch } = useUsdcBalance(ARC_CHAIN_ID, tokenAddr ?? ARC.usdc)

  const checked = checkRows(rows)
  const active = checked.filter((c) => !c.empty)
  const good = checked.filter(isPayable)
  const errorCount = active.length - good.length
  const total = good.reduce((sum, c) => sum + c.amount, 0n)
  const gas = useBatchGas(good.length)
  const uniformValue = uniformOn && parseAmount(uniformText) !== null ? uniformText.trim() : null

  // Pre-payment risk scan: duplicates, reserved addresses, issuer blocklist, spikes against payment history.
  const risk = useRiskScan(
    tokenAddr && good.length > 0 && errorCount === 0
      ? { payer: payerAddress, token: tokenAddr, symbol: token, rows: good.map((c) => ({ address: c.address, amount: c.amount, name: c.row.name.trim() || undefined })) }
      : undefined,
  )
  const riskBlocked = !!risk.scan?.hasCritical && riskAck !== risk.signature

  const { step } = payment.state
  const busy = step === 'approve' || step === 'send'
  // Gas on Arc is paid in USDC, so a USDC batch also needs room for fees.
  const gasReserve = token === 'USDC' ? (gas.usdc ?? 0n) : 0n

  const validation = ((): string | null => {
    if (!BATCH_PAYMENT_ADDRESS) return 'Batch payments are not configured'
    if (!tokenAddr) return `${token} is not available on Arc Testnet`
    if (active.length === 0) return 'Add recipients'
    if (errorCount > 0) return `Fix ${errorCount} row${errorCount === 1 ? '' : 's'} with errors`
    if (good.length > MAX_BATCH_RECIPIENTS) return `Max ${MAX_BATCH_RECIPIENTS} recipients per batch`
    if (riskBlocked) return 'Review the critical findings'
    if (balance !== undefined && total > balance) return `Insufficient ${token} balance`
    if (balance !== undefined && total + gasReserve > balance) return 'Leave some USDC to pay gas'
    return null
  })()

  const updateRow = (id: string, patch: Partial<Omit<PayRow, 'id'>>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const removeRow = (id: string) => setRows((cur) => (cur.length <= 1 ? [emptyRow()] : cur.filter((r) => r.id !== id)))
  const addRow = () => setRows((cur) => (cur.length >= MAX_BATCH_RECIPIENTS ? cur : [...cur, emptyRow({ amount: uniformValue ?? '' })]))
  const clearRows = () => {
    setRows([emptyRow()])
    setNotice(undefined)
  }

  // Bulk Equal Amount: typing applies the value to every row at once. Rows stay editable afterwards.
  const applyUniform = (value: string) => setRows((cur) => cur.map((r) => ({ ...r, amount: value })))
  const onUniformChange = (raw: string) => {
    const next = sanitizeAmountInput(raw)
    if (next === null) return
    setUniformText(next)
    if (parseAmount(next) !== null) applyUniform(next.trim())
  }
  const onUniformToggle = () => {
    const on = !uniformOn
    setUniformOn(on)
    if (on && parseAmount(uniformText) !== null) applyUniform(uniformText.trim())
  }

  const importRows = (items: ImportedRow[]) => {
    if (items.length === 0) {
      setNotice('No recipients found. Use columns for name, wallet address, role and amount.')
      return
    }
    const existing = rows.filter((r) => checkRows([r])[0].empty === false)
    const room = MAX_BATCH_RECIPIENTS - existing.length
    const take = items.slice(0, Math.max(room, 0))
    const added = take.map((item) => emptyRow({ ...item, amount: item.amount || uniformValue || '' }))
    setRows([...existing, ...added])
    setNotice(
      take.length < items.length
        ? `Imported ${take.length} of ${items.length} rows. The limit is ${MAX_BATCH_RECIPIENTS} per batch.`
        : `Imported ${take.length} row${take.length === 1 ? '' : 's'}.`,
    )
  }

  const onFile = async (file: File | undefined) => {
    setNotice(undefined)
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) {
      setNotice('That file is too large. Use a CSV under 200 KB.')
      return
    }
    importRows(parseImport(await file.text()))
  }

  const execute = () => {
    if (validation || !tokenAddr) return
    setNames(Object.fromEntries(good.filter((c) => c.row.name.trim()).map((c) => [c.address.toLowerCase(), c.row.name.trim()])))
    void payment
      .execute({
        token: tokenAddr,
        recipients: good.map((c) => c.address),
        amounts: good.map((c) => c.amount),
        skipFailed,
      })
      .then((res) => {
        if (res) {
          setRows([emptyRow()])
          setNotice(undefined)
          void refetch()
        }
      })
  }

  const result = payment.state.result

  return (
    <div className="flex flex-col gap-2 sm:block sm:space-y-4">
      {/* Scope + asset */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 sm:gap-3">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-400/10 px-2.5 py-1 font-mono text-xs font-semibold text-sky-300 sm:gap-2 sm:px-3 sm:py-1.5">
          <ChainIcon chainId={ARC_CHAIN_ID} size={16} />
          Arc Testnet only
          <Lock className="size-3" aria-hidden />
        </span>
        <div role="radiogroup" aria-label="Payment asset" className="glass-inner grid grid-cols-2 gap-1 p-1">
          {TOKEN_SYMBOLS.map((symbol) => {
            const available = !!tokenAddress(ARC, symbol)
            const selected = token === symbol
            return (
              <button
                key={symbol}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={busy || !available}
                onClick={() => setToken(symbol)}
                className={`flex min-h-9 items-center justify-center gap-2 rounded-xl px-3 font-mono text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-40 sm:min-h-10 sm:px-4 ${
                  selected ? 'bg-sky-400/10 text-white ring-1 ring-sky-400/40' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <TokenIcon token={symbol} size={18} /> {symbol}
              </button>
            )
          })}
        </div>
      </div>

      {/* Bulk equal amount */}
      <section className="glass-inner shrink-0 space-y-2 p-2 sm:p-3" aria-label="Bulk equal amount">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Bulk Equal Amount</p>
            <p className="hidden text-xs text-slate-400 sm:block">Set one amount for every recipient. You can still edit any row afterwards.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={uniformOn}
            aria-label="Same amount for all recipients"
            disabled={busy}
            onClick={onUniformToggle}
            className={`relative h-6 w-11 shrink-0 rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${uniformOn ? 'border-sky-500 bg-sky-500' : 'border-white/20 bg-white/10'}`}
          >
            <span className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${uniformOn ? 'translate-x-5' : ''}`} />
          </button>
        </div>
        {uniformOn && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-1 items-center gap-2 text-xs text-slate-300">
              <span className="whitespace-nowrap">Set uniform amount for all recipients</span>
              <input name="paymentcard-input-1" autoComplete="off"
                inputMode="decimal"
                aria-label={`Uniform ${token} amount`}
                value={uniformText}
                disabled={busy}
                onChange={(e) => onUniformChange(e.target.value)}
                placeholder="10.00"
                className="min-h-10 w-28 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-right tabular-nums text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60"
              />
              <span>{token}</span>
            </label>
            <button
              type="button"
              disabled={busy || parseAmount(uniformText) === null}
              onClick={() => applyUniform(uniformText.trim())}
              className="btn-ghost !min-h-10 !px-3 text-xs"
            >
              Apply to all
            </button>
          </div>
        )}
      </section>

      {/* Recipients */}
      <section className="glass-inner flex min-h-0 flex-col gap-2 p-2 sm:block sm:space-y-3 sm:p-3" aria-label="Recipients">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <p className="eyebrow">Recipients</p>
          <div className="flex items-center gap-2">
            <input name="upload-a-csv-of-recipients" ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" aria-label="Upload a CSV of recipients" onChange={(e) => void onFile(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="btn-ghost !min-h-9 !px-3 text-xs">
              <FileUp className="size-4" aria-hidden /> Upload CSV
            </button>
            <button type="button" disabled={busy} aria-expanded={pasteOpen} onClick={() => setPasteOpen((o) => !o)} className="btn-ghost !min-h-9 !px-3 text-xs">
              <ClipboardPaste className="size-4" aria-hidden /> Paste
            </button>
            <button type="button" disabled={busy || active.length === 0} onClick={clearRows} aria-label="Clear all recipients" className="btn-ghost !min-h-9 !px-3 text-xs">
              <Trash2 className="size-4" aria-hidden />
            </button>
          </div>
        </div>

        {pasteOpen && (
          <div className="space-y-2">
            <label htmlFor="paste-input" className="text-xs text-slate-400">
              Paste rows from a spreadsheet or CSV. Columns are matched by header (Name, Address, Role, Amount) or detected automatically.
            </label>
            <textarea
              id="paste-input"
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={4}
              spellCheck={false}
              autoComplete="off"
              placeholder={'Name, Address, Role, Amount\nAlice Smith, 0x..., Frontend Engineer, 10.00'}
              className="w-full resize-y rounded-xl border border-white/10 bg-white/[0.04] p-3 font-mono text-xs leading-relaxed text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60"
            />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost !min-h-9 !px-3 text-xs" onClick={() => { setPasteText(''); setPasteOpen(false) }}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary !min-h-9 !w-auto !px-4 text-xs"
                disabled={!pasteText.trim()}
                onClick={() => {
                  importRows(parseImport(pasteText))
                  setPasteText('')
                  setPasteOpen(false)
                }}
              >
                Import rows
              </button>
            </div>
          </div>
        )}

        {notice && (
          <p role="status" className="text-xs text-sky-300">
            {notice}
          </p>
        )}

        <RecipientTable rows={checked} symbol={token} uniform={uniformValue} disabled={busy} onChange={updateRow} onRemove={removeRow} onAdd={addRow} />
      </section>

      {/* Summary */}
      <dl className="grid shrink-0 grid-cols-2 gap-1.5 text-sm sm:grid-cols-4 sm:gap-2" aria-label="Transaction summary">
        <Summary label="Total recipients">{good.length}</Summary>
        <Summary label="Total to disburse">
          {fmtUsdc(total, 2)} {token}
        </Summary>
        <Summary label="Estimated gas">{good.length === 0 ? '--' : gas.isLoading ? <Skeleton className="h-4 w-16" /> : gas.usdc !== undefined ? `~${fmtUsdc(gas.usdc, 4)} USDC` : 'Unavailable'}</Summary>
        <Summary label={`Your ${token}`}>{!isConnected ? '--' : balanceLoading ? <Skeleton className="h-4 w-14" /> : fmtUsdc(balance, 2)}</Summary>
      </dl>

      <RiskScanner scan={risk.scan} isLoading={risk.isLoading} signature={risk.signature} acknowledgedFor={riskAck} onAcknowledge={setRiskAck} />

      <label className="flex shrink-0 items-start gap-2 text-[11px] leading-snug text-slate-300 sm:text-xs">
        <input name="paymentcard-checkbox-1" type="checkbox" checked={skipFailed} disabled={busy} onChange={(e) => setSkipFailed(e.target.checked)} className="mt-0.5 size-4 accent-sky-500" />
        <span className="text-pretty sm:hidden">Skip recipients that cannot receive {token} and pay the rest. Off means all or nothing.</span>
        <span className="hidden text-pretty sm:inline">
          Skip recipients that cannot receive {token} (for example a blocked address) and pay the rest. Skipped amounts stay in your wallet and are listed afterwards. Off means all or nothing.
        </span>
      </label>

      {!BATCH_PAYMENT_ADDRESS && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200">The batch payment contract address is not configured for this app.</p>
      )}

      <div className="flex shrink-0 gap-2 sm:flex-col sm:gap-4">
      {!isConnected ? (
        <ConnectKitButton.Custom>
          {({ show }) => (
            <button type="button" className="btn-primary" onClick={show}>
              Connect Wallet
            </button>
          )}
        </ConnectKitButton.Custom>
      ) : (
        <button type="button" className="btn-primary min-w-0 flex-1" disabled={!!validation || busy} onClick={execute}>
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden /> {payment.state.detail ?? 'Working...'}
            </>
          ) : (
            <>
              <Send className="size-4" aria-hidden /> {validation ?? 'Execute Batch Payment'}
            </>
          )}
        </button>
      )}

      {isConnected && onSchedule && (
        <button
          type="button"
          aria-label="Save as Recurring Payroll"
          className="btn-ghost shrink-0 max-sm:!min-h-11 max-sm:!w-11 max-sm:!px-0 sm:w-full"
          disabled={busy || active.length === 0 || errorCount > 0}
          onClick={() =>
            onSchedule({
              token,
              skipFailed,
              recipients: active.map((c) => ({ name: c.row.name.trim(), address: c.row.address.trim(), role: c.row.role.trim(), amount: c.row.amount.trim() })),
            })
          }
        >
          <CalendarClock className="size-4" aria-hidden /> <span className="max-sm:sr-only">Save as Recurring Payroll</span>
        </button>
      )}
      </div>

      {step === 'error' && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{payment.state.error}</span>
          <button type="button" onClick={payment.reset} className="shrink-0 text-xs font-semibold underline">
            Dismiss
          </button>
        </p>
      )}

      {step === 'done' && result && (
        <section className="glass-inner space-y-2 p-3 text-sm" aria-label="Batch result">
          <p className="font-semibold text-green-300">
            Paid {result.paid} recipient{result.paid === 1 ? '' : 's'}, {fmtUsdc(result.total, 2)} {token} in total.
          </p>
          <TxLink chainId={ARC_CHAIN_ID} hash={result.tx} label="View batch transaction" />
          {result.skipped.length > 0 && (
            <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200">
              <p className="font-semibold">{result.skipped.length} skipped. These amounts never left your wallet:</p>
              <ul className="mt-1 space-y-0.5 font-mono">
                {result.skipped.map((s) => (
                  <li key={s.recipient}>
                    {names[s.recipient.toLowerCase()] ? `${names[s.recipient.toLowerCase()]} · ` : ''}{shortAddress(s.recipient)} - {fmtUsdc(s.amount, 2)} {token}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" onClick={payment.reset} className="text-xs font-semibold text-sky-300 underline">
            Start a new batch
          </button>
        </section>
      )}
    </div>
  )
}
