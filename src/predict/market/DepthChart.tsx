'use client'

import { useState } from 'react'
import type { OrderBook, StreamStatus } from './types'
import { StreamNotice } from './OrderBook'
import { cumulate } from './book'

const W = 640
const H = 260
const PAD = { l: 8, r: 8, t: 12, b: 30 }

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtSize = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 })

interface Point {
  price: number
  cumulative: number
}

/** Cumulative bid and ask volume across the top of the live book. Hover or tap to read a level. */
export function DepthChart({ book, status, asset }: { book: OrderBook | null; status: StreamStatus; asset: string }) {
  const [hover, setHover] = useState<{ side: 'bid' | 'ask'; point: Point } | null>(null)
  if (!book || book.bids.length === 0 || book.asks.length === 0) return <StreamNotice status={status} what="order book" />

  const bids: Point[] = cumulate(book.bids).map((l) => ({ price: l.price, cumulative: l.total })).reverse()
  const asks: Point[] = cumulate(book.asks).map((l) => ({ price: l.price, cumulative: l.total }))
  const minP = bids[0].price
  const maxP = asks[asks.length - 1].price
  const maxC = Math.max(bids[0].cumulative, asks[asks.length - 1].cumulative)
  const x = (p: number) => PAD.l + ((p - minP) / (maxP - minP || 1)) * (W - PAD.l - PAD.r)
  const y = (c: number) => H - PAD.b - (c / (maxC || 1)) * (H - PAD.t - PAD.b)
  const base = H - PAD.b

  const stepPath = (points: Point[], toRight: boolean) => {
    let d = ''
    points.forEach((p, i) => {
      const px = x(p.price)
      const py = y(p.cumulative)
      d += i === 0 ? `M${px},${base} L${px},${py}` : toRight ? ` L${px},${y(points[i - 1].cumulative)} L${px},${py}` : ` L${px},${py}`
    })
    return d
  }
  // Bids are drawn from the lowest price up to the best bid. The step runs the other way, so mirror it.
  const bidPath = (() => {
    let d = `M${x(bids[0].price)},${base}`
    bids.forEach((p, i) => {
      d += ` L${x(p.price)},${y(p.cumulative)}`
      const next = bids[i + 1]
      if (next) d += ` L${x(next.price)},${y(p.cumulative)}`
    })
    const best = bids[bids.length - 1]
    d += ` L${x(best.price)},${base} Z`
    return d
  })()
  const askPath = `${stepPath(asks, true)} L${x(asks[asks.length - 1].price)},${base} Z`
  const mid = (book.bids[0].price + book.asks[0].price) / 2

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const price = minP + ((event.clientX - rect.left) / rect.width) * (maxP - minP)
    const side = price <= mid ? 'bid' : 'ask'
    const pool = side === 'bid' ? bids : asks
    const nearest = pool.reduce((best, p) => (Math.abs(p.price - price) < Math.abs(best.price - price) ? p : best), pool[0])
    setHover({ side, point: nearest })
  }

  return (
    <div className="relative overflow-hidden rounded-xl border border-sky-200 bg-white font-mono">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-none" role="img" aria-label={`${asset}/USD market depth: cumulative bid and ask volume`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={PAD.l} x2={W - PAD.r} y1={PAD.t + f * (H - PAD.t - PAD.b)} y2={PAD.t + f * (H - PAD.t - PAD.b)} stroke="#e0f2fe" strokeDasharray="2 5" />
        ))}
        <path d={bidPath} fill="rgba(14,203,129,0.22)" stroke="#0ecb81" strokeWidth="1.5" />
        <path d={askPath} fill="rgba(246,70,93,0.2)" stroke="#f6465d" strokeWidth="1.5" />
        <line x1={x(mid)} x2={x(mid)} y1={PAD.t} y2={base} stroke="#94a3b8" strokeDasharray="3 4" />
        {hover && <circle cx={x(hover.point.price)} cy={y(hover.point.cumulative)} r="4" fill={hover.side === 'bid' ? '#0ecb81' : '#f6465d'} stroke="#fff" strokeWidth="1.5" />}
        <text x={PAD.l} y={H - 10} fontSize="11" fill="#64748b">
          {fmt(minP)}
        </text>
        <text x={x(mid)} y={H - 10} fontSize="11" textAnchor="middle" fill="#0f172a" fontWeight="bold">
          {fmt(mid)}
        </text>
        <text x={W - PAD.r} y={H - 10} fontSize="11" textAnchor="end" fill="#64748b">
          {fmt(maxP)}
        </text>
        <text x={PAD.l + 2} y={PAD.t + 9} fontSize="11" fill="#64748b">
          {fmtSize(maxC)} {asset}
        </text>
      </svg>
      <p className="border-t border-sky-100 bg-sky-50 px-3 py-1.5 text-[11px] tabular-nums text-slate-600" aria-live="off">
        {hover ? (
          <>
            <b className={hover.side === 'bid' ? 'text-green-600' : 'text-red-600'}>{hover.side === 'bid' ? 'Bids' : 'Asks'}</b> at {fmt(hover.point.price)}: {fmtSize(hover.point.cumulative)} {asset} cumulative
          </>
        ) : (
          `Top ${book.bids.length} levels on each side. Hover or tap the chart to read a level.`
        )}
      </p>
    </div>
  )
}
