import type { PredictAsset } from './types'

/** Round lengths in seconds. The order matches the contract: lane = assetIndex * 3 + durationIndex. */
export const LANE_DURATIONS = [300, 600, 900] as const
export const LANE_ASSETS: readonly PredictAsset[] = ['BTC', 'ETH']

export function laneOf(asset: PredictAsset, durationS: number): number {
  const d = LANE_DURATIONS.findIndex((x) => x === durationS)
  const a = LANE_ASSETS.indexOf(asset)
  if (d < 0 || a < 0) throw new Error(`No lane for ${asset} ${durationS}s`)
  return a * 3 + d
}

export function laneInfo(lane: number): { asset: PredictAsset; durationS: number } {
  const asset = LANE_ASSETS[Math.floor(lane / 3)]
  const durationS = LANE_DURATIONS[lane % 3]
  if (!asset || !durationS) throw new Error(`Bad lane ${lane}`)
  return { asset, durationS }
}

/** The epoch a prediction made at `nowSec` belongs to: it opens at idx*D, locks at (idx+1)*D and ends at (idx+2)*D. */
export const epochOf = (nowSec: number, durationS: number): number => Math.floor(nowSec / durationS)

export function roundTimesSec(durationS: number, idx: number) {
  return { opensAt: idx * durationS, locksAt: (idx + 1) * durationS, endsAt: (idx + 2) * durationS }
}
