'use client'

import type { PredictAsset as Asset } from '../types'
import { cumulate } from './book'
import type { MarketTicker, OrderBook as Book, StreamStatus } from './types'

const ROWS = 12

const fmtPrice = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtSize = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 5, maximumFractionDigits: 5 })

/** Why there is no ladder right now, in plain words. */
export function StreamNotice({ status, what }: { status: StreamStatus; what: string }) {
  const text = status === 'error' ? `The live ${what} is offline. Nothing is shown until it reconnects.` : status === 'reconnecting' ? `Reconnecting to the live ${what}...` : `Connecting to the live ${what}...`
  return (
    <p role="status" className={`rounded-xl border px-3 py-6 text-center font-mono text-xs ${status === 'error' ? 'border-red-300 bg-red-50 text-red-800' : 'border-sky-200 bg-sky-50 text-slate-600'}`}>
      {text}
    </p>
  )
}

/** Live bids and asks from the exchange, nearest the middle first. Amounts are in the base asset. */
export function OrderBook({ asset, book, ticker, status }: { asset: Asset; book: Book | null; ticker: MarketTicker | null; status: StreamStatus }) {
  if (!book || book.bids.length === 0 || book.asks.length === 0) return <StreamNotice status={status} what="order book" />
  const asks = book.asks.slice(0, ROWS)
  const bids = book.bids.slice(0, ROWS)
  const askRows = cumulate(asks)
  const bidRows = cumulate(bids)
  const max = Math.max(askRows[askRows.length - 1].total, bidRows[bidRows.length - 1].total)
  const bestAsk = asks[0].price
  const bestBid = bids[0].price
  const spread = bestAsk - bestBid
  const mid = ticker?.price ?? (bestAsk + bestBid) / 2

  const Row = ({ price, size, total, side }: { price: number; size: number; total: number; side: 'ask' | 'bid' }) => (
    <div className="relative grid grid-cols-3 px-2 py-[3px] text-[11px] tabular-nums sm:text-xs">
      <span aria-hidden className={`absolute inset-y-0 right-0 ${side === 'ask' ? 'bg-red-100/80' : 'bg-green-100/80'}`} style={{ width: `${(total / max) * 100}%` }} />
      <span className={`relative font-semibold ${side === 'ask' ? 'text-red-600' : 'text-green-600'}`}>{fmtPrice(price)}</span>
      <span className="relative text-right text-slate-800">{fmtSize(size)}</span>
      <span className="relative text-right text-slate-500">{fmtSize(total)}</span>
    </div>
  )

  return (
    <div className="overflow-hidden rounded-xl border border-sky-200 bg-white font-mono" aria-label={`${asset}/USD order book`}>
      <div className="grid grid-cols-3 border-b border-sky-100 bg-sky-50 px-2 py-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500 sm:text-[11px]">
        <span>Price (USD)</span>
        <span className="text-right">Amount ({asset})</span>
        <span className="text-right">Total</span>
      </div>
      <div>
        {[...askRows].reverse().map((r) => (
          <Row key={`a${r.price}`} {...r} side="ask" />
        ))}
      </div>
      <div className="flex items-baseline justify-between gap-2 border-y border-sky-100 bg-sky-50/70 px-2 py-1.5">
        <span className="text-base font-bold tabular-nums text-slate-900 sm:text-lg">{fmtPrice(mid)}</span>
        <span className="text-[11px] tabular-nums text-slate-500">
          Spread {fmtPrice(spread)} ({((spread / mid) * 100).toFixed(3)}%)
        </span>
      </div>
      <div>
        {bidRows.map((r) => (
          <Row key={`b${r.price}`} {...r} side="bid" />
        ))}
      </div>
    </div>
  )
}
