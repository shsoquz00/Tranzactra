'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, ExternalLink } from 'lucide-react'
import { buildAddressExplorerUrl, buildTxExplorerUrl, getChain } from '@/onchain-facts'
import { formatUnitsFixed } from '@/onchain-money'
import { dateTime } from './format'
import { useAdminActivity } from './usePredict'
import type { AdminActivityFilter, AdminActivityItem } from './types'

const PAGE_SIZE = 25
const FILTERS: Array<{ id: AdminActivityFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'bridge', label: 'Bridges' },
  { id: 'swap', label: 'Swaps' },
]
const STATUS_STYLE = {
  verified: 'border-green-400 bg-green-50 text-green-800',
  pending: 'border-sky-300 bg-sky-50 text-sky-800',
  rejected: 'border-red-300 bg-red-50 text-red-800',
} as const
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`
const FULL_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const amount = (raw: string | null, decimals: number | null, symbol: string | null) => (raw === null || decimals === null ? '--' : `${formatUnitsFixed(BigInt(raw), decimals, decimals <= 6 ? 2 : 4)} ${symbol ?? ''}`.trim())

const Stat = ({ label, value, sub, big }: { label: string; value: React.ReactNode; sub?: React.ReactNode; big?: boolean }) => (
  <div className="glass-inner p-2.5">
    <dt className="font-mono text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className={`font-mono font-bold text-slate-900 ${big ? 'text-2xl' : 'text-sm'}`}>{value}</dd>
    {sub && <dd className="font-mono text-[11px] text-slate-500">{sub}</dd>}
  </div>
)

function Row({ a }: { a: AdminActivityItem }) {
  const chain = getChain(a.chainId)
  return (
    <tr>
      <td className="whitespace-nowrap px-3 py-2 text-slate-500">{dateTime(a.at)}</td>
      <td className="whitespace-nowrap px-3 py-2">
        <span className="inline-flex items-center gap-1.5">
          <a className="text-sky-700 underline" href={buildAddressExplorerUrl(a.chainId, a.address)} target="_blank" rel="noopener noreferrer" title={a.address}>{short(a.address)}</a>
          <button type="button" onClick={() => void navigator.clipboard?.writeText(a.address)} aria-label={`Copy ${a.address}`} className="inline-flex size-6 items-center justify-center rounded text-slate-500 hover:bg-sky-50"><Copy className="size-3.5" aria-hidden /></button>
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-2"><span className="rounded-full border border-sky-200 bg-white px-2 py-0.5 text-[11px] font-bold capitalize text-slate-700">{a.kind}</span></td>
      <td className="whitespace-nowrap px-3 py-2">{chain?.name ?? `Chain ${a.chainId}`}</td>
      <td className="whitespace-nowrap px-3 py-2 text-right font-bold">{amount(a.amountIn, a.decimalsIn, a.tokenIn)}</td>
      <td className="whitespace-nowrap px-3 py-2 text-right">{a.kind === 'swap' ? amount(a.amountOut, a.decimalsOut, a.tokenOut) : '--'}</td>
      <td className="whitespace-nowrap px-3 py-2 text-right" title={a.usdBasis ?? 'Not priced: only USDC and EURC are valued'}>{a.usdValue === null ? '--' : money(a.usdValue)}</td>
      <td className="whitespace-nowrap px-3 py-2">
        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold capitalize ${STATUS_STYLE[a.status]}`}>{a.status}</span>
        {a.status !== 'verified' && a.error && <div className="max-w-[14rem] truncate text-[11px] text-slate-500" title={a.error}>{a.error}</div>}
      </td>
      <td className="px-3 py-2"><a className="inline-flex text-sky-700" href={buildTxExplorerUrl(a.chainId, a.txHash)} target="_blank" rel="noopener noreferrer" aria-label="Open the transaction"><ExternalLink className="size-3.5" aria-hidden /></a></td>
    </tr>
  )
}

