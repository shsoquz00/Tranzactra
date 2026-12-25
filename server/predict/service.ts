import { ASSETS, CONFIG, DURATIONS_S, PUBLIC_RULES, isAsset, isDuration } from './config'
import { sql, toBig, toMs, toNum } from './db'
import type { PriceFeed, Tx, WalletLedger } from './interfaces'
import { LedgerError } from './ledger'
import { isPaused } from './scheduler'

export class Rejected extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

type Row = Record<string, unknown>

export const roundJson = (r: Row) => ({
  id: Number(r.id),
  asset: String(r.asset),
  durationS: Number(r.duration_s),
  idx: Number(r.idx),
  status: String(r.status),
  opensAt: toMs(r.opens_at),
  locksAt: toMs(r.locks_at),
  endsAt: toMs(r.ends_at),
  entryPrice: toNum(r.entry_price),
  exitPrice: toNum(r.exit_price),
  outcome: r.outcome === null || r.outcome === undefined ? null : String(r.outcome),
  poolUp: Number(r.pool_up),
  poolDown: Number(r.pool_down),
  betsUp: Number(r.bets_up),
  betsDown: Number(r.bets_down),
  voidReason: r.void_reason === null || r.void_reason === undefined ? null : String(r.void_reason),
  settledAt: toMs(r.settled_at),
})

export const predictionJson = (p: Row) => ({
  id: Number(p.id),
  roundId: Number(p.round_id),
  side: String(p.side),
  stake: Number(p.stake),
  status: String(p.status),
  payout: Number(p.payout),
  createdAt: toMs(p.created_at),
  settledAt: toMs(p.settled_at),
  // Present when joined with the round.
  asset: p.asset === undefined ? undefined : String(p.asset),
  durationS: p.duration_s === undefined ? undefined : Number(p.duration_s),
  roundStatus: p.round_status === undefined ? undefined : String(p.round_status),
  entryPrice: p.entry_price === undefined ? undefined : toNum(p.entry_price),
  exitPrice: p.exit_price === undefined ? undefined : toNum(p.exit_price),
  outcome: p.outcome === undefined || p.outcome === null ? null : String(p.outcome),
  locksAt: p.locks_at === undefined ? undefined : toMs(p.locks_at),
  endsAt: p.ends_at === undefined ? undefined : toMs(p.ends_at),
  voidReason: p.void_reason === undefined || p.void_reason === null ? null : String(p.void_reason),
})

/** Everything the markets screen needs in one read: live prices, feed health and the rounds of every lane. */
export async function publicState(feed: PriceFeed) {
  const now = Date.now()
  const status = feed.status()
  const active = await sql`select * from predict_rounds where status in ('open', 'locked') order by idx desc`
  const recent = await sql`
    select distinct on (asset, duration_s) * from predict_rounds where status in ('settled', 'void') and pool_up + pool_down > 0 order by asset, duration_s, idx desc
  `
  const lanes = ASSETS.flatMap((asset) =>
    DURATIONS_S.map((durationS) => {
      const mine = active.filter((r: Row) => r.asset === asset && Number(r.duration_s) === durationS)
      const open = mine.find((r: Row) => r.status === 'open')
      const live = mine.find((r: Row) => r.status === 'locked')
      const last = recent.find((r: Row) => r.asset === asset && Number(r.duration_s) === durationS)
      return { asset, durationS, open: open ? roundJson(open) : null, live: live ? roundJson(live) : null, last: last ? roundJson(last) : null }
    }),
  )
  return {
    serverNow: now,
    paused: await isPaused(),
    rules: PUBLIC_RULES,
    feed: {
      healthy: status.healthy,
      reason: status.reason,
      prices: status.prices,
    },
    lanes,
  }
}

