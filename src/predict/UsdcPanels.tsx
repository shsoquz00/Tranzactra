'use client'

import { LiveConstellation } from './LiveConstellation'
import { DataTabs } from './market/DataTabs'
import { UsdcBetSheet } from './UsdcBetSheet'
import { minutes } from './format'
import { epochOf, laneOf, roundTimesSec } from './lanes'
import { usdcText } from './usdcFormat'
import type { PredictAsset, UsdcPrediction, UsdcRound, UsdcState } from './types'

function Pools({ round, feeBps }: { round: UsdcRound | undefined; feeBps: number }) {
  const up = BigInt(round?.poolUp ?? '0')
  const down = BigInt(round?.poolDown ?? '0')
  const total = up + down
  const share = total > 0n ? Number((up * 10_000n) / total) / 10_000 : 0.5
  const mult = (side: bigint, other: bigint) => (side > 0n ? (1 + Number((other * BigInt(10_000 - feeBps)) / 10_000n) / Number(side)).toFixed(2) : '–')
  return (
    <div className="space-y-1">
      <div className="flex h-1.5 overflow-hidden rounded-full bg-sky-100" role="img" aria-label={`UP pool ${usdcText(up)}, DOWN pool ${usdcText(down)}`}>
        <div className="bg-green-500 transition-[width] duration-300" style={{ width: `${share * 100}%` }} />
        <div className="flex-1 bg-red-400" />
      </div>
      <div className="flex justify-between font-mono text-[10px] tabular-nums text-slate-600">
        <span className="text-green-700">UP {usdcText(up)} · {mult(up, down)}x</span>
        <span className="text-red-700">{mult(down, up)}x · {usdcText(down)} DOWN</span>
      </div>
    </div>
  )
}

interface Props {
  usdc: UsdcState
  asset: PredictAsset
  durationS: number
  durations: readonly number[]
  onDuration: (durationS: number) => void
  nowMs: number
  feedHealthy: boolean
  mine: UsdcPrediction[]
}

/**
 * Where you stake: the round-length picker, the two pools, and the UP and DOWN buttons, each with the time left to
 * predict in the chosen round. Round times come from the same epoch maths the contract uses.
 */
export function UsdcRoundPanels({ usdc, asset, durationS, durations, onDuration, nowMs, feedHealthy, mine }: Props) {
  const rules = usdc.rules
  const lane = laneOf(asset, durationS)
  const idx = epochOf(Math.floor(nowMs / 1000), durationS)
  const open = (usdc.rounds ?? []).find((r) => r.lane === lane && r.idx === idx)
  const t = roundTimesSec(durationS, idx)
  const mineHere = mine.find((p) => p.lane === lane && p.idx === idx)
  if (!rules) return null

  return (
    <section className="glass-inner relative overflow-hidden p-2.5" aria-label={`Predict ${asset} ${minutes(durationS)}`}>
      <LiveConstellation />
      <div className="relative z-10 space-y-2">
        <div className="glass-inner flex gap-1 p-1" role="tablist" aria-label="Round length">
          {durations.map((d) => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={d === durationS}
              onClick={() => onDuration(d)}
              className={`min-h-8 flex-1 rounded-md font-mono text-xs font-bold transition ${d === durationS ? 'bg-sky-400/10 text-slate-900 shadow-[0_0_14px_rgba(56,189,248,0.25)] ring-1 ring-sky-400/50' : 'text-slate-500 hover:text-slate-800'}`}
            >
              {minutes(d)}
            </button>
          ))}
        </div>
        <Pools round={open} feeBps={rules.feeBps} />
        <UsdcBetSheet usdc={usdc} lane={lane} idx={idx} opensAtMs={t.opensAt * 1000} locksAtMs={t.locksAt * 1000} nowMs={nowMs} feedHealthy={feedHealthy} round={open} mine={mineHere} />
        <DataTabs key={asset} asset={asset} />
      </div>
    </section>
  )
}
