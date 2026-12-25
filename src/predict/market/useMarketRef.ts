'use client'

import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import type { PredictAsset as Asset } from '../types'

export interface MarketInfo {
  asset: Asset
  name: string
  symbol: string
  marketCapUsd: number | null
  circulatingSupply: number | null
  maxSupply: number | null
  issueDate: string | null
  athUsd: number | null
  athDate: string | null
  atlUsd: number | null
  atlDate: string | null
  brief: string
  website: string | null
  source: string
  fetchedAt: number
  stale: boolean
}

export interface NetworkRow {
  id: string
  name: string
  status: string
  minWithdrawal: number | null
  maxWithdrawal: number | null
  confirmations: number | null
  processingSeconds: number | null
  explorer: string | null
}

export interface NetworkInfo {
  asset: Asset
  currencyStatus: string
  statusMessage: string
  defaultNetwork: string | null
  networks: NetworkRow[]
  source: string
  fetchedAt: number
  stale: boolean
}

/** Token metrics and network status come from the Predict.live server, which caches them from public sources. */
export function useMarketInfo(asset: Asset, enabled: boolean) {
  return useQuery({
    queryKey: ['market', 'info', asset],
    queryFn: ({ signal }) => api<MarketInfo>(`/market/info?asset=${asset}`, { signal }),
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}

export function useNetworkInfo(asset: Asset, enabled: boolean) {
  return useQuery({
    queryKey: ['market', 'network', asset],
    queryFn: ({ signal }) => api<NetworkInfo>(`/market/network?asset=${asset}`, { signal }),
    enabled,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  })
}
