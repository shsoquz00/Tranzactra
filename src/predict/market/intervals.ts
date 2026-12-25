import type { Candle, IntervalDef } from './types'

/** The exchange serves 1m, 5m, 15m, 1h, 6h and 1d bars. Other intervals are built from those, 1s from trades. */
export const INTERVALS: IntervalDef[] = [
  { id: '1s', label: '1s', seconds: 1, sourceSeconds: 0 },
  { id: '1m', label: '1m', seconds: 60, sourceSeconds: 60 },
  { id: '3m', label: '3m', seconds: 180, sourceSeconds: 60 },
  { id: '5m', label: '5m', seconds: 300, sourceSeconds: 300 },
  { id: '15m', label: '15m', seconds: 900, sourceSeconds: 900 },
  { id: '30m', label: '30m', seconds: 1800, sourceSeconds: 300 },
  { id: '1h', label: '1h', seconds: 3600, sourceSeconds: 3600 },
  { id: '4h', label: '4h', seconds: 14_400, sourceSeconds: 3600 },
  { id: '1d', label: '1D', seconds: 86_400, sourceSeconds: 86_400 },
]

export const DEFAULT_INTERVAL = INTERVALS[1]

export const intervalById = (id: string): IntervalDef => INTERVALS.find((i) => i.id === id) ?? DEFAULT_INTERVAL

const bucket = (time: number, seconds: number) => Math.floor(time / seconds) * seconds

/** Merge finer bars into bars of `seconds`. The input must be sorted by time. */
export function aggregate(bars: Candle[], seconds: number): Candle[] {
  const out: Candle[] = []
  for (const bar of bars) {
    const t = bucket(bar.time, seconds)
    const last = out[out.length - 1]
    if (last && last.time === t) {
      last.high = Math.max(last.high, bar.high)
      last.low = Math.min(last.low, bar.low)
      last.close = bar.close
      last.volume += bar.volume
    } else {
      out.push({ time: t, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume })
    }
  }
  return out
}

/** Fold one live trade into the bar list. Returns the bar that changed so a chart can update just that one. */
export function applyTrade(bars: Candle[], price: number, size: number, tradeTimeMs: number, seconds: number): Candle {
  const t = bucket(Math.floor(tradeTimeMs / 1000), seconds)
  const last = bars[bars.length - 1]
  if (last && last.time === t) {
    last.high = Math.max(last.high, price)
    last.low = Math.min(last.low, price)
    last.close = price
    last.volume += size
    return last
  }
  // A trade older than the newest bar is already included in history. Ignore it rather than reorder bars.
  if (last && t < last.time) return last
  const bar: Candle = { time: t, open: price, high: price, low: price, close: price, volume: size }
  bars.push(bar)
  return bar
}
