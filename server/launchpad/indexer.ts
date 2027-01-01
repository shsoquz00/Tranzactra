import { zeroAddress, type Address } from 'viem'
import { CONFIG } from './config'
import { client, launchpadEvents, transferEvent, type CurveParams } from './chain'
import { sql } from './db'

/** Where the scan stands, for the health check. */
export const indexerState = { head: 0n, cursor: 0n, lastError: '' as string, lastOkAt: 0 }

const lower = (a: string): string => a.toLowerCase()
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const CHUNK = 100

/** USDC per whole token scaled by 1e18, from raw reserves (6-decimal USDC over 18-decimal tokens). */
const scaledPrice = (usdcRaw: bigint, tokenRaw: bigint): bigint => (tokenRaw === 0n ? 0n : (usdcRaw * 10n ** 30n) / tokenRaw)

async function readCursor(head: bigint): Promise<bigint> {
  const rows = (await sql`select last_block from lp_cursor where id = 1`) as Array<{ last_block: string }>
  if (rows[0]) return BigInt(rows[0].last_block)
  // Never scan from block 0: start at the launchpad's deploy block, or a short lookback when it is not configured.
  const start = CONFIG.deployBlock > 0n ? CONFIG.deployBlock - 1n : head > 5_000n ? head - 5_000n : 0n
  if (CONFIG.deployBlock === 0n) console.warn(`[launchpad] LAUNCHPAD_DEPLOY_BLOCK is not set, scanning only the last 5000 blocks from ${start}.`)
  await sql`insert into lp_cursor (id, last_block) values (1, ${start.toString()}) on conflict (id) do nothing`
  return start
}

