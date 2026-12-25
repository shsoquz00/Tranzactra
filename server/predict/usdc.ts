import { roundTimesSec } from '../../src/predict/lanes'
import { escrowAbi } from '../../src/predict/usdcAbi'
import { chainConfig, publicClient, operator, readRules } from './chain'
import { sql } from './db'
import { indexerStatus } from './usdcIndexer'
import { settlerStatus } from './usdcSync'

/** Shapes returned by the USDC routes. Token amounts are raw base-unit strings so nothing is rounded on the way out. */

export interface UsdcRoundJson {
  lane: number
  idx: number
  asset: 'BTC' | 'ETH'
  durationS: number
  status: 'open' | 'locked' | 'settled' | 'refunded'
  outcome: 'UP' | 'DOWN' | null
  refundReason: string | null
  poolUp: string
  poolDown: string
  entryPrice: number | null
  exitPrice: number | null
  fee: string | null
  payoutPool: string | null
  opensAt: number
  locksAt: number
  endsAt: number
  lockTx: string | null
  settleTx: string | null
}

const e8 = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v) / 1e8)
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))

export function roundJson(r: Record<string, unknown>): UsdcRoundJson {
  const idx = Number(r.idx)
  const durationS = Number(r.duration_s)
  const t = roundTimesSec(durationS, idx)
  return {
    lane: Number(r.lane),
    idx,
    asset: r.asset as 'BTC' | 'ETH',
    durationS,
    status: r.status as UsdcRoundJson['status'],
    outcome: (r.outcome as 'UP' | 'DOWN' | null) ?? null,
    refundReason: (r.refund_reason as string | null) ?? null,
    poolUp: String(r.pool_up).replace(/\..*$/, ''),
    poolDown: String(r.pool_down).replace(/\..*$/, ''),
    entryPrice: e8(r.entry_price_e8),
    exitPrice: e8(r.exit_price_e8),
    fee: str(r.fee_raw)?.replace(/\..*$/, '') ?? null,
    payoutPool: str(r.payout_pool_raw)?.replace(/\..*$/, '') ?? null,
    opensAt: t.opensAt * 1000,
    locksAt: t.locksAt * 1000,
    endsAt: t.endsAt * 1000,
    lockTx: (r.lock_tx as string | null) ?? null,
    settleTx: (r.settle_tx as string | null) ?? null,
  }
}

let rulesCache: Awaited<ReturnType<typeof readRules>> = null
let rulesAt = 0
async function rules() {
  if (Date.now() - rulesAt > 60_000) {
    rulesCache = (await readRules()) ?? rulesCache
    rulesAt = Date.now()
  }
  return rulesCache
}

let pausedCache = { value: false, at: 0 }
async function pausedOnChain(): Promise<boolean> {
  if (!chainConfig.escrowAddress) return false
  if (Date.now() - pausedCache.at > 5_000) {
    try {
      pausedCache = { value: await publicClient.readContract({ address: chainConfig.escrowAddress, abi: escrowAbi, functionName: 'paused' }), at: Date.now() }
    } catch {
      pausedCache = { ...pausedCache, at: Date.now() }
    }
  }
  return pausedCache.value
}

/** The `usdc` block of the public state: settings, on-chain pause flag and the pools of the rounds being played. */
export async function usdcPublic(nowMs: number) {
  const rulesNow = chainConfig.enabled ? await rules() : null
  const ready = chainConfig.enabled && rulesNow !== null
  const base = {
    enabled: ready,
    problems: ready ? [] : chainConfig.enabled ? ['The escrow contract cannot be read from the RPC.'] : chainConfig.problems,
    label: chainConfig.label,
    network: chainConfig.network,
    isTestnet: chainConfig.isTestnet,
    chainId: chainConfig.chainId,
    escrowAddress: chainConfig.escrowAddress,
    usdcAddress: chainConfig.usdcAddress,
    decimals: chainConfig.decimals,
    explorerUrl: chainConfig.explorerUrl,
  }
  if (!ready || !rulesNow) return { ...base, paused: false, rules: null, rounds: [] as UsdcRoundJson[] }
  const nowSec = Math.floor(nowMs / 1000)
  const rows = await sql`select * from predict_usdc_rounds where idx >= floor(${nowSec}::numeric / duration_s)::bigint - 2 order by lane, idx`
  return {
    ...base,
    paused: await pausedOnChain(),
    owner: rulesNow.owner,
    rules: { feeBps: rulesNow.feeBps, minStake: rulesNow.minStake.toString(), maxStake: rulesNow.maxStake.toString(), lockBuffer: rulesNow.lockBuffer, staleTimeout: rulesNow.staleTimeout },
    rounds: rows.map(roundJson),
  }
}

export interface UsdcPredictionJson {
  id: number
  lane: number
  idx: number
  asset: 'BTC' | 'ETH'
  durationS: number
  side: 'UP' | 'DOWN'
  amount: string
  status: 'pending' | 'won' | 'lost' | 'refunded' | 'stale'
  refundReason: string | null
  /** Exact amount that is or was payable. Null while the round is unresolved, or for a loss. */
  payout: string | null
  claimable: boolean
  claimed: boolean
  claimTx: string | null
  txHash: string
  blockTime: number
  round: Pick<UsdcRoundJson, 'status' | 'outcome' | 'entryPrice' | 'exitPrice' | 'fee' | 'poolUp' | 'poolDown' | 'locksAt' | 'endsAt' | 'lockTx' | 'settleTx'>
}

