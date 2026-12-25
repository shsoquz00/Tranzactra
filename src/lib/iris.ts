import { slice, type Address, type Hex } from 'viem'
import { IRIS_BASE_URL } from './networks'

export interface IrisMessage {
  message: Hex
  attestation: Hex
  eventNonce: Hex
}

interface IrisResponse {
  messages?: Array<{
    message?: string
    attestation?: string
    eventNonce?: string
    status?: string
  }>
}

/**
 * Look up the CCTP V2 message + attestation for a burn transaction.
 * Returns null while Circle has not indexed the burn or the attestation is still pending.
 * Note: Arc is CCTP V2 only, so this uses the V2 endpoint (`/v2/messages/{domain}?transactionHash=`),
 * not the legacy `/v1/attestations/{hash}` route.
 */
export async function fetchAttestation(sourceDomain: number, burnTxHash: Hex, signal?: AbortSignal): Promise<IrisMessage | null> {
  const res = await fetch(`${IRIS_BASE_URL}/v2/messages/${sourceDomain}?transactionHash=${burnTxHash}`, { signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Circle attestation service returned ${res.status}`)
  const body = (await res.json()) as IrisResponse
  const entry = body.messages?.[0]
  if (!entry || entry.status !== 'complete') return null
  if (!entry.message?.startsWith('0x') || !entry.attestation?.startsWith('0x') || !entry.eventNonce?.startsWith('0x')) return null
  return {
    message: entry.message as Hex,
    attestation: entry.attestation as Hex,
    eventNonce: entry.eventNonce as Hex,
  }
}

export interface FeeTier {
  finalityThreshold: number
  /** Fee in basis points (can be fractional, e.g. 1.3). */
  minimumFeeBps: number
}

export const FAST_FINALITY = 1000
export const STANDARD_FINALITY = 2000

/** Fee schedule for a USDC route (fast tier = threshold 1000, standard = 2000). */
export async function fetchFeeTiers(sourceDomain: number, destDomain: number, signal?: AbortSignal): Promise<FeeTier[]> {
  const res = await fetch(`${IRIS_BASE_URL}/v2/burn/USDC/fees/${sourceDomain}/${destDomain}`, { signal })
  if (!res.ok) throw new Error(`Circle fee service returned ${res.status}`)
  const body = (await res.json()) as Array<{ finalityThreshold: number; minimumFee: number }>
  return body.map((t) => ({ finalityThreshold: t.finalityThreshold, minimumFeeBps: t.minimumFee }))
}

/**
 * Upper bound for the fee the user authorizes, in USDC base units.
 * Rounds up and doubles the quoted minimum so a small fee move cannot downgrade a fast transfer.
 */
export function maxFeeFor(amount: bigint, feeBps: number): bigint {
  if (feeBps <= 0) return 0n
  const hundredthsOfBps = BigInt(Math.ceil(feeBps * 100))
  const quoted = (amount * hundredthsOfBps + 999_999n) / 1_000_000n
  return quoted * 2n + 1n
}

/** Fee actually charged for a quote (for display), rounded up. */
export function quotedFee(amount: bigint, feeBps: number): bigint {
  if (feeBps <= 0) return 0n
  const hundredthsOfBps = BigInt(Math.ceil(feeBps * 100))
  return (amount * hundredthsOfBps + 999_999n) / 1_000_000n
}

const HEADER_BYTES = 148
const MIN_MESSAGE_BYTES = HEADER_BYTES + 228

export interface ParsedBurnMessage {
  destinationCaller: Hex
  mintRecipient: Address
  amount: bigint
  feeExecuted: bigint
  /** Amount minted to the recipient after the fast-transfer fee. */
  net: bigint
}

const ZERO_BYTES32 = `0x${'0'.repeat(64)}`

/** Decode the fields of a CCTP V2 burn message that the UI needs. Offsets mirror ArcVault. */
export function parseBurnMessage(message: Hex): ParsedBurnMessage {
  if ((message.length - 2) / 2 < MIN_MESSAGE_BYTES) throw new Error('Unexpected CCTP message length')
  const word = (offset: number) => BigInt(slice(message, offset, offset + 32))
  const recipientWord = slice(message, HEADER_BYTES + 36, HEADER_BYTES + 68)
  const amount = word(HEADER_BYTES + 68)
  const feeExecuted = word(HEADER_BYTES + 164)
  return {
    destinationCaller: slice(message, 108, 140),
    mintRecipient: `0x${recipientWord.slice(26)}`,
    amount,
    feeExecuted,
    net: amount - feeExecuted,
  }
}

export function isOpenDestinationCaller(caller: Hex): boolean {
  return caller.toLowerCase() === ZERO_BYTES32
}

export function callerToAddress(caller: Hex): Address {
  return `0x${caller.slice(26)}`
}

export interface ForwardTier {
  finalityThreshold: number
  /** CCTP protocol fee in basis points. */
  minimumFeeBps: number
  /** Forwarding Service fee in USDC base units, at the low, medium and high gas levels. */
  forwardFee: { low: bigint; med: bigint; high: bigint }
}

/**
 * Fee schedule when Circle's Forwarding Service mints for you (`?forward=true`).
 * The forward fee follows destination gas prices, so ask right before the transfer.
 */
export async function fetchForwardTiers(sourceDomain: number, destDomain: number, signal?: AbortSignal): Promise<ForwardTier[]> {
  const res = await fetch(`${IRIS_BASE_URL}/v2/burn/USDC/fees/${sourceDomain}/${destDomain}?forward=true`, { signal })
  if (!res.ok) throw new Error(`Circle fee service returned ${res.status}`)
  const body = (await res.json()) as Array<{ finalityThreshold: number; minimumFee: number; forwardFee?: { low: number; med: number; high: number } }>
  const tiers: ForwardTier[] = []
  for (const t of body) {
    if (!t.forwardFee) continue
    tiers.push({
      finalityThreshold: t.finalityThreshold,
      minimumFeeBps: t.minimumFee,
      forwardFee: { low: BigInt(Math.round(t.forwardFee.low)), med: BigInt(Math.round(t.forwardFee.med)), high: BigInt(Math.round(t.forwardFee.high)) },
    })
  }
  return tiers
}

export interface ForwardStatus {
  /** PENDING, CONFIRMED, FAILED ... as reported by Circle (undefined until the burn is indexed). */
  state?: string
  /** The mint transaction Circle sent on the destination chain. */
  forwardTxHash?: Hex
}

/** Where is a forwarded transfer? Returns null while Circle has not indexed the burn yet. */
export async function fetchForwardStatus(sourceDomain: number, burnTxHash: Hex, signal?: AbortSignal): Promise<ForwardStatus | null> {
  const res = await fetch(`${IRIS_BASE_URL}/v2/messages/${sourceDomain}?transactionHash=${burnTxHash}`, { signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Circle attestation service returned ${res.status}`)
  const body = (await res.json()) as { messages?: Array<{ forwardState?: string; forwardTxHash?: string }> }
  const entry = body.messages?.[0]
  if (!entry) return null
  const hash = entry.forwardTxHash
  return {
    state: entry.forwardState,
    forwardTxHash: hash && /^0x[0-9a-fA-F]{64}$/.test(hash) ? (hash as Hex) : undefined,
  }
}
