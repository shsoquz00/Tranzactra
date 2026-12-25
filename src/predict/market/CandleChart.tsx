'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Settings2 } from 'lucide-react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesType,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { PredictAsset as Asset } from '../types'
import { marketData } from './coinbase'
import { loadCandles, mergeBars, saveCandles } from './candleCache'
import { IndicatorSettings } from './IndicatorSettings'
import {
  DEFAULT_PARAMS,
  INDICATOR_IDS,
  avl,
  boll,
  ema,
  macd,
  sanitizeParams,
  sar,
  sma,
  supertrend,
  vwap,
  type IndicatorId,
  type IndicatorParams,
  type Series,
} from './indicators'
import { INTERVALS, applyTrade, intervalById } from './intervals'
import type { Candle, StreamStatus } from './types'

const UP = '#0ecb81'
const DOWN = '#f6465d'
const PALETTE = ['#f59e0b', '#3b82f6', '#a855f7', '#10b981']
const STORAGE_KEY = 'predict:chart:v1'

interface Saved {
  interval: string
  enabled: IndicatorId[]
  params: IndicatorParams
}

function loadSaved(): Saved {
  const fallback: Saved = { interval: '1m', enabled: ['MA', 'VOL'], params: DEFAULT_PARAMS }
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Saved> | null
    if (!raw) return fallback
    return {
      interval: intervalById(String(raw.interval)).id,
      enabled: Array.isArray(raw.enabled) ? raw.enabled.filter((id): id is IndicatorId => INDICATOR_IDS.includes(id)) : fallback.enabled,
      params: sanitizeParams(raw.params),
    }
  } catch {
    return fallback
  }
}

const lineData = (bars: Candle[], series: Series) =>
  bars.flatMap((b, i) => {
    const value = series[i]
    return value === null || value === undefined ? [] : [{ time: b.time as UTCTimestamp, value }]
  })

interface Handle {
  name: string
  color: string
  api: ISeriesApi<SeriesType>
}

const price = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 2 : 4 })
const compact = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })

const STATUS_TEXT: Record<StreamStatus, string> = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', error: 'Offline' }

interface Props {
  asset: Asset
  streamStatus: StreamStatus
  entryPrice: number | null
}

/**
 * Candlestick chart with timeframes and technical indicators. History and live updates are real exchange
 * data. If history cannot load the chart is replaced by an error, and if the live stream drops the chart
 * says it is stale instead of silently freezing.
 */
