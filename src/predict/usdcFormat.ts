import { formatUnitsFixed, parseUnitsExact } from '@/onchain-money'
import { predictChain } from './chainEnv'

/** Token amounts are kept as raw base-unit bigints and only turned into text for display. */
export const fromRaw = (raw: bigint | string, digits = 2): string => formatUnitsFixed(BigInt(String(raw).replace(/\..*$/, '')), predictChain.decimals, digits)

/** Exact stake text to base units, or null when it is not a plain amount with at most `decimals` places. */
export function toRaw(text: string): bigint | null {
  try {
    const value = parseUnitsExact(text, predictChain.decimals)
    return value > 0n ? value : null
  } catch {
    return null
  }
}

export const usdcText = (raw: bigint | string | null | undefined, digits = 2): string => (raw === null || raw === undefined ? '--' : `${fromRaw(raw, digits)} USDC`)

/** What a winning stake pays given the pools now: the stake plus its share of the losing pool after the fee. Mirrors the contract. */
export function estimateUsdcPayout(stake: bigint, sidePool: bigint, otherPool: bigint, feeBps: number): bigint {
  const fee = (otherPool * BigInt(feeBps)) / 10_000n
  const payoutPool = otherPool - fee
  const win = sidePool + stake
  return stake + (stake * payoutPool) / win
}

export const REFUND_TEXT: Record<string, string> = {
  no_opposition: 'Refunded — Nobody took the other side',
  tie: 'Refunded — Prices were equal',
  stale: 'Refunded — The round was not settled in time',
}
