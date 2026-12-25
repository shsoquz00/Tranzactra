/** Slippage presets in basis points; "auto" picks a sensible value for the pair. */
export const SLIPPAGE_PRESETS = [10, 50, 100] as const
export type SlippageChoice = (typeof SLIPPAGE_PRESETS)[number] | 'auto'

/** Auto: tight (0.5%) between the two stablecoins, wider (1%) when a volatile token is involved. */
export const autoSlippageBps = (stablePair: boolean): number => (stablePair ? 50 : 100)

export const resolveSlippage = (choice: SlippageChoice, stablePair: boolean): number => (choice === 'auto' ? autoSlippageBps(stablePair) : choice)

export const formatBps = (bps: number): string => `${bps / 100}%`
