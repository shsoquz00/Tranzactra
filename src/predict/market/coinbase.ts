import type { PredictAsset as Asset } from '../types'
import { aggregate } from './intervals'
import {
  MarketDataError,
  type BookLevel,
  type Candle,
  type IntervalDef,
  type MarketDataProvider,
  type MarketTicker,
  type MarketTrade,
  type OrderBook,
  type StreamHandlers,
  type StreamStatus,
} from './types'

const REST = 'https://api.exchange.coinbase.com'
const WS_URL = 'wss://ws-feed.exchange.coinbase.com'
const PRODUCT: Record<Asset, string> = { BTC: 'BTC-USD', ETH: 'ETH-USD' }
const ASSET_OF: Record<string, Asset> = { 'BTC-USD': 'BTC', 'ETH-USD': 'ETH' }
const MAX_BARS_PER_CALL = 300
const TARGET_BARS = 300
const BOOK_DEPTH = 50
const SILENCE_LIMIT_MS = 15_000

async function getJson<T>(path: string, signal?: AbortSignal): Promise<{ body: T; headers: Headers }> {
  let res: Response
  try {
    res = await fetch(`${REST}${path}`, { signal, headers: { accept: 'application/json' } })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new MarketDataError('Cannot reach the exchange right now.')
  }
  if (!res.ok) throw new MarketDataError(`The exchange answered with HTTP ${res.status}.`)
  return { body: (await res.json()) as T, headers: res.headers }
}

const finite = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

interface RawTrade {
  trade_id: number
  side: string
  size: string
  price: string
  time: string
}

/**
 * The exchange reports the side of the resting (maker) order. The side that took liquidity is the opposite:
 * a "sell" maker order being hit is a buyer lifting the ask, which charts and tape show as a buy.
 */
function toTrade(raw: RawTrade): MarketTrade | null {
  const price = finite(raw.price)
  const size = finite(raw.size)
  const time = Date.parse(raw.time)
  if (!Number.isFinite(price) || !Number.isFinite(size) || !Number.isFinite(time) || (raw.side !== 'buy' && raw.side !== 'sell')) return null
  return { id: Number(raw.trade_id), time, price, size, side: raw.side === 'sell' ? 'buy' : 'sell' }
}

/** Bars of the exchange's native length, oldest first. */
async function nativeBars(asset: Asset, granularity: number, count: number, signal?: AbortSignal): Promise<Candle[]> {
  const pages = Math.ceil(count / MAX_BARS_PER_CALL)
  const nowSec = Math.floor(Date.now() / 1000)
  const all = new Map<number, Candle>()
  for (let page = 0; page < pages; page++) {
    const end = nowSec - page * MAX_BARS_PER_CALL * granularity
    const start = end - MAX_BARS_PER_CALL * granularity
    const { body } = await getJson<number[][]>(
      `/products/${PRODUCT[asset]}/candles?granularity=${granularity}&start=${new Date(start * 1000).toISOString()}&end=${new Date(end * 1000).toISOString()}`,
      signal,
    )
    if (!Array.isArray(body)) throw new MarketDataError('The exchange returned an unexpected candle format.')
    for (const row of body) {
      // [time, low, high, open, close, volume]
      const [time, low, high, open, close, volume] = row
      if ([time, low, high, open, close, volume].some((v) => !Number.isFinite(v))) continue
      all.set(time, { time, open, high, low, close, volume })
    }
  }
  return [...all.values()].sort((a, b) => a.time - b.time)
}

/** 1s bars are built from real trades, because the exchange has no 1s candles. Seconds with no trade have no bar. */
async function tradeBars(asset: Asset, signal?: AbortSignal): Promise<Candle[]> {
  const trades = await fetchTrades(asset, 5, signal)
  const bars = new Map<number, Candle>()
  for (const trade of [...trades].sort((a, b) => a.time - b.time)) {
    const t = Math.floor(trade.time / 1000)
    const bar = bars.get(t)
    if (bar) {
      bar.high = Math.max(bar.high, trade.price)
      bar.low = Math.min(bar.low, trade.price)
      bar.close = trade.price
      bar.volume += trade.size
    } else {
      bars.set(t, { time: t, open: trade.price, high: trade.price, low: trade.price, close: trade.price, volume: trade.size })
    }
  }
  return [...bars.values()].sort((a, b) => a.time - b.time)
}