export function CandleChart({ asset, streamStatus, entryPrice }: Props) {
  const [saved, setSaved] = useState<Saved>(loadSaved)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [live, setLive] = useState<{ key: string; bar: Candle } | null>(null)
  const [legend, setLegend] = useState<{ bar: Candle | null; values: { name: string; color: string; value: number }[] }>({ bar: null, values: [] })
  const hostRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const barsRef = useRef<Candle[]>([])
  const handlesRef = useRef<Handle[]>([])
  const indicatorsRef = useRef<{ api: ISeriesApi<SeriesType>; refresh: (bars: Candle[]) => void }[]>([])
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const priceLineRef = useRef<IPriceLine | null>(null)
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const interval = intervalById(saved.interval)
  const queryClient = useQueryClient()

  const update = (next: Partial<Saved>) =>
    setSaved((prev) => {
      const merged = { ...prev, ...next }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(merged))
      } catch {
        // Settings are a convenience. A full or blocked storage must not break the chart.
      }
      return merged
    })

  // Bars fetched earlier are painted straight away and replaced by fresh exchange data. Leaving and reopening the page
  // keeps the chart instead of starting from scratch.
  const history = useQuery({
    queryKey: ['market', 'candles', asset, interval.id],
    queryFn: async ({ signal }) => mergeBars(loadCandles(asset, interval.id)?.bars ?? [], await marketData.candles(asset, interval, signal)),
    initialData: () => loadCandles(asset, interval.id)?.bars,
    initialDataUpdatedAt: () => loadCandles(asset, interval.id)?.savedAt,
    staleTime: 15_000,
    gcTime: 30 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  })

  // Create the chart once.
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#ffffff' }, textColor: '#475569', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11, panes: { separatorColor: '#bae6fd', separatorHoverColor: '#7dd3fc' } },
      grid: { vertLines: { color: '#e0f2fe' }, horzLines: { color: '#e0f2fe' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#bae6fd' },
      timeScale: { borderColor: '#bae6fd', timeVisible: true, secondsVisible: false, rightOffset: 4 },
    })
    const candles = chart.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false }, 0)
    chartRef.current = chart
    candleRef.current = candles
    chart.subscribeCrosshairMove((param) => {
      const bar = param.seriesData.get(candles)
      if (!bar || !('open' in bar)) {
        setLegend((l) => (l.bar === null && l.values.length === 0 ? l : { bar: null, values: [] }))
        return
      }
      const found = barsRef.current.find((b) => b.time === (param.time as number))
      const values = handlesRef.current.flatMap((h) => {
        const point = param.seriesData.get(h.api)
        return point && 'value' in point && typeof point.value === 'number' ? [{ name: h.name, color: h.color, value: point.value }] : []
      })
      setLegend({ bar: found ?? null, values })
    })
    return () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current)
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      indicatorsRef.current = []
      handlesRef.current = []
      volumeRef.current = null
      priceLineRef.current = null
    }
  }, [])

  const refreshIndicators = useCallback(() => {
    const bars = barsRef.current
    for (const item of indicatorsRef.current) item.refresh(bars)
  }, [])

  // Rebuild the indicator series when the selection or its settings change.
  const buildIndicators = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    for (const item of indicatorsRef.current) chart.removeSeries(item.api)
    indicatorsRef.current = []
    handlesRef.current = []
    volumeRef.current = null
    const { enabled, params } = saved
    const has = (id: IndicatorId) => enabled.includes(id)
    const overlayOpts = { lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, lineWidth: 1 } as const
    const addLine = (name: string, color: string, compute: (bars: Candle[]) => Series, pane = 0, extra: Record<string, unknown> = {}) => {
      const api = chart.addSeries(LineSeries, { ...overlayOpts, color, ...extra }, pane)
      indicatorsRef.current.push({ api, refresh: (bars) => api.setData(lineData(bars, compute(bars))) })
      handlesRef.current.push({ name, color, api })
    }
    const closes = (bars: Candle[]) => bars.map((b) => b.close)

    if (has('MA')) params.ma.forEach((p, i) => addLine(`MA${p}`, PALETTE[i % PALETTE.length], (bars) => sma(closes(bars), p)))
    if (has('EMA')) params.ema.forEach((p, i) => addLine(`EMA${p}`, PALETTE[(i + 1) % PALETTE.length], (bars) => ema(closes(bars), p), 0, { lineStyle: LineStyle.Dotted }))
    if (has('BOLL')) {
      const calc = (bars: Candle[]) => boll(closes(bars), params.boll.period, params.boll.mult)
      addLine('BOLL', '#f59e0b', (bars) => calc(bars).mid)
      addLine('UP', '#8b5cf6', (bars) => calc(bars).upper)
      addLine('LOW', '#8b5cf6', (bars) => calc(bars).lower)
    }
    if (has('SAR')) addLine('SAR', '#0ea5e9', (bars) => sar(bars, params.sar.step, params.sar.max), 0, { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.8 })
    if (has('AVL')) addLine('AVL', '#64748b', (bars) => avl(bars))
    if (has('VWAP')) addLine('VWAP', '#ec4899', (bars) => vwap(bars))
    if (has('SUPER')) {
      const api = chart.addSeries(LineSeries, { ...overlayOpts, lineWidth: 2, color: UP }, 0)
      indicatorsRef.current.push({
        api,
        refresh: (bars) => {
          const st = supertrend(bars, params.super.period, params.super.mult)
          api.setData(
            bars.flatMap((b, i) => {
              const value = st.value[i]
              return value === null ? [] : [{ time: b.time as UTCTimestamp, value, color: st.up[i] ? UP : DOWN }]
            }),
          )
        },
      })
      handlesRef.current.push({ name: 'SUPER', color: UP, api })
    }
    let pane = 1
    if (has('VOL')) {
      const p = pane++
      const hist = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false }, p)
      volumeRef.current = hist
      indicatorsRef.current.push({
        api: hist,
        refresh: (bars) => hist.setData(bars.map((b) => ({ time: b.time as UTCTimestamp, value: b.volume, color: b.close >= b.open ? 'rgba(14,203,129,0.55)' : 'rgba(246,70,93,0.55)' }))),
      })
      addLine(`VOL MA${params.vol.maPeriod}`, '#f59e0b', (bars) => sma(bars.map((b) => b.volume), params.vol.maPeriod), p)
    }
    if (has('MACD')) {
      const p = pane++
      const calc = (bars: Candle[]) => macd(closes(bars), params.macd.fast, params.macd.slow, params.macd.signal)
      const hist = chart.addSeries(HistogramSeries, { lastValueVisible: false, priceLineVisible: false }, p)
      indicatorsRef.current.push({
        api: hist,
        refresh: (bars) => {
          const m = calc(bars)
          hist.setData(
            bars.flatMap((b, i) => {
              const value = m.hist[i]
              return value === null ? [] : [{ time: b.time as UTCTimestamp, value, color: value >= 0 ? 'rgba(14,203,129,0.6)' : 'rgba(246,70,93,0.6)' }]
            }),
          )
        },
      })
      addLine('DIF', '#3b82f6', (bars) => calc(bars).macd, p)
      addLine('DEA', '#f59e0b', (bars) => calc(bars).signal, p)
    }
    const panes = chart.panes()
    panes[0]?.setStretchFactor(3)
    for (let i = 1; i < panes.length; i++) panes[i].setStretchFactor(1)
    refreshIndicators()
  }, [saved, refreshIndicators])

  // Load history into the chart whenever it arrives.
  useEffect(() => {
    const chart = chartRef.current
    const candles = candleRef.current
    if (!chart || !candles || !history.data) return
    barsRef.current = history.data.map((b) => ({ ...b }))
    chart.applyOptions({ timeScale: { secondsVisible: interval.seconds < 60 } })
    candles.setData(barsRef.current.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })))
    buildIndicators()
    chart.timeScale().fitContent()
  }, [history.data, buildIndicators, interval.seconds])

  // Live trades extend the newest bar and open new ones.
  useEffect(() => {
    if (!history.data) return
    const seconds = interval.seconds
    const schedule = () => {
      if (refreshTimer.current) return
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null
        refreshIndicators()
        const newest = barsRef.current[barsRef.current.length - 1]
        if (newest) setLive({ key: `${asset}:${seconds}`, bar: { ...newest } })
      }, 500)
    }
    return marketData.subscribe(asset, {
      onTrade: (trade) => {
        const candles = candleRef.current
        if (!candles) return
        const bar = applyTrade(barsRef.current, trade.price, trade.size, trade.time, seconds)
        candles.update({ time: bar.time as UTCTimestamp, open: bar.open, high: bar.high, low: bar.low, close: bar.close })
        schedule()
      },
    })
  }, [asset, interval.seconds, history.data, refreshIndicators])

  // Keep the latest bars (including live updates) so the next visit starts from them.
  useEffect(() => {
    const id = interval.id
    const save = () => {
      saveCandles(asset, id, barsRef.current)
      if (barsRef.current.length >= 2) queryClient.setQueryData(['market', 'candles', asset, id], barsRef.current.map((b) => ({ ...b })))
    }
    const timer = setInterval(save, 30_000)
    // A reload or tab close does not run React cleanup, so save when the page is hidden or unloading.
    const onHide = () => document.visibilityState === 'hidden' && save()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', save)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [asset, interval.id, queryClient])

  // Entry price of the live round.
  useEffect(() => {
    const candles = candleRef.current
    if (!candles) return
    if (priceLineRef.current) candles.removePriceLine(priceLineRef.current)
    priceLineRef.current = entryPrice === null ? null : candles.createPriceLine({ price: entryPrice, color: '#f97316', lineWidth: 2, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'Entry' })
  }, [entryPrice])

  const extraPanes = (saved.enabled.includes('VOL') ? 1 : 0) + (saved.enabled.includes('MACD') ? 1 : 0)
  const liveBar = live && live.key === `${asset}:${interval.seconds}` ? live.bar : null
  const last = legend.bar ?? liveBar ?? history.data?.[history.data.length - 1] ?? null
  const change = last && last.open ? ((last.close - last.open) / last.open) * 100 : null
  const toggle = (id: IndicatorId) => update({ enabled: saved.enabled.includes(id) ? saved.enabled.filter((x) => x !== id) : [...saved.enabled, id] })

  return (
    <div className="space-y-2 font-mono">
      {history.isError && history.data && (
        <p role="status" className="rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-1.5 text-[11px] text-orange-800">
          Fresh prices could not be loaded, so this chart shows data saved earlier. Live updates continue when the stream is up.
        </p>
      )}
      {history.isError && !history.data ? (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">
          <p className="font-bold">The price chart could not load.</p>
          <p className="mt-1 text-xs">{history.error instanceof Error ? history.error.message : 'Market data is unavailable.'} No prices are shown while this is down.</p>
          <button type="button" onClick={() => void history.refetch()} className="mt-2 inline-flex min-h-9 items-center rounded-lg border border-red-400 bg-white px-3 text-xs font-bold text-red-800">
            Try again
          </button>
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-xl border border-sky-200 bg-white">
          <div className="pointer-events-none absolute left-2 top-1.5 z-10 max-w-[calc(100%-1rem)] space-y-0.5 text-[10px] leading-tight text-slate-600 sm:text-[11px]">
            {last && (
              <p className="tabular-nums">
                <span className="font-bold text-slate-900">{asset}/USD</span> O <b>{price(last.open)}</b> H <b>{price(last.high)}</b> L <b>{price(last.low)}</b> C <b>{price(last.close)}</b>{' '}
                {change !== null && <b className={change >= 0 ? 'text-green-600' : 'text-red-600'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</b>} Vol <b>{compact(last.volume)}</b>
              </p>
            )}
            {legend.values.length > 0 && (
              <p className="flex flex-wrap gap-x-2 tabular-nums">
                {legend.values.map((v) => (
                  <span key={v.name} style={{ color: v.color }}>
                    {v.name} {price(v.value)}
                  </span>
                ))}
              </p>
            )}
          </div>
          <div ref={hostRef} className="w-full [--chart-base:242px] sm:[--chart-base:310px]" style={{ height: `calc(var(--chart-base) + ${extraPanes * 90}px)` }} aria-label={`${asset}/USD candlestick chart, ${interval.label} candles`} role="img" />
          <div className="pointer-events-none absolute inset-0 z-[5] grid select-none place-items-center text-center" aria-hidden>
            <div className="opacity-[0.16]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-600 sm:text-xs">Powered by Coinbase</p>
              <p className="text-2xl font-bold tracking-tight text-sky-700 sm:text-4xl">Tranzactra</p>
            </div>
          </div>
          {history.isLoading && <div className="absolute inset-0 z-20 grid place-items-center bg-white/80 text-xs font-bold text-slate-500">Loading real market data...</div>}
        </div>
      )}
      <div className="space-y-1">
      <div className="flex items-center gap-1">
        <div role="tablist" aria-label="Timeframe" className="no-scrollbar flex min-w-0 flex-1 gap-0.5 overflow-x-auto whitespace-nowrap">
          {INTERVALS.map((i) => (
            <button
              key={i.id}
              type="button"
              role="tab"
              aria-selected={i.id === interval.id}
              onClick={() => update({ interval: i.id })}
              className={`min-h-[22px] shrink-0 rounded-md border px-1.5 text-[9px] font-bold ${i.id === interval.id ? 'border-sky-500 bg-sky-100 text-sky-800' : 'border-sky-200 bg-white text-slate-600 hover:border-sky-400'}`}
            >
              {i.label}
            </button>
          ))}
        </div>
        <span
          className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-bold ${streamStatus === 'live' ? 'border-green-300 bg-green-50 text-green-700' : 'border-orange-300 bg-orange-50 text-orange-700'}`}
          role="status"
        >
          {STATUS_TEXT[streamStatus]}
        </span>
      </div>

      <div className="flex items-center gap-1">
        <div className="no-scrollbar flex min-w-0 flex-1 gap-0.5 overflow-x-auto whitespace-nowrap" role="group" aria-label="Indicators">
          {INDICATOR_IDS.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={saved.enabled.includes(id)}
              onClick={() => toggle(id)}
              className={`min-h-[20px] shrink-0 rounded-md border px-1.5 text-[9px] font-bold ${saved.enabled.includes(id) ? 'border-sky-500 bg-sky-100 text-sky-800' : 'border-sky-200 bg-white text-slate-500 hover:border-sky-400'}`}
            >
              {id}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setSettingsOpen((v) => !v)}
          aria-expanded={settingsOpen}
          aria-label="Indicator settings"
          className={`inline-flex size-5 shrink-0 items-center justify-center rounded-md border ${settingsOpen ? 'border-sky-500 bg-sky-100 text-sky-800' : 'border-sky-200 bg-white text-slate-600'}`}
        >
          <Settings2 className="size-3" aria-hidden />
        </button>
      </div>

      {settingsOpen && <IndicatorSettings key={JSON.stringify(saved.params)} params={saved.params} enabled={saved.enabled} onApply={(params) => update({ params })} />}
      </div>
    </div>
  )
}
