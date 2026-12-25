'use client'

import { useQuery } from '@tanstack/react-query'
import { usePublicClient } from 'wagmi'
import { useReferencePrices } from './usePortfolioAssets'
import { planFees, type FeeClient } from '@/lib/fees'
import { isArc, type BridgeChain } from '@/lib/networks'
import { Amount, gasTokenToUsdc } from '@/onchain-money'

/** Planning figures (not measurements) for the transactions a CCTP transfer needs. */
export const BRIDGE_GAS_UNITS = 365_000n // approve + depositForBurn
export const CLAIM_GAS_UNITS = 150_000n // receiveMessage on the destination

export interface GasUsd {
  isLoading: boolean
  /** Estimated cost in USD, 6 decimals. undefined when the fee or the reference price is unavailable. */
  usd: bigint | undefined
  /** Estimated cost in the chain's own gas token, e.g. "~0.00021 ETH". */
  native: string | undefined
}

/** What `units` of gas cost on a chain right now, in its gas token and in dollars. */
export function useGasUsd(chain: BridgeChain, units: bigint): GasUsd {
  const client = usePublicClient({ chainId: chain.chainId })
  const prices = useReferencePrices()
  const fee = useQuery({
    queryKey: ['gas-usd-wei', chain.chainId, units.toString()],
    enabled: !!client,
    refetchInterval: 30_000,
    queryFn: async () => (await planFees(client as unknown as FeeClient)).expectedPerGas,
  })

  const perGas = fee.data
  if (perGas === undefined) return { isLoading: fee.isLoading, usd: undefined, native: undefined }
  const wei = perGas * units
  const whole = Number(wei) / 10 ** chain.nativeDecimals
  const native = `~${whole < 0.00001 ? whole.toExponential(1) : whole.toFixed(5)} ${chain.nativeSymbol}`
  if (isArc(chain.chainId)) {
    // On Arc the gas token is USDC, so the native amount is already dollars.
    return { isLoading: false, usd: gasTokenToUsdc(chain.chainId, Amount.fromRaw(wei, chain.nativeDecimals)).raw, native }
  }
  const eth = prices.data?.eth
  const usd = eth === undefined ? undefined : (wei * BigInt(Math.round(eth * 1_000_000))) / 10n ** BigInt(chain.nativeDecimals)
  return { isLoading: prices.isLoading, usd, native }
}
