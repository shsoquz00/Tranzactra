import { toBig } from './db'
import type { LedgerRef, Tx, WalletLedger } from './interfaces'

export class LedgerError extends Error {
  constructor(readonly code: 'insufficient_balance' | 'invalid_amount') {
    super(code)
  }
}

/**
 * v1 wallet: server-validated virtual points in Postgres. Every change is an audit row in predict_ledger,
 * and the unique (address, reason, ref) key means a payout or refund can only ever be applied once.
 */
export class PointsLedger implements WalletLedger {
  async balance(tx: Tx, address: string): Promise<bigint> {
    const rows = await tx`select balance from predict_users where address = ${address}`
    return rows[0] ? toBig(rows[0].balance) : 0n
  }

  async debit(tx: Tx, address: string, amount: bigint, ref: LedgerRef): Promise<bigint> {
    if (amount <= 0n) throw new LedgerError('invalid_amount')
    const amt = amount.toString()
    const rows = await tx`update predict_users set balance = balance - ${amt}::bigint where address = ${address} and balance >= ${amt}::bigint returning balance`
    if (!rows[0]) throw new LedgerError('insufficient_balance')
    const after = toBig(rows[0].balance)
    await tx`insert into predict_ledger (address, delta, balance_after, reason, ref_type, ref_id) values (${address}, ${(-amount).toString()}::bigint, ${after.toString()}::bigint, ${ref.reason}, ${ref.refType}, ${ref.refId})`
    return after
  }

  async credit(tx: Tx, address: string, amount: bigint, ref: LedgerRef): Promise<bigint> {
    if (amount <= 0n) throw new LedgerError('invalid_amount')
    const amt = amount.toString()
    const rows = await tx`update predict_users set balance = balance + ${amt}::bigint where address = ${address} returning balance`
    if (!rows[0]) throw new Error(`unknown account ${address}`)
    const after = toBig(rows[0].balance)
    // A duplicate credit violates the unique key and rolls the whole transaction back.
    await tx`insert into predict_ledger (address, delta, balance_after, reason, ref_type, ref_id) values (${address}, ${amt}::bigint, ${after.toString()}::bigint, ${ref.reason}, ${ref.refType}, ${ref.refId})`
    return after
  }
}