/** Scans one range of blocks. Returns true when there is more to scan right away. */
async function scanOnce(params: CurveParams): Promise<boolean> {
  const address = CONFIG.address as Address
  const head = await client.getBlockNumber()
  indexerState.head = head
  const cursor = await readCursor(head)
  indexerState.cursor = cursor
  const from = cursor + 1n
  if (from > head) {
    indexerState.lastOkAt = Date.now()
    return false
  }
  const to = head < from + CONFIG.blocksPerScan - 1n ? head : from + CONFIG.blocksPerScan - 1n
  const logs = await client.getLogs({ address, events: launchpadEvents, fromBlock: from, toBlock: to })
  logs.sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1))

  // Holder balances come from each token's own Transfer events, including tokens created in this same range.
  const known = ((await sql`select address from lp_tokens`) as Array<{ address: string }>).map((r) => r.address)
  const created = logs.flatMap((l) => (l.eventName === 'TokenCreated' ? [lower(l.args.token)] : []))
  const tokens = [...new Set([...known, ...created])]
  const transfers: Array<{ token: string; from: string; to: string; value: bigint; block: bigint; index: number }> = []
  for (let i = 0; i < tokens.length; i += CHUNK) {
    const chunk = tokens.slice(i, i + CHUNK) as Address[]
    const found = await client.getLogs({ address: chunk, event: transferEvent[0], fromBlock: from, toBlock: to })
    for (const l of found) transfers.push({ token: lower(l.address), from: lower(l.args.from), to: lower(l.args.to), value: l.args.value, block: l.blockNumber, index: l.logIndex })
  }

  await sql.begin(async (tx) => {
    for (const log of logs) {
      const txHash = log.transactionHash
      const block = log.blockNumber.toString()
      if (log.eventName === 'TokenCreated') {
        const a = log.args
        await tx`insert into lp_tokens (address, creator, name, symbol, metadata_uri, metadata_hash, created_at, block, token_reserve, price)
          values (${lower(a.token)}, ${lower(a.creator)}, ${a.name}, ${a.symbol}, ${a.metadataURI}, ${a.metadataHash}, to_timestamp(${Number(a.createdAt)}), ${block}, ${params.curveTokens.toString()},
                  ${scaledPrice(params.virtualUsdc, params.virtualTokens).toString()}::numeric / 1e18)
          on conflict (address) do nothing`
      } else if (log.eventName === 'Trade') {
        const a = log.args
        const x = params.virtualUsdc + a.usdcReserve
        const y = params.virtualTokens - (params.curveTokens - a.tokenReserve)
        const price = scaledPrice(x, y).toString()
        await tx`insert into lp_trades (token, trader, kind, is_buy, usdc, tokens, fee, price, ts, block, log_index, tx)
          values (${lower(a.token)}, ${lower(a.trader)}, 'curve', ${a.isBuy}, ${a.usdcAmount.toString()}, ${a.tokenAmount.toString()}, ${a.fee.toString()}, ${price}::numeric / 1e18, to_timestamp(${Number(a.timestamp)}), ${block}, ${log.logIndex}, ${txHash})
          on conflict (tx, log_index) do nothing`
        await tx`update lp_tokens set usdc_reserve = ${a.usdcReserve.toString()}, token_reserve = ${a.tokenReserve.toString()}, price = ${price}::numeric / 1e18,
          volume_usdc = volume_usdc + ${a.usdcAmount.toString()}, trades = trades + 1, last_trade_at = to_timestamp(${Number(a.timestamp)}) where address = ${lower(a.token)}`
      } else if (log.eventName === 'Graduated') {
        const a = log.args
        const price = scaledPrice(a.poolUsdc, a.poolTokens).toString()
        await tx`update lp_tokens set graduated = true, usdc_reserve = 0, token_reserve = 0, pool_usdc = ${a.poolUsdc.toString()}, pool_tokens = ${a.poolTokens.toString()}, price = ${price}::numeric / 1e18 where address = ${lower(a.token)}`
      } else if (log.eventName === 'PoolSwap') {
        const a = log.args
        const price = scaledPrice(a.poolUsdc, a.poolTokens).toString()
        await tx`insert into lp_trades (token, trader, kind, is_buy, usdc, tokens, fee, price, ts, block, log_index, tx)
          values (${lower(a.token)}, ${lower(a.trader)}, 'pool', ${a.isBuy}, ${a.usdcAmount.toString()}, ${a.tokenAmount.toString()}, 0, ${price}::numeric / 1e18, to_timestamp(${Number(a.timestamp)}), ${block}, ${log.logIndex}, ${txHash})
          on conflict (tx, log_index) do nothing`
        await tx`update lp_tokens set pool_usdc = ${a.poolUsdc.toString()}, pool_tokens = ${a.poolTokens.toString()}, price = ${price}::numeric / 1e18,
          volume_usdc = volume_usdc + ${a.usdcAmount.toString()}, trades = trades + 1, last_trade_at = to_timestamp(${Number(a.timestamp)}) where address = ${lower(a.token)}`
      }
    }

    // Net balance change per holder over this range, applied once.
    const deltas = new Map<string, { token: string; holder: string; delta: bigint }>()
    const add = (token: string, holder: string, delta: bigint) => {
      if (holder === zeroAddress) return
      const key = `${token}:${holder}`
      const row = deltas.get(key) ?? { token, holder, delta: 0n }
      row.delta += delta
      deltas.set(key, row)
    }
    for (const t of transfers) {
      add(t.token, t.from, -t.value)
      add(t.token, t.to, t.value)
    }
    for (const d of deltas.values()) {
      if (d.delta === 0n) continue
      // A row is created empty first, because a negative net change must not be inserted directly.
      await tx`insert into lp_holders (token, holder, balance) values (${d.token}, ${d.holder}, 0) on conflict (token, holder) do nothing`
      await tx`update lp_holders set balance = greatest(balance + ${d.delta.toString()}::numeric, 0) where token = ${d.token} and holder = ${d.holder}`
    }
    await tx`delete from lp_holders where balance = 0`
    await tx`update lp_cursor set last_block = ${to.toString()} where id = 1`
  })

  indexerState.cursor = to
  indexerState.lastOkAt = Date.now()
  indexerState.lastError = ''
  return to < head
}

/** Polls forever. A failed range is retried from the same cursor, so nothing is skipped. */
export async function runIndexer(params: CurveParams): Promise<never> {
  for (;;) {
    let more = false
    try {
      more = await scanOnce(params)
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0] : 'unknown error'
      if (message !== indexerState.lastError) console.error(`[launchpad] scan failed: ${message}`)
      indexerState.lastError = message
      await sleep(CONFIG.pollMs * 3)
      continue
    }
    await sleep(more ? 50 : CONFIG.pollMs)
  }
}
