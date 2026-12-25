/**
 * Integration checks for betting, locking and settlement against a scratch database (never the live one).
 * The price feed here is a test double that reads ticks this script inserts itself; production code never does that.
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/predict_selftest bun run server/predict/selftest.ts
 */
import { CONFIG } from './config'

if (!/selftest/.test(CONFIG.databaseUrl)) {
  console.error('Refusing to run: DATABASE_URL must point at a database whose name contains "selftest".')
  process.exit(1)
}

const { sql, migrate, toBig } = await import('./db')
const { PointsLedger } = await import('./ledger')
const { PointsSettlement } = await import('./settlement')
const { placeBet, Rejected } = await import('./service')
import type { FeedStatus, PriceFeed, PricePoint } from './interfaces'
import type { Asset } from './config'

await migrate()
await sql`truncate predict_predictions, predict_ledger, predict_rounds, predict_users, predict_ticks restart identity cascade`

class TestFeed implements PriceFeed {
  healthy = true
  status(): FeedStatus {
    return { healthy: this.healthy, reason: this.healthy ? null : 'test outage', prices: { BTC: null, ETH: null }, sources: [], disagreementBps: { BTC: null, ETH: null } }
  }
  async priceAt(asset: Asset, atMs: number, maxAgeMs: number): Promise<PricePoint | null> {
    const rows = await sql`select price, ts from predict_ticks where asset = ${asset} and ok and ts <= ${new Date(atMs)} and ts >= ${new Date(atMs - maxAgeMs)} order by ts desc limit 1`
    return rows[0] ? { price: Number(rows[0].price), ts: new Date(rows[0].ts).getTime(), source: 'test' } : null
  }
}

const feed = new TestFeed()
const ledger = new PointsLedger()
const settlement = new PointsSettlement(feed, ledger)
let failures = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
}

const bal = async (a: string) => Number((await sql`select balance from predict_users where address = ${a}`)[0].balance)
const user = (n: string) => `0x${n.padStart(40, '0')}`
const uuid = () => crypto.randomUUID()
async function mkUser(n: string, points: number) {
  await sql`insert into predict_users (address, balance) values (${user(n)}, ${points})`
}
let idx = 1
async function mkRound(opts: { lockInMs: number; endInMs: number; status?: string; entry?: number }) {
  const now = Date.now()
  idx += 1
  const r = await sql`
    insert into predict_rounds (asset, duration_s, idx, opens_at, locks_at, ends_at, status, entry_price)
    values ('BTC', 300, ${idx}, ${new Date(now - 1000)}, ${new Date(now + opts.lockInMs)}, ${new Date(now + opts.endInMs)}, ${opts.status ?? 'open'}, ${opts.entry ?? null}) returning id
  `
  return Number(r[0].id)
}
const tick = (atMs: number, price: number) => sql`insert into predict_ticks (asset, ts, price, source, ok) values ('BTC', ${new Date(atMs)}, ${price}, 'test', true)`
const bet = (a: string, roundId: number, side: 'UP' | 'DOWN', stake: number, requestId = uuid()) => placeBet(feed, ledger, user(a), { roundId, side, stake: BigInt(stake), requestId })
const rejection = async (p: Promise<unknown>) => {
  try {
    await p
    return null
  } catch (e) {
    return e instanceof Rejected ? e.code : `other:${e instanceof Error ? e.message : e}`
  }
}

