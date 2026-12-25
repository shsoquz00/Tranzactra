'use client'

import { useQuery } from '@tanstack/react-query'
import { hexToBigInt, hexToNumber, keccak256, pad, slice, toHex, type Address, type Hex } from 'viem'
import { ARC_CHAIN_ID, BATCH_PAYMENT_ADDRESS } from '@/lib/networks'
import { requireChain } from '@/onchain-facts'

/** One finished batch payment, read from the BatchSent event of the batch payment contract. */
export interface PayoutEvent {
  block: number
  tx: Hex
  payer: Address
  token: Address
  recipientCount: number
  paid: number
  /** Total paid in token base units (decimal string). */
  total: string
  /** Block time in seconds. */
  ts: number
}

const BATCH_SENT_TOPIC = keccak256(toHex('BatchSent(address,address,uint256,uint256,uint256)'))
const PAGE_SIZE = 1000

interface ExplorerLog {
  topics: Hex[]
  data: Hex
  transactionHash: Hex
  blockNumber: Hex
  logIndex: Hex
  timeStamp: Hex
}

interface ExplorerResponse {
  status: string
  message: string
  result: ExplorerLog[] | string
}

/** Every BatchSent event one payer has emitted since the contract was deployed, from the Arc Testnet explorer's log index. */
async function fetchPayer(payer: Address, fromBlock: number): Promise<PayoutEvent[]> {
  const base = `${requireChain(ARC_CHAIN_ID).explorerBase}/api`
  const events = new Map<string, PayoutEvent>()
  let cursor = fromBlock
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams({
      module: 'logs',
      action: 'getLogs',
      address: BATCH_PAYMENT_ADDRESS!,
      fromBlock: String(cursor),
      toBlock: 'latest',
      topic0: BATCH_SENT_TOPIC,
      topic0_1_opr: 'and',
      topic1: pad(payer, { size: 32 }),
    })
    const res = await fetch(`${base}?${params}`)
    if (!res.ok) throw new Error(`Explorer returned ${res.status}`)
    const body = (await res.json()) as ExplorerResponse
    const logs = Array.isArray(body.result) ? body.result : []
    for (const log of logs) {
      const data = log.data
      events.set(`${log.transactionHash}:${log.logIndex}`, {
        block: hexToNumber(log.blockNumber),
        tx: log.transactionHash,
        payer,
        token: slice(log.topics[2], 12),
        recipientCount: Number(hexToBigInt(slice(data, 0, 32))),
        paid: Number(hexToBigInt(slice(data, 32, 64))),
        total: hexToBigInt(slice(data, 64, 96)).toString(),
        ts: hexToNumber(log.timeStamp),
      })
    }
    if (logs.length < PAGE_SIZE) break
    cursor = hexToNumber(logs[logs.length - 1].blockNumber)
  }
  return [...events.values()]
}

/**
 * Every BatchSent event paid by the given wallets (your wallet plus your treasuries), newest first.
 * Read from the chain's own event log, so one-off batches, payroll runs and treasury payments are all included
 * without the app having to record anything.
 */
export function usePayoutHistory(payers: readonly Address[]) {
  const key = [...payers].map((p) => p.toLowerCase()).sort().join(',')
  const query = useQuery({
    queryKey: ['payout-history', key],
    enabled: payers.length > 0 && !!BATCH_PAYMENT_ADDRESS,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
    queryFn: async (): Promise<PayoutEvent[]> => {
      // Start at the block the contract was deployed in rather than genesis.
      const deployBlock = Number(process.env.NEXT_PUBLIC_BATCH_PAYMENT_DEPLOY_BLOCK ?? 0)
      const lists = await Promise.all(payers.map((p) => fetchPayer(p, deployBlock)))
      return lists.flat().sort((a, b) => b.block - a.block)
    },
  })
  return {
    events: query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error ? 'Could not read payment history from the Arc Testnet explorer. Try again in a moment.' : undefined,
    refetch: query.refetch,
  }
}
