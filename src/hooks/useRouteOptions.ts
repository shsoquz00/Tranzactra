import { BRIDGE_GAS_UNITS, CLAIM_GAS_UNITS, useGasUsd } from './useGasUsd'
import { quoteForward } from '@/lib/forward'
import { quotedFee, type ForwardTier } from '@/lib/iris'
import type { BridgeChain } from '@/lib/networks'
import { buildRouteOptions, type RouteOption } from '@/lib/routes'

/** Compare the ways to move this amount: speed, with or without Auto-claim, with gas on both chains priced in dollars. */
export function useRouteOptions({
  from,
  to,
  amount,
  fastBps,
  forwardTiers,
}: {
  from: BridgeChain
  to: BridgeChain
  amount: bigint | null
  fastBps: number | undefined
  forwardTiers: readonly ForwardTier[] | undefined
}) {
  const sourceGas = useGasUsd(from, BRIDGE_GAS_UNITS)
  const destGas = useGasUsd(to, CLAIM_GAS_UNITS)

  let options: RouteOption[] = []
  if (amount !== null && amount > 0n) {
    const fast = quoteForward(amount, forwardTiers, 'fast')
    const standard = quoteForward(amount, forwardTiers, 'standard')
    options = buildRouteOptions({
      amount,
      fastBps,
      forward: { fast: fast ?? undefined, standard: standard ?? undefined },
      sourceGasUsd: sourceGas.usd,
      destGasUsd: destGas.usd,
      quotedFastFee: quotedFee,
    })
  }
  return { options, sourceGas, destGas }
}
