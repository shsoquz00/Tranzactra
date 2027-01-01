import { Rejected } from './service'
import { sql } from './db'

/** Admin view of every USDC prediction (wallet, side, stake) joined with its round, filtered by state. Amounts are raw base-unit strings. */

export type PredictionFilter = 'all' | 'active' | 'settled' | 'refunded'
export type PredictionState = 'open' | 'live' | 'won' | 'lost' | 'refunded'

export interface AdminPredictionJson {
  id: number
  lane: number
  idx: number
  asset: string | null
  durationS: number | null
  address: string
  side: 'UP' | 'DOWN'
  amount: string
  state: PredictionState
  roundStatus: string
  outcome: string | null
  refundReason: string | null
  entryPrice: number | null
  exitPrice: number | null
  /** What the wallet is owed or was paid if it won or was refunded; "0" for a loss or an unresolved round. */
  payout: string
  claimed: boolean
  claimAmount: string | null
  txHash: string
  claimTx: string | null
  placedAt: number
}

const int = (v: unknown): string => String(v ?? 0).replace(/\..*$/, '')
const big = (v: unknown): bigint => BigInt(int(v))
const e8 = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v) / 1e8)

const FILTERS = new Set<string>(['all', 'active', 'settled', 'refunded'])

/** Mirrors the contract: a winner gets the stake plus its share of the losing pool after the fee. */
function outcomeOf(row: Record<string, unknown>): { state: PredictionState; payout: bigint } {
  const status = String(row.status ?? 'open')
  const amount = big(row.amount_raw)
  if (status === 'open') return { state: 'open', payout: 0n }
  if (status === 'locked') return { state: 'live', payout: 0n }
  if (status === 'refunded') return { state: 'refunded', payout: amount }
  if (row.outcome !== row.side) return { state: 'lost', payout: 0n }
  const winningPool = big(row.outcome === 'UP' ? row.pool_up : row.pool_down)
  return { state: 'won', payout: winningPool === 0n ? amount : amount + (amount * big(row.payout_pool_raw)) / winningPool }
}

export async function adminPredictions(params: { state: string | null; address: string | null; limit: string | null; offset: string | null }) {
  const state = params.state && FILTERS.has(params.state) ? params.state : 'all'
  const address = params.address ? params.address.trim().toLowerCase() : null
  if (address !== null && !/^0x[0-9a-f]{40}$/.test(address)) throw new Rejected(400, 'bad_address', 'Enter a full wallet address (0x and 40 hex characters), or leave it empty.')
  const limit = Math.min(200, Math.max(1, Number(params.limit) || 50))
  const offset = Math.max(0, Number(params.offset) || 0)

  const rows = await sql`
    select p.id, p.lane, p.idx, p.address, p.side, p.amount_raw, p.tx_hash, p.block_time, p.claimed, p.claim_tx, p.claim_amount_raw,
           r.asset, r.duration_s, r.status, r.outcome, r.refund_reason, r.pool_up, r.pool_down, r.payout_pool_raw, r.entry_price_e8, r.exit_price_e8
    from predict_usdc_predictions p
    left join predict_usdc_rounds r on r.lane = p.lane and r.idx = p.idx
    where (${state}::text = 'all'
        or (${state}::text = 'active' and coalesce(r.status, 'open') in ('open', 'locked'))
        or (${state}::text = 'settled' and r.status = 'settled')
        or (${state}::text = 'refunded' and r.status = 'refunded'))
      and (${address}::text is null or lower(p.address) = ${address}::text)
    order by p.block_time desc, p.id desc
    limit ${limit} offset ${offset}`

  const [count] = await sql`
    select count(*)::int as n
    from predict_usdc_predictions p
    left join predict_usdc_rounds r on r.lane = p.lane and r.idx = p.idx
    where (${state}::text = 'all'
        or (${state}::text = 'active' and coalesce(r.status, 'open') in ('open', 'locked'))
        or (${state}::text = 'settled' and r.status = 'settled')
        or (${state}::text = 'refunded' and r.status = 'refunded'))
      and (${address}::text is null or lower(p.address) = ${address}::text)`

  const [sum] = await sql`
    select count(*)::int as total,
           count(distinct p.address)::int as wallets,
           count(*) filter (where coalesce(r.status, 'open') = 'open')::int as open_n,
           count(*) filter (where r.status = 'locked')::int as live_n,
           count(*) filter (where r.status = 'settled')::int as settled_n,
           count(*) filter (where r.status = 'refunded')::int as refunded_n,
           coalesce(sum(p.amount_raw), 0) as staked_total,
           coalesce(sum(p.amount_raw) filter (where coalesce(r.status, 'open') in ('open', 'locked')), 0) as staked_active,
           coalesce(sum(p.amount_raw) filter (where p.side = 'UP' and coalesce(r.status, 'open') in ('open', 'locked')), 0) as up_active,
           coalesce(sum(p.amount_raw) filter (where p.side = 'DOWN' and coalesce(r.status, 'open') in ('open', 'locked')), 0) as down_active
    from predict_usdc_predictions p
    left join predict_usdc_rounds r on r.lane = p.lane and r.idx = p.idx`
  const [fees] = await sql`select coalesce(sum(fee_raw), 0) as fees from predict_usdc_rounds where status = 'settled'`

  const items: AdminPredictionJson[] = rows.map((row: Record<string, unknown>) => {
    const { state: s, payout } = outcomeOf(row)
    return {
      id: Number(row.id),
      lane: Number(row.lane),
      idx: Number(row.idx),
      asset: (row.asset as string | null) ?? null,
      durationS: row.duration_s === null || row.duration_s === undefined ? null : Number(row.duration_s),
      address: String(row.address),
      side: row.side as 'UP' | 'DOWN',
      amount: int(row.amount_raw),
      state: s,
      roundStatus: String(row.status ?? 'open'),
      outcome: (row.outcome as string | null) ?? null,
      refundReason: (row.refund_reason as string | null) ?? null,
      entryPrice: e8(row.entry_price_e8),
      exitPrice: e8(row.exit_price_e8),
      payout: payout.toString(),
      claimed: Boolean(row.claimed),
      claimAmount: row.claim_amount_raw === null || row.claim_amount_raw === undefined ? null : int(row.claim_amount_raw),
      txHash: String(row.tx_hash),
      claimTx: (row.claim_tx as string | null) ?? null,
      placedAt: new Date(row.block_time as string | Date).getTime(),
    }
  })

  return {
    filter: state,
    total: Number(count?.n ?? 0),
    limit,
    offset,
    summary: {
      predictions: Number(sum?.total ?? 0),
      wallets: Number(sum?.wallets ?? 0),
      open: Number(sum?.open_n ?? 0),
      live: Number(sum?.live_n ?? 0),
      settled: Number(sum?.settled_n ?? 0),
      refunded: Number(sum?.refunded_n ?? 0),
      stakedTotal: int(sum?.staked_total),
      stakedActive: int(sum?.staked_active),
      upActive: int(sum?.up_active),
      downActive: int(sum?.down_active),
      feesAccrued: int(fees?.fees),
    },
    items,
  }
}
