import { escrowAbi } from '../../src/predict/usdcAbi'
import { laneInfo, roundTimesSec } from '../../src/predict/lanes'
import { CONFIG } from './config'
import { chainConfig, publicClient, readRules, toE8, walletClient, operator, type EscrowRules } from './chain'
import { sql } from './db'
import type { PriceFeed } from './interfaces'

/**
 * Posts the lock and settle prices to PredictEscrow. It only acts on rounds that have at least one USDC prediction,
 * reads the same stored feed ticks the virtual rounds use, checks the chain before every transaction, and sends one
 * transaction at a time so nonces stay ordered. Any failure is recorded on the round and retried with a growing wait.
 * The operator is trusted to post the real prices. That is an accepted testnet assumption and is shown in the admin view.
 */

export const settlerStatus = {
  running: false,
  operator: operator?.address ?? null,
  lastRunAt: 0,
  lastTx: null as string | null,
  lastError: null as string | null,
  gasLow: false,
  rules: null as EscrowRules | null,
}

const MIN_OPERATOR_BALANCE = 50_000_000_000_000_000n // 0.05 USDC of native gas (18 decimals)
const MAX_ATTEMPTS = 20

function waitMs(attempts: number): number {
  return Math.min(5_000 * 2 ** Math.min(attempts, 6), 300_000)
}

export class UsdcSettler {
  private busy = false
  private rulesAt = 0

  constructor(private feed: PriceFeed) {}

  async tick(): Promise<void> {
    const escrow = chainConfig.escrowAddress
    if (!escrow || !walletClient || !operator || this.busy) return
    this.busy = true
    try {
      if (Date.now() - this.rulesAt > 60_000) {
        settlerStatus.rules = (await readRules()) ?? settlerStatus.rules
        this.rulesAt = Date.now()
      }
      if (settlerStatus.rules && settlerStatus.rules.operator.toLowerCase() !== operator.address.toLowerCase()) {
        settlerStatus.lastError = 'The escrow operator is a different address than this server key. Prices cannot be posted.'
        return
      }
      settlerStatus.gasLow = (await publicClient.getBalance({ address: operator.address })) < MIN_OPERATOR_BALANCE
      const chainNow = Number((await publicClient.getBlock()).timestamp)
      const rows = await sql`
        select lane, idx::text as idx, asset, status, attempts, last_error_at from predict_usdc_rounds
        where status in ('open', 'locked') and (pool_up > 0 or pool_down > 0) order by idx asc limit 40`
      for (const row of rows) {
        const lane = Number(row.lane)
        const idx = BigInt(String(row.idx))
        const { asset, durationS } = laneInfo(lane)
        const t = roundTimesSec(durationS, Number(idx))
        const status = String(row.status)
        const wantLock = status === 'open' && chainNow > t.locksAt
        const wantSettle = status === 'locked' && chainNow > t.endsAt
        if (!wantLock && !wantSettle) continue
        const attempts = Number(row.attempts)
        const lastErrorAt = row.last_error_at ? new Date(row.last_error_at as string | Date).getTime() : 0
        if (attempts >= MAX_ATTEMPTS || Date.now() - lastErrorAt < waitMs(attempts)) continue
        try {
          await this.post(escrow, lane, idx, asset, wantLock ? t.locksAt : t.endsAt, wantLock ? 'lockRound' : 'settleRound')
        } catch (error) {
          const text = error instanceof Error ? (error as { shortMessage?: string }).shortMessage ?? error.message : String(error)
          settlerStatus.lastError = `${wantLock ? 'lock' : 'settle'} lane ${lane} round ${idx}: ${text}`
          await sql`update predict_usdc_rounds set attempts = attempts + 1, last_error = ${text.slice(0, 300)}, last_error_at = now() where lane = ${lane} and idx = ${idx.toString()}::bigint`
          console.error('[predict] settler:', settlerStatus.lastError)
        }
      }
    } catch (error) {
      settlerStatus.lastError = error instanceof Error ? error.message : String(error)
      console.error('[predict] settler:', settlerStatus.lastError)
    } finally {
      settlerStatus.lastRunAt = Date.now()
      this.busy = false
    }
  }

  private async post(escrow: `0x${string}`, lane: number, idx: bigint, asset: 'BTC' | 'ETH', atSec: number, fn: 'lockRound' | 'settleRound') {
    if (!walletClient) return
    const onchain = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'getRound', args: [lane, idx] })
    const expected = fn === 'lockRound' ? 0 : 1
    if (onchain.status !== expected) return // the indexer will catch the database up
    const point = await this.feed.priceAt(asset, atSec * 1000, CONFIG.feedMaxAgeMs)
    if (!point) throw new Error(`no stored ${asset} price within ${CONFIG.feedMaxAgeMs / 1000}s of the round time`)
    const hash = await walletClient.writeContract({ address: escrow, abi: escrowAbi, functionName: fn, args: [lane, idx, toE8(point.price)] })
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new Error(`transaction ${hash} reverted`)
    settlerStatus.lastTx = hash
    settlerStatus.lastError = null
  }
}

export function startSettler(feed: PriceFeed, intervalMs = 2_000): () => void {
  const settler = new UsdcSettler(feed)
  settlerStatus.running = true
  const timer = setInterval(() => void settler.tick(), intervalMs)
  void settler.tick()
  return () => {
    clearInterval(timer)
    settlerStatus.running = false
  }
}

/** Disables new predictions on chain. Only pausing is possible from the operator key; unpausing is the owner's. */
export async function pauseOnChain(): Promise<string | null> {
  const escrow = chainConfig.escrowAddress
  if (!escrow || !walletClient) return null
  const paused = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'paused' })
  if (paused) return null
  const hash = await walletClient.writeContract({ address: escrow, abi: escrowAbi, functionName: 'pause' })
  await publicClient.waitForTransactionReceipt({ hash })
  return hash
}

