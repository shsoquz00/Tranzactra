'use client'

import { useState } from 'react'
import { RiskScanner } from './RiskScanner'
import { useRiskScan } from '@/hooks/useRiskScan'
import { Loader2, Send } from 'lucide-react'
import { isAddress, type Address } from 'viem'
import type { TreasuryVaultPosition } from '@/hooks/useTreasury'
import { MAX_BATCH_RECIPIENTS, checkRows, emptyRow, isPayable, parseImport } from '@/lib/batch'
import { fmtUsdc, sanitizeAmountInput, tryParseUsdc } from '@/lib/format'
import { ARC, LOCK_TIERS, VAULT_ADDRESS, tokenAddress, type TokenSymbol } from '@/lib/networks'
import { buildBatchCalls, buildTransfer, buildVaultAction, buildVaultDeposit, type TreasuryCall } from '@/lib/treasury'

type Kind = 'batch' | 'vault-deposit' | 'vault-action' | 'transfer'

const KINDS: Array<{ id: Kind; label: string }> = [
  { id: 'batch', label: 'Batch payment' },
  { id: 'vault-deposit', label: 'Vault deposit' },
  { id: 'vault-action', label: 'Vault withdraw / unlock' },
  { id: 'transfer', label: 'Transfer' },
]

const field = 'min-h-10 w-full min-w-0 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-sm text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60 disabled:opacity-60'

interface Props {
  busy: boolean
  /** The treasury that would pay. Its payment history is the baseline for the risk scan. */
  treasury: Address | undefined
  threshold: number
  positions: readonly TreasuryVaultPosition[]
  onSubmit: (calls: TreasuryCall[], description: string) => Promise<unknown>
}

