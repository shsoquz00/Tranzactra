'use client'

import { useQuery } from '@tanstack/react-query'
import { isAddressEqual, keccak256, toHex, type Address, type Hex } from 'viem'
import { useAccount, usePublicClient } from 'wagmi'
import { fetchTokenTransfers } from '@/lib/explorer'
import { ARC, ARC_CHAIN_ID, BATCH_PAYMENT_ADDRESS, tokenAddress } from '@/lib/networks'
import { tokenName } from '@/lib/payoutReport'

const BATCH_SENT_TOPIC = keccak256(toHex('BatchSent(address,address,uint256,uint256,uint256)'))
const MAX_CANDIDATES = 40

/** One payroll payment the connected wallet received through the batch payment contract. */
export interface ReceivedPayment {
  hash: Hex
  employer: Address
  token: Address
  symbol: string
  amount: bigint
  blockNumber: number
  /** Seconds. */
  ts: number
}

interface ReceiptLike {
  logs: ReadonlyArray<{ address: Address; topics: readonly Hex[] }>
}

/**
 * Payroll received by the connected wallet. A transfer counts only if its transaction also emitted the batch
 * payment contract's BatchSent event from the same payer, so ordinary transfers are not shown as payroll.
 */
export function usePaystubs() {
  const { address } = useAccount()
  const client = usePublicClient({ chainId: ARC_CHAIN_ID })
  const query = useQuery({
    queryKey: ['received-payroll', address],
    enabled: !!address && !!client && !!BATCH_PAYMENT_ADDRESS,
    staleTime: 60_000,
    retry: 1,
    queryFn: async (): Promise<ReceivedPayment[]> => {
      const me = address!
      const tokens = [ARC.usdc, tokenAddress(ARC, 'EURC')].filter((t): t is Address => !!t)
      const lists = await Promise.all(tokens.map((t) => fetchTokenTransfers(me, t, 200)))
      const candidates = lists
        .flat()
        .filter((t) => t.to.toLowerCase() === me.toLowerCase() && BigInt(t.value) > 0n)
        .sort((a, b) => Number(b.timeStamp) - Number(a.timeStamp))
        .slice(0, MAX_CANDIDATES)

      const out: ReceivedPayment[] = []
      const queue = [...candidates]
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          for (let t = queue.shift(); t; t = queue.shift()) {
            const receipt = (await client!.getTransactionReceipt({ hash: t.hash })) as ReceiptLike
            const fromBatch = receipt.logs.some(
              (l) => isAddressEqual(l.address, BATCH_PAYMENT_ADDRESS!) && l.topics[0] === BATCH_SENT_TOPIC && l.topics[1]?.toLowerCase().endsWith(t.from.slice(2).toLowerCase()),
            )
            if (!fromBatch) continue
            out.push({ hash: t.hash, employer: t.from, token: t.contractAddress, symbol: tokenName(t.contractAddress), amount: BigInt(t.value), blockNumber: Number(t.blockNumber), ts: Number(t.timeStamp) })
          }
        }),
      )
      return out.sort((a, b) => b.ts - a.ts)
    },
  })
  return { payments: query.data ?? [], isLoading: query.isLoading, error: query.error ? 'Could not read your payroll history from the Arc Testnet explorer. Try again in a moment.' : undefined, refetch: query.refetch }
}