async function fetchTrades(asset: Asset, pages: number, signal?: AbortSignal): Promise<MarketTrade[]> {
  const out: MarketTrade[] = []
  let after: string | null = null
  for (let page = 0; page < pages; page++) {
    const res: { body: RawTrade[]; headers: Headers } = await getJson<RawTrade[]>(`/products/${PRODUCT[asset]}/trades?limit=1000${after ? `&after=${after}` : ''}`, signal)
    const { body, headers } = res
    if (!Array.isArray(body)) throw new MarketDataError('The exchange returned an unexpected trade format.')
    for (const raw of body) {
      const trade = toTrade(raw)
      if (trade) out.push(trade)
    }
    after = headers.get('cb-after')
    if (!after || body.length === 0) break
  }
  return out
}

interface AssetBook {
  bids: Map<number, number>
  asks: Map<number, number>
  ready: boolean
}

/** One shared WebSocket for every screen. It keeps the book in memory and re-syncs from a fresh snapshot after any drop. */
class CoinbaseStream {
  private ws: WebSocket | null = null
  private listeners = new Set<{ asset: Asset; handlers: StreamHandlers }>()
  private books: Record<Asset, AssetBook> = { BTC: emptyBook(), ETH: emptyBook() }
  private status: StreamStatus = 'connecting'
  private retry = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private watchdog: ReturnType<typeof setInterval> | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private lastMessageAt = 0
  private closeTimer: ReturnType<typeof setTimeout> | null = null

  subscribe(asset: Asset, handlers: StreamHandlers): () => void {
    const entry = { asset, handlers }
    this.listeners.add(entry)
    if (this.closeTimer) {
      clearTimeout(this.closeTimer)
      this.closeTimer = null
    }
    handlers.onStatus?.(this.status)
    this.open()
    // A late subscriber should not wait for the next update to see the current book.
    if (this.books[asset].ready) this.emitBook(asset)
    return () => {
      this.listeners.delete(entry)
      if (this.listeners.size === 0) this.closeTimer = setTimeout(() => this.shutdown(), 5_000)
    }
  }

  private setStatus(status: StreamStatus) {
    if (this.status === status) return
    this.status = status
    for (const l of this.listeners) l.handlers.onStatus?.(status)
  }

  private open() {
    if (this.ws || this.retryTimer) return
    this.setStatus(this.retry === 0 ? 'connecting' : 'reconnecting')
    let ws: WebSocket
    try {
      ws = new WebSocket(WS_URL)
    } catch {
      this.scheduleRetry()
      return
    }
    this.ws = ws
    ws.onopen = () => {
      this.lastMessageAt = Date.now()
      ws.send(JSON.stringify({ type: 'subscribe', product_ids: Object.values(PRODUCT), channels: ['level2_batch', 'matches', 'ticker'] }))
      this.watchdog ??= setInterval(() => {
        if (Date.now() - this.lastMessageAt > SILENCE_LIMIT_MS) ws.close()
      }, 5_000)
    }
    ws.onmessage = (event) => {
      this.lastMessageAt = Date.now()
      try {
        this.handle(JSON.parse(String(event.data)) as Record<string, unknown>)
      } catch {
        // A malformed frame is skipped. It never changes the book.
      }
    }
    ws.onclose = () => this.dropped()
    ws.onerror = () => ws.close()
  }

  private dropped() {
    this.ws = null
    if (this.watchdog) clearInterval(this.watchdog)
    this.watchdog = null
    // The book is no longer trustworthy. Clear it so screens show a reconnecting state, not a stale ladder.
    this.books = { BTC: emptyBook(), ETH: emptyBook() }
    for (const l of this.listeners) l.handlers.onBook?.({ bids: [], asks: [], updatedAt: 0 })
    if (this.listeners.size > 0) this.scheduleRetry()
  }