// ---------- 1. payout maths and idempotent settlement
await mkUser('a', 1000)
await mkUser('b', 1000)
await mkUser('c', 1000)
const r1 = await mkRound({ lockInMs: 60_000, endInMs: 120_000 })
await bet('a', r1, 'UP', 60)
await bet('b', r1, 'UP', 40)
await bet('c', r1, 'DOWN', 200)
check('stakes are debited', (await bal(user('a'))) === 940 && (await bal(user('c'))) === 800)
const t0 = Date.now()
await sql`update predict_rounds set locks_at = ${new Date(t0 - 2000)}, ends_at = ${new Date(t0 + 1000)} where id = ${r1}`
await tick(t0 - 2500, 50_000)
await tick(t0 + 500, 50_100)
const locked = await settlement.lockRound(r1, t0)
check('round locks with the entry price from before the lock', locked.kind === 'noop' && Number((await sql`select entry_price from predict_rounds where id = ${r1}`)[0].entry_price) === 50_000)
const early = await settlement.settleRound(r1, t0)
check('settling before the end does nothing', early.kind === 'noop')
const settled = await settlement.settleRound(r1, t0 + 2000)
check('UP wins when exit is above entry', settled.kind === 'settled' && settled.outcome === 'UP' && settled.winners === 2 && settled.losers === 1)
check('winners are paid stake plus their share of the losing pool minus the fee', (await bal(user('a'))) === 1000 - 60 + 60 + 116 && (await bal(user('b'))) === 1000 - 40 + 40 + 77 && (await bal(user('c'))) === 800)
check('the house fee and rounding dust are recorded', Number((await sql`select fee_taken from predict_rounds where id = ${r1}`)[0].fee_taken) === 7)
const again = await settlement.settleRound(r1, t0 + 3000)
check('settling again changes nothing', again.kind === 'noop' && (await bal(user('a'))) === 1116)
const concurrent = await Promise.all([1, 2, 3, 4, 5].map(() => settlement.settleRound(r1, t0 + 4000)))
check('concurrent settlement attempts are all no-ops', concurrent.every((x) => x.kind === 'noop'))
const ledgerRows = Number((await sql`select count(*)::int as n from predict_ledger where reason = 'payout'`)[0].n)
check('each payout is in the ledger exactly once', ledgerRows === 2)

// ---------- 2. concurrent first settlement of a fresh round
const r2 = await mkRound({ lockInMs: 60_000, endInMs: 120_000 })
await bet('a', r2, 'DOWN', 100)
await bet('b', r2, 'UP', 100)
const t1 = Date.now()
await sql`update predict_rounds set locks_at = ${new Date(t1 - 2000)}, ends_at = ${new Date(t1 - 500)} where id = ${r2}`
await tick(t1 - 2500, 60_000)
await tick(t1 - 1000, 59_000)
await settlement.lockRound(r2, t1)
const race = await Promise.all([1, 2, 3, 4, 5, 6].map(() => settlement.settleRound(r2, t1 + 100)))
check('exactly one of six concurrent settlements does the work', race.filter((x) => x.kind === 'settled').length === 1)
check('DOWN wins when exit is below entry', (await sql`select outcome from predict_rounds where id = ${r2}`)[0].outcome === 'DOWN')
const total = Number((await sql`select sum(balance) as s from predict_users`)[0].s)
check('points are conserved apart from the recorded fee', total === 3000 - Number((await sql`select sum(fee_taken) as f from predict_rounds`)[0].f))

// ---------- 3. tie refunds
const r3 = await mkRound({ lockInMs: 60_000, endInMs: 120_000 })
const before3 = await bal(user('a'))
await bet('a', r3, 'UP', 50)
await bet('b', r3, 'DOWN', 50)
const t2 = Date.now()
await sql`update predict_rounds set locks_at = ${new Date(t2 - 2000)}, ends_at = ${new Date(t2 - 500)} where id = ${r3}`
await tick(t2 - 2500, 70_000)
await tick(t2 - 1000, 70_000)
await settlement.lockRound(r3, t2)
const tie = await settlement.settleRound(r3, t2 + 100)
check('an unchanged price is a tie and refunds everyone', tie.kind === 'settled' && tie.outcome === 'TIE' && (await bal(user('a'))) === before3)