/** Admin only: bridges and swaps reported by the app and then read from the chain by the server. */
export function AdminActivity({ token }: { token: string }) {
  const [kind, setKind] = useState<AdminActivityFilter>('all')
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const wallet = FULL_ADDRESS.test(search.trim()) ? search.trim() : ''
  const list = useAdminActivity(token, kind, wallet, page, PAGE_SIZE)
  const data = list.data
  const s = data?.summary
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1

  return (
    <section aria-label="Bridge and swap history" className="space-y-2 font-mono">
      <h3 className="px-1 text-xs font-bold uppercase tracking-wide text-slate-500">Bridge &amp; swap history</h3>
      {s && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div className="col-span-2 sm:col-span-3">
            <Stat big label="Total volume (notional USD)" value={money(s.usdTotal)} sub={`Bridged ${money(s.usdBridge)} · Swapped ${money(s.usdSwap)} · testnet tokens, so this is not real money`} />
          </div>
          <Stat label="Bridges" value={s.bridges} />
          <Stat label="Swaps" value={s.swaps} />
          <Stat label="Wallets" value={s.wallets} />
          <Stat label="Waiting to verify" value={s.pending} sub={s.rejected > 0 ? `${s.rejected} rejected` : undefined} />
          <Stat label="Not priced" value={s.unpriced} sub="swaps of tokens other than USDC or EURC" />
        </dl>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Activity type" className="flex gap-1.5">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={kind === f.id} onClick={() => { setKind(f.id); setPage(0) }} className={`min-h-9 rounded-lg border px-3 text-xs font-bold ${kind === f.id ? 'border-sky-500 bg-sky-50 text-sky-800' : 'border-sky-200 bg-white text-slate-600'}`}>{f.label}</button>
          ))}
        </div>
        <input name="filter-by-wallet-address" autoComplete="off" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0) }} placeholder="Filter by full wallet address" aria-label="Filter by wallet address" className="min-h-9 min-w-0 flex-1 rounded-lg border border-sky-200 bg-white px-3 text-xs text-slate-800 placeholder:text-slate-400" />
      </div>
      {list.error ? (
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">{list.error.message}</p>
      ) : !data ? (
        <p className="px-1 text-xs text-slate-500">Loading history…</p>
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-sky-300 bg-white/70 px-3 py-3 text-center text-xs text-slate-500">No bridges or swaps reported yet. Each one appears here after a user's browser reports it and the server verifies it on chain.</p>
      ) : (
        <div className="glass-inner overflow-x-auto">
          <table className="w-full min-w-[52rem] text-left text-xs">
            <thead className="bg-sky-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Time</th><th className="px-3 py-2">Wallet</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Chain</th>
                <th className="px-3 py-2 text-right">Sent</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">USD</th><th className="px-3 py-2">Status</th><th className="px-3 py-2"><span className="sr-only">Transaction</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sky-100 tabular-nums text-slate-800">{data.items.map((a) => <Row key={a.id} a={a} />)}</tbody>
          </table>
        </div>
      )}
      {data && data.total > PAGE_SIZE && (
        <div className="flex items-center justify-between px-1 text-xs text-slate-600">
          <span>Page {page + 1} of {pages} · {data.total} records</span>
          <span className="flex gap-1.5">
            <button type="button" disabled={page === 0} onClick={() => setPage((n) => n - 1)} aria-label="Previous page" className="inline-flex size-9 items-center justify-center rounded-lg border border-sky-200 bg-white disabled:opacity-40"><ChevronLeft className="size-4" aria-hidden /></button>
            <button type="button" disabled={page + 1 >= pages} onClick={() => setPage((n) => n + 1)} aria-label="Next page" className="inline-flex size-9 items-center justify-center rounded-lg border border-sky-200 bg-white disabled:opacity-40"><ChevronRight className="size-4" aria-hidden /></button>
          </span>
        </div>
      )}
      <p className="px-1 text-[11px] text-slate-500">
        Browsers report only the wallet and transaction hash. The server reads each transaction from the chain for the amounts, tokens and time. Only transactions from users who opened the app after this was added, or whose browser still holds their history, appear. USDC counts at $1 and EURC at the EUR/USD rate when it was verified.
      </p>
    </section>
  )
}
