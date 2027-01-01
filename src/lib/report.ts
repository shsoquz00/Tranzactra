'use client'

import { resolveApiBase } from '@/predict/api'
import type { Address } from 'viem'

/**
 * Tells the Predict.live server which wallet sent a bridge or swap transaction, so the admin dashboard can list it.
 * Only the chain, transaction hash and wallet are sent. The server reads the transaction itself, so no amount comes from here.
 * It runs quietly: a failure never reaches the user, and a report that did not go through is retried on a later visit.
 */
const KEY = 'arc-activity:reported:v1'
const MAX_KEPT = 400
const base = resolveApiBase(process.env.NEXT_PUBLIC_PREDICT_API_URL)
const inFlight = new Set<string>()

function readDone(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export function reportActivity(kind: 'bridge' | 'swap', chainId: number, tx: string | undefined, account: Address | undefined): void {
  if (!tx || !account || !/^0x[0-9a-fA-F]{64}$/.test(tx)) return
  const id = `${chainId}:${tx.toLowerCase()}:${account.toLowerCase()}`
  if (inFlight.has(id) || readDone().includes(id)) return
  inFlight.add(id)
  void fetch(`${base}/activity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, chainId, tx, address: account }),
    signal: AbortSignal.timeout(8_000),
  })
    .then((res) => {
      if (!res.ok) return
      try {
        localStorage.setItem(KEY, JSON.stringify([...readDone(), id].slice(-MAX_KEPT)))
      } catch {
        // storage blocked: the server ignores repeats, so a later retry is harmless
      }
    })
    .catch(() => undefined)
    .finally(() => inFlight.delete(id))
}