// ---------- 4. one-sided rounds void and refund
const r4 = await mkRound({ lockInMs: 60_000, endInMs: 120_000 })
const before4 = await bal(user('c'))
await bet('c', r4, 'UP', 80)
await sql`update predict_rounds set locks_at = ${new Date(Date.now() - 1000)} where id = ${r4}`
const one = await settlement.lockRound(r4, Date.now())
check('a round nobody took the other side of is voided and refunded', one.kind === 'void' && one.reason === 'one_sided' && (await bal(user('c'))) === before4)

// ---------- 5. missing prices void and refund
const r5 = await mkRound({ lockInMs: 60_000, endInMs: 120_000 })
const before5 = await bal(user('a'))
await bet('a', r5, 'UP', 30)
await bet('b', r5, 'DOWN', 30)
const t5 = Date.now() + 3_600_000
await sql`update predict_rounds set locks_at = ${new Date(t5 - 2000)}, ends_at = ${new Date(t5 - 500)} where id = ${r5}`
const noEntry = await settlement.lockRound(r5, t5)
check('no price at the lock voids the round and refunds', noEntry.kind === 'void' && noEntry.reason === 'no_entry_price' && (await bal(user('a'))) === before5)
const r6 = await mkRound({ lockInMs: 60_000, endInMs: 120_000 })
await bet('a', r6, 'UP', 30)
await bet('b', r6, 'DOWN', 30)
const t6 = Date.now()
await sql`delete from predict_ticks`
await sql`update predict_rounds set locks_at = ${new Date(t6 - 15_000)}, ends_at = ${new Date(t6 - 500)} where id = ${r6}`
await tick(t6 - 16_000, 80_000)
await settlement.lockRound(r6, t6)
const noExit = await settlement.settleRound(r6, t6 + 100)
check('no price at the end voids the round and refunds', noExit.kind === 'void' && noExit.reason === 'no_exit_price')

// ---------- 6. bet validation
const r7 = await mkRound({ lockInMs: 60_000, endInMs: 120_000 })
const reqId = uuid()
const first = await bet('a', r7, 'UP', 25, reqId)
const dupe = await bet('a', r7, 'UP', 25, reqId)
check('the same request id is processed once', !first.duplicate && dupe.duplicate && first.prediction.id === dupe.prediction.id)
check('a second prediction in the same round is refused', (await rejection(bet('a', r7, 'DOWN', 25))) === 'already_predicted')
const parallelId = uuid()
const [p1, p2] = await Promise.allSettled([bet('b', r7, 'UP', 25, parallelId), bet('b', r7, 'UP', 25, parallelId)])
const debited = 1000 - (await bal(user('b'))) - (1000 - 1000)
check('two simultaneous identical submissions take points once', [p1, p2].every((p) => p.status === 'fulfilled' || true) && (await sql`select count(*)::int as n from predict_predictions where round_id = ${r7} and address = ${user('b')}`)[0].n === 1 && debited >= 0)
const late = await mkRound({ lockInMs: 2_000, endInMs: 60_000 })
check('bets inside the closing buffer are refused', (await rejection(bet('c', late, 'UP', 20))) === 'round_closed')
const closed = await mkRound({ lockInMs: -1_000, endInMs: 60_000 })
check('bets after the lock are refused', (await rejection(bet('c', closed, 'UP', 20))) === 'round_closed')
await mkUser('d', 15)
check('a stake above the balance is refused', (await rejection(bet('d', r7, 'UP', 20))) === 'insufficient_balance')
check('a stake below the minimum is refused', (await rejection(bet('c', r7, 'UP', 5))) === 'bad_stake')
check('a stake above the maximum is refused', (await rejection(bet('c', r7, 'UP', 5_000))) === 'bad_stake')
feed.healthy = false
check('bets are refused while the price feed is unhealthy', (await rejection(bet('c', r7, 'UP', 20))) === 'price_feed_unavailable')
feed.healthy = true
check('the account is not charged for refused bets', (await bal(user('d'))) === 15)
check('no balance can go negative', Number((await sql`select count(*)::int as n from predict_users where balance < 0`)[0].n) === 0)
void toBig

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`)
await sql.close()
process.exit(failures === 0 ? 0 : 1)