/** Mirrors the contract's payout formula: stake + stake * payoutPool / winningPool, rounded down. */
export function payoutFor(amount: bigint, side: 'UP' | 'DOWN', r: { status: string; outcome: string | null; poolUp: bigint; poolDown: bigint; payoutPool: bigint | null }): bigint | null {
  if (r.status === 'refunded') return amount
  if (r.status !== 'settled' || r.outcome !== side || r.payoutPool === null) return null
  const win = side === 'UP' ? r.poolUp : r.poolDown
  return win === 0n ? null : amount + (amount * r.payoutPool) / win
}

export async function usdcPredictions(address: string, limit = 50): Promise<UsdcPredictionJson[]> {
  const staleAfterS = (await rules())?.staleTimeout ?? 3600
  const rows = await sql`
    select p.id, p.lane, p.idx::text as idx, p.side, p.amount_raw::text as amount_raw, p.claimed, p.claim_tx, p.tx_hash, p.block_time,
           r.asset, r.duration_s, r.status, r.outcome, r.refund_reason, r.pool_up::text as pool_up, r.pool_down::text as pool_down,
           r.entry_price_e8::text as entry_price_e8, r.exit_price_e8::text as exit_price_e8, r.fee_raw::text as fee_raw, r.payout_pool_raw::text as payout_pool_raw,
           r.lock_tx, r.settle_tx, r.lane as r_lane, r.idx::text as r_idx
    from predict_usdc_predictions p join predict_usdc_rounds r on r.lane = p.lane and r.idx = p.idx
    where p.address = ${address.toLowerCase()} order by p.block_time desc, p.id desc limit ${limit}`
  const nowS = Date.now() / 1000
  return rows.map((row) => {
    const round = roundJson({ ...row, lane: row.lane, idx: row.idx })
    const amount = BigInt(String(row.amount_raw))
    const side = row.side as 'UP' | 'DOWN'
    const payout = payoutFor(amount, side, { status: round.status, outcome: round.outcome, poolUp: BigInt(round.poolUp), poolDown: BigInt(round.poolDown), payoutPool: round.payoutPool === null ? null : BigInt(round.payoutPool) })
    const claimed = Boolean(row.claimed)
    let status: UsdcPredictionJson['status'] = 'pending'
    if (round.status === 'refunded') status = 'refunded'
    else if (round.status === 'settled') status = round.outcome === side ? 'won' : 'lost'
    else if (nowS > round.endsAt / 1000 + staleAfterS) status = 'stale'
    return {
      id: Number(row.id),
      lane: round.lane,
      idx: round.idx,
      asset: round.asset,
      durationS: round.durationS,
      side,
      amount: amount.toString(),
      status,
      refundReason: round.refundReason,
      payout: payout === null ? null : payout.toString(),
      claimable: !claimed && (status === 'refunded' || status === 'won'),
      claimed,
      claimTx: (row.claim_tx as string | null) ?? null,
      txHash: String(row.tx_hash),
      blockTime: new Date(row.block_time as string | Date).getTime(),
      round: { status: round.status, outcome: round.outcome, entryPrice: round.entryPrice, exitPrice: round.exitPrice, fee: round.fee, poolUp: round.poolUp, poolDown: round.poolDown, locksAt: round.locksAt, endsAt: round.endsAt, lockTx: round.lockTx, settleTx: round.settleTx },
    }
  })
}

export async function usdcAdmin() {
  const balance = operator && chainConfig.enabled ? await publicClient.getBalance({ address: operator.address }).catch(() => null) : null
  const head = indexerStatus.head
  const rows = await sql`
    select status, count(*)::int as n from predict_usdc_rounds group by status`
  const stuck = await sql`select count(*)::int as n from predict_usdc_rounds where last_error is not null and status in ('open', 'locked')`
  return {
    enabled: chainConfig.enabled,
    problems: chainConfig.problems,
    network: chainConfig.network,
    label: chainConfig.label,
    escrowAddress: chainConfig.escrowAddress,
    operator: operator?.address ?? null,
    operatorBalance: balance === null ? null : balance.toString(),
    gasLow: settlerStatus.gasLow,
    paused: await pausedOnChain(),
    owner: settlerStatus.rules?.owner ?? null,
    settler: { running: settlerStatus.running, lastRunAt: settlerStatus.lastRunAt, lastTx: settlerStatus.lastTx, lastError: settlerStatus.lastError },
    indexer: { running: indexerStatus.running, lastBlock: indexerStatus.lastBlock, head, lagBlocks: Math.max(0, head - indexerStatus.lastBlock), lastRunAt: indexerStatus.lastRunAt, lastError: indexerStatus.lastError },
    rounds: Object.fromEntries(rows.map((r) => [String(r.status), Number(r.n)])),
    roundsWithErrors: Number(stuck[0]?.n ?? 0),
  }
}

