import { createPublicClient, erc20Abi, http, type Address, type Hex, type PublicClient } from 'viem'
import { getChain, getUsdc } from '../../src/onchain-facts'
import { sql } from './db'
import { Rejected } from './service'

/**
 * Bridge and swap activity. The app tells the server only "this wallet sent this transaction on this chain"; the server
 * reads the transaction itself, so amounts, tokens and times come from the chain and cannot be invented by a browser.
 * Testnet only: the dollar figures are notional because testnet USDC has no market value.
 */

export const ACTIVITY_CHAINS = new Set([5042002, 84532, 421614, 11155111])
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const MAX_ATTEMPTS = 12
const KINDS = new Set(['bridge', 'swap'])

const clients = new Map<number, PublicClient>()
function clientFor(chainId: number): PublicClient {
  let c = clients.get(chainId)
  if (!c) {
    const override = process.env[`ACTIVITY_RPC_${chainId}`]?.trim()
    const url = override || getChain(chainId)?.rpcUrls[0]
    if (!url) throw new Error(`No RPC for chain ${chainId}`)
    c = createPublicClient({ transport: http(url, { timeout: 12_000, retryCount: 0 }) }) as PublicClient
    clients.set(chainId, c)
  }
  return c
}

/** Tokens that are priced. Only the canonical USDC and EURC contracts count, so a look-alike token cannot add volume. */
const EURC: Record<number, string | undefined> = {
  5042002: process.env.NEXT_PUBLIC_EURC_ARC_TESTNET,
  11155111: process.env.NEXT_PUBLIC_EURC_ETHEREUM_SEPOLIA,
  84532: process.env.NEXT_PUBLIC_EURC_BASE_SEPOLIA,
}
type Priced = { symbol: 'USDC' | 'EURC'; decimals: 6 }
function pricedToken(chainId: number, token: string): Priced | null {
  const t = token.toLowerCase()
  if (getUsdc(chainId)?.address.toLowerCase() === t) return { symbol: 'USDC', decimals: 6 }
  if (EURC[chainId]?.toLowerCase() === t) return { symbol: 'EURC', decimals: 6 }
  return null
}

let fx: { rate: number; at: number } | null = null
async function eurUsd(): Promise<number | null> {
  if (fx && Date.now() - fx.at < 600_000) return fx.rate
  try {
    const res = await fetch('https://api.coinbase.com/v2/prices/EUR-USD/spot', { signal: AbortSignal.timeout(6_000) })
    const body = (await res.json()) as { data?: { amount?: string } }
    const rate = Number(body.data?.amount)
    if (Number.isFinite(rate) && rate > 0.5 && rate < 2) {
      fx = { rate, at: Date.now() }
      return rate
    }
  } catch {
    // fall through to the last good rate, if any
  }
  return fx?.rate ?? null
}

const meta = new Map<string, { symbol: string; decimals: number }>()
async function tokenMeta(client: PublicClient, chainId: number, token: Address): Promise<{ symbol: string; decimals: number }> {
  const key = `${chainId}:${token.toLowerCase()}`
  const hit = meta.get(key)
  if (hit) return hit
  const priced = pricedToken(chainId, token)
  if (priced) {
    meta.set(key, priced)
    return priced
  }
  try {
    const [symbol, decimals] = await Promise.all([
      client.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }),
      client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
    ])
    const value = { symbol: String(symbol).slice(0, 16), decimals: Number(decimals) }
    meta.set(key, value)
    return value
  } catch {
    return { symbol: 'TOKEN', decimals: 18 }
  }
}

const addrOf = (topic: string | undefined): string => ('0x' + (topic ?? '').slice(26)).toLowerCase()

/** The client's one job: say which wallet sent which transaction. Idempotent, and it never trusts any amount from the browser. */
export async function reportActivity(body: Record<string, unknown>): Promise<{ status: string }> {
  const kind = String(body.kind ?? '')
  const chainId = Number(body.chainId)
  const tx = String(body.tx ?? '').toLowerCase()
  const address = String(body.address ?? '').toLowerCase()
  if (!KINDS.has(kind)) throw new Rejected(400, 'bad_kind', 'kind must be bridge or swap.')
  if (!ACTIVITY_CHAINS.has(chainId)) throw new Rejected(400, 'bad_chain', 'That chain is not tracked.')
  if (!/^0x[0-9a-f]{64}$/.test(tx)) throw new Rejected(400, 'bad_tx', 'Send a transaction hash.')
  if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Rejected(400, 'bad_address', 'Send a wallet address.')
  await sql`insert into predict_activity (chain_id, tx_hash, address, kind) values (${chainId}, ${tx}, ${address}, ${kind}) on conflict (chain_id, tx_hash, address) do nothing`
  return { status: 'accepted' }
}