/** Build a proposal for the treasury to approve. Nothing moves until enough owners approve and one executes. */
export function TreasuryNewProposal({ busy, treasury, threshold, positions, onSubmit }: Props) {
  const [kind, setKind] = useState<Kind>('batch')
  const [token, setToken] = useState<TokenSymbol>('USDC')
  const [text, setText] = useState('')
  const [skipFailed, setSkipFailed] = useState(false)
  const [amountText, setAmountText] = useState('')
  const [days, setDays] = useState<number>(30)
  const [positionId, setPositionId] = useState('')
  const [vaultAction, setVaultAction] = useState<'withdraw' | 'requestEarlyUnlock'>('withdraw')
  const [to, setTo] = useState('')

  const tokenAddr = tokenAddress(ARC, token)
  const amount = tryParseUsdc(amountText)
  const rows = kind === 'batch' ? checkRows(parseImport(text).map((r) => emptyRow(r))) : []
  const good = rows.filter(isPayable)
  const bad = rows.filter((r) => !r.empty && !isPayable(r)).length
  const total = good.reduce((s, r) => s + r.amount, 0n)
  const openPositions = positions.filter((p) => !p.withdrawn)
  const [riskAck, setRiskAck] = useState<string>()
  const risk = useRiskScan(
    kind === 'batch' && tokenAddr && good.length > 0 && bad === 0
      ? { payer: treasury, token: tokenAddr, symbol: token, rows: good.map((r) => ({ address: r.address, amount: r.amount, name: r.row.name.trim() || undefined })) }
      : undefined,
  )
  const riskBlocked = !!risk.scan?.hasCritical && riskAck !== risk.signature

  const build = (): { calls: TreasuryCall[]; note: string } | string => {
    if (!tokenAddr) return `${token} is not available on Arc Testnet`
    switch (kind) {
      case 'batch':
        if (rows.every((r) => r.empty)) return 'Add recipients'
        if (bad > 0) return `Fix ${bad} row${bad === 1 ? '' : 's'}`
        if (good.length > MAX_BATCH_RECIPIENTS) return `Max ${MAX_BATCH_RECIPIENTS} recipients`
        if (riskBlocked) return 'Review the critical findings'
        return {
          calls: buildBatchCalls(tokenAddr, good.map((r) => r.address), good.map((r) => r.amount), skipFailed),
          note: `Pay ${good.length} recipients, ${fmtUsdc(total)} ${token}`,
        }
      case 'vault-deposit':
        if (!VAULT_ADDRESS) return 'The vault is not configured'
        if (!amount || amount <= 0n) return 'Enter an amount'
        return { calls: buildVaultDeposit(amount, days), note: `Vault deposit ${fmtUsdc(amount)} USDC for ${days} days` }
      case 'vault-action': {
        if (!VAULT_ADDRESS) return 'The vault is not configured'
        if (!positionId) return openPositions.length === 0 ? 'The treasury has no vault positions' : 'Choose a position'
        return { calls: buildVaultAction(vaultAction, BigInt(positionId)), note: `Vault ${vaultAction === 'withdraw' ? 'withdraw' : 'early unlock'} #${positionId}` }
      }
      case 'transfer':
        if (!isAddress(to, { strict: false })) return 'Enter a valid recipient address'
        if (!amount || amount <= 0n) return 'Enter an amount'
        return { calls: buildTransfer(tokenAddr, to, amount), note: `Send ${fmtUsdc(amount)} ${token}` }
    }
  }
  const built = build()
  const problem = typeof built === 'string' ? built : null

  const submit = async () => {
    if (typeof built === 'string') return
    const ok = await onSubmit(built.calls, built.note)
    if (ok) {
      setText('')
      setAmountText('')
      setTo('')
    }
  }

  const assetPicker = (
    <div role="radiogroup" aria-label="Asset" className="glass-inner inline-grid grid-cols-2 gap-1 p-1">
      {(['USDC', 'EURC'] as const).map((symbol) => (
        <button
          key={symbol}
          type="button"
          role="radio"
          aria-checked={token === symbol}
          disabled={busy || !tokenAddress(ARC, symbol)}
          onClick={() => setToken(symbol)}
          className={`min-h-9 rounded-lg px-4 font-mono text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-40 ${token === symbol ? 'bg-sky-400/10 text-white ring-1 ring-sky-400/40' : 'text-slate-400'}`}
        >
          {symbol}
        </button>
      ))}
    </div>
  )

  const amountField = (
    <input name="amount" autoComplete="off"
      inputMode="decimal"
      value={amountText}
      disabled={busy}
      onChange={(e) => {
        const next = sanitizeAmountInput(e.target.value)
        if (next !== null) setAmountText(next)
      }}
      aria-label="Amount"
      placeholder="0.00"
      className={`${field} text-right tabular-nums`}
    />
  )

  return (
    <section className="glass-inner space-y-3 p-3" aria-label="New proposal">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="display text-base font-bold text-white">New proposal</h3>
        <span className="text-xs text-slate-400">Needs {threshold} approval{threshold === 1 ? '' : 's'} before it can run</span>
      </div>

      <div role="radiogroup" aria-label="Proposal type" className="flex flex-wrap gap-1.5">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={kind === k.id}
            disabled={busy}
            onClick={() => setKind(k.id)}
            className={`min-h-9 rounded-full border px-3 font-mono text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${kind === k.id ? 'border-sky-400/60 bg-sky-400/10 text-white' : 'border-white/10 text-slate-400'}`}
          >
            {k.label}
          </button>
        ))}
      </div>

      {kind === 'batch' && (
        <div className="space-y-2">
          {assetPicker}
          <textarea name="recipients-and-amounts" autoComplete="off"
            value={text}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            spellCheck={false}
            aria-label="Recipients and amounts"
            placeholder={'One recipient per line: name, address, role, amount\nor just: address, amount'}
            className={`${field} font-mono text-xs leading-relaxed`}
          />
          <label className="flex items-start gap-2 text-xs text-slate-300">
            <input name="treasurynewproposal-checkbox-1" type="checkbox" checked={skipFailed} disabled={busy} onChange={(e) => setSkipFailed(e.target.checked)} className="mt-0.5 size-4 accent-sky-500" />
            <span>Skip recipients that cannot receive and pay the rest</span>
          </label>
          <RiskScanner scan={risk.scan} isLoading={risk.isLoading} signature={risk.signature} acknowledgedFor={riskAck} onAcknowledge={setRiskAck} subject="this treasury payment" />
          {good.length > 0 && (
            <p className="text-xs text-slate-400">
              {good.length} recipient{good.length === 1 ? '' : 's'} · {fmtUsdc(total)} {token}
              {bad > 0 ? ` · ${bad} row${bad === 1 ? '' : 's'} need fixing` : ''}
            </p>
          )}
        </div>
      )}

      {kind === 'vault-deposit' && (
        <div className="grid grid-cols-[1fr_auto] items-center gap-2">
          {amountField}
          <select name="lock-duration" value={days} disabled={busy} onChange={(e) => setDays(Number(e.target.value))} aria-label="Lock duration" className={`${field} !w-auto`}>
            {LOCK_TIERS.map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
          <p className="col-span-2 text-xs text-slate-400">Locks USDC from the treasury. The position belongs to the treasury and can only be withdrawn through another proposal.</p>
        </div>
      )}

      {kind === 'vault-action' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <select name="vault-position" value={positionId} disabled={busy} onChange={(e) => setPositionId(e.target.value)} aria-label="Vault position" className={field}>
            <option value="">{openPositions.length === 0 ? 'No treasury positions' : 'Choose a position'}</option>
            {openPositions.map((p) => (
              <option key={String(p.id)} value={String(p.id)}>
                #{String(p.id)} · {fmtUsdc(p.principal)} USDC · {p.lockDays}d
              </option>
            ))}
          </select>
          <select name="vault-action" value={vaultAction} disabled={busy} onChange={(e) => setVaultAction(e.target.value as 'withdraw' | 'requestEarlyUnlock')} aria-label="Vault action" className={field}>
            <option value="withdraw">Withdraw (after unlock)</option>
            <option value="requestEarlyUnlock">Request early unlock</option>
          </select>
        </div>
      )}

      {kind === 'transfer' && (
        <div className="space-y-2">
          {assetPicker}
          <div className="grid grid-cols-[1fr_8rem] gap-2">
            <input name="recipient-address" value={to} disabled={busy} onChange={(e) => setTo(e.target.value.trim())} aria-label="Recipient address" placeholder="Recipient wallet address" spellCheck={false} autoComplete="off" className={`${field} font-mono text-xs`} />
            {amountField}
          </div>
        </div>
      )}

      <button type="button" className="btn-primary" disabled={busy || !!problem} onClick={() => void submit()}>
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden /> Waiting for your wallet...
          </>
        ) : (
          <>
            <Send className="size-4" aria-hidden /> {problem ?? 'Propose'}
          </>
        )}
      </button>
    </section>
  )
}
