'use client'

import { useQuery } from '@tanstack/react-query'
import { formatUnits } from 'viem'
import { usePublicClient } from 'wagmi'
import { planFees, type FeeClient } from '@/lib/fees'
import { Amount, gasTokenToUsdc } from '@/onchain-money'
import { isArc, type BridgeChain } from '@/lib/networks'

// Typical gas units for an ERC-20 approve and a CCTP depositForBurn. These are planning figures,
// so the UI labels the result as an estimate.
const APPROVE_GAS = 65_000n
const BURN_GAS = 300_000n

/** Used to keep a gas reserve on Arc when the fee quote is unavailable (0.25 USDC). */
const FALLBACK_ARC_RESERVE = 250_000n

export interface GasEstimate {
  isLoading: boolean
  /** Human-readable expected cost at the current base fee plus tip, e.g. "~0.00021 ETH". */
  label: string | undefined
  /**
   * On Arc the gas token is USDC, so Max must leave room for fees. Sized at the fee cap the transaction
   * will actually be sent with, in USDC base units (6 decimals); 0n where gas is a separate token.
   */
  usdcReserve: bigint
}

export function useGasEstimate(chain: BridgeChain, needsApproval: boolean): GasEstimate {
  const client = usePublicClient({ chainId: chain.chainId })
  const query = useQuery({
    queryKey: ['gas-estimate', chain.chainId, needsApproval],
    enabled: !!client,
    refetchInterval: 30_000,
    queryFn: async () => {
      // The same planner that prices the real transactions, so the estimate matches what is sent.
      const plan = await planFees(client as unknown as FeeClient)
      const units = BURN_GAS + (needsApproval ? APPROVE_GAS : 0n)
      return {
        expected: plan.expectedPerGas === undefined ? undefined : plan.expectedPerGas * units,
        cap: plan.capPerGas === undefined ? undefined : plan.capPerGas * units,
      }
    },
  })

  const expectedWei = query.data?.expected
  const capWei = query.data?.cap
  const arc = isArc(chain.chainId)
  let label: string | undefined
  let usdcReserve = 0n
  if (expectedWei !== undefined) {
    const [whole, fraction = ''] = formatUnits(expectedWei, chain.nativeDecimals).split('.')
    label = `~${whole}.${fraction.slice(0, 5).padEnd(5, '0')} ${chain.nativeSymbol}`
  }
  if (arc) {
    usdcReserve =
      capWei !== undefined ? gasTokenToUsdc(chain.chainId, Amount.fromRaw(capWei, chain.nativeDecimals)).raw : FALLBACK_ARC_RESERVE
  }
  return { isLoading: query.isLoading, label, usdcReserve }
}