  private scheduleRetry() {
    this.retry += 1
    this.setStatus(this.retry > 6 ? 'error' : 'reconnecting')
    const delay = Math.min(1_000 * 2 ** Math.min(this.retry, 4), 15_000)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.open()
    }, delay)
  }

  private shutdown() {
    this.closeTimer = null
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    if (this.watchdog) clearInterval(this.watchdog)
    this.watchdog = null
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onclose = null
      ws.close()
    }
    this.retry = 0
    this.status = 'connecting'
  }

  private handle(msg: Record<string, unknown>) {
    const product = typeof msg.product_id === 'string' ? ASSET_OF[msg.product_id] : undefined
    switch (msg.type) {
      case 'subscriptions':
        return
      case 'snapshot': {
        if (!product) return
        const book = this.books[product]
        book.bids = toMap(msg.bids)
        book.asks = toMap(msg.asks)
        book.ready = true
        this.retry = 0
        this.setStatus('live')
        this.emitBook(product)
        return
      }
      case 'l2update': {
        if (!product || !this.books[product].ready || !Array.isArray(msg.changes)) return
        const book = this.books[product]
        for (const change of msg.changes as string[][]) {
          const [side, price, size] = change
          const p = finite(price)
          const s = finite(size)
          if (!Number.isFinite(p) || !Number.isFinite(s)) continue
          const target = side === 'buy' ? book.bids : book.asks
          if (s === 0) target.delete(p)
          else target.set(p, s)
        }
        this.scheduleFlush(product)
        return
      }
      case 'match':
      case 'last_match': {
        const trade = toTrade(msg as unknown as RawTrade)
        if (!trade || !product) return
        for (const l of this.listeners) if (l.asset === product) l.handlers.onTrade?.(trade)
        return
      }
      case 'ticker': {
        if (!product) return
        const price = finite(msg.price)
        if (!Number.isFinite(price)) return
        const ticker: MarketTicker = {
          price,
          open24h: finite(msg.open_24h),
          high24h: finite(msg.high_24h),
          low24h: finite(msg.low_24h),
          volume24h: finite(msg.volume_24h),
          bestBid: finite(msg.best_bid),
          bestAsk: finite(msg.best_ask),
          time: Date.parse(String(msg.time)) || Date.now(),
        }
        for (const l of this.listeners) if (l.asset === product) l.handlers.onTicker?.(ticker)
        return
      }
      default:
    }
  }

  private scheduleFlush(asset: Asset) {
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.emitBook('BTC')
      this.emitBook('ETH')
    }, 200)
    void asset
  }

  private emitBook(asset: Asset) {
    const book = this.books[asset]
    if (!book.ready) return
    const bids: BookLevel[] = [...book.bids].map(([price, size]) => ({ price, size })).sort((a, b) => b.price - a.price).slice(0, BOOK_DEPTH)
    const asks: BookLevel[] = [...book.asks].map(([price, size]) => ({ price, size })).sort((a, b) => a.price - b.price).slice(0, BOOK_DEPTH)
    const snapshot: OrderBook = { bids, asks, updatedAt: Date.now() }
    for (const l of this.listeners) if (l.asset === asset) l.handlers.onBook?.(snapshot)
  }
}

const emptyBook = (): AssetBook => ({ bids: new Map(), asks: new Map(), ready: false })

function toMap(levels: unknown): Map<number, number> {
  const map = new Map<number, number>()
  if (!Array.isArray(levels)) return map
  for (const level of levels as string[][]) {
    const p = finite(level[0])
    const s = finite(level[1])
    if (Number.isFinite(p) && Number.isFinite(s) && s > 0) map.set(p, s)
  }
  return map
}

export class CoinbaseMarketData implements MarketDataProvider {
  readonly name = 'Coinbase Exchange'
  private stream = new CoinbaseStream()

  async candles(asset: Asset, interval: IntervalDef, signal?: AbortSignal): Promise<Candle[]> {
    if (interval.sourceSeconds === 0) return tradeBars(asset, signal)
    const factor = interval.seconds / interval.sourceSeconds
    const native = await nativeBars(asset, interval.sourceSeconds, Math.ceil(TARGET_BARS * factor), signal)
    const bars = factor === 1 ? native : aggregate(native, interval.seconds)
    if (bars.length === 0) throw new MarketDataError('The exchange returned no candles.')
    return bars.slice(-TARGET_BARS)
  }

  recentTrades(asset: Asset, signal?: AbortSignal): Promise<MarketTrade[]> {
    return fetchTrades(asset, 1, signal)
  }

  subscribe(asset: Asset, handlers: StreamHandlers): () => void {
    return this.stream.subscribe(asset, handlers)
  }
}

export const marketData: MarketDataProvider = new CoinbaseMarketData()
