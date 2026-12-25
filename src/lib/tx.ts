'use client'

import type { Hash } from 'viem'
import { getAccount, switchChain, waitForTransactionReceipt } from 'wagmi/actions'
import type { Config } from 'wagmi'
import { getFeePlan, isFeeTooLow, type FeeParams } from './fees'

export class TxRevertedError extends Error {
  constructor(public readonly hash: Hash) {
    super('Transaction reverted onchain')
    this.name = 'TxRevertedError'
  }
}

/** Switch the connected wallet to a chain if it is not already there. */
export async function ensureChain(config: Config, chainId: number): Promise<void> {
  if (getAccount(config).chainId === chainId) return
  await switchChain(config, { chainId: chainId })
}

/**
 * Switch chain, price the transaction from live fee data, submit it, and wait for a successful receipt.
 * `send` receives fee fields to spread into the write call. If the network still rejects the fee as
 * under the base fee, the transaction is re-priced with more headroom and sent once more.
 */
export async function runTx(config: Config, chainId: number, send: (fees: FeeParams) => Promise<Hash>): Promise<Hash> {
  await ensureChain(config, chainId)
  let hash: Hash
  try {
    hash = await send((await getFeePlan(config, chainId)).params)
  } catch (error) {
    if (!isFeeTooLow(error)) throw error
    hash = await send((await getFeePlan(config, chainId, 4n)).params)
  }
  const receipt = await waitForTransactionReceipt(config, { hash, chainId: chainId })
  if (receipt.status !== 'success') throw new TxRevertedError(hash)
  return hash
}

export function isUserRejection(error: unknown): boolean {
  const e = error as { code?: number; name?: string; message?: string; cause?: unknown } | null
  if (!e) return false
  if (e.code === 4001 || e.name === 'UserRejectedRequestError') return true
  if (/user rejected|user denied|rejected the request/i.test(e.message ?? '')) return true
  return e.cause ? isUserRejection(e.cause) : false
}

/** Turn a thrown wallet/RPC error into one short, user-facing sentence. */
export function describeError(error: unknown): string {
  const e = error as { shortMessage?: string; message?: string } | null
  const text = `${e?.shortMessage ?? ''} ${e?.message ?? ''}`.toLowerCase()
  if (isUserRejection(error)) return 'Request cancelled in your wallet.'
  if (isFeeTooLow(error)) return 'Network fees moved while sending. Please try again.'
  if (text.includes('insufficient funds')) return 'Not enough gas in your wallet on this network.'
  if (text.includes('nonce already used') || text.includes('already received')) return 'This transfer was already claimed.'
  if (text.includes('exceeds balance') || text.includes('transfer amount exceeds')) return 'Insufficient USDC balance.'
  if (text.includes('reverted')) return e?.shortMessage ?? 'The transaction reverted onchain.'
  if (text.includes('network') || text.includes('timeout') || text.includes('fetch')) return 'Network issue. Check your connection and try again.'
  return e?.shortMessage ?? 'Something went wrong. Please try again.'
}
