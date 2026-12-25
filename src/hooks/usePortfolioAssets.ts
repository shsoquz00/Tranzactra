'use client'

import { useQuery } from '@tanstack/react-query'
import { erc20Abi, type Address } from 'viem'
import { useAccount, useConfig } from 'wagmi'
import { getBalance, readContract } from 'wagmi/actions'
import { requireChain } from '@/onchain-facts'
import { getUChain } from '@/lib/universal'
import { pinKey, type Pin } from '@/lib/pins'
import { withTimeout } from '@/lib/withTimeout'

export type AssetSymbol = 'USDC' | 'EURC' | 'ETH'
/** A default asset keeps its known symbol; a pinned token carries whatever symbol its contract reports. */
export type RowSymbol = AssetSymbol | (string & {})

export interface PortfolioChain {
  chainId: number
  name: string
  short: string
}

/** Every chain the portfolio reads. Optimism Sepolia is read-only here: the app cannot bridge or swap on it. */
export const PORTFOLIO_CHAINS: readonly PortfolioChain[] = [
  { chainId: 5042002, name: 'Arc Testnet', short: 'Arc' },
  { chainId: 11155111, name: 'Ethereum Sepolia', short: 'Ethereum' },
  { chainId: 421614, name: 'Arbitrum Sepolia', short: 'Arbitrum' },
  { chainId: 84532, name: 'Base Sepolia', short: 'Base' },
  { chainId: 11155420, name: 'Optimism Sepolia', short: 'Optimism' },
]

export interface AssetRow {
  id: string
  chainId: number
  chainName: string
  symbol: RowSymbol
  decimals: number
  /** Set for a pinned custom token. */
  pin?: Pin
  /** Undefined when this read failed. */
  balance: bigint | undefined
  failed: boolean
}

const ARC_ID = 5042002
/** Read balances of the native gas token (where it is not USDC), USDC and EURC on every chain, one failure never hides the rest. */
async function loadAssets(config: ReturnType<typeof useConfig>, account: Address, pins: readonly Pin[]): Promise<AssetRow[]> {
  const perChain = await Promise.all(
    PORTFOLIO_CHAINS.map(async (chain) => {
      const facts = requireChain(chain.chainId)
      const usdc = facts.usdc?.address as Address | undefined
      const eurc = getUChain(chain.chainId)?.eurc
      const reads: Array<{ symbol: RowSymbol; decimals: number; pin?: Pin; run: () => Promise<bigint> }> = []
      // On Arc the native gas token is USDC (the same money as the ERC-20), so it is listed once as USDC.
      if (chain.chainId !== ARC_ID) reads.push({ symbol: 'ETH', decimals: 18, run: async () => (await getBalance(config, { address: account, chainId: chain.chainId })).value })
      if (usdc) reads.push({ symbol: 'USDC', decimals: 6, run: () => readContract(config, { address: usdc, abi: erc20Abi, functionName: 'balanceOf', args: [account], chainId: chain.chainId }) })
      if (eurc) reads.push({ symbol: 'EURC', decimals: 6, run: () => readContract(config, { address: eurc, abi: erc20Abi, functionName: 'balanceOf', args: [account], chainId: chain.chainId }) })
      for (const pin of pins.filter((p) => p.chainId === chain.chainId)) {
        reads.push({ symbol: pin.symbol, decimals: pin.decimals, pin, run: () => readContract(config, { address: pin.address, abi: erc20Abi, functionName: 'balanceOf', args: [account], chainId: chain.chainId }) })
      }
      const settled = await Promise.allSettled(reads.map((r) => withTimeout(r.run())))
      return settled.map<AssetRow>((res, i) => ({
        id: reads[i].pin ? `pin:${pinKey(reads[i].pin)}` : `${chain.chainId}:${reads[i].symbol}`,
        pin: reads[i].pin,
        chainId: chain.chainId,
        chainName: chain.name,
        symbol: reads[i].symbol,
        decimals: reads[i].decimals,
        balance: res.status === 'fulfilled' ? res.value : undefined,
        failed: res.status === 'rejected',
      }))
    }),
  )
  return perChain.flat()
}

export function usePortfolioAssets(pins: readonly Pin[] = [], enabled = true) {
  const config = useConfig()
  const { address } = useAccount()
  const query = useQuery({
    queryKey: ['portfolio-assets', address, pins.map(pinKey).sort().join(',')],
    enabled: !!address && enabled,
    refetchInterval: 30_000,
    staleTime: 10_000,
    retry: 0,
    queryFn: () => loadAssets(config, address!, pins),
  })
  return {
    rows: query.data,
    isLoading: query.isLoading,
    isRefreshing: query.isFetching,
    updatedAt: query.dataUpdatedAt || undefined,
    refetch: () => void query.refetch(),
  }
}

export interface ReferencePrices {
  /** USD per 1 EUR, from a public spot quote. */
  eur: number | undefined
  /** USD per 1 ETH, from a public spot quote. */
  eth: number | undefined
}

async function spot(pair: string, signal: AbortSignal): Promise<number | undefined> {
  try {
    const res = await fetch(`https://api.coinbase.com/v2/prices/${pair}/spot`, { signal })
    if (!res.ok) return undefined
    const json = (await res.json()) as { data?: { amount?: string } }
    const n = Number(json.data?.amount)
    return Number.isFinite(n) && n > 0 ? n : undefined
  } catch {
    return undefined
  }
}

/** Public reference quotes used only to put an estimated dollar figure on testnet balances. */
export function useReferencePrices() {
  return useQuery({
    queryKey: ['portfolio-reference-prices'],
    staleTime: 5 * 60_000,
    retry: 0,
    queryFn: async ({ signal }): Promise<ReferencePrices> => {
      const [eur, eth] = await Promise.all([spot('EUR-USD', signal), spot('ETH-USD', signal)])
      return { eur, eth }
    },
  })
}
