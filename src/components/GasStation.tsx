'use client'

import { useState } from 'react'
import { CircleAlert, Fuel, Loader2 } from 'lucide-react'
import { erc20Abi, isAddress, type Address } from 'viem'
import { useAccount, useReadContracts } from 'wagmi'
import { Skeleton, TxLink } from './ui'
import { useBatchGas, useBatchPayment } from '@/hooks/useBatchPayment'
import { fmtUsdc, sanitizeAmountInput, shortAddress, tryParseUsdc } from '@/lib/format'
import { ARC, ARC_CHAIN_ID, BATCH_PAYMENT_ADDRESS } from '@/lib/networks'
import { usePayrolls } from '@/lib/payroll'

const MAX_WALLETS = 100
const DEFAULT_MINIMUM = '0.05'

interface Target {
  address: Address
  name: string
}

/**
 * Gas Station: on Arc the gas token is USDC, so an employee wallet with no USDC cannot send any transaction.
 * This tops chosen wallets up to a minimum balance with one batch transfer. It is a one-time top-up, not a
 * paymaster that pays fees on their behalf.
 */
export function GasStation() {
  const { address, isConnected } = useAccount()
  const payrolls = usePayrolls(address)
  const [source, setSource] = useState<string>('all')
  const [pasted, setPasted] = useState('')
  const [minimumText, setMinimumText] = useState(DEFAULT_MINIMUM)
  const payment = useBatchPayment()

  const minimum = tryParseUsdc(minimumText) ?? 0n

  // Wallets to check, de-duplicated, from saved payrolls or a pasted list.
  const targets: Target[] = (() => {
    const seen = new Map<string, Target>()
    if (source === 'paste') {
      for (const token of pasted.split(/[\s,;]+/)) {
        if (token && isAddress(token, { strict: false }) && !seen.has(token.toLowerCase())) seen.set(token.toLowerCase(), { address: token, name: '' })
      }
    } else {
      for (const p of payrolls) {
        if (source !== 'all' && p.id !== source) continue
        for (const r of p.recipients) {
          const a = r.address.trim()
          if (isAddress(a, { strict: false }) && !seen.has(a.toLowerCase())) seen.set(a.toLowerCase(), { address: a, name: r.name })
        }
      }
    }
    return [...seen.values()].slice(0, MAX_WALLETS)
  })()

  const balances = useReadContracts({
    allowFailure: false,
    contracts: targets.map((t) => ({ address: ARC.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [t.address], chainId: ARC_CHAIN_ID }) as const),
    query: { enabled: targets.length > 0, refetchInterval: 20_000 },
  })

  const rows = targets.map((t, i) => {
    const balance = balances.data?.[i]
    const topUp = balance === undefined ? 0n : balance < minimum ? minimum - balance : 0n
    return { ...t, balance, topUp }
  })
  const needy = rows.filter((r) => r.topUp > 0n)
  const total = needy.reduce((s, r) => s + r.topUp, 0n)
  const gas = useBatchGas(needy.length)

  const { step } = payment.state
  const busy = step === 'approve' || step === 'send'
  const result = payment.state.result

  const problem = !BATCH_PAYMENT_ADDRESS
    ? 'Batch payments are not configured'
    : targets.length === 0
      ? 'Choose wallets to check'
      : balances.isLoading
        ? 'Checking balances'
        : needy.length === 0
          ? 'All wallets are above the minimum'
          : null

  const run = () => {
    if (problem) return
    void payment
      .execute({ token: ARC.usdc, recipients: needy.map((r) => r.address), amounts: needy.map((r) => r.topUp), skipFailed: true })
      .then(() => void balances.refetch())
  }

  return (
    <section className="glass-inner space-y-3 p-3 sm:p-4" aria-label="Gas Station">
      <div className="flex items-start gap-2">
        <Fuel className="mt-0.5 size-5 shrink-0 text-sky-300" aria-hidden />
        <div className="min-w-0">
          <h3 className="display text-base font-bold text-white">Gas Station</h3>
          <p className="text-xs text-slate-400">
            Arc fees are paid in USDC, so an empty wallet cannot even claim or move its pay. Top wallets up to a minimum in one click. Wallets already above it are left alone.
          </p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
        <label className="space-y-1 text-xs text-slate-400">
          Wallets
          <select name="gasstation-select-1"
            value={source}
            disabled={busy}
            onChange={(e) => setSource(e.target.value)}
            className="min-h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-2 text-sm text-white outline-none focus:border-sky-300/60"
          >
            <option value="all">All saved payroll recipients</option>
            {payrolls.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="paste">Paste wallet addresses</option>
          </select>
        </label>
        <label className="space-y-1 text-xs text-slate-400">
          Minimum balance (USDC)
          <input name="gasstation-input-1" autoComplete="off"
            inputMode="decimal"
            value={minimumText}
            disabled={busy}
            onChange={(e) => {
              const next = sanitizeAmountInput(e.target.value)
              if (next !== null) setMinimumText(next)
            }}
            className="min-h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-2 text-right text-sm tabular-nums text-white outline-none focus:border-sky-300/60"
          />
        </label>
      </div>

      {source === 'paste' && (
        <textarea name="wallet-addresses-to-check" autoComplete="off"
          value={pasted}
          disabled={busy}
          onChange={(e) => setPasted(e.target.value)}
          rows={3}
          spellCheck={false}
          aria-label="Wallet addresses to check"
          placeholder="Wallet addresses, separated by spaces, commas or new lines"
          className="w-full rounded-xl border border-white/10 bg-white/[0.04] p-3 font-mono text-xs text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60"
        />
      )}

      {rows.length > 0 && (
        <div className="max-h-44 overflow-auto rounded-xl border border-white/10 bg-white/[0.04]" role="region" aria-label="Wallet balances" tabIndex={0}>
          <table className="w-full min-w-[420px] text-xs">
            <thead className="sticky top-0 bg-white/80 text-left font-mono uppercase tracking-wide text-slate-500 backdrop-blur-sm">
              <tr>
                <th className="px-3 py-1.5 font-medium">Wallet</th>
                <th className="px-3 py-1.5 text-right font-medium">USDC now</th>
                <th className="px-3 py-1.5 text-right font-medium">Top-up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {rows.map((r) => (
                <tr key={r.address}>
                  <td className="px-3 py-1.5 text-slate-200">
                    <span className="font-mono">{shortAddress(r.address)}</span>
                    {r.name && <span className="ml-2 text-slate-500">{r.name}</span>}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{r.balance === undefined ? <Skeleton className="h-3 w-10" /> : fmtUsdc(r.balance, 4)}</td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${r.topUp > 0n ? 'font-semibold text-sky-300' : 'text-slate-500'}`}>{r.topUp > 0n ? `+${fmtUsdc(r.topUp, 4)}` : 'OK'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div className="rounded-xl bg-white/[0.04] px-3 py-2">
          <dt className="text-[11px] text-slate-500">Wallets to top up</dt>
          <dd className="font-semibold tabular-nums text-white">{needy.length}</dd>
        </div>
        <div className="rounded-xl bg-white/[0.04] px-3 py-2">
          <dt className="text-[11px] text-slate-500">Total top-up</dt>
          <dd className="font-semibold tabular-nums text-white">{fmtUsdc(total, 4)} USDC</dd>
        </div>
        <div className="rounded-xl bg-white/[0.04] px-3 py-2">
          <dt className="text-[11px] text-slate-500">Estimated gas</dt>
          <dd className="truncate font-semibold tabular-nums text-white">{needy.length === 0 ? '--' : gas.usdc !== undefined ? `~${fmtUsdc(gas.usdc, 4)}` : '...'}</dd>
        </div>
      </dl>

      {isConnected ? (
        <button type="button" className="btn-primary" disabled={!!problem || busy} onClick={run}>
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden /> {payment.state.detail ?? 'Working...'}
            </>
          ) : (
            <>
              <Fuel className="size-4" aria-hidden /> {problem ?? `Top up ${needy.length} wallet${needy.length === 1 ? '' : 's'}`}
            </>
          )}
        </button>
      ) : (
        <p className="text-xs text-slate-400">Connect your wallet to top up gas.</p>
      )}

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
        <p className="text-sm text-green-300">
          Topped up {result.paid} wallet{result.paid === 1 ? '' : 's'}, {fmtUsdc(result.total, 4)} USDC.{' '}
          <TxLink chainId={ARC_CHAIN_ID} hash={result.tx} />
          {result.skipped.length > 0 && <span className="block text-xs text-amber-300">{result.skipped.length} could not receive and were skipped. Their amount stayed in your wallet.</span>}
        </p>
      )}
    </section>
  )
}
