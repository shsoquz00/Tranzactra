'use client'

import { useQuery } from '@tanstack/react-query'
import { usePublicClient } from 'wagmi'
import { ARC_CHAIN_ID } from '@/lib/networks'
import { scanPayments, useWatchlist, type ScanInput, type ScanResult } from '@/lib/risk'

/** Runs the payment risk scan whenever the recipient list, amounts, token or payer change. */
export function useRiskScan(input: ScanInput | undefined, chainId: number = ARC_CHAIN_ID) {
  const client = usePublicClient({ chainId })
  const watchlist = useWatchlist()
  const rows = input?.rows ?? []
  const signature = input ? [String(chainId), input.payer ?? '', input.token, ...rows.map((r) => `${r.address.toLowerCase()}:${r.amount}`), ...watchlist].join('|') : ''

  const query = useQuery({
    queryKey: ['risk-scan', signature],
    enabled: !!client && !!input && rows.length > 0,
    staleTime: 60_000,
    retry: 0,
    queryFn: (): Promise<ScanResult> => scanPayments(client as unknown as Parameters<typeof scanPayments>[0], input!),
  })
  return { scan: rows.length > 0 ? query.data : undefined, isLoading: rows.length > 0 && query.isLoading, signature }
}
