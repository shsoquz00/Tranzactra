'use client'

import { useSyncExternalStore } from 'react'
import { isAddress, type Address, type Hex } from 'viem'
import { arbitrumSepolia, arcTestnet, baseSepolia, sepolia } from 'viem/chains'
import { getUsdc } from '@/onchain-facts'
import { reportActivity } from './report'

/**
 * Universal Swap & Bridge (testnet only). This module keeps its own chain list and its own history log so it never
 * touches the CCTP bridge flow. Swaps run on Arc Testnet only; bridges move USDC or EURC between four testnets.
 */
export type UToken = 'USDC' | 'EURC'
export const U_TOKENS: readonly UToken[] = ['USDC', 'EURC']
export const U_DECIMALS = 6

export interface UChain {
  chainId: number
  name: string
  short: string
  /** Chain identifier used by Circle's App Kit. */
  kitChain: string
  usdc: Address
  eurc?: Address
}

const asAddress = (value: string | undefined): Address | undefined => (value && isAddress(value, { strict: false }) ? (value) : undefined)

const EURC_BY_CHAIN: Record<number, Address | undefined> = {
  [arcTestnet.id]: asAddress(process.env.NEXT_PUBLIC_EURC_ARC_TESTNET),
  [sepolia.id]: asAddress(process.env.NEXT_PUBLIC_EURC_ETHEREUM_SEPOLIA),
  [baseSepolia.id]: asAddress(process.env.NEXT_PUBLIC_EURC_BASE_SEPOLIA),
}

const make = (chainId: number, name: string, short: string, kitChain: string): UChain => {
  const usdc = getUsdc(chainId)?.address
  if (!usdc) throw new Error(`No USDC address registered for chain ${chainId}`)
  return { chainId, name, short, kitChain, usdc: usdc as Address, eurc: EURC_BY_CHAIN[chainId] }
}

export const U_CHAINS: readonly UChain[] = [
  make(arcTestnet.id, 'Arc Testnet', 'Arc', 'Arc_Testnet'),
  make(baseSepolia.id, 'Base Sepolia', 'Base', 'Base_Sepolia'),
  make(arbitrumSepolia.id, 'Arbitrum Sepolia', 'Arbitrum', 'Arbitrum_Sepolia'),
  make(sepolia.id, 'Ethereum Sepolia', 'Ethereum', 'Ethereum_Sepolia'),
]

export const getUChain = (chainId: number) => U_CHAINS.find((c) => c.chainId === chainId)
export const uTokenAddress = (chain: UChain, token: UToken): Address | undefined => (token === 'USDC' ? chain.usdc : chain.eurc)
export const uTokensOn = (chain: UChain): UToken[] => U_TOKENS.filter((t) => !!uTokenAddress(chain, t))

export type RouteMode = 'swap' | 'bridge' | 'none' | 'unsupported'

/** What a from/to pair means. Swaps need the same chain and Arc Testnet; bridges need the same token. */
export function routeMode(from: UChain, to: UChain, tokenIn: UToken, tokenOut: UToken): { mode: RouteMode; reason?: string } {
  if (from.chainId === to.chainId) {
    if (tokenIn === tokenOut) return { mode: 'none', reason: 'Pick a different token or a different destination chain.' }
    if (from.chainId !== arcTestnet.id) return { mode: 'unsupported', reason: 'On testnets, Circle swap routes cover Arc Testnet only.' }
    return { mode: 'swap' }
  }
  if (tokenIn !== tokenOut) {
    return { mode: 'unsupported', reason: 'A swap and a bridge in one step is not available on testnet. Bridge first, then swap on Arc Testnet.' }
  }
  return { mode: 'bridge' }
}

/** Plain-text name for explorers and logs. */
export const routeLabel = (mode: RouteMode, from: UChain, to: UChain, tokenIn: UToken, tokenOut: UToken) =>
  mode === 'swap' ? `Swap ${tokenIn} to ${tokenOut} on ${from.name}` : `Bridge ${tokenIn} from ${from.name} to ${to.name}`

// ---- History (own store, separate from the CCTP bridge log) -------------------------------------------------------

export type URecordStatus = 'pending' | 'completed' | 'failed'

export interface URecord {
  id: string
  account: Address
  kind: 'swap' | 'bridge'
  fromChainId: number
  toChainId: number
  tokenIn: UToken
  tokenOut: UToken
  /** Input amount in base units (decimal string). */
  amountIn: string
  amountOut?: string
  status: URecordStatus
  tx?: Hex
  explorerUrl?: string
  /** Where the request came from. */
  source: 'page' | 'agent'
  createdAt: number
}

const KEY_PREFIX = 'arc-universal:history:v1:'
const MAX_RECORDS = 40
const EMPTY: readonly URecord[] = []
const cache = new Map<string, readonly URecord[]>()
const listeners = new Set<() => void>()

const isRecord = (r: unknown): r is URecord => {
  if (typeof r !== 'object' || r === null) return false
  const x = r as Record<string, unknown>
  return typeof x.id === 'string' && (x.kind === 'swap' || x.kind === 'bridge') && typeof x.fromChainId === 'number' && typeof x.amountIn === 'string' && /^\d+$/.test(x.amountIn)
}

function load(account: string): readonly URecord[] {
  const key = account.toLowerCase()
  const hit = cache.get(key)
  if (hit) return hit
  let parsed: readonly URecord[] = EMPTY
  try {
    const raw = localStorage.getItem(KEY_PREFIX + key)
    const data: unknown = raw ? JSON.parse(raw) : undefined
    if (Array.isArray(data)) parsed = (data as unknown[]).filter(isRecord)
  } catch {
    parsed = EMPTY
  }
  cache.set(key, parsed)
  return parsed
}

function save(account: string, records: readonly URecord[]) {
  const key = account.toLowerCase()
  cache.set(key, records)
  try {
    localStorage.setItem(KEY_PREFIX + key, JSON.stringify(records))
  } catch {
    // storage full or blocked: the in-memory copy still serves this session
  }
  listeners.forEach((l) => l())
}

export function upsertURecord(record: URecord) {
  const list = load(record.account)
  const next = [record, ...list.filter((r) => r.id !== record.id)].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_RECORDS)
  save(record.account, next)
  reportActivity(record.kind, record.fromChainId, record.tx, record.account)
}

export function patchURecord(account: Address, id: string, patch: Partial<URecord>) {
  const next = load(account).map((r) => (r.id === id ? { ...r, ...patch } : r))
  save(account, next)
  const updated = next.find((r) => r.id === id)
  if (updated) reportActivity(updated.kind, updated.fromChainId, updated.tx, account)
}

/** The saved records of one wallet, for the one-time activity backfill. */
export const getURecords = (account: Address): readonly URecord[] => load(account)

export function useUniversalHistory(account: Address | undefined): readonly URecord[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (account ? load(account) : EMPTY),
    () => EMPTY,
  )
}
