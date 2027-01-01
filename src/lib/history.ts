'use client'

import { useSyncExternalStore } from 'react'
import type { Address, Hex } from 'viem'
import { ARC_CHAIN_ID } from './networks'
import { reportActivity } from './report'

export type BridgeStatus = 'initiated' | 'attested' | 'minted' | 'vaulted'

export interface BridgeRecord {
  /** Burn transaction hash, unique per record. */
  id: Hex
  account: Address
  srcChainId: number
  /** Token moved. Records saved before EURC support have none and are USDC. */
  token?: 'USDC' | 'EURC'
  /** Destination chain. Records saved before any-to-any routing have none and went to Arc. */
  destChainId?: number
  /** Gross burn amount in USDC base units (decimal string). */
  amount: string
  speed: 'fast' | 'standard'
  status: BridgeStatus
  burnTx: Hex
  message?: Hex
  attestation?: Hex
  eventNonce?: Hex
  /** Amount minted after fees (decimal string). */
  net?: string
  claimTx?: Hex
  lockDays?: number
  /** Set when the USDC was minted to your gasless smart account, so the claim is sponsored and swept to your wallet. */
  gasless?: { account: Address }
  /** Circle's Forwarding Service delivers this transfer, so there is no claim step. */
  autoClaim?: boolean
  /** Someone other than you receives the USDC. Unset means your own wallet. */
  recipient?: Address
  /** Convert part of the arrived USDC into destination gas. `bps` is the share of the amount; `done`/`tx` are set once swapped. */
  refuel?: { bps: number; done?: boolean; tx?: Hex }
  createdAt: number
}

export const tokenOf = (record: BridgeRecord): 'USDC' | 'EURC' => record.token ?? 'USDC'

export const destOf = (record: BridgeRecord): number => record.destChainId ?? ARC_CHAIN_ID

const KEY_PREFIX = 'arc-bridge:history:v1:'
const MAX_RECORDS = 25
const EMPTY: readonly BridgeRecord[] = []

const cache = new Map<string, readonly BridgeRecord[]>()
const listeners = new Set<() => void>()

const HASH = /^0x[0-9a-fA-F]{64}$/
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
function isWellFormed(r: unknown): r is BridgeRecord {
  if (typeof r !== 'object' || r === null) return false
  const x = r as Record<string, unknown>
  return (
    typeof x.id === 'string' &&
    HASH.test(x.id) &&
    typeof x.burnTx === 'string' &&
    HASH.test(x.burnTx) &&
    typeof x.account === 'string' &&
    ADDRESS.test(x.account) &&
    typeof x.amount === 'string' &&
    /^\d+$/.test(x.amount) &&
    typeof x.srcChainId === 'number' &&
    (x.gasless === undefined || (typeof x.gasless === 'object' && x.gasless !== null && typeof (x.gasless as { account?: unknown }).account === 'string' && /^0x[0-9a-fA-F]{40}$/.test((x.gasless as { account: string }).account))) &&
    (x.recipient === undefined || (typeof x.recipient === 'string' && ADDRESS.test(x.recipient))) &&
    (x.autoClaim === undefined || typeof x.autoClaim === 'boolean') &&
    (x.refuel === undefined || (typeof x.refuel === 'object' && x.refuel !== null && typeof (x.refuel as { bps?: unknown }).bps === 'number')) &&
    (x.message === undefined || (typeof x.message === 'string' && /^0x[0-9a-fA-F]*$/.test(x.message))) &&
    (x.attestation === undefined || (typeof x.attestation === 'string' && /^0x[0-9a-fA-F]*$/.test(x.attestation)))
  )
}

function load(account: string): readonly BridgeRecord[] {
  const key = account.toLowerCase()
  const hit = cache.get(key)
  if (hit) return hit
  let parsed: readonly BridgeRecord[] = EMPTY
  try {
    const raw = localStorage.getItem(KEY_PREFIX + key)
    if (raw) {
      const data: unknown = JSON.parse(raw)
      // Stored data is untrusted input: keep only well-formed records so a corrupted entry cannot reach a contract call.
      parsed = Array.isArray(data) ? (data as BridgeRecord[]).filter(isWellFormed) : EMPTY
    }
  } catch {
    parsed = EMPTY
  }
  cache.set(key, parsed)
  return parsed
}

function save(account: string, records: readonly BridgeRecord[]): void {
  const key = account.toLowerCase()
  cache.set(key, records)
  try {
    localStorage.setItem(KEY_PREFIX + key, JSON.stringify(records))
  } catch {
    // storage may be unavailable (private mode); the in-memory cache still serves this session
  }
  for (const l of listeners) l()
}

/** Insert or update a record, newest first. */
export function upsertRecord(record: BridgeRecord): void {
  const current = load(record.account)
  const exists = current.some((r) => r.id === record.id)
  const next = exists
    ? current.map((r) => (r.id === record.id ? record : r))
    : [record, ...current].slice(0, MAX_RECORDS)
  save(record.account, next)
  reportActivity('bridge', record.srcChainId, record.burnTx, record.account)
}

export function patchRecord(account: Address, id: Hex, patch: Partial<BridgeRecord>): BridgeRecord | undefined {
  const found = load(account).find((r) => r.id === id)
  if (!found) return undefined
  const updated = { ...found, ...patch }
  upsertRecord(updated)
  return updated
}

export function getRecords(account: Address | undefined): readonly BridgeRecord[] {
  return account ? load(account) : EMPTY
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useBridgeHistory(account: Address | undefined): readonly BridgeRecord[] {
  return useSyncExternalStore(
    subscribe,
    () => getRecords(account),
    () => EMPTY,
  )
}

export const STATUS_LABEL: Record<BridgeStatus, string> = {
  initiated: 'Initiated',
  attested: 'Circle Attested',
  minted: 'Minted',
  vaulted: 'Vault Deposited',
}

/** A transfer that still needs time or an action: waiting for Circle, or attested and waiting for the claim. */
export function isInFlight(record: BridgeRecord): boolean {
  return record.status === 'initiated' || record.status === 'attested'
}
