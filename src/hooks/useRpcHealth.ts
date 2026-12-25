'use client'

import { useQuery } from '@tanstack/react-query'
import { useConfig } from 'wagmi'
import { getBlockNumber } from 'wagmi/actions'
import { PORTFOLIO_CHAINS } from '@/hooks/usePortfolioAssets'
import { withTimeout } from '@/lib/withTimeout'

export type RpcStatus = 'ok' | 'slow' | 'down'
export interface RpcHealth {
  status: RpcStatus
  /** Round-trip time of one block-number read, when it answered. */
  ms?: number
}

const SLOW_MS = 1500
const TIMEOUT_MS = 6000

/** How each test network's public node is answering right now: one cheap read per chain, every 30 seconds while the tab is open. */
export function useRpcHealth() {
  const config = useConfig()
  const query = useQuery({
    queryKey: ['rpc-health'],
    refetchInterval: 30_000,
    staleTime: 15_000,
    retry: 0,
    queryFn: async (): Promise<Record<number, RpcHealth>> => {
      const entries = await Promise.all(
        PORTFOLIO_CHAINS.map(async (chain): Promise<[number, RpcHealth]> => {
          const started = performance.now()
          try {
            await withTimeout(getBlockNumber(config, { chainId: chain.chainId }), TIMEOUT_MS)
            const ms = Math.round(performance.now() - started)
            return [chain.chainId, { status: ms >= SLOW_MS ? 'slow' : 'ok', ms }]
          } catch {
            return [chain.chainId, { status: 'down' }]
          }
        }),
      )
      return Object.fromEntries(entries)
    },
  })
  return { health: query.data, isChecking: query.isFetching, recheck: () => void query.refetch() }
}

export const RPC_DOT: Record<RpcStatus | 'unknown', string> = {
  ok: 'bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.8)]',
  slow: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]',
  down: 'bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.7)]',
  unknown: 'bg-slate-500',
}
export const RPC_LABEL: Record<RpcStatus, string> = { ok: 'RPC ok', slow: 'RPC slow', down: 'RPC down' }
