'use client'

import { useState } from 'react'
import type { PredictAsset as Asset } from '../types'
import { DepthChart } from './DepthChart'
import { OrderBook } from './OrderBook'
import { NetworkTab } from './ReferenceTabs'
import { TradesList } from './TradesList'
import { useMarketStream } from './useMarketStream'

const TABS = [
  { id: 'book', label: 'Order Book' },
  { id: 'depth', label: 'Depth' },
  { id: 'trades', label: 'Trades' },
  { id: 'network', label: 'Network' },
] as const
type TabId = (typeof TABS)[number]['id']

/** Only mounted while a tab is open, so the live order book and trade tape are not streamed for nothing. */
function Panel({ asset, tab }: { asset: Asset; tab: TabId }) {
  const stream = useMarketStream(asset)
  return (
    <div role="tabpanel">
      {tab === 'book' && <OrderBook asset={asset} book={stream.book} ticker={stream.ticker} status={stream.status} />}
      {tab === 'depth' && <DepthChart asset={asset} book={stream.book} status={stream.status} />}
      {tab === 'trades' && <TradesList asset={asset} trades={stream.trades} loading={stream.tradesLoading} error={stream.tradesError} status={stream.status} />}
      {tab === 'network' && <NetworkTab asset={asset} />}
    </div>
  )
}

/** Order Book, Depth, Trades and Network, shown under the UP and DOWN stake buttons. Tap a tab again to close it. Render under `key={asset}`. */
export function DataTabs({ asset }: { asset: Asset }) {
  const [tab, setTab] = useState<TabId | null>(null)
  return (
    <div className="space-y-2 font-mono">
      <div role="tablist" aria-label="Market data" className="no-scrollbar flex gap-1 overflow-x-auto whitespace-nowrap">
        {TABS.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => setTab(tab === x.id ? null : x.id)}
            className={`min-h-8 shrink-0 flex-1 rounded-lg border px-2.5 text-xs font-bold transition ${tab === x.id ? 'border-sky-400/60 bg-sky-400/10 text-slate-900 ring-1 ring-sky-400/50' : 'border-white/10 bg-white/5 text-slate-500 hover:border-sky-400/50 hover:text-slate-800'}`}
          >
            {x.label}
          </button>
        ))}
      </div>
      {tab && <Panel asset={asset} tab={tab} />}
    </div>
  )
}
