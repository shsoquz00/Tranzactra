'use client'

import type { PredictAsset as Asset } from '../types'
import { CandleChart } from './CandleChart'
import { InfoTab } from './ReferenceTabs'
import { useMarketStream } from './useMarketStream'

const usd = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface Props {
  asset: Asset
  entryPrice: number | null
  /** Show the token info in place of the chart. Toggled by the Info button beside the market switcher. */
  infoOpen: boolean
}

/**
 * Market view for one asset: the live price line and the candlestick chart (with its timeframe and indicator buttons
 * underneath), or the token info when Info is open. Render it under `key={asset}`. Data comes from `marketData` (Coinbase today).
 */
export function MarketPanel({ asset, entryPrice, infoOpen }: Props) {
  const stream = useMarketStream(asset)
  const t = stream.ticker
  const change = t && t.open24h > 0 ? ((t.price - t.open24h) / t.open24h) * 100 : null

  return (
    <section aria-label={`${asset}/USD market data`} className="space-y-2 font-mono">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="flex items-baseline gap-2">
          <span className="text-xl font-bold tabular-nums text-slate-900 sm:text-2xl">{t ? usd(t.price) : '--'}</span>
          {change !== null && <span className={`text-xs font-bold tabular-nums ${change >= 0 ? 'text-green-600' : 'text-red-600'}`}>{change >= 0 ? '+' : ''}{change.toFixed(2)}% 24h</span>}
        </p>
        {t && (
          <p className="flex gap-3 text-[11px] tabular-nums text-slate-600">
            <span>H {usd(t.high24h)}</span>
            <span>L {usd(t.low24h)}</span>
            <span className="hidden sm:inline">Vol {t.volume24h.toLocaleString('en-US', { maximumFractionDigits: 0 })} {asset}</span>
          </p>
        )}
      </div>
      {infoOpen ? <InfoTab asset={asset} /> : <CandleChart asset={asset} streamStatus={stream.status} entryPrice={entryPrice} />}
    </section>
  )
}
