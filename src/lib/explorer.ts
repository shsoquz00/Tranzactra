import { hexToNumber, type Address, type Hex } from 'viem'
import { ARC_CHAIN_ID } from '@/lib/networks'
import { requireChain } from '@/onchain-facts'

/** Arc Testnet explorer API (Blockscout, Etherscan-compatible). The public RPC only allows small log ranges, so history comes from here. */
const base = () => `${requireChain(ARC_CHAIN_ID).explorerBase}/api`
const PAGE_SIZE = 1000

export interface ExplorerLog {
  address: Address
  topics: Array<Hex | null>
  data: Hex
  transactionHash: Hex
  blockNumber: Hex
  logIndex: Hex
  timeStamp: Hex
}

interface LogsResponse {
  status: string
  result: ExplorerLog[] | string
}

export interface LogQuery {
  address: Address
  topic0: Hex
  /** Optional filters on indexed topics 1 to 3, as 32-byte hex. */
  topic1?: Hex
  topic2?: Hex
  topic3?: Hex
  fromBlock: number
}

/** All matching logs from `fromBlock` to latest, newest pages handled by moving the cursor. */
export async function fetchLogs(query: LogQuery): Promise<ExplorerLog[]> {
  const out = new Map<string, ExplorerLog>()
  let cursor = query.fromBlock
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams({ module: 'logs', action: 'getLogs', address: query.address, fromBlock: String(cursor), toBlock: 'latest', topic0: query.topic0 })
    const filters: Array<[string, Hex | undefined]> = [
      ['topic1', query.topic1],
      ['topic2', query.topic2],
      ['topic3', query.topic3],
    ]
    let previous = 'topic0'
    for (const [name, value] of filters) {
      if (!value) continue
      params.set(name, value)
      params.set(`${previous}_${name.slice(5)}_opr`, 'and')
      previous = name
    }
    const res = await fetch(`${base()}?${params}`)
    if (!res.ok) throw new Error(`Explorer returned ${res.status}`)
    const body = (await res.json()) as LogsResponse
    const logs = Array.isArray(body.result) ? body.result : []
    for (const log of logs) out.set(`${log.transactionHash}:${log.logIndex}`, log)
    if (logs.length < PAGE_SIZE) break
    cursor = hexToNumber(logs[logs.length - 1].blockNumber)
  }
  return [...out.values()]
}

export interface TokenTransfer {
  hash: Hex
  from: Address
  to: Address
  value: string
  blockNumber: string
  timeStamp: string
  contractAddress: Address
}

interface TokenTxResponse {
  status: string
  result: TokenTransfer[] | string
}

/** The latest ERC-20 transfers touching `wallet` for one token, newest first. */
export async function fetchTokenTransfers(wallet: Address, token: Address, limit = 300): Promise<TokenTransfer[]> {
  const params = new URLSearchParams({ module: 'account', action: 'tokentx', address: wallet, contractaddress: token, sort: 'desc', page: '1', offset: String(limit) })
  const res = await fetch(`${base()}?${params}`)
  if (!res.ok) throw new Error(`Explorer returned ${res.status}`)
  const body = (await res.json()) as TokenTxResponse
  return Array.isArray(body.result) ? body.result : []
}