/** Recent good price ticks for the chart, thinned to at most `maxPoints`. */
export async function ticks(asset: string, seconds: number, maxPoints = 240) {
  if (!isAsset(asset)) throw new Rejected(400, 'bad_asset', 'Unknown asset')
  const window = Math.min(Math.max(Math.floor(seconds), 30), 3_600)
  const rows = await sql`select ts, price from predict_ticks where asset = ${asset} and ok and ts > ${new Date(Date.now() - window * 1000)} order by ts`
  const step = Math.max(1, Math.ceil(rows.length / maxPoints))
  const out: Array<{ t: number; p: number }> = []
  for (let i = 0; i < rows.length; i += step) out.push({ t: toMs(rows[i].ts) ?? 0, p: Number(rows[i].price) })
  const lastRow = rows[rows.length - 1]
  if (lastRow && (out[out.length - 1]?.t ?? 0) !== toMs(lastRow.ts)) out.push({ t: toMs(lastRow.ts) ?? 0, p: Number(lastRow.price) })
  return out
}

export interface BetInput {
  roundId: number
  side: 'UP' | 'DOWN'
  stake: bigint
  requestId: string
}

/**
 * Places one prediction. It runs in a single transaction that locks the account and the round, so it cannot race the
 * lock or settlement of that round, and it is refused after the lock (less a small buffer), on a stale feed, or if the
 * same request was already processed (the earlier result is returned instead).
 */
export async function placeBet(feed: PriceFeed, ledger: WalletLedger, address: string, input: BetInput) {
  if (!feed.status().healthy) throw new Rejected(503, 'price_feed_unavailable', 'Live prices are unavailable, so new predictions are paused.')
  if (input.stake < CONFIG.minStake || input.stake > CONFIG.maxStake) {
    throw new Rejected(400, 'bad_stake', `Stake must be between ${CONFIG.minStake} and ${CONFIG.maxStake} points.`)
  }
  try {
    return await sql.begin(async (tx: Tx) => {
      const prior = await tx`select * from predict_predictions where address = ${address} and request_id = ${input.requestId}::uuid`
      if (prior[0]) return { prediction: predictionJson(prior[0]), balance: await ledger.balance(tx, address), duplicate: true }

      const users = await tx`select balance from predict_users where address = ${address} for update`
      if (!users[0]) throw new Rejected(401, 'no_account', 'Sign in first.')
      const rounds = await tx`select * from predict_rounds where id = ${input.roundId} for update`
      const round = rounds[0]
      if (!round) throw new Rejected(404, 'no_round', 'That round does not exist.')
      const now = Date.now()
      const locksAt = toMs(round.locks_at) ?? 0
      if (round.status !== 'open' || now >= locksAt - CONFIG.lockBufferMs) throw new Rejected(409, 'round_closed', 'Predictions for this round have closed.')

      const created = await tx`
        insert into predict_predictions (round_id, address, side, stake, request_id)
        values (${input.roundId}, ${address}, ${input.side}, ${input.stake.toString()}::bigint, ${input.requestId}::uuid)
        on conflict (round_id, address) do nothing returning *
      `
      if (!created[0]) throw new Rejected(409, 'already_predicted', 'You already predicted this round.')
      const balance = await ledger.debit(tx, address, input.stake, { reason: 'bet', refType: 'prediction', refId: Number(created[0].id) })
      if (input.side === 'UP') {
        await tx`update predict_rounds set pool_up = pool_up + ${input.stake.toString()}::bigint, bets_up = bets_up + 1 where id = ${input.roundId}`
      } else {
        await tx`update predict_rounds set pool_down = pool_down + ${input.stake.toString()}::bigint, bets_down = bets_down + 1 where id = ${input.roundId}`
      }
      return { prediction: predictionJson(created[0]), balance, duplicate: false }
    })
  } catch (e) {
    if (e instanceof LedgerError) throw new Rejected(409, e.code, e.code === 'insufficient_balance' ? 'Not enough points.' : 'Invalid amount.')
    throw e
  }
}

