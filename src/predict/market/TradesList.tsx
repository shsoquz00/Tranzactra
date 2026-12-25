'use client'

import type { MarketTrade, StreamStatus } from './types'
import { StreamNotice } from './OrderBook'

const time = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour12: false })
const fmtPrice = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtSize = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 5, maximumFractionDigits: 5 })

/** Latest trades from the exchange. Green means a buyer took liquidity, red means a seller did. */
export function TradesList({ trades, loading, error, status, asset }: { trades: MarketTrade[]; loading: boolean; error: boolean; status: StreamStatus; asset: string }) {
  if (trades.length === 0) {
    if (loading) return <p role="status" className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-6 text-center font-mono text-xs text-slate-600">Loading recent trades...</p>
    if (error || status === 'error') return <StreamNotice status="error" what="trade feed" />
    return <StreamNotice status={status} what="trade feed" />
  }
  return (
    <div className="overflow-hidden rounded-xl border border-sky-200 bg-white font-mono" aria-label={`${asset}/USD recent trades`}>
      <div className="grid grid-cols-3 border-b border-sky-100 bg-sky-50 px-2 py-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500 sm:text-[11px]">
        <span>Time</span>
        <span className="text-right">Price (USD)</span>
        <span className="text-right">Amount ({asset})</span>
      </div>
      <ol className="max-h-[22rem] overflow-y-auto">
        {trades.map((t) => (
          <li key={t.id} className="grid grid-cols-3 px-2 py-[3px] text-[11px] tabular-nums sm:text-xs">
            <span className="text-slate-500">{time(t.time)}</span>
            <span className={`text-right font-semibold ${t.side === 'buy' ? 'text-green-600' : 'text-red-600'}`}>{fmtPrice(t.price)}</span>
            <span className="text-right text-slate-800">{fmtSize(t.size)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
