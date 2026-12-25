'use client'

import { useSyncExternalStore } from 'react'
import { erc20Abi, getAddress, isAddress, type Address } from 'viem'
import type { Config } from 'wagmi'
import { readContract } from 'wagmi/actions'
import { withTimeout } from './withTimeout'

/** A custom testnet token the user pinned so its balance is shown next to the defaults. */
export interface Pin {
  chainId: number
  address: Address
  symbol: string
  decimals: number
}

const KEY = (account: string) => `tranzactra:pins:v1:${account.toLowerCase()}`
const EMPTY: readonly Pin[] = []
const cache = new Map<string, readonly Pin[]>()
const listeners = new Set<() => void>()

const isPin = (p: unknown): p is Pin => {
  if (typeof p !== 'object' || p === null) return false
  const r = p as Record<string, unknown>
  return typeof r.chainId === 'number' && typeof r.address === 'string' && isAddress(r.address) && typeof r.symbol === 'string' && typeof r.decimals === 'number' && r.decimals >= 0 && r.decimals <= 36
}

function read(account: string): readonly Pin[] {
  const hit = cache.get(account.toLowerCase())
  if (hit) return hit
  let pins: readonly Pin[] = EMPTY
  try {
    const raw = localStorage.getItem(KEY(account))
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (Array.isArray(parsed)) pins = parsed.filter(isPin).slice(0, 20)
  } catch {
    pins = EMPTY
  }
  cache.set(account.toLowerCase(), pins)
  return pins
}

function write(account: string, pins: readonly Pin[]) {
  cache.set(account.toLowerCase(), pins)
  try {
    localStorage.setItem(KEY(account), JSON.stringify(pins))
  } catch {
    /* storage full or blocked: the pin still works for this session */
  }
  listeners.forEach((l) => l())
}

export const pinKey = (p: Pin) => `${p.chainId}:${p.address.toLowerCase()}`

export function addPin(account: string, pin: Pin): void {
  const current = read(account)
  if (current.some((p) => pinKey(p) === pinKey(pin))) return
  write(account, [...current, pin].slice(-20))
}

export function removePin(account: string, pin: Pin): void {
  write(account, read(account).filter((p) => pinKey(p) !== pinKey(pin)))
}

export function usePins(account: string | undefined): readonly Pin[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => (account ? read(account) : EMPTY),
    () => EMPTY,
  )
}

/** Confirm the address really is a token on that chain and read its symbol and decimals. Throws a readable message when it is not. */
export async function verifyToken(config: Config, chainId: number, rawAddress: string, label?: string): Promise<Pin> {
  if (!isAddress(rawAddress, { strict: false })) throw new Error('That is not a valid contract address.')
  const address = getAddress(rawAddress.toLowerCase())
  try {
    const [decimals, symbol] = await withTimeout(
      Promise.all([
        readContract(config, { address, abi: erc20Abi, functionName: 'decimals', chainId: chainId }),
        readContract(config, { address, abi: erc20Abi, functionName: 'symbol', chainId: chainId }).catch(() => ''),
      ]),
      12_000,
    )
    const clean = (label?.trim() || symbol || 'TOKEN').replace(/[^\w.$-]/g, '').slice(0, 12) || 'TOKEN'
    return { chainId, address, symbol: clean, decimals: Number(decimals) }
  } catch {
    throw new Error('Could not read a token at that address on this chain. Check the chain and address, or try again if the node is slow.')
  }
}
