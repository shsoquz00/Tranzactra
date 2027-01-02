'use client'

import { useState } from 'react'
import { DEFAULT_PARAMS, sanitizeParams, type IndicatorId, type IndicatorParams } from './indicators'

const field = 'min-h-9 w-full rounded-lg border border-sky-300 bg-white px-2 font-mono text-xs font-semibold tabular-nums text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-200'

function Num({ label, value, onChange, step = 1 }: { label: string; value: string; onChange: (v: string) => void; step?: number }) {
  return (
    <label className="min-w-0 space-y-1">
      <span className="block truncate font-mono text-[11px] uppercase tracking-wide text-slate-500">{label}</span>
      <input name="indicatorsettings-input-1" autoComplete="off" inputMode="decimal" step={step} value={value} onChange={(e) => onChange(e.target.value)} className={field} />
    </label>
  )
}

const toList = (text: string) =>
  text
    .split(/[ ,]+/)
    .filter(Boolean)
    .map(Number)

/**
 * Interval settings for the indicators that are switched on. Every value is range-checked before it reaches
 * the chart. A field that is out of range falls back to its default instead of breaking the chart.
 */
export function IndicatorSettings({ params, enabled, onApply }: { params: IndicatorParams; enabled: IndicatorId[]; onApply: (next: IndicatorParams) => void }) {
  const [draft, setDraft] = useState(() => ({
    ma: params.ma.join(', '),
    ema: params.ema.join(', '),
    bollPeriod: String(params.boll.period),
    bollMult: String(params.boll.mult),
    sarStep: String(params.sar.step),
    sarMax: String(params.sar.max),
    superPeriod: String(params.super.period),
    superMult: String(params.super.mult),
    macdFast: String(params.macd.fast),
    macdSlow: String(params.macd.slow),
    macdSignal: String(params.macd.signal),
    volMa: String(params.vol.maPeriod),
  }))
  const set = (key: keyof typeof draft) => (v: string) => setDraft((d) => ({ ...d, [key]: v }))
  const on = (id: IndicatorId) => enabled.includes(id)

  const apply = () =>
    onApply(
      sanitizeParams({
        ma: toList(draft.ma),
        ema: toList(draft.ema),
        boll: { period: Number(draft.bollPeriod), mult: Number(draft.bollMult) },
        sar: { step: Number(draft.sarStep), max: Number(draft.sarMax) },
        super: { period: Number(draft.superPeriod), mult: Number(draft.superMult) },
        macd: { fast: Number(draft.macdFast), slow: Number(draft.macdSlow), signal: Number(draft.macdSignal) },
        vol: { maPeriod: Number(draft.volMa) },
      }),
    )

  const none = !enabled.some((id) => ['MA', 'EMA', 'BOLL', 'SAR', 'SUPER', 'MACD', 'VOL'].includes(id))

  return (
    <div className="space-y-3 rounded-xl border border-sky-200 bg-white/90 p-3 font-mono">
      <p className="text-[11px] text-slate-500">Edit the intervals of the indicators that are on. VWAP and AVL have no settings.</p>
      {none && <p className="text-xs text-slate-600">Turn on an indicator above to edit it.</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {on('MA') && <Num label="MA periods" value={draft.ma} onChange={set('ma')} />}
        {on('EMA') && <Num label="EMA periods" value={draft.ema} onChange={set('ema')} />}
        {on('BOLL') && (
          <>
            <Num label="BOLL period" value={draft.bollPeriod} onChange={set('bollPeriod')} />
            <Num label="BOLL width" value={draft.bollMult} onChange={set('bollMult')} step={0.1} />
          </>
        )}
        {on('SAR') && (
          <>
            <Num label="SAR step" value={draft.sarStep} onChange={set('sarStep')} step={0.001} />
            <Num label="SAR max" value={draft.sarMax} onChange={set('sarMax')} step={0.01} />
          </>
        )}
        {on('SUPER') && (
          <>
            <Num label="SUPER period" value={draft.superPeriod} onChange={set('superPeriod')} />
            <Num label="SUPER factor" value={draft.superMult} onChange={set('superMult')} step={0.1} />
          </>
        )}
        {on('MACD') && (
          <>
            <Num label="MACD fast" value={draft.macdFast} onChange={set('macdFast')} />
            <Num label="MACD slow" value={draft.macdSlow} onChange={set('macdSlow')} />
            <Num label="MACD signal" value={draft.macdSignal} onChange={set('macdSignal')} />
          </>
        )}
        {on('VOL') && <Num label="VOL average" value={draft.volMa} onChange={set('volMa')} />}
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={apply} className="inline-flex min-h-9 items-center rounded-lg border border-sky-500 bg-sky-50 px-3 text-xs font-bold text-sky-800">
          Apply
        </button>
        <button type="button" onClick={() => onApply(DEFAULT_PARAMS)} className="inline-flex min-h-9 items-center rounded-lg border border-sky-200 bg-white px-3 text-xs font-semibold text-slate-600">
          Defaults
        </button>
      </div>
    </div>
  )
}
