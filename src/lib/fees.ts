'use client'

import type { Config } from 'wagmi'
import { getPublicClient } from 'wagmi/actions'

type Eip1559Fees = { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; gasPrice?: undefined }
type LegacyFees = { gasPrice: bigint; maxFeePerGas?: undefined; maxPriorityFeePerGas?: undefined }
type NoFees = { gasPrice?: undefined; maxFeePerGas?: undefined; maxPriorityFeePerGas?: undefined }

/** Fee fields to spread into a write call. Empty when the RPC could not be read (the wallet then decides). */
export type FeeParams = Eip1559Fees | LegacyFees | NoFees

export interface FeePlan {
  params: FeeParams
  /** What a transaction should cost per gas right now (base fee plus tip). */
  expectedPerGas: bigint | undefined
  /** The most a transaction may pay per gas under the chosen cap. */
  capPerGas: bigint | undefined
}

/** Minimal client surface needed to price a transaction. Any viem public client satisfies it. */
export interface FeeClient {
  getBlock(args: { blockTag: 'latest' }): Promise<{ baseFeePerGas: bigint | null }>
  estimateMaxPriorityFeePerGas(): Promise<bigint>
  getGasPrice(): Promise<bigint>
}

/** Tip floor (0.001 gwei) so a chain that quotes a zero tip still gets included. */
const MIN_PRIORITY_FEE = 1_000_000n
/** Default headroom over the latest base fee. The base fee can rise 12.5% per block, so 2x covers several blocks. */
export const DEFAULT_BASE_FEE_MULTIPLIER = 2n
/** Headroom for chains without a base fee, applied to the quoted gas price. */
const LEGACY_GAS_PRICE_NUMERATOR = 125n

const FEE_LOOKUP_TIMEOUT_MS = 6_000

const NO_FEES: FeePlan = { params: {}, expectedPerGas: undefined, capPerGas: undefined }

/**
 * Price a transaction from live chain data so `maxFeePerGas` never falls under the current base fee.
 * `maxFeePerGas = baseFee * multiplier + priorityFee`, which always exceeds the latest block's base fee.
 */
export async function planFees(client: FeeClient, baseFeeMultiplier: bigint = DEFAULT_BASE_FEE_MULTIPLIER): Promise<FeePlan> {
  // A slow or rate-limited public RPC must not stall a send: past the timeout the wallet prices the transaction itself.
  const timeout = new Promise<FeePlan>((resolve) => setTimeout(() => resolve(NO_FEES), FEE_LOOKUP_TIMEOUT_MS))
  return Promise.race([quoteFees(client, baseFeeMultiplier), timeout])
}

async function quoteFees(client: FeeClient, baseFeeMultiplier: bigint): Promise<FeePlan> {
  try {
    const { baseFeePerGas } = await client.getBlock({ blockTag: 'latest' })

    if (baseFeePerGas === null || baseFeePerGas === undefined) {
      // Legacy chain: no base fee, so buffer the quoted gas price instead.
      const quoted = await client.getGasPrice()
      const gasPrice = (quoted * LEGACY_GAS_PRICE_NUMERATOR * baseFeeMultiplier) / (100n * 2n)
      return { params: { gasPrice }, expectedPerGas: quoted, capPerGas: gasPrice }
    }

    let tip = MIN_PRIORITY_FEE
    try {
      const quotedTip = await client.estimateMaxPriorityFeePerGas()
      if (quotedTip > tip) tip = quotedTip
    } catch {
      // some RPCs do not expose the tip method: keep the floor
    }

    const maxFeePerGas = baseFeePerGas * baseFeeMultiplier + tip
    return {
      params: { maxFeePerGas, maxPriorityFeePerGas: tip },
      expectedPerGas: baseFeePerGas + tip,
      capPerGas: maxFeePerGas,
    }
  } catch {
    return NO_FEES
  }
}

/** Plan fees for a configured chain, independent of the wallet's current network. */
export async function getFeePlan(config: Config, chainId: number, baseFeeMultiplier?: bigint): Promise<FeePlan> {
  const client = getPublicClient(config, { chainId })
  if (!client) return NO_FEES
  return planFees(client, baseFeeMultiplier)
}

/** Add 20% to a node gas estimate. Returns undefined if estimation fails, letting the wallet estimate instead. */
export async function bufferedGas(estimate: () => Promise<bigint>): Promise<bigint | undefined> {
  try {
    return ((await estimate()) * 120n) / 100n
  } catch {
    return undefined
  }
}

/** True when a node or wallet rejected a transaction because the fee cap was under the base fee. */
export function isFeeTooLow(error: unknown): boolean {
  const e = error as { shortMessage?: string; message?: string; cause?: unknown } | null
  if (!e) return false
  const text = `${e.shortMessage ?? ''} ${e.message ?? ''}`
  if (/max fee per gas less than block base fee|fee cap|maxFeePerGas.*(lower|below|less)|base fee|underpriced|gas price below minimum/i.test(text)) return true
  return e.cause ? isFeeTooLow(e.cause) : false
}

/**
 * True when the wallet refuses an EIP-1559 fee (maxFeePerGas) because it believes the selected network has none,
 * which MetaMask does for a custom network it saved without EIP-1559 support.
 */
export function isEip1559Unsupported(error: unknown): boolean {
  const e = error as { shortMessage?: string; message?: string; cause?: unknown } | null
  if (!e) return false
  if (/does not support EIP-1559|doesn't support EIP-1559|EIP-1559 transaction but the current network/i.test(`${e.shortMessage ?? ''} ${e.message ?? ''}`)) return true
  return e.cause ? isEip1559Unsupported(e.cause) : false
}

/**
 * Send a transaction priced from live chain data. Retries once with more headroom when the fee lands under the base fee,
 * and, when the wallet rejects EIP-1559 fees for this network, retries with no fee fields so the wallet prices it itself.
 */
export async function sendWithFees<T>(config: Config, chainId: number, send: (fees: FeeParams) => Promise<T>): Promise<T> {
  const attempt = async (multiplier?: bigint): Promise<T> => {
    try {
      return await send((await getFeePlan(config, chainId, multiplier)).params)
    } catch (error) {
      if (isEip1559Unsupported(error)) return send({})
      throw error
    }
  }
  try {
    return await attempt()
  } catch (error) {
    if (!isFeeTooLow(error)) throw error
    return attempt(4n)
  }
}
