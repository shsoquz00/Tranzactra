'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { PredictAsset as Asset } from '../types'
import { marketData } from './coinbase'
import type { MarketTicker, MarketTrade, OrderBook, StreamStatus } from './types'

const MAX_TRADES = 60

export interface MarketStream {
  status: StreamStatus
  book: OrderBook | null
  ticker: MarketTicker | null
  trades: MarketTrade[]
  tradesLoading: boolean
  tradesError: boolean
}

/**
 * One live subscription per asset for the order book, depth chart, trade tape and ticker. Render this under
 * `key={asset}` so switching assets starts clean. Nothing is filled in when the stream is down: the book
 * stays empty and `status` says why.
 */
export function useMarketStream(asset: Asset): MarketStream {
  const [status, setStatus] = useState<StreamStatus>('connecting')
  const [book, setBook] = useState<OrderBook | null>(null)
  const [ticker, setTicker] = useState<MarketTicker | null>(null)
  const [live, setLive] = useState<MarketTrade[]>([])

  const history = useQuery({
    queryKey: ['market', 'trades', asset],
    queryFn: ({ signal }) => marketData.recentTrades(asset, signal),
    staleTime: 15_000,
    retry: 1,
    refetchOnWindowFocus: false,
  })

  useEffect(() => {
    return marketData.subscribe(asset, {
      onStatus: setStatus,
      onBook: (b) => setBook(b.updatedAt === 0 ? null : b),
      onTicker: setTicker,
      onTrade: (t) => setLive((prev) => [t, ...prev].slice(0, MAX_TRADES)),
    })
  }, [asset])

  const trades = useMemo(() => {
    const seen = new Set<number>()
    const merged: MarketTrade[] = []
    for (const t of [...live, ...(history.data ?? [])]) {
      if (seen.has(t.id)) continue
      seen.add(t.id)
      merged.push(t)
    }
    return merged.sort((a, b) => b.time - a.time || b.id - a.id).slice(0, MAX_TRADES)
  }, [live, history.data])

  return { status, book, ticker, trades, tradesLoading: history.isLoading, tradesError: history.isError && live.length === 0 }
}
