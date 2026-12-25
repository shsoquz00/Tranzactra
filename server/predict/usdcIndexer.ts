import { parseEventLogs, type Log } from 'viem'
import { escrowAbi } from '../../src/predict/usdcAbi'
import { laneInfo } from '../../src/predict/lanes'
import { chainConfig, publicClient } from './chain'
import { sql } from './db'
import type { Tx } from './interfaces'

/**
 * Mirrors PredictEscrow events into Postgres so the app can show history and live pools without scanning the chain.
 * The chain is the source of truth. Every write here is idempotent (unique tx hash and log index), so re-reading a
 * block range, or restarting, never double counts.
 */

const CHUNK = 2_000n
const CURSOR = 'escrow'
const REFUND_REASON = ['none', 'no_opposition', 'tie', 'stale']

export const indexerStatus = { running: false, lastBlock: 0, head: 0, lastRunAt: 0, lastError: null as string | null }

type EscrowLog = ReturnType<typeof parseEventLogs<typeof escrowAbi>>[number]

async function ensureRound(tx: Tx, lane: number, idx: bigint) {
  const { asset, durationS } = laneInfo(lane)
  await tx`insert into predict_usdc_rounds (lane, idx, asset, duration_s) values (${lane}, ${idx.toString()}::bigint, ${asset}, ${durationS}) on conflict do nothing`
}

async function apply(tx: Tx, log: EscrowLog, blockTime: Date) {
  const hash = log.transactionHash
  const logIndex = Number(log.logIndex)
  const block = log.blockNumber
  switch (log.eventName) {
    case 'Predicted': {
      const { lane, idx, user, side, amount } = log.args
      await ensureRound(tx, lane, idx)
      const inserted = await tx`
        insert into predict_usdc_predictions (lane, idx, address, side, amount_raw, tx_hash, log_index, block_number, block_time)
        values (${lane}, ${idx.toString()}::bigint, ${user.toLowerCase()}, ${side === 1 ? 'UP' : 'DOWN'}, ${amount.toString()}::numeric, ${hash}, ${logIndex}, ${block.toString()}::bigint, ${blockTime})
        on conflict (tx_hash, log_index) do nothing returning id`
      if (inserted.length > 0) {
        if (side === 1) await tx`update predict_usdc_rounds set pool_up = pool_up + ${amount.toString()}::numeric, updated_at = now() where lane = ${lane} and idx = ${idx.toString()}::bigint`
        else await tx`update predict_usdc_rounds set pool_down = pool_down + ${amount.toString()}::numeric, updated_at = now() where lane = ${lane} and idx = ${idx.toString()}::bigint`
      }
      return
    }
    case 'RoundLocked': {
      const { lane, idx, entryPrice } = log.args
      await ensureRound(tx, lane, idx)
      await tx`update predict_usdc_rounds set status = 'locked', entry_price_e8 = ${entryPrice.toString()}::numeric, lock_tx = ${hash}, last_error = null, attempts = 0, updated_at = now() where lane = ${lane} and idx = ${idx.toString()}::bigint`
      return
    }
    case 'RoundSettled': {
      const { lane, idx, exitPrice, outcome, fee } = log.args
      await ensureRound(tx, lane, idx)
      await tx`
        update predict_usdc_rounds set status = 'settled', outcome = ${outcome === 1 ? 'UP' : 'DOWN'}, exit_price_e8 = ${exitPrice.toString()}::numeric,
          fee_raw = ${fee.toString()}::numeric, settle_tx = ${hash}, last_error = null, attempts = 0,
          payout_pool_raw = (case when ${outcome} = 1 then pool_down else pool_up end) - ${fee.toString()}::numeric, updated_at = now()
        where lane = ${lane} and idx = ${idx.toString()}::bigint`
      return
    }
    case 'RoundRefunded': {
      const { lane, idx, reason } = log.args
      await ensureRound(tx, lane, idx)
      await tx`update predict_usdc_rounds set status = 'refunded', refund_reason = ${REFUND_REASON[reason] ?? 'none'}, settle_tx = ${hash}, last_error = null, updated_at = now() where lane = ${lane} and idx = ${idx.toString()}::bigint`
      return
    }
    case 'Claimed': {
      const { lane, idx, user, amount } = log.args
      await tx`update predict_usdc_predictions set claimed = true, claim_tx = ${hash}, claim_amount_raw = ${amount.toString()}::numeric where lane = ${lane} and idx = ${idx.toString()}::bigint and address = ${user.toLowerCase()}`
      return
    }
    default:
  }
}

let busy = false

export async function indexOnce(): Promise<void> {
  const escrow = chainConfig.escrowAddress
  if (!escrow || busy) return
  busy = true
  try {
    const head = await publicClient.getBlockNumber({ cacheTime: 0 })
    indexerStatus.head = Number(head)
    const rows = await sql`select block::text as block from predict_chain_cursor where name = ${CURSOR}`
    let from = rows[0] ? BigInt(String(rows[0].block)) + 1n : BigInt(chainConfig.escrowDeployBlock)
    while (from <= head) {
      const to = from + CHUNK - 1n > head ? head : from + CHUNK - 1n
      const raw: Log[] = await publicClient.getLogs({ address: escrow, fromBlock: from, toBlock: to })
      const logs = parseEventLogs({ abi: escrowAbi, logs: raw, strict: false }).filter((l) => !l.removed)
      const times = new Map<bigint, Date>()
      for (const log of logs) {
        if (!times.has(log.blockNumber)) times.set(log.blockNumber, new Date(Number((await publicClient.getBlock({ blockNumber: log.blockNumber })).timestamp) * 1000))
      }
      await sql.begin(async (tx: Tx) => {
        for (const log of logs) await apply(tx, log, times.get(log.blockNumber) ?? new Date())
        await tx`insert into predict_chain_cursor (name, block) values (${CURSOR}, ${to.toString()}::bigint) on conflict (name) do update set block = excluded.block, updated_at = now()`
      })
      indexerStatus.lastBlock = Number(to)
      from = to + 1n
    }
    indexerStatus.lastError = null
  } catch (error) {
    indexerStatus.lastError = error instanceof Error ? error.message : String(error)
    console.error('[predict] indexer:', indexerStatus.lastError)
  } finally {
    indexerStatus.lastRunAt = Date.now()
    busy = false
  }
}

export function startIndexer(intervalMs = 2_000): () => void {
  indexerStatus.running = true
  const timer = setInterval(() => void indexOnce(), intervalMs)
  void indexOnce()
  return () => {
    clearInterval(timer)
    indexerStatus.running = false
  }
}
