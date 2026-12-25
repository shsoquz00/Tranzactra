import type { ForwardTier } from './iris'
import { FAST_FINALITY, STANDARD_FINALITY, quotedFee } from './iris'

/**
 * Hook data that asks Circle's Forwarding Service to mint on the destination chain for you:
 * magic bytes "cctp-forward" + version 0 + empty payload (Circle's published static value).
 */
export const FORWARDING_HOOK_DATA = '0x636374702d666f72776172640000000000000000000000000000000000000000' as const

export interface ForwardQuote {
  /** CCTP protocol fee (fast transfers only), USDC base units. */
  protocolFee: bigint
  /** Forwarding Service fee at the medium gas level, USDC base units. */
  forwardFee: bigint
  /** protocolFee + forwardFee: the cap passed as maxFee, and the most that is taken from the amount. */
  maxFee: bigint
  /** What reaches the recipient if the full cap is charged. */
  net: bigint
}

/**
 * Price an Auto-claim transfer. The fee comes out of the burned amount, so the recipient gets `amount - fees`.
 * Returns null when the route has no forwarding quote or the amount does not cover the fees.
 */
export function quoteForward(amount: bigint, tiers: readonly ForwardTier[] | undefined, speed: 'fast' | 'standard'): ForwardQuote | null {
  const tier = tiers?.find((t) => t.finalityThreshold === (speed === 'fast' ? FAST_FINALITY : STANDARD_FINALITY))
  if (!tier) return null
  const protocolFee = speed === 'fast' ? quotedFee(amount, tier.minimumFeeBps) : 0n
  const forwardFee = tier.forwardFee.med
  const maxFee = protocolFee + forwardFee
  if (amount <= maxFee) return null
  return { protocolFee, forwardFee, maxFee, net: amount - maxFee }
}
