'use client'

import { GraduationCap } from 'lucide-react'
import type { LpToken } from './api'
import { safeImage } from './api'
import { ago, fmtPrice, fmtUsd } from './format'

export function CoinImage({ token, size = 48 }: { token: Pick<LpToken, 'image' | 'symbol'>; size?: number }) {
  const src = safeImage(token.image)
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={size} height={size} loading="lazy" className="shrink-0 rounded-lg border border-sky-100 bg-white object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="grid shrink-0 place-items-center rounded-lg border border-sky-100 bg-sky-50 font-bold text-sky-700" style={{ width: size, height: size }} aria-hidden>
      {token.symbol.slice(0, 2).toUpperCase()}
    </span>
  )
}

export function ProgressBar({ value, graduated }: { value: number; graduated: boolean }) {
  const pct = Math.round((graduated ? 1 : value) * 100)
  return (
    <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progress to graduation" className="h-1.5 overflow-hidden rounded-full bg-sky-100">
      <div className={`h-full rounded-full ${graduated ? 'bg-green-500' : 'bg-sky-500'}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

export function TokenCard({ token, onOpen }: { token: LpToken; onOpen: (address: string) => void }) {
  return (
    <button type="button" onClick={() => onOpen(token.address)} className="glass-inner w-full space-y-2 p-3 text-left font-mono transition hover:ring-1 hover:ring-sky-400/60 focus-visible:outline-2 focus-visible:outline-sky-500">
      <span className="flex items-start gap-3">
        <CoinImage token={token} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <b className="truncate text-sm text-slate-900">{token.name}</b>
            {token.graduated && <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-1.5 py-0.5 text-[10px] font-bold text-green-700"><GraduationCap className="size-3" aria-hidden /> Graduated</span>}
          </span>
          <span className="block text-xs text-slate-500">${token.symbol} · {ago(new Date(token.createdAt).getTime())}</span>
        </span>
        <span className="text-right text-xs">
          <span className="block font-bold tabular-nums text-slate-900">{fmtUsd(token.marketCap)}</span>
          <span className="block text-slate-500">market cap</span>
        </span>
      </span>
      {token.description && <span className="line-clamp-2 block text-xs text-slate-600">{token.description}</span>}
      <ProgressBar value={token.progress} graduated={token.graduated} />
      <span className="flex justify-between text-[11px] text-slate-500 tabular-nums">
        <span>Price ${fmtPrice(token.price)}</span>
        <span>Vol {fmtUsd(token.volumeUsdc)} · {token.trades} trades</span>
      </span>
    </button>
  )
}
