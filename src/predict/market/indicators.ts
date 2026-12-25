import type { Candle } from './types'

/** One value per bar. null where the indicator has not warmed up yet. */
export type Series = (number | null)[]

export type IndicatorId = 'MA' | 'EMA' | 'BOLL' | 'SAR' | 'AVL' | 'SUPER' | 'VWAP' | 'VOL' | 'MACD'

export const INDICATOR_IDS: IndicatorId[] = ['MA', 'EMA', 'BOLL', 'SAR', 'AVL', 'SUPER', 'VWAP', 'VOL', 'MACD']
/** Drawn on top of the candles. VOL and MACD get their own panes. */
export const OVERLAYS: IndicatorId[] = ['MA', 'EMA', 'BOLL', 'SAR', 'AVL', 'SUPER', 'VWAP']

export interface IndicatorParams {
  ma: number[]
  ema: number[]
  boll: { period: number; mult: number }
  sar: { step: number; max: number }
  super: { period: number; mult: number }
  macd: { fast: number; slow: number; signal: number }
  vol: { maPeriod: number }
}

export const DEFAULT_PARAMS: IndicatorParams = {
  ma: [7, 25, 99],
  ema: [12, 26],
  boll: { period: 20, mult: 2 },
  sar: { step: 0.02, max: 0.2 },
  super: { period: 10, mult: 3 },
  macd: { fast: 12, slow: 26, signal: 9 },
  vol: { maPeriod: 5 },
}

export function sma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null)
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= period) sum -= values[i - period]
    if (i >= period - 1) out[i] = sum / period
  }
  return out
}

/** Exponential moving average, seeded with the simple average of the first `period` values. */
export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null)
  if (values.length < period) return out
  const k = 2 / (period + 1)
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period
  out[period - 1] = prev
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

export function boll(closes: number[], period: number, mult: number): { mid: Series; upper: Series; lower: Series } {
  const mid = sma(closes, period)
  const upper: Series = new Array(closes.length).fill(null)
  const lower: Series = new Array(closes.length).fill(null)
  for (let i = period - 1; i < closes.length; i++) {
    const m = mid[i] as number
    let variance = 0
    for (let j = i - period + 1; j <= i; j++) variance += (closes[j] - m) ** 2
    const sd = Math.sqrt(variance / period)
    upper[i] = m + mult * sd
    lower[i] = m - mult * sd
  }
  return { mid, upper, lower }
}

/** Parabolic SAR with the usual acceleration factor and cap. */
export function sar(bars: Candle[], step: number, max: number): Series {
  const out: Series = new Array(bars.length).fill(null)
  if (bars.length < 2) return out
  let rising = bars[1].close >= bars[0].close
  let af = step
  let ep = rising ? bars[0].high : bars[0].low
  let value = rising ? bars[0].low : bars[0].high
  out[0] = value
  for (let i = 1; i < bars.length; i++) {
    let next = value + af * (ep - value)
    if (rising) {
      next = Math.min(next, bars[i - 1].low, i > 1 ? bars[i - 2].low : bars[i - 1].low)
      if (bars[i].low < next) {
        rising = false
        next = ep
        ep = bars[i].low
        af = step
      } else if (bars[i].high > ep) {
        ep = bars[i].high
        af = Math.min(af + step, max)
      }
    } else {
      next = Math.max(next, bars[i - 1].high, i > 1 ? bars[i - 2].high : bars[i - 1].high)
      if (bars[i].high > next) {
        rising = true
        next = ep
        ep = bars[i].high
        af = step
      } else if (bars[i].low < ep) {
        ep = bars[i].low
        af = Math.min(af + step, max)
      }
    }
    value = next
    out[i] = value
  }
  return out
}

