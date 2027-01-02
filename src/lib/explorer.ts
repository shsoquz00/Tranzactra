import { hexToNumber, type Address, type Hex } from 'viem'
import { ARC_CHAIN_ID } from '@/lib/networks'
import { requireChain } from '@/onchain-facts'

/** Arc Testnet explorer API (Blockscout, Etherscan-compatible). The public RPC only allows small log ranges, so history comes from here. */
const base = () => `${requireChain(ARC_CHAIN_ID).explorerBase}/api`
const PAGE_SIZE = 1000

/**
 * One gate for every explorer call. The public explorer answers 429 when several screens ask at once, so requests are
 * shared (same URL, one call), remembered for a short time, limited to two at a time, and paused together after a 429
 * (its answer carries no CORS headers, so the browser reports it as a failed fetch). If it still fails, the last good answer is used.
 */
const CACHE_MS = 20_000
const MAX_CONCURRENT = 2
const MAX_ATTEMPTS = 4
const cache = new Map<string, { at: number; body: unknown }>()
const inflight = new Map<string, Promise<unknown>>()
const waiting: Array<() => void> = []
let active = 0
let blockedUntil = 0

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function withSlot<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve))
  active += 1
  try {
    return await run()
  } finally {
    active -= 1
    waiting.shift()?.()
  }
}

function pauseAll(retryAfter: string | null, attempt: number) {
  const asked = Number(retryAfter) * 1000
  const backoff = Math.min(1_500 * 2 ** attempt, 12_000) + Math.random() * 400
  blockedUntil = Math.max(blockedUntil, Date.now() + (Number.isFinite(asked) && asked > 0 ? Math.min(asked, 30_000) : backoff))
}

async function explorerGet<T>(params: URLSearchParams): Promise<T> {
  const url = `${base()}?${params}`
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.body as T
  const shared = inflight.get(url)
  if (shared) return shared as Promise<T>
  const job = (async (): Promise<T> => {
    let failure: unknown
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const wait = blockedUntil - Date.now()
      if (wait > 0) await sleep(wait)
      try {
        const res = await withSlot(() => fetch(url))
        if (res.status === 429 || res.status >= 500) {
          failure = new Error(`Explorer returned ${res.status}`)
          pauseAll(res.headers.get('retry-after'), attempt)
          continue
        }
        if (!res.ok) throw new Error(`Explorer returned ${res.status}`)
        const body: unknown = await res.json()
        cache.set(url, { at: Date.now(), body })
        return body as T
      } catch (error) {
        // A rate-limited answer without CORS headers surfaces as a TypeError; anything else is a real error.
        if (!(error instanceof TypeError)) throw error
        failure = error
        pauseAll(null, attempt)
      }
    }
    if (hit) return hit.body as T
    throw failure instanceof Error ? failure : new Error('The explorer is busy. Try again in a moment.')
  })().finally(() => inflight.delete(url))
  inflight.set(url, job)
  return job
}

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
    const body = await explorerGet<LogsResponse>(params)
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
  const body = await explorerGet<TokenTxResponse>(params)
  return Array.isArray(body.result) ? body.result : []
}
