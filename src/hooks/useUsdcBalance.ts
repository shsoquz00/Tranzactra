'use client'

import { erc20Abi, type Address } from 'viem'
import { useAccount, useReadContract } from 'wagmi'

/** ERC-20 USDC balance (6 decimals) on a specific chain, regardless of the wallet's current network. */
export function useUsdcBalance(chainId: number, token: Address) {
  const { address } = useAccount()
  const query = useReadContract({
    address: token,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: chainId,
    query: { enabled: !!address, refetchInterval: 10_000 },
  })
  return { balance: query.data, isLoading: query.isLoading, refetch: query.refetch }
}
