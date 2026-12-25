/**
 * Route options for a cross-chain USDC transfer, computed from live Circle fee quotes.
 * ETAs are Circle's documented guidance (not measured). Gas figures are planning estimates.
 */
export type RouteBadge = 'fastest' | 'cheapest' | 'best-net'

export interface RouteOption {
  id: string
  speed: 'fast' | 'standard'
  autoClaim: boolean
  label: string
  /** Circle protocol fee, USDC base units. */
  protocolFee: bigint
  /** Forwarding Service fee, USDC base units (0 for manual claim). */
  forwardFee: bigint
  /** USDC that reaches the recipient, base units. */
  net: bigint
  /** Rough arrival time in seconds, used for ranking. */
  etaSeconds: number
  etaLabel: string
  /** Gas you pay on the source chain, in USD micro-units (6 decimals). undefined = unknown. */
  sourceGasUsd?: bigint
  /** Gas you pay on the destination to claim, USD micro-units; 0 for Auto-claim. */
  destGasUsd?: bigint
  /** Everything it costs you in USD micro-units: fees plus gas, when gas is known. */
  totalCostUsd?: bigint
  badges: RouteBadge[]
}

export interface RouteInputs {
  amount: bigint
  fastBps?: number
  /** Forwarding fees in USDC base units per speed; undefined when forwarding is unavailable on the route. */
  forward?: { fast?: { protocolFee: bigint; forwardFee: bigint }; standard?: { protocolFee: bigint; forwardFee: bigint } }
  sourceGasUsd?: bigint
  destGasUsd?: bigint
  quotedFastFee: (amount: bigint, bps: number) => bigint
}

const FAST_ETA = 45
const STANDARD_ETA = 15 * 60
const AUTO_EXTRA_ETA = 30

export function buildRouteOptions(input: RouteInputs): RouteOption[] {
  const { amount, fastBps, forward, sourceGasUsd, destGasUsd, quotedFastFee } = input
  const options: RouteOption[] = []

  const push = (speed: 'fast' | 'standard', autoClaim: boolean, protocolFee: bigint, forwardFee: bigint) => {
    const fees = protocolFee + forwardFee
    if (amount <= fees) return
    const dest = autoClaim ? 0n : destGasUsd
    const known = sourceGasUsd !== undefined && dest !== undefined
    options.push({
      id: `${speed}-${autoClaim ? 'auto' : 'manual'}`,
      speed,
      autoClaim,
      label: `${speed === 'fast' ? 'Fast' : 'Standard'}${autoClaim ? ' + Auto-claim' : ''}`,
      protocolFee,
      forwardFee,
      net: amount - fees,
      etaSeconds: (speed === 'fast' ? FAST_ETA : STANDARD_ETA) + (autoClaim ? AUTO_EXTRA_ETA : 0),
      etaLabel: autoClaim ? (speed === 'fast' ? 'Under ~2 minutes, no claim step' : '~15 minutes, no claim step') : speed === 'fast' ? 'Under a minute, then claim' : '~15 minutes, then claim',
      sourceGasUsd,
      destGasUsd: dest,
      totalCostUsd: known ? fees + sourceGasUsd + dest : undefined,
      badges: [],
    })
  }

  push('standard', false, 0n, 0n)
  if (fastBps !== undefined) push('fast', false, quotedFastFee(amount, fastBps), 0n)
  if (forward?.standard) push('standard', true, forward.standard.protocolFee, forward.standard.forwardFee)
  if (forward?.fast) push('fast', true, forward.fast.protocolFee, forward.fast.forwardFee)

  if (options.length > 1) {
    const fastest = [...options].sort((a, b) => a.etaSeconds - b.etaSeconds || Number(b.net - a.net))[0]
    const bestNet = [...options].sort((a, b) => (b.net > a.net ? 1 : b.net < a.net ? -1 : a.etaSeconds - b.etaSeconds))[0]
    const priced = options.filter((o) => o.totalCostUsd !== undefined)
    const cheapest = priced.length > 1 ? [...priced].sort((a, b) => (a.totalCostUsd! > b.totalCostUsd! ? 1 : a.totalCostUsd! < b.totalCostUsd! ? -1 : a.etaSeconds - b.etaSeconds))[0] : undefined
    fastest.badges.push('fastest')
    if (cheapest) cheapest.badges.push('cheapest')
    bestNet.badges.push('best-net')
  }
  return options
}
