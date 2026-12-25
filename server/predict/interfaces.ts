/**
 * The seams that keep v1 (virtual points, Postgres) separable from a later Arc and USDC version.
 * Rounds, scheduling and payout maths only talk to these interfaces, so a future implementation backed by
 * an Arc smart contract and USDC balances replaces the classes behind them, not the core logic.
 */
import type { Asset } from './config'

/** A transaction handle from the database client. Typed loosely on purpose: it is only passed through. */
export interface Tx {
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<Array<Record<string, unknown>>>
}

export interface PricePoint {
  price: number
  /** When the server recorded the price, in epoch milliseconds. */
  ts: number
  source: string
}

export interface FeedStatus {
  healthy: boolean
  reason: string | null
  prices: Record<Asset, (PricePoint & { ageMs: number }) | null>
  sources: Array<{ source: string; ok: boolean; lastOkAt: number | null; lastError: string | null; lastErrorAt: number | null }>
  disagreementBps: Record<Asset, number | null>
}

/** Live market data. The v1 implementation reads Coinbase and cross-checks Kraken. */
export interface PriceFeed {
  status(): FeedStatus
  /** The last good price at or before `atMs`, no older than `maxAgeMs`; null when there is none. */
  priceAt(asset: Asset, atMs: number, maxAgeMs: number): Promise<PricePoint | null>
}

export interface LedgerRef {
  reason: 'signup_grant' | 'refill' | 'bet' | 'payout' | 'refund'
  refType: 'user' | 'prediction'
  refId: number
}

/**
 * Where balances live. v1 is a virtual points table. A later version can hold USDC in an Arc contract,
 * as long as debit and credit stay atomic with the surrounding database transaction (or are reconciled with it).
 */
export interface WalletLedger {
  balance(tx: Tx, address: string): Promise<bigint>
  /** Reduces the balance; throws when it would go below zero. Returns the new balance. */
  debit(tx: Tx, address: string, amount: bigint, ref: LedgerRef): Promise<bigint>
  /** Increases the balance. Each (address, reason, ref) can only be credited once. Returns the new balance. */
  credit(tx: Tx, address: string, amount: bigint, ref: LedgerRef): Promise<bigint>
}

export type SettleResult =
  | { kind: 'settled'; outcome: 'UP' | 'DOWN' | 'TIE'; winners: number; losers: number; paid: bigint }
  | { kind: 'void'; reason: string; refunded: number }
  | { kind: 'noop'; reason: string }

/** Closing a round: decide the outcome and pay out. Must be safe to call any number of times. */
export interface RoundSettlement {
  lockRound(roundId: number, nowMs: number): Promise<SettleResult>
  settleRound(roundId: number, nowMs: number): Promise<SettleResult>
}
