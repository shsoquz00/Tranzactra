import { getChain, buildTxExplorerUrl } from '@/onchain-facts'
import { destOf, tokenOf, type BridgeRecord } from '@/lib/history'
import type { URecord } from '@/lib/universal'

export type ActivityStatus = 'Simulated' | 'Submitted' | 'Confirmed' | 'Failed'

export interface ActivityItem {
  id: string
  kind: 'CCTP bridge' | 'Swap' | 'Bridge'
  /** Milliseconds. */
  at: number
  fromChainId: number
  toChainId: number
  amountRaw: bigint
  token: string
  status: ActivityStatus
  /** Testnet explorer link when a transaction hash is known. */
  href?: string
}

const chainName = (id: number) => getChain(id)?.name ?? `Chain ${id}`
export { chainName as activityChainName }

const safeBig = (v: string): bigint => {
  try {
    return BigInt(v)
  } catch {
    return 0n
  }
}

const link = (chainId: number, hash: string | undefined): string | undefined => {
  if (!hash) return undefined
  try {
    return buildTxExplorerUrl(chainId, hash)
  } catch {
    return undefined
  }
}

/** One newest-first list of the CCTP bridge and the Swap & Bridge actions made from this browser. */
export function buildActivity(bridge: readonly BridgeRecord[], universal: readonly URecord[]): ActivityItem[] {
  const fromBridge = bridge.map<ActivityItem>((r) => ({
    id: `cctp:${r.id}`,
    kind: 'CCTP bridge',
    at: r.createdAt,
    fromChainId: r.srcChainId,
    toChainId: destOf(r),
    amountRaw: safeBig(r.amount),
    token: tokenOf(r),
    status: r.status === 'minted' || r.status === 'vaulted' ? 'Confirmed' : 'Submitted',
    href: link(r.srcChainId, r.burnTx),
  }))
  const fromUniversal = universal.map<ActivityItem>((r) => ({
    id: `uni:${r.id}`,
    kind: r.kind === 'swap' ? 'Swap' : 'Bridge',
    at: r.createdAt,
    fromChainId: r.fromChainId,
    toChainId: r.toChainId,
    amountRaw: safeBig(r.amountIn),
    token: r.tokenIn,
    status: r.status === 'completed' ? 'Confirmed' : r.status === 'failed' ? 'Failed' : 'Submitted',
    href: r.explorerUrl ?? link(r.fromChainId, r.tx),
  }))
  return [...fromBridge, ...fromUniversal].sort((a, b) => b.at - a.at)
}

/** Labelled sample rows shown when there is nothing real to list yet. They have no explorer links. */
export function sampleActivity(nowMs: number): ActivityItem[] {
  const min = 60_000
  return [
    { id: 'sim:1', kind: 'CCTP bridge', at: nowMs - 5 * min, fromChainId: 421614, toChainId: 5042002, amountRaw: 25_000_000n, token: 'USDC', status: 'Simulated' },
    { id: 'sim:2', kind: 'Swap', at: nowMs - 42 * min, fromChainId: 5042002, toChainId: 5042002, amountRaw: 10_000_000n, token: 'USDC', status: 'Simulated' },
    { id: 'sim:3', kind: 'Bridge', at: nowMs - 3 * 60 * min, fromChainId: 5042002, toChainId: 84532, amountRaw: 5_000_000n, token: 'EURC', status: 'Simulated' },
  ]
}
