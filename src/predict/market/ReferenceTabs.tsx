'use client'

import type { PredictAsset as Asset } from '../types'
import { useMarketInfo, useNetworkInfo } from './useMarketRef'

const box = 'rounded-xl border border-sky-200 bg-white font-mono'

function Unavailable({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 font-mono text-sm text-red-800">
      <p className="font-bold">{what} is not available right now.</p>
      <p className="mt-1 text-xs">Nothing is shown in its place until the source answers again.</p>
      <button type="button" onClick={onRetry} className="mt-2 inline-flex min-h-9 items-center rounded-lg border border-red-400 bg-white px-3 text-xs font-bold text-red-800">
        Try again
      </button>
    </div>
  )
}

const compact = (n: number) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n)
const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 2 : 6 })}`
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '--')
const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  return s < 90 ? `${s}s ago` : `${Math.round(s / 60)}m ago`
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg bg-sky-50 p-2.5">
      <dt className="text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 sm:text-base">{value}</dd>
      {sub && <dd className="text-[11px] text-slate-500">{sub}</dd>}
    </div>
  )
}

/** Token metrics and a short project brief, read from a public data source through the Predict.live server. */
export function InfoTab({ asset }: { asset: Asset }) {
  const info = useMarketInfo(asset, true)
  if (info.isLoading) return <p role="status" className={`${box} px-3 py-6 text-center text-xs text-slate-600`}>Loading token data...</p>
  if (info.isError || !info.data) return <Unavailable what="Token information" onRetry={() => void info.refetch()} />
  const d = info.data
  return (
    <div className={`${box} space-y-3 p-3`}>
      <p className="text-sm font-bold text-slate-900">
        {d.name} <span className="text-slate-500">({d.symbol})</span>
      </p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Metric label="Market cap" value={d.marketCapUsd !== null ? `$${compact(d.marketCapUsd)}` : '--'} />
        <Metric label="Circulating supply" value={d.circulatingSupply !== null ? `${compact(d.circulatingSupply)} ${d.symbol}` : '--'} />
        <Metric label="Max supply" value={d.maxSupply !== null ? `${compact(d.maxSupply)} ${d.symbol}` : 'No fixed cap'} />
        <Metric label="Issue date" value={day(d.issueDate)} />
        <Metric label="All-time high" value={d.athUsd !== null ? usd(d.athUsd) : '--'} sub={day(d.athDate)} />
        <Metric label="All-time low" value={d.atlUsd !== null ? usd(d.atlUsd) : '--'} sub={day(d.atlDate)} />
      </dl>
      {d.brief && <p className="text-xs leading-relaxed text-slate-700">{d.brief}</p>}
      <p className="text-[11px] text-slate-500">
        Source: {d.source}, updated {ago(d.fetchedAt)}
        {d.stale && <span className="font-bold text-orange-600"> (older data: the source is not answering)</span>}
        {d.website && /^https?:\/\//.test(d.website) && (
          <>
            {' · '}
            <a href={d.website} target="_blank" rel="noopener noreferrer" className="font-bold text-sky-700 underline">
              Website
            </a>
          </>
        )}
      </p>
    </div>
  )
}

const statusTone = (status: string) => (status === 'online' ? 'border-green-300 bg-green-50 text-green-800' : 'border-orange-300 bg-orange-50 text-orange-800')

/** Deposit and withdrawal availability per network, as reported by the exchange. */
export function NetworkTab({ asset }: { asset: Asset }) {
  const net = useNetworkInfo(asset, true)
  if (net.isLoading) return <p role="status" className={`${box} px-3 py-6 text-center text-xs text-slate-600`}>Loading network status...</p>
  if (net.isError || !net.data) return <Unavailable what="Network status" onRetry={() => void net.refetch()} />
  const d = net.data
  return (
    <div className={`${box} space-y-2 p-3`}>
      <p className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
        <span className="font-bold text-slate-900">{asset} transfers</span>
        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${statusTone(d.currencyStatus)}`}>{d.currencyStatus}</span>
        {d.statusMessage && <span>{d.statusMessage}</span>}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[30rem] text-left text-xs">
          <thead className="text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-1.5 pr-2 font-bold">Network</th>
              <th className="px-2 py-1.5 font-bold">Deposits and withdrawals</th>
              <th className="px-2 py-1.5 text-right font-bold">Min withdrawal</th>
              <th className="px-2 py-1.5 text-right font-bold">Max withdrawal</th>
              <th className="py-1.5 pl-2 text-right font-bold">Confirmations</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sky-100 tabular-nums text-slate-800">
            {d.networks.map((n) => (
              <tr key={n.id}>
                <td className="py-2 pr-2 font-semibold">{n.name}</td>
                <td className="px-2 py-2">
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${statusTone(n.status)}`}>{n.status}</span>
                </td>
                <td className="px-2 py-2 text-right">{n.minWithdrawal !== null ? `${n.minWithdrawal} ${asset}` : '--'}</td>
                <td className="px-2 py-2 text-right">{n.maxWithdrawal !== null ? `${n.maxWithdrawal} ${asset}` : '--'}</td>
                <td className="py-2 pl-2 text-right">{n.confirmations ?? '--'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-slate-500">
        Source: {d.source}, updated {ago(d.fetchedAt)}. The exchange reports one status per network for both deposits and withdrawals.
        {d.stale && <span className="font-bold text-orange-600"> Older data: the source is not answering.</span>}
      </p>
    </div>
  )
}
