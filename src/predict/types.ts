export type PredictAsset = 'BTC' | 'ETH'
export type PredictSide = 'UP' | 'DOWN'
export type RoundStatus = 'open' | 'locked' | 'settled' | 'void'

export interface Round {
  id: number
  asset: PredictAsset
  durationS: number
  idx: number
  status: RoundStatus
  opensAt: number
  locksAt: number
  endsAt: number
  entryPrice: number | null
  exitPrice: number | null
  outcome: 'UP' | 'DOWN' | 'TIE' | null
  poolUp: number
  poolDown: number
  betsUp: number
  betsDown: number
  voidReason: string | null
  settledAt: number | null
}

export interface Lane {
  asset: PredictAsset
  durationS: number
  open: Round | null
  live: Round | null
  last: Round | null
}

export interface PricePoint {
  price: number
  ts: number
  source: string
  ageMs: number
}

export interface Rules {
  assets: PredictAsset[]
  durations: number[]
  minStake: number
  maxStake: number
  feeBps: number
  lockBufferMs: number
}

export interface PredictState {
  serverNow: number
  paused: boolean
  rules: Rules
  feed: { healthy: boolean; reason: string | null; prices: Record<PredictAsset, PricePoint | null> }
  lanes: Lane[]
  /** USDC mode. Absent or `enabled: false` means only virtual points are available. */
  usdc?: UsdcState
  /** Milliseconds to add to the browser clock to get server time; used only for countdown display. */
  clockOffsetMs: number
}

export interface Prediction {
  id: number
  roundId: number
  side: PredictSide
  stake: number
  status: 'pending' | 'won' | 'lost' | 'refunded'
  payout: number
  createdAt: number
  settledAt: number | null
  asset?: PredictAsset
  durationS?: number
  roundStatus?: RoundStatus
  entryPrice?: number | null
  exitPrice?: number | null
  outcome: 'UP' | 'DOWN' | 'TIE' | null
  locksAt?: number
  endsAt?: number
  voidReason: string | null
}

export interface Me {
  address: string
  balance: number
  admin: boolean
  stats: { wins: number; losses: number; refunds: number; pending: number; net: number; winRate: number | null }
}

export interface AdminOverview {
  usdc?: UsdcAdminInfo
  serverNow: number
  paused: boolean
  scheduler: { lastRunAt: number; lastError: string | null }
  feed: {
    healthy: boolean
    reason: string | null
    prices: Record<PredictAsset, PricePoint | null>
    sources: Array<{ source: string; ok: boolean; lastOkAt: number | null; lastError: string | null; lastErrorAt: number | null }>
    stored: Array<{ source: string; ok: boolean; lastOkAt: number | null; lastError: string | null; lastErrorAt: number | null }>
  }
  counts: Record<string, number>
  live: Round[]
  settled: Round[]
  totals: { users: number; points: number; pendingPredictions: number }
}

/** One round of USDC mode, mirrored from the escrow contract. Amounts are raw token units as strings. */
export interface UsdcRound {
  lane: number
  idx: number
  asset: PredictAsset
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

export interface UsdcState {
  enabled: boolean
  problems: string[]
  label?: string
  network?: string
  isTestnet?: boolean
  chainId?: number
  escrowAddress?: string | null
  usdcAddress?: string
  decimals?: number
  explorerUrl?: string
  paused?: boolean
  /** The contract owner (public on chain). Used to show the admin tab to that wallet. */
  owner?: string | null
  rules?: { feeBps: number; minStake: string; maxStake: string; lockBuffer: number; staleTimeout: number } | null
  rounds?: UsdcRound[]
}

export interface UsdcPrediction {
  id: number
  lane: number
  idx: number
  asset: PredictAsset
  durationS: number
  side: PredictSide
  amount: string
  status: 'pending' | 'won' | 'lost' | 'refunded' | 'stale'
  refundReason: string | null
  payout: string | null
  claimable: boolean
  claimed: boolean
  claimTx: string | null
  txHash: string
  blockTime: number
  round: Pick<UsdcRound, 'status' | 'outcome' | 'entryPrice' | 'exitPrice' | 'fee' | 'poolUp' | 'poolDown' | 'locksAt' | 'endsAt' | 'lockTx' | 'settleTx'>
}

export interface UsdcAdminInfo {
  enabled: boolean
  problems?: string[]
  network?: string
  label?: string
  escrowAddress?: string | null
  operator?: string | null
  operatorBalance?: string | null
  gasLow?: boolean
  paused?: boolean
  owner?: string | null
  settler?: { running: boolean; lastRunAt: number; lastTx: string | null; lastError: string | null }
  indexer?: { running: boolean; lastBlock: number; head: number; lagBlocks: number; lastRunAt: number; lastError: string | null }
  rounds?: Record<string, number>
  roundsWithErrors?: number
}

/** One USDC prediction as the admin list shows it. Amounts are raw token units as strings. */
export type AdminPredictionState = 'open' | 'live' | 'won' | 'lost' | 'refunded'
export type AdminPredictionFilter = 'all' | 'active' | 'settled' | 'refunded'

export interface AdminPrediction {
  id: number
  lane: number
  idx: number
  asset: PredictAsset | null
  durationS: number | null
  address: string
  side: 'UP' | 'DOWN'
  amount: string
  state: AdminPredictionState
  roundStatus: string
  outcome: 'UP' | 'DOWN' | null
  refundReason: string | null
  entryPrice: number | null
  exitPrice: number | null
  payout: string
  claimed: boolean
  claimAmount: string | null
  txHash: string
  claimTx: string | null
  placedAt: number
}

export interface AdminPredictionsPage {
  filter: AdminPredictionFilter
  total: number
  limit: number
  offset: number
  summary: {
    predictions: number
    wallets: number
    open: number
    live: number
    settled: number
    refunded: number
    stakedTotal: string
    stakedActive: string
    upActive: string
    downActive: string
    feesAccrued: string
  }
  items: AdminPrediction[]
}

/** One bridge or swap transaction as the admin list shows it. Amounts are raw token units as strings. */
export interface AdminActivityItem {
  id: number
  kind: 'bridge' | 'swap'
  status: 'pending' | 'verified' | 'rejected'
  chainId: number
  address: string
  txHash: string
  tokenIn: string | null
  amountIn: string | null
  decimalsIn: number | null
  tokenOut: string | null
  amountOut: string | null
  decimalsOut: number | null
  usdValue: number | null
  usdBasis: string | null
  at: number
  error: string | null
}

export type AdminActivityFilter = 'all' | 'bridge' | 'swap'

export interface AdminActivityPage {
  kind: AdminActivityFilter
  total: number
  limit: number
  offset: number
  summary: { verified: number; pending: number; rejected: number; wallets: number; unpriced: number; usdTotal: number; usdBridge: number; usdSwap: number; bridges: number; swaps: number }
  items: AdminActivityItem[]
}
