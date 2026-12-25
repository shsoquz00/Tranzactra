'use client'

import { useState } from 'react'
import { MarketPanel } from './market/MarketPanel'
import { UsdcRoundPanels } from './UsdcPanels'
import { epochOf, laneOf } from './lanes'
import type { PredictAsset, PredictState, UsdcPrediction } from './types'

interface Props {
  state: PredictState
  nowMs: number
  /** The connected wallet's USDC predictions, used to show "you staked" on the open round. */
  usdcMine: UsdcPrediction[]
  asset: PredictAsset
  /** Show the token info in place of the chart. */
  infoOpen: boolean
}

/** Arc Testnet USDC markets: the live chart and market data on top, and the staking buttons below. */
export function Markets({ state, nowMs, usdcMine, asset, infoOpen }: Props) {
  const [durationS, setDurationS] = useState<number>(300)
  const usdc = state.usdc
  const lane = laneOf(asset, durationS)
  const idx = epochOf(Math.floor(nowMs / 1000), durationS)
  const liveEntry = usdc?.rounds?.find((r) => r.lane === lane && r.idx === idx - 1 && r.status === 'locked')?.entryPrice ?? null

  return (
    <div className="space-y-2.5">
      <div className="glass-inner p-2 sm:p-3">
        <MarketPanel key={asset} asset={asset} entryPrice={liveEntry} infoOpen={infoOpen} />
      </div>

      {!state.feed.healthy && (
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 font-mono text-xs text-red-800">
          Live price feed problem: {state.feed.reason ?? 'unavailable'}. New predictions are paused until prices resume.
        </p>
      )}
      {usdc?.enabled && usdc.paused && (
        <p role="status" className="rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 font-mono text-xs text-orange-800">
          USDC predictions are paused by an admin. Rounds already running still settle, and refunds can always be claimed.
        </p>
      )}

      {usdc?.enabled ? (
        <UsdcRoundPanels usdc={usdc} asset={asset} durationS={durationS} durations={state.rules.durations} onDuration={setDurationS} nowMs={nowMs} feedHealthy={state.feed.healthy} mine={usdcMine} />
      ) : (
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-3 font-mono text-sm text-red-800">
          USDC predictions are not available right now. {(usdc?.problems ?? ['The server did not report its USDC settings.']).join(' ')}
        </p>
      )}
    </div>
  )
}
