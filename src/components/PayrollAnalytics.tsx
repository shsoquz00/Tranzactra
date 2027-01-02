'use client'

import { useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import { CalendarClock, CircleAlert, Download, FileText, Loader2, RefreshCw } from 'lucide-react'
import { useAccount, useConfig } from 'wagmi'
import { getPublicClient } from 'wagmi/actions'
import { CumulativeChart, MonthlyVolumeChart } from './PayoutCharts'
import { Skeleton, TxLink } from './ui'
import { useMyTreasuries } from '@/hooks/useTreasury'
import { usePayoutHistory } from '@/hooks/usePayoutHistory'
import { fmtUsdc } from '@/lib/format'
import { ARC_CHAIN_ID } from '@/lib/networks'
import { formatWhen, usePayrolls } from '@/lib/payroll'
import { detailedCsv, downloadText, monthKey, monthLabel, monthlyBuckets, reportHtml, summaryCsv, tokenName, totalFor } from '@/lib/payoutReport'

function Metric({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white/[0.04] px-3 py-2.5">
      <dt className="text-[11px] text-slate-500">{label}</dt>
      <dd className="font-semibold tabular-nums text-white">{children}</dd>
      {hint && <p className="truncate text-[11px] text-slate-500">{hint}</p>}
    </div>
  )
}

/** Payment analytics read from the chain: totals, monthly volume, charts and report export. */
export function PayrollAnalytics() {
  const { address, isConnected } = useAccount()
  const config = useConfig()
  const mine = useMyTreasuries()
  const payers = address ? [address, ...mine.treasuries] : []
  const history = usePayoutHistory(payers)
  const payrolls = usePayrolls(address)
  const [token, setToken] = useState<'USDC' | 'EURC'>('USDC')
  const [month, setMonth] = useState('all')
  const [perRecipient, setPerRecipient] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string>()

  if (!isConnected) {
    return (
      <div className="glass-inner space-y-3 p-4">
        <p className="text-sm text-slate-300">Connect your wallet to see payment analytics.</p>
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

  const events = history.events
  const buckets = monthlyBuckets(events, token)
  const current = buckets[buckets.length - 1]
  const previous = buckets[buckets.length - 2]
  const active = payrolls.filter((p) => p.status === 'active')
  const nextRun = active.length > 0 ? Math.min(...active.map((p) => p.nextRunAt)) : undefined
  const months = [...new Set(events.map((e) => monthKey(e.ts)))].sort().reverse()
  const selected = month === 'all' ? events : events.filter((e) => monthKey(e.ts) === month)
  const delta = previous && previous.total > 0n ? Number(((current.total - previous.total) * 1000n) / previous.total) / 10 : undefined

  const exportCsv = async () => {
    setExportError(undefined)
    setExporting(true)
    try {
      const client = getPublicClient(config, { chainId: ARC_CHAIN_ID })
      const text = perRecipient && client ? await detailedCsv(client, selected, payrolls) : summaryCsv(selected)
      downloadText(`arc-payments-${month}${perRecipient ? '-by-recipient' : ''}.csv`, text)
    } catch {
      setExportError('Could not build the report. Try again in a moment.')
    } finally {
      setExporting(false)
    }
  }

  const printReport = () => {
    const w = window.open('', '_blank')
    if (w) w.opener = null
    if (!w) {
      setExportError('Allow pop-ups to print or save the report as a PDF.')
      return
    }
    w.document.write(reportHtml(`Arc payment report${month === 'all' ? '' : ` ${monthLabel(month)}`}`, selected))
    w.document.close()
    w.focus()
    w.print()
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-slate-400">Read from Arc Testnet: batches paid from your wallet and your treasuries.</p>
        <button type="button" onClick={() => void history.refetch()} disabled={history.isFetching} aria-label="Refresh analytics" className="btn-ghost !min-h-9 !px-3 text-xs">
          <RefreshCw className={`size-4 ${history.isFetching ? 'animate-spin' : ''}`} aria-hidden />
        </button>
      </div>

      {history.error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {history.error}
        </p>
      )}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Payout metrics">
        <Metric label="Total paid out" hint={totalFor(events, 'EURC') > 0n ? `+ ${fmtUsdc(totalFor(events, 'EURC'))} EURC` : undefined}>
          {history.isLoading ? <Skeleton className="h-4 w-16" /> : `${fmtUsdc(totalFor(events, 'USDC'))} USDC`}
        </Metric>
        <Metric label="Active payrolls" hint={nextRun ? `Next run ${formatWhen(nextRun)}` : payrolls.length > 0 ? 'All paused' : 'None saved'}>
          {active.length} <span className="text-xs font-normal text-slate-500">of {payrolls.length}</span>
        </Metric>
        <Metric label={`This month (${token})`} hint={delta === undefined ? 'No earlier month' : `${delta >= 0 ? '+' : ''}${delta}% vs last month`}>
          {history.isLoading ? <Skeleton className="h-4 w-16" /> : fmtUsdc(current.total)}
        </Metric>
        <Metric label="Batch payments" hint={`${events.reduce((s, e) => s + e.paid, 0)} recipients paid`}>
          {history.isLoading ? <Skeleton className="h-4 w-8" /> : events.length}
        </Metric>
      </dl>

      <section className="glass-inner space-y-3 p-3" aria-label="Charts">
        <div className="flex items-center justify-between gap-2">
          <h3 className="display text-base font-bold text-white">Disbursements</h3>
          <div role="radiogroup" aria-label="Chart asset" className="inline-grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1">
            {(['USDC', 'EURC'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={token === t}
                onClick={() => setToken(t)}
                className={`min-h-8 rounded-lg px-3 font-mono text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${token === t ? 'bg-sky-400/10 text-white ring-1 ring-sky-400/40' : 'text-slate-400'}`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        {history.isLoading ? (
          <Skeleton className="h-36 w-full" />
        ) : events.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">No batch payments from this wallet yet. Pay a batch or run a payroll and it appears here.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs text-slate-500">Monthly volume ({token})</p>
              <MonthlyVolumeChart buckets={buckets} symbol={token} />
            </div>
            <div>
              <p className="mb-1 text-xs text-slate-500">Running total ({token})</p>
              <CumulativeChart buckets={buckets} symbol={token} />
            </div>
          </div>
        )}
      </section>

      {events.length > 0 && (
        <section className="glass-inner space-y-2 p-3" aria-label="Recent payments">
          <h3 className="display text-base font-bold text-white">Recent payments</h3>
          <div className="overflow-x-auto" role="region" aria-label="Recent payments table" tabIndex={0}>
            <table className="w-full min-w-[460px] text-xs">
              <thead className="text-left font-mono uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">Date</th>
                  <th className="py-1.5 pr-3 font-medium">Asset</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Paid</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Total</th>
                  <th className="py-1.5 font-medium">Transaction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {events.slice(0, 8).map((e) => (
                  <tr key={e.tx}>
                    <td className="py-1.5 pr-3 text-slate-300">{new Date(e.ts * 1000).toLocaleDateString([], { dateStyle: 'medium' })}</td>
                    <td className="py-1.5 pr-3 text-slate-300">{tokenName(e.token)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums text-slate-300">
                      {e.paid}/{e.recipientCount}
                    </td>
                    <td className="py-1.5 pr-3 text-right font-semibold tabular-nums text-white">{fmtUsdc(BigInt(e.total))}</td>
                    <td className="py-1.5">
                      <TxLink chainId={ARC_CHAIN_ID} hash={e.tx} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="glass-inner space-y-3 p-3" aria-label="Export report">
        <div className="flex items-center gap-2">
          <FileText className="size-5 text-sky-300" aria-hidden />
          <h3 className="display text-base font-bold text-white">Export report</h3>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            Period
            <select name="payrollanalytics-select-1" value={month} onChange={(e) => setMonth(e.target.value)} className="min-h-10 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-sm text-white outline-none focus:border-sky-300/60">
              <option value="all">All time</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input name="payrollanalytics-checkbox-1" type="checkbox" checked={perRecipient} onChange={(e) => setPerRecipient(e.target.checked)} className="size-4 accent-sky-500" />
            One row per recipient (names and roles from saved payrolls)
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary !w-auto !px-4" disabled={exporting || selected.length === 0} onClick={() => void exportCsv()}>
            {exporting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} Export Report (CSV)
          </button>
          <button type="button" className="btn-ghost" disabled={selected.length === 0} onClick={printReport}>
            <CalendarClock className="size-4" aria-hidden /> Print / save as PDF
          </button>
        </div>
        {exportError && (
          <p role="alert" className="text-xs text-red-300">
            {exportError}
          </p>
        )}
      </section>
    </div>
  )
}
