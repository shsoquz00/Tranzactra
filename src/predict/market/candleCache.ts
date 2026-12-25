'use client'

import type { Candle } from './types'

const MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_BARS = 900
const key = (asset: string, intervalId: string) => `predict:candles:v1:${asset}:${intervalId}`

function valid(b: unknown): b is Candle {
  const c = b as Candle
  return !!c && [c.time, c.open, c.high, c.low, c.close, c.volume].every((n) => typeof n === 'number' && Number.isFinite(n)) && c.high >= c.low
}

/**
 * Candles this browser already fetched from the exchange. Used only to paint the chart immediately when you come back;
 * fresh exchange data is always requested right after and replaces it. Nothing here is ever invented.
 */
export function loadCandles(asset: string, intervalId: string): { bars: Candle[]; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(key(asset, intervalId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { savedAt?: number; bars?: unknown[] }
    if (typeof parsed.savedAt !== 'number' || Date.now() - parsed.savedAt > MAX_AGE_MS || !Array.isArray(parsed.bars)) return null
    const bars = parsed.bars.filter(valid).sort((a, b) => a.time - b.time)
    return bars.length >= 2 ? { bars, savedAt: parsed.savedAt } : null
  } catch {
    return null
  }
}

export function saveCandles(asset: string, intervalId: string, bars: Candle[]): void {
  if (bars.length < 2) return
  try {
    localStorage.setItem(key(asset, intervalId), JSON.stringify({ savedAt: Date.now(), bars: bars.slice(-MAX_BARS) }))
  } catch {
    // A full or blocked storage only means the chart reloads from the exchange next time.
  }
}

/**
 * Keep every bar already saved and let fresh exchange bars replace the ones with the same time. History therefore
 * accumulates across visits, which matters most for the 1s chart where the exchange only returns the last few minutes.
 */
export function mergeBars(saved: Candle[], fresh: Candle[]): Candle[] {
  if (saved.length === 0) return fresh
  const byTime = new Map<number, Candle>()
  for (const b of saved) byTime.set(b.time, b)
  for (const b of fresh) byTime.set(b.time, b)
  return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-MAX_BARS)
}
