'use client'

import { useEffect, useRef, useState } from 'react'
import { CandlestickSeries, ColorType, CrosshairMode, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import { useLpCandles } from './api'

const INTERVALS = ['1m', '5m', '15m', '1h', '1d'] as const
const UP = '#16a34a'
const DOWN = '#dc2626'

/** Candles built by the server from every trade. Prices are tiny, so the scale shows ten decimals. */
export function PriceChart({ address }: { address: string }) {
  const [interval, setInterval] = useState<(typeof INTERVALS)[number]>('5m')
  const { data, isLoading, error } = useLpCandles(address, interval)
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null)

  useEffect(() => {
    if (!host.current) return
    const c = createChart(host.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#ffffff' }, textColor: '#475569', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 },
      grid: { vertLines: { color: '#e0f2fe' }, horzLines: { color: '#e0f2fe' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#bae6fd' },
      timeScale: { borderColor: '#bae6fd', timeVisible: true, secondsVisible: false, rightOffset: 3 },
    })
    series.current = c.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false, priceFormat: { type: 'price', precision: 10, minMove: 1e-10 } })
    chart.current = c
    return () => {
      c.remove()
      chart.current = null
      series.current = null
    }
  }, [])

  useEffect(() => {
    if (!series.current || !data) return
    series.current.setData(data.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })))
    chart.current?.timeScale().fitContent()
  }, [data])

  return (
    <section aria-label="Price chart" className="glass-inner space-y-2 p-3">
      <div role="radiogroup" aria-label="Candle size" className="flex gap-1.5">
        {INTERVALS.map((i) => (
          <button key={i} type="button" role="radio" aria-checked={interval === i} onClick={() => setInterval(i)} className={`min-h-8 rounded-md border px-2.5 font-mono text-[11px] font-bold ${interval === i ? 'border-sky-400 bg-sky-50 text-sky-800' : 'border-sky-100 text-slate-500'}`}>
            {i}
          </button>
        ))}
      </div>
      <div className="relative h-64 sm:h-80">
        <div ref={host} className="absolute inset-0" />
        {(isLoading || error || (data && data.length === 0)) && (
          <p className="absolute inset-0 grid place-items-center bg-white/80 px-4 text-center font-mono text-xs text-slate-500">
            {error ? 'The chart could not be loaded.' : isLoading ? 'Loading the chart…' : 'No trades yet. The chart starts with the first trade.'}
          </p>
        )}
      </div>
    </section>
  )
}