interface Row { id: number; chain_id: number; tx_hash: string; address: string; kind: 'bridge' | 'swap'; attempts: number }

async function verify(row: Row): Promise<void> {
  const client = clientFor(row.chain_id)
  const receipt = await client.getTransactionReceipt({ hash: row.tx_hash as Hex })
  if (receipt.status !== 'success') return reject(row, 'The transaction reverted.')
  const out = new Map<string, bigint>()
  const inn = new Map<string, bigint>()
  for (const log of receipt.logs) {
    if (log.topics[0] !== TRANSFER_TOPIC || log.topics.length !== 3 || log.data.length !== 66) continue
    const value = BigInt(log.data)
    const token = log.address.toLowerCase()
    if (addrOf(log.topics[1]) === row.address) out.set(token, (out.get(token) ?? 0n) + value)
    if (addrOf(log.topics[2]) === row.address) inn.set(token, (inn.get(token) ?? 0n) + value)
  }
  if (out.size === 0) return reject(row, 'This wallet did not send any token in that transaction.')

  const rate = await eurUsd()
  const priceMicro = (t: Priced | null): bigint | null => (t === null ? null : t.symbol === 'USDC' ? 1_000_000n : rate === null ? null : BigInt(Math.round(rate * 1e6)))
  const usdOf = (token: string, amount: bigint): bigint | null => {
    const p = pricedToken(row.chain_id, token)
    const micro = priceMicro(p)
    return p === null || micro === null ? null : (amount * micro) / 10n ** BigInt(p.decimals)
  }
  const pick = (m: Map<string, bigint>, skip?: string): [string, bigint] | null => {
    let best: [string, bigint] | null = null
    let bestUsd = -1n
    for (const [token, amount] of m) {
      if (token === skip) continue
      const usd = usdOf(token, amount) ?? -1n
      if (best === null || usd > bestUsd || (usd === bestUsd && amount > best[1])) {
        best = [token, amount]
        bestUsd = usd
      }
    }
    return best
  }
  const tokenIn = pick(out)
  if (!tokenIn) return reject(row, 'No token transfer found.')
  const tokenOut = row.kind === 'swap' ? pick(inn, tokenIn[0]) : null
  const metaIn = await tokenMeta(client, row.chain_id, tokenIn[0] as Address)
  const metaOut = tokenOut ? await tokenMeta(client, row.chain_id, tokenOut[0] as Address) : null
  const usdIn = usdOf(tokenIn[0], tokenIn[1])
  const usdOut = tokenOut ? usdOf(tokenOut[0], tokenOut[1]) : null
  const usd = usdIn ?? usdOut
  const basisToken = usdIn !== null ? metaIn.symbol : metaOut?.symbol
  const basis = usd === null ? null : basisToken === 'EURC' ? `EURC at ${rate?.toFixed(4)} USD` : 'USDC at 1 USD'
  const block = await client.getBlock({ blockNumber: receipt.blockNumber })
  await sql`
    update predict_activity set status = 'verified', verified_at = now(), last_error = null, block_time = to_timestamp(${Number(block.timestamp)}),
      token_in = ${metaIn.symbol}, token_in_address = ${tokenIn[0]}, amount_in = ${tokenIn[1].toString()}, decimals_in = ${metaIn.decimals},
      token_out = ${metaOut?.symbol ?? null}, token_out_address = ${tokenOut?.[0] ?? null}, amount_out = ${tokenOut ? tokenOut[1].toString() : null}, decimals_out = ${metaOut?.decimals ?? null},
      usd_value = ${usd === null ? null : (Number(usd) / 1e6).toFixed(6)}, usd_basis = ${basis}
    where id = ${row.id}`
}

async function reject(row: Row, reason: string): Promise<void> {
  await sql`update predict_activity set status = 'rejected', last_error = ${reason} where id = ${row.id}`
}

let running = false
let lastRunAt = 0
let lastError: string | null = null
export const activityStatus = () => ({ running, lastRunAt, lastError })

