import type { PredictAsset as Asset } from '../types'

/** One OHLCV bar. `time` is the bar start in whole seconds (UTC), as the chart library expects. */
export interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface BookLevel {
  price: number
  size: number
}

export interface OrderBook {
  /** Highest bid first. */
  bids: BookLevel[]
  /** Lowest ask first. */
  asks: BookLevel[]
  /** Local receive time of the latest update, in ms. */
  updatedAt: number
}

export interface MarketTrade {
  id: number
  /** Trade time in ms. */
  time: number
  price: number
  size: number
  /** The side that took liquidity. Buy means a buyer lifted an ask. */
  side: 'buy' | 'sell'
}

export interface MarketTicker {
  price: number
  open24h: number
  high24h: number
  low24h: number
  volume24h: number
  bestBid: number
  bestAsk: number
  time: number
}

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'error'

export interface StreamHandlers {
  onBook?: (book: OrderBook) => void
  onTrade?: (trade: MarketTrade) => void
  onTicker?: (ticker: MarketTicker) => void
  onStatus?: (status: StreamStatus) => void
}

export interface IntervalDef {
  id: string
  label: string
  /** Bar length in seconds. */
  seconds: number
  /** Native bar length the exchange serves for this interval (0 = build it from trades). */
  sourceSeconds: number
}

/**
 * Where market data comes from. The Predict.live screens only talk to this interface, so another venue, an
 * aggregator or an Arc on-chain oracle can replace Coinbase without touching any screen.
 */
export interface MarketDataProvider {
  readonly name: string
  candles(asset: Asset, interval: IntervalDef, signal?: AbortSignal): Promise<Candle[]>
  recentTrades(asset: Asset, signal?: AbortSignal): Promise<MarketTrade[]>
  subscribe(asset: Asset, handlers: StreamHandlers): () => void
}

export class MarketDataError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MarketDataError'
  }
}