/** Supertrend: an ATR band that flips side when price closes through it. `up` is true while the trend is up. */
export function supertrend(bars: Candle[], period: number, mult: number): { value: Series; up: boolean[] } {
  const value: Series = new Array(bars.length).fill(null)
  const up: boolean[] = Array.from({ length: bars.length }, () => true)
  if (bars.length <= period) return { value, up }
  const tr = bars.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))))
  const atr: number[] = Array.from({ length: bars.length }, () => 0)
  atr[period - 1] = tr.slice(0, period).reduce((a, b) => a + b, 0) / period
  for (let i = period; i < bars.length; i++) atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period
  let finalUpper = 0
  let finalLower = 0
  let trendUp = true
  for (let i = period - 1; i < bars.length; i++) {
    const hl2 = (bars[i].high + bars[i].low) / 2
    const basicUpper = hl2 + mult * atr[i]
    const basicLower = hl2 - mult * atr[i]
    if (i === period - 1) {
      finalUpper = basicUpper
      finalLower = basicLower
    } else {
      const prevClose = bars[i - 1].close
      finalUpper = basicUpper < finalUpper || prevClose > finalUpper ? basicUpper : finalUpper
      finalLower = basicLower > finalLower || prevClose < finalLower ? basicLower : finalLower
      if (trendUp && bars[i].close < finalLower) trendUp = false
      else if (!trendUp && bars[i].close > finalUpper) trendUp = true
    }
    up[i] = trendUp
    value[i] = trendUp ? finalLower : finalUpper
  }
  return { value, up }
}

/** Volume-weighted average price over the loaded bars. */
export function vwap(bars: Candle[]): Series {
  let pv = 0
  let v = 0
  return bars.map((b) => {
    pv += ((b.high + b.low + b.close) / 3) * b.volume
    v += b.volume
    return v > 0 ? pv / v : null
  })
}

/** Average price line: the running average of closes over the loaded bars. */
export function avl(bars: Candle[]): Series {
  let sum = 0
  return bars.map((b, i) => {
    sum += b.close
    return sum / (i + 1)
  })
}

export function macd(closes: number[], fast: number, slow: number, signalPeriod: number): { macd: Series; signal: Series; hist: Series } {
  const f = ema(closes, fast)
  const s = ema(closes, slow)
  const line: Series = closes.map((_, i) => (f[i] !== null && s[i] !== null ? (f[i]) - (s[i]) : null))
  const start = line.findIndex((v) => v !== null)
  const signal: Series = new Array(closes.length).fill(null)
  if (start >= 0) {
    const tail = ema(line.slice(start).map((v) => v as number), signalPeriod)
    tail.forEach((v, i) => {
      signal[start + i] = v
    })
  }
  const hist: Series = line.map((v, i) => (v !== null && signal[i] !== null ? v - (signal[i]) : null))
  return { macd: line, signal, hist }
}

const intInRange = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback)
const numInRange = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback)
const periodList = (v: unknown, fallback: number[]) => {
  if (!Array.isArray(v)) return fallback
  const list = v.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 2 && n <= 500).slice(0, 4)
  return list.length > 0 ? list : fallback
}

/** Settings come from user input and local storage, so every field is range-checked. */
export function sanitizeParams(raw: unknown): IndicatorParams {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, Record<string, unknown> | unknown[]>
  const d = DEFAULT_PARAMS
  const boll = (r.boll ?? {}) as Record<string, unknown>
  const sarP = (r.sar ?? {}) as Record<string, unknown>
  const sup = (r.super ?? {}) as Record<string, unknown>
  const mac = (r.macd ?? {}) as Record<string, unknown>
  const vol = (r.vol ?? {}) as Record<string, unknown>
  const fast = intInRange(mac.fast, 2, 200, d.macd.fast)
  const slow = intInRange(mac.slow, 3, 400, d.macd.slow)
  return {
    ma: periodList(r.ma, d.ma),
    ema: periodList(r.ema, d.ema),
    boll: { period: intInRange(boll.period, 2, 500, d.boll.period), mult: numInRange(boll.mult, 0.1, 10, d.boll.mult) },
    sar: { step: numInRange(sarP.step, 0.001, 0.5, d.sar.step), max: numInRange(sarP.max, 0.01, 1, d.sar.max) },
    super: { period: intInRange(sup.period, 2, 200, d.super.period), mult: numInRange(sup.mult, 0.1, 20, d.super.mult) },
    macd: fast < slow ? { fast, slow, signal: intInRange(mac.signal, 2, 200, d.macd.signal) } : d.macd,
    vol: { maPeriod: intInRange(vol.maPeriod, 2, 200, d.vol.maPeriod) },
  }
}
