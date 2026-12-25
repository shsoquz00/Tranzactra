import { CONFIG, type Asset } from './config'
import { sql, toBig, toMs } from './db'
import type { PriceFeed, RoundSettlement, SettleResult, Tx, WalletLedger } from './interfaces'

interface RoundRow {
  id: unknown
  asset: unknown
  status: unknown
  locks_at: unknown
  ends_at: unknown
  entry_price: unknown
  pool_up: unknown
  pool_down: unknown
}

interface PredictionRow {
  id: unknown
  address: unknown
  side: unknown
  stake: unknown
}

/**
 * Locks and settles rounds. Each step runs in one transaction that first takes the round's row lock, so it cannot
 * overlap a bet or another settlement, and re-running it does nothing once the round has moved on.
 */
export class PointsSettlement implements RoundSettlement {
  constructor(
    private readonly feed: PriceFeed,
    private readonly ledger: WalletLedger,
  ) {}

  /** At lock time: capture the entry price, or void the round when it cannot be priced or has no opposing side. */
  async lockRound(roundId: number, nowMs: number): Promise<SettleResult> {
    return sql.begin(async (tx: Tx) => {
      const round = await this.loadForUpdate(tx, roundId)
      if (!round) return { kind: 'noop', reason: 'missing' }
      if (round.status !== 'open') return { kind: 'noop', reason: `already ${String(round.status)}` }
      const locksAt = toMs(round.locks_at) ?? 0
      if (locksAt > nowMs) return { kind: 'noop', reason: 'not due yet' }

      const up = toBig(round.pool_up)
      const down = toBig(round.pool_down)
      if (up === 0n && down === 0n) return this.voidRound(tx, roundId, 'no_bets', nowMs)
      if (up === 0n || down === 0n) return this.voidRound(tx, roundId, 'one_sided', nowMs)

      const entry = await this.feed.priceAt(round.asset as Asset, locksAt, CONFIG.feedMaxAgeMs)
      if (!entry) return this.voidRound(tx, roundId, 'no_entry_price', nowMs)
      await tx`update predict_rounds set status = 'locked', entry_price = ${entry.price}, entry_ts = ${new Date(entry.ts)}, locked_at = ${new Date(nowMs)} where id = ${roundId}`
      return { kind: 'noop', reason: 'locked' }
    })
  }

  /** At the end: compare the exit price with the entry price and pay winners, or refund on a tie or a missing price. */
  async settleRound(roundId: number, nowMs: number): Promise<SettleResult> {
    return sql.begin(async (tx: Tx) => {
      const round = await this.loadForUpdate(tx, roundId)
      if (!round) return { kind: 'noop', reason: 'missing' }
      if (round.status !== 'locked') return { kind: 'noop', reason: `already ${String(round.status)}` }
      const endsAt = toMs(round.ends_at) ?? 0
      if (endsAt > nowMs) return { kind: 'noop', reason: 'not due yet' }

      const exit = await this.feed.priceAt(round.asset as Asset, endsAt, CONFIG.feedMaxAgeMs)
      if (!exit) return this.voidRound(tx, roundId, 'no_exit_price', nowMs)

      const entryPrice = Number(round.entry_price)
      const outcome: 'UP' | 'DOWN' | 'TIE' = exit.price > entryPrice ? 'UP' : exit.price < entryPrice ? 'DOWN' : 'TIE'
      const predictions = (await tx`select id, address, side, stake from predict_predictions where round_id = ${roundId} and status = 'pending' order by id for update`) as PredictionRow[]

      const up = toBig(round.pool_up)
      const down = toBig(round.pool_down)
      let winners = 0
      let losers = 0
      let paid = 0n
      let feeTaken = 0n

      if (outcome === 'TIE') {
        for (const p of predictions) await this.refund(tx, p, nowMs)
        paid = up + down
      } else {
        const winPool = outcome === 'UP' ? up : down
        const losePool = outcome === 'UP' ? down : up
        const distributable = (losePool * (10_000n - CONFIG.feeBps)) / 10_000n
        let distributed = 0n
        for (const p of predictions) {
          const stake = toBig(p.stake)
          if (p.side === outcome) {
            const payout = stake + (stake * distributable) / winPool
            distributed += (stake * distributable) / winPool
            await this.ledger.credit(tx, String(p.address), payout, { reason: 'payout', refType: 'prediction', refId: Number(p.id) })
            await tx`update predict_predictions set status = 'won', payout = ${payout.toString()}::bigint, settled_at = ${new Date(nowMs)} where id = ${Number(p.id)}`
            winners += 1
            paid += payout
          } else {
            await tx`update predict_predictions set status = 'lost', payout = 0, settled_at = ${new Date(nowMs)} where id = ${Number(p.id)}`
            losers += 1
          }
        }
        feeTaken = losePool - distributed
      }

      await tx`
        update predict_rounds set status = 'settled', exit_price = ${exit.price}, exit_ts = ${new Date(exit.ts)}, outcome = ${outcome},
          fee_taken = ${feeTaken.toString()}::bigint, settled_at = ${new Date(nowMs)} where id = ${roundId}
      `
      return { kind: 'settled', outcome, winners, losers, paid }
    })
  }

  private async loadForUpdate(tx: Tx, roundId: number): Promise<RoundRow | undefined> {
    const rows = (await tx`select id, asset, status, locks_at, ends_at, entry_price, pool_up, pool_down from predict_rounds where id = ${roundId} for update`) as RoundRow[]
    return rows[0]
  }

  private async refund(tx: Tx, p: PredictionRow, nowMs: number): Promise<void> {
    const stake = toBig(p.stake)
    await this.ledger.credit(tx, String(p.address), stake, { reason: 'refund', refType: 'prediction', refId: Number(p.id) })
    await tx`update predict_predictions set status = 'refunded', payout = ${stake.toString()}::bigint, settled_at = ${new Date(nowMs)} where id = ${Number(p.id)}`
  }

  private async voidRound(tx: Tx, roundId: number, reason: string, nowMs: number): Promise<SettleResult> {
    const predictions = (await tx`select id, address, side, stake from predict_predictions where round_id = ${roundId} and status = 'pending' order by id for update`) as PredictionRow[]
    for (const p of predictions) await this.refund(tx, p, nowMs)
    await tx`update predict_rounds set status = 'void', void_reason = ${reason}, settled_at = ${new Date(nowMs)} where id = ${roundId}`
    return { kind: 'void', reason, refunded: predictions.length }
  }
}