export async function me(ledger: WalletLedger, address: string) {
  const balance = await sql.begin((tx: Tx) => ledger.balance(tx, address))
  const stats = (
    await sql`
      select count(*) filter (where status = 'won') as wins, count(*) filter (where status = 'lost') as losses,
        count(*) filter (where status = 'refunded') as refunds, count(*) filter (where status = 'pending') as pending,
        coalesce(sum(payout - stake) filter (where status in ('won', 'lost')), 0) as net
      from predict_predictions where address = ${address}
    `
  )[0]
  const wins = Number(stats.wins)
  const losses = Number(stats.losses)
  return {
    address,
    balance: Number(balance),
    stats: { wins, losses, refunds: Number(stats.refunds), pending: Number(stats.pending), net: Number(stats.net), winRate: wins + losses > 0 ? wins / (wins + losses) : null },
  }
}

export async function history(address: string, limit: number, offset: number) {
  const rows = await sql`
    select p.*, r.asset, r.duration_s, r.status as round_status, r.entry_price, r.exit_price, r.outcome, r.locks_at, r.ends_at, r.void_reason
    from predict_predictions p join predict_rounds r on r.id = p.round_id
    where p.address = ${address} order by p.created_at desc limit ${limit} offset ${offset}
  `
  return rows.map(predictionJson)
}

/** Lets an account that has run out top itself back up, at most once a day. */
export async function refill(ledger: WalletLedger, address: string) {
  return sql.begin(async (tx: Tx) => {
    const rows = await tx`select balance, last_refill_at from predict_users where address = ${address} for update`
    const row = rows[0]
    if (!row) throw new Rejected(401, 'no_account', 'Sign in first.')
    const balance = toBig(row.balance)
    if (balance >= CONFIG.refillBelow) throw new Rejected(409, 'not_needed', `Refills are available below ${CONFIG.refillBelow} points.`)
    const last = toMs(row.last_refill_at)
    if (last !== null && Date.now() - last < CONFIG.refillCooldownMs) throw new Rejected(429, 'cooldown', 'You can refill once every 24 hours.')
    await tx`update predict_users set last_refill_at = now() where address = ${address}`
    const after = await ledger.credit(tx, address, CONFIG.refillTo - balance, { reason: 'refill', refType: 'user', refId: Math.floor(Date.now() / 86_400_000) + 1 })
    return { balance: Number(after) }
  })
}

export async function adminOverview(feed: PriceFeed, scheduler: { lastRunAt: number; lastError: string | null }) {
  const counts = await sql`select status, count(*)::int as n from predict_rounds group by status`
  const live = await sql`select * from predict_rounds where status in ('open', 'locked') order by ends_at, asset, duration_s`
  const settled = await sql`select * from predict_rounds where status in ('settled', 'void') order by settled_at desc nulls last limit 30`
  const feedRows = await sql`select source, ok, last_ok_at, last_error, last_error_at, updated_at from predict_feed_status order by source`
  const totals = (await sql`select count(*)::int as users, coalesce(sum(balance), 0) as points from predict_users`)[0]
  const open = (await sql`select count(*)::int as n from predict_predictions where status = 'pending'`)[0]
  const status = feed.status()
  return {
    serverNow: Date.now(),
    paused: await isPaused(),
    scheduler: { lastRunAt: scheduler.lastRunAt, lastError: scheduler.lastError },
    feed: { ...status, stored: feedRows.map((r: Row) => ({ source: String(r.source), ok: Boolean(r.ok), lastOkAt: toMs(r.last_ok_at), lastError: r.last_error ? String(r.last_error) : null, lastErrorAt: toMs(r.last_error_at) })) },
    counts: Object.fromEntries(counts.map((c: Row) => [String(c.status), Number(c.n)])),
    live: live.map(roundJson),
    settled: settled.map(roundJson),
    totals: { users: Number(totals.users), points: Number(totals.points), pendingPredictions: Number(open.n) },
  }
}

export const isDurationValue = isDuration
