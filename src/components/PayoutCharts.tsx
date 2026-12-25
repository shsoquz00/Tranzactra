'use client'

import { plainAmount, type MonthBucket } from '@/lib/payoutReport'

const W = 320
const H = 150
const PAD = { top: 18, right: 8, bottom: 24, left: 8 }
const SKY = '#0ea5e9'
const GRID = '#e2e8f0'
const LABEL = '#64748b'

const toNumber = (raw: bigint) => Number(plainAmount(raw))
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : n >= 10 ? n.toFixed(0) : n.toFixed(2).replace(/\.?0+$/, '') || '0')

/** Monthly volume bars. A hidden table below carries the same numbers for screen readers. */
export function MonthlyVolumeChart({ buckets, symbol }: { buckets: readonly MonthBucket[]; symbol: string }) {
  const values = buckets.map((b) => toNumber(b.total))
  const max = Math.max(...values, 1)
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const slot = innerW / buckets.length
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Monthly ${symbol} paid out, last ${buckets.length} months`} className="h-auto w-full">
        <line x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} stroke={GRID} />
        {buckets.map((b, i) => {
          const v = values[i]
          const h = (v / max) * innerH
          const x = PAD.left + i * slot + slot * 0.18
          const w = slot * 0.64
          const y = H - PAD.bottom - h
          return (
            <g key={b.key}>
              <rect x={x} y={v > 0 ? y : H - PAD.bottom - 1.5} width={w} height={v > 0 ? Math.max(h, 2) : 1.5} rx={3} fill={v > 0 ? SKY : GRID} opacity={v > 0 ? 0.9 : 1} />
              {v > 0 && (
                <text x={x + w / 2} y={y - 4} textAnchor="middle" fontSize="9" fill={LABEL}>
                  {short(v)}
                </text>
              )}
              <text x={x + w / 2} y={H - 8} textAnchor="middle" fontSize="10" fill={LABEL}>
                {b.label}
              </text>
            </g>
          )
        })}
      </svg>
      <figcaption className="sr-only">
        <table>
          <caption>Monthly {symbol} paid out</caption>
          <tbody>
            {buckets.map((b) => (
              <tr key={b.key}>
                <th>{b.label}</th>
                <td>{plainAmount(b.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  )
}

/** Running total paid, month by month. */
export function CumulativeChart({ buckets, symbol }: { buckets: readonly MonthBucket[]; symbol: string }) {
  const points = buckets.reduce<number[]>((acc, b) => [...acc, (acc[acc.length - 1] ?? 0) + toNumber(b.total)], [])
  const max = Math.max(...points, 1)
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const step = buckets.length > 1 ? innerW / (buckets.length - 1) : 0
  const xy = points.map((v, i) => [PAD.left + i * step, PAD.top + innerH - (v / max) * innerH] as const)
  const line = xy.map(([x, y]) => `${x},${y}`).join(' ')
  const area = `${PAD.left},${H - PAD.bottom} ${line} ${PAD.left + (buckets.length - 1) * step},${H - PAD.bottom}`
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Cumulative ${symbol} paid out, last ${buckets.length} months`} className="h-auto w-full">
        <line x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} stroke={GRID} />
        <polygon points={area} fill={SKY} opacity={0.12} />
        <polyline points={line} fill="none" stroke={SKY} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {xy.map(([x, y], i) => (
          <g key={buckets[i].key}>
            <circle cx={x} cy={y} r={3} fill="#ffffff" stroke={SKY} strokeWidth={2} />
            <text x={x} y={H - 8} textAnchor="middle" fontSize="10" fill={LABEL}>
              {buckets[i].label}
            </text>
          </g>
        ))}
        <text x={W - PAD.right} y={12} textAnchor="end" fontSize="10" fill={LABEL}>
          {short(points[points.length - 1] ?? 0)} {symbol}
        </text>
      </svg>
      <figcaption className="sr-only">
        Running total paid: {points.map((v, i) => `${buckets[i].label} ${v.toFixed(2)}`).join(', ')} {symbol}
      </figcaption>
    </figure>
  )
}