async function tick(): Promise<void> {
  const rows = (await sql`select id, chain_id, tx_hash, address, kind, attempts from predict_activity where status = 'pending' and next_try_at <= now() order by id limit 10`) as unknown as Row[]
  for (const row of rows) {
    try {
      await verify(row)
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0]!.slice(0, 200) : 'lookup failed'
      const attempts = row.attempts + 1
      if (attempts >= MAX_ATTEMPTS) await sql`update predict_activity set status = 'rejected', attempts = ${attempts}, last_error = ${`Gave up: ${message}`} where id = ${row.id}`
      else await sql`update predict_activity set attempts = ${attempts}, last_error = ${message}, next_try_at = now() + (${attempts * 30} || ' seconds')::interval where id = ${row.id}`
    }
  }
}

export function startActivityVerifier(): void {
  if (running) return
  running = true
  const loop = async () => {
    try {
      await tick()
      lastError = null
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'failed'
    }
    lastRunAt = Date.now()
    setTimeout(() => void loop(), 5_000)
  }
  void loop()
}

/* ------------------------------ admin list ------------------------------ */

const int = (v: unknown): string => String(v ?? 0).replace(/\..*$/, '')

export async function adminActivity(params: { kind: string | null; address: string | null; limit: string | null; offset: string | null }) {
  const kind = params.kind && KINDS.has(params.kind) ? params.kind : 'all'
  const address = params.address ? params.address.trim().toLowerCase() : null
  if (address !== null && !/^0x[0-9a-f]{40}$/.test(address)) throw new Rejected(400, 'bad_address', 'Enter a full wallet address, or leave it empty.')
  const limit = Math.min(200, Math.max(1, Number(params.limit) || 50))
  const offset = Math.max(0, Number(params.offset) || 0)
  const rows = await sql`
    select * from predict_activity
    where (${kind}::text = 'all' or kind = ${kind}::text) and (${address}::text is null or address = ${address}::text)
    order by coalesce(block_time, created_at) desc, id desc
    limit ${limit} offset ${offset}`
  const [count] = await sql`select count(*)::int as n from predict_activity where (${kind}::text = 'all' or kind = ${kind}::text) and (${address}::text is null or address = ${address}::text)`
  const [sum] = await sql`
    select count(*) filter (where status = 'verified')::int as verified,
           count(*) filter (where status = 'pending')::int as pending,
           count(*) filter (where status = 'rejected')::int as rejected,
           count(distinct address) filter (where status = 'verified')::int as wallets,
           count(*) filter (where status = 'verified' and usd_value is null)::int as unpriced,
           coalesce(sum(usd_value) filter (where status = 'verified'), 0) as usd_total,
           coalesce(sum(usd_value) filter (where status = 'verified' and kind = 'bridge'), 0) as usd_bridge,
           coalesce(sum(usd_value) filter (where status = 'verified' and kind = 'swap'), 0) as usd_swap,
           count(*) filter (where status = 'verified' and kind = 'bridge')::int as n_bridge,
           count(*) filter (where status = 'verified' and kind = 'swap')::int as n_swap
    from predict_activity`
  return {
    kind,
    total: Number(count?.n ?? 0),
    limit,
    offset,
    summary: {
      verified: Number(sum?.verified ?? 0),
      pending: Number(sum?.pending ?? 0),
      rejected: Number(sum?.rejected ?? 0),
      wallets: Number(sum?.wallets ?? 0),
      unpriced: Number(sum?.unpriced ?? 0),
      usdTotal: Number(sum?.usd_total ?? 0),
      usdBridge: Number(sum?.usd_bridge ?? 0),
      usdSwap: Number(sum?.usd_swap ?? 0),
      bridges: Number(sum?.n_bridge ?? 0),
      swaps: Number(sum?.n_swap ?? 0),
    },
    items: rows.map((r: Record<string, unknown>) => ({
      id: Number(r.id),
      kind: r.kind as 'bridge' | 'swap',
      status: r.status as 'pending' | 'verified' | 'rejected',
      chainId: Number(r.chain_id),
      address: String(r.address),
      txHash: String(r.tx_hash),
      tokenIn: (r.token_in as string | null) ?? null,
      amountIn: r.amount_in === null ? null : int(r.amount_in),
      decimalsIn: r.decimals_in === null ? null : Number(r.decimals_in),
      tokenOut: (r.token_out as string | null) ?? null,
      amountOut: r.amount_out === null ? null : int(r.amount_out),
      decimalsOut: r.decimals_out === null ? null : Number(r.decimals_out),
      usdValue: r.usd_value === null ? null : Number(r.usd_value),
      usdBasis: (r.usd_basis as string | null) ?? null,
      at: new Date((r.block_time ?? r.created_at) as string | Date).getTime(),
      error: (r.last_error as string | null) ?? null,
    })),
  }
}
