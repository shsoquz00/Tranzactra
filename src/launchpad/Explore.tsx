'use client'

import { useState } from 'react'
import { Loader2, RefreshCw, Rocket, Search } from 'lucide-react'
import { useLpActivity, useLpTokens, type LpSort } from './api'
import { TokenCard } from './TokenCard'
import { ago, fmtTokens, fmtUsdcRaw, shortAddr } from './format'

const SORTS: ReadonlyArray<{ id: LpSort; label: string }> = [
  { id: 'new', label: 'New' },
  { id: 'trending', label: 'Trending' },
  { id: 'graduating', label: 'Graduating' },
  { id: 'mcap', label: 'Market cap' },
  { id: 'graduated', label: 'Graduated' },
]

export function Explore({ onOpen, onCreate }: { onOpen: (address: string) => void; onCreate: () => void }) {
  const [sort, setSort] = useState<LpSort>('new')
  const [search, setSearch] = useState('')
  const tokens = useLpTokens(sort, search.trim())
  const activity = useLpActivity()

  return (
    <div className="space-y-3">
      {activity.data && activity.data.length > 0 && (
        <ul className="flex gap-2 overflow-x-auto pb-1 font-mono text-[11px] text-slate-600" aria-label="Latest trades">
          {activity.data.slice(0, 10).map((a) => (
            <li key={`${a.tx}-${a.ts}-${a.trader}`} className="shrink-0 rounded-full border border-sky-100 bg-white/80 px-2.5 py-1">
              <span className={a.isBuy ? 'text-green-700' : 'text-red-700'}>{shortAddr(a.trader)} {a.isBuy ? 'bought' : 'sold'}</span> {fmtTokens(BigInt(a.tokens))} <b>${a.symbol}</b> for ${fmtUsdcRaw(BigInt(a.usdc))} · {ago(a.ts * 1000)}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Sort coins" className="flex flex-wrap gap-1.5">
          {SORTS.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={sort === s.id} onClick={() => setSort(s.id)} className={`min-h-9 rounded-lg border px-3 text-xs font-bold transition ${sort === s.id ? 'border-sky-400 bg-sky-50 text-sky-800 ring-1 ring-sky-300' : 'border-sky-100 bg-white/70 text-slate-600 hover:text-sky-700'}`}>
              {s.label}
            </button>
          ))}
        </div>
        <label className="relative ml-auto min-w-40 flex-1 sm:max-w-64">
          <span className="sr-only">Search coins</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, symbol or address" className="min-h-9 w-full rounded-lg border border-sky-100 bg-white/80 pl-8 pr-2 font-mono text-xs text-slate-800 outline-none focus:border-sky-400" />
        </label>
        <button type="button" onClick={onCreate} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-orange-500 bg-orange-400 px-3 font-mono text-xs font-bold text-slate-900">
          <Rocket className="size-4" aria-hidden /> Launch a coin
        </button>
      </div>

      {tokens.error && !tokens.data ? (
        <div className="glass-inner p-4 font-mono text-sm text-slate-700" role="alert">
          <p className="font-bold text-orange-700">The launchpad server cannot be reached.</p>
          <p className="mt-1 text-xs text-slate-500">{tokens.error.message} It keeps retrying.</p>
          <button type="button" onClick={() => void tokens.refetch()} className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-lg border border-sky-500 bg-sky-50 px-3 text-xs font-bold text-sky-800"><RefreshCw className="size-4" aria-hidden /> Try again</button>
        </div>
      ) : !tokens.data ? (
        <div className="glass-inner p-4 font-mono text-sm text-slate-600"><span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading coins…</span></div>
      ) : tokens.data.length === 0 ? (
        <div className="glass-inner space-y-2 p-6 text-center font-mono text-sm text-slate-600">
          <p className="font-bold text-slate-800">{search ? 'No coin matches that search.' : 'No coins here yet.'}</p>
          {!search && <p className="text-xs">Be the first: launch a coin and it appears here within seconds.</p>}
        </div>
      ) : (
        <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {tokens.data.map((t) => (
            <li key={t.address}><TokenCard token={t} onOpen={onOpen} /></li>
          ))}
        </ul>
      )}
    </div>
  )
}
