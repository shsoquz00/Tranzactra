'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, ExternalLink } from 'lucide-react'
import { addressUrl, txUrl } from './chainConfig'
import { predictChain } from './chainEnv'
import { dateTime, minutes, usd } from './format'
import { usdcText } from './usdcFormat'
import { useAdminPredictions } from './usePredict'
import type { AdminPrediction, AdminPredictionFilter, AdminPredictionState } from './types'

const PAGE_SIZE = 25
const FILTERS: Array<{ id: AdminPredictionFilter; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'settled', label: 'Settled' },
  { id: 'refunded', label: 'Refunded' },
  { id: 'all', label: 'All' },
]
const STATE_STYLE: Record<AdminPredictionState, { label: string; cls: string }> = {
  open: { label: 'Open', cls: 'border-sky-300 bg-sky-50 text-sky-800' },
  live: { label: 'Live', cls: 'border-orange-300 bg-orange-50 text-orange-800' },
  won: { label: 'Won', cls: 'border-green-400 bg-green-50 text-green-800' },
  lost: { label: 'Lost', cls: 'border-red-300 bg-red-50 text-red-800' },
  refunded: { label: 'Refunded', cls: 'border-slate-300 bg-slate-50 text-slate-700' },
}
const REASON: Record<string, string> = { no_opposition: 'no opposition', tie: 'tie', stale: 'not settled in time' }
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`
const FULL_ADDRESS = /^0x[0-9a-fA-F]{40}$/

const Stat = ({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) => (
  <div className="glass-inner p-2.5">
    <dt className="font-mono text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className="font-mono text-sm font-bold text-slate-900">{value}</dd>
    {sub && <dd className="font-mono text-[11px] text-slate-500">{sub}</dd>}
  </div>
)

function Row({ p }: { p: AdminPrediction }) {
  const style = STATE_STYLE[p.state]
  const copy = () => void navigator.clipboard?.writeText(p.address)
  return (
    <tr>
      <td className="whitespace-nowrap px-3 py-2 text-slate-500">{dateTime(p.placedAt)}</td>
      <td className="whitespace-nowrap px-3 py-2">
        <span className="inline-flex items-center gap-1.5">
          <a className="text-sky-700 underline" href={addressUrl(predictChain, p.address)} target="_blank" rel="noopener noreferrer" title={p.address}>{short(p.address)}</a>
          <button type="button" onClick={copy} aria-label={`Copy ${p.address}`} className="inline-flex size-6 items-center justify-center rounded text-slate-500 hover:bg-sky-50"><Copy className="size-3.5" aria-hidden /></button>
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-2">{p.asset ?? `Lane ${p.lane}`} {p.durationS ? minutes(p.durationS) : ''} <span className="text-slate-400">#{p.idx}</span></td>
      <td className="px-3 py-2"><span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${p.side === 'UP' ? 'border-green-400 bg-green-50 text-green-800' : 'border-red-300 bg-red-50 text-red-800'}`}>{p.side}</span></td>
      <td className="whitespace-nowrap px-3 py-2 text-right font-bold">{usdcText(p.amount)}</td>
      <td className="whitespace-nowrap px-3 py-2">
        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${style.cls}`}>{style.label}</span>
        {p.state === 'refunded' && p.refundReason && <span className="ml-1 text-[11px] text-slate-500">{REASON[p.refundReason] ?? p.refundReason}</span>}
        {p.entryPrice && <div className="text-[11px] text-slate-500">{usd(p.entryPrice)}{p.exitPrice ? ` → ${usd(p.exitPrice)}` : ''}</div>}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right">
        {p.state === 'won' || p.state === 'refunded' ? (
          <>
            {usdcText(p.payout)}
            <div className="text-[11px] text-slate-500">{p.claimed ? `claimed ${usdcText(p.claimAmount)}` : 'not claimed yet'}</div>
          </>
        ) : p.state === 'lost' ? '0.00 USDC' : '--'}
      </td>
      <td className="px-3 py-2"><a className="inline-flex text-sky-700" href={txUrl(predictChain, p.txHash)} target="_blank" rel="noopener noreferrer" aria-label="Open the prediction transaction"><ExternalLink className="size-3.5" aria-hidden /></a></td>
    </tr>
  )
}

/** Admin only: every USDC prediction with wallet, side and stake, read from the indexed escrow events. */
export function AdminPredictions({ token }: { token: string }) {
  const [filter, setFilter] = useState<AdminPredictionFilter>('active')
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const wallet = FULL_ADDRESS.test(search.trim()) ? search.trim() : ''
  const list = useAdminPredictions(token, filter, wallet, page, PAGE_SIZE)
  const data = list.data
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1
  const s = data?.summary

  return (
    <section aria-label="Live predictions" className="space-y-2 font-mono">
      <h3 className="px-1 text-xs font-bold uppercase tracking-wide text-slate-500">Live predictions · USDC</h3>
      {s && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label="Active bets" value={s.open + s.live} sub={`${s.open} open · ${s.live} live`} />
          <Stat label="Staked in active" value={usdcText(s.stakedActive)} sub={`UP ${usdcText(s.upActive)} · DOWN ${usdcText(s.downActive)}`} />
          <Stat label="Settled / refunded" value={`${s.settled} / ${s.refunded}`} />
          <Stat label="Wallets" value={s.wallets} sub={`${s.predictions} predictions in all`} />
          <Stat label="Staked in all" value={usdcText(s.stakedTotal)} />
          <Stat label="Fees accrued" value={usdcText(s.feesAccrued, 4)} sub="from settled rounds, held in the escrow" />
        </dl>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Prediction state" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => { setFilter(f.id); setPage(0) }} className={`min-h-9 rounded-lg border px-3 text-xs font-bold ${filter === f.id ? 'border-sky-500 bg-sky-50 text-sky-800' : 'border-sky-200 bg-white text-slate-600'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <input name="filter-by-wallet-address" autoComplete="off" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0) }} placeholder="Filter by full wallet address" aria-label="Filter by wallet address" className="min-h-9 min-w-0 flex-1 rounded-lg border border-sky-200 bg-white px-3 text-xs text-slate-800 placeholder:text-slate-400" />
      </div>
      {search.trim() !== '' && !wallet && <p className="px-1 text-[11px] text-slate-500">Enter the full address (0x and 40 characters) to filter.</p>}
      {list.error ? (
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">{list.error.message}</p>
      ) : !data ? (
        <p className="px-1 text-xs text-slate-500">Loading predictions…</p>
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-sky-300 bg-white/70 px-3 py-3 text-center text-xs text-slate-500">No predictions here yet.</p>
      ) : (
        <div className="glass-inner overflow-x-auto">
          <table className="w-full min-w-[46rem] text-left text-xs">
            <thead className="bg-sky-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Placed</th><th className="px-3 py-2">Wallet</th><th className="px-3 py-2">Round</th><th className="px-3 py-2">Side</th>
                <th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Payout</th><th className="px-3 py-2"><span className="sr-only">Transaction</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sky-100 tabular-nums text-slate-800">{data.items.map((p) => <Row key={p.id} p={p} />)}</tbody>
          </table>
        </div>
      )}
      {data && data.total > PAGE_SIZE && (
        <div className="flex items-center justify-between px-1 text-xs text-slate-600">
          <span>Page {page + 1} of {pages} · {data.total} predictions</span>
          <span className="flex gap-1.5">
            <button type="button" disabled={page === 0} onClick={() => setPage((n) => n - 1)} aria-label="Previous page" className="inline-flex size-9 items-center justify-center rounded-lg border border-sky-200 bg-white disabled:opacity-40"><ChevronLeft className="size-4" aria-hidden /></button>
            <button type="button" disabled={page + 1 >= pages} onClick={() => setPage((n) => n + 1)} aria-label="Next page" className="inline-flex size-9 items-center justify-center rounded-lg border border-sky-200 bg-white disabled:opacity-40"><ChevronRight className="size-4" aria-hidden /></button>
          </span>
        </div>
      )}
      <p className="px-1 text-[11px] text-slate-500">Read from the indexed escrow events and refreshed every few seconds. Wallet addresses are public onchain.</p>
    </section>
  )
}
