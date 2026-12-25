'use client'

import { useSyncExternalStore } from 'react'
import { isAddress, isAddressEqual, parseAbi, type Address } from 'viem'
import { fetchTokenTransfers } from '@/lib/explorer'
import { BATCH_PAYMENT_ADDRESS, VAULT_ADDRESS } from '@/lib/networks'
import { fmtUsdc, shortAddress } from '@/lib/format'

export type Severity = 'info' | 'warning' | 'critical'

export interface Finding {
  id: string
  severity: Severity
  title: string
  detail: string
}

export interface ScanRow {
  address: Address
  amount: bigint
  name?: string
}

export interface ScanInput {
  /** The wallet paying: your wallet or a treasury. Its past payments are the baseline for spike and drop checks. */
  payer?: Address
  token: Address
  symbol: string
  rows: ScanRow[]
}

export interface Check {
  label: string
  /** true passed, false raised findings, 'unavailable' could not run. */
  state: true | false | 'unavailable'
}

export interface ScanResult {
  findings: Finding[]
  checks: Check[]
  hasCritical: boolean
  hasWarning: boolean
}

const DEAD = '0x000000000000000000000000000000000000dEaD' as const
const ZERO = '0x0000000000000000000000000000000000000000' as const
const blocklistAbi = parseAbi(['function isBlacklisted(address account) view returns (bool)'])

// A user-kept watchlist of addresses to always flag, stored in this browser.
const WATCH_KEY = 'arc-risk:watchlist:v1'
const listeners = new Set<() => void>()
let watchCache: readonly Address[] | undefined

export function getWatchlist(): readonly Address[] {
  if (watchCache) return watchCache
  try {
    const raw = localStorage.getItem(WATCH_KEY)
    watchCache = raw ? (JSON.parse(raw) as Address[]).filter((a) => isAddress(a, { strict: false })) : []
  } catch {
    watchCache = []
  }
  return watchCache
}

function setWatchlist(next: readonly Address[]) {
  watchCache = next
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify(next))
  } catch {
    // storage unavailable: the in-memory list still serves this session
  }
  for (const l of listeners) l()
}

export const addToWatchlist = (a: Address) => {
  if (!getWatchlist().some((x) => x.toLowerCase() === a.toLowerCase())) setWatchlist([...getWatchlist(), a])
}
export const removeFromWatchlist = (a: Address) => setWatchlist(getWatchlist().filter((x) => x.toLowerCase() !== a.toLowerCase()))

export function useWatchlist(): readonly Address[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    getWatchlist,
    () => [],
  )
}

const median = (values: bigint[]): bigint => {
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2n
}

interface Multicaller {
  multicall(args: { contracts: ReadonlyArray<{ address: Address; abi: typeof blocklistAbi; functionName: 'isBlacklisted'; args: readonly [Address] }>; allowFailure: true }): Promise<
    Array<{ status: 'success'; result: boolean } | { status: 'failure'; error: Error }>
  >
}

/**
 * Rule-based risk scan for a list of payments. These are transparent checks, not a machine-learning model:
 * duplicates, reserved addresses, the token issuer's own blocklist, your watchlist, and amounts that jump or
 * drop against what this wallet has paid the same recipient before.
 */
export async function scanPayments(client: Multicaller, input: ScanInput): Promise<ScanResult> {
  const findings: Finding[] = []
  const checks: Check[] = []
  const { rows, token, symbol, payer } = input
  const unit = (n: bigint) => `${fmtUsdc(n, 2)} ${symbol}`
  const who = (r: ScanRow) => (r.name ? `${r.name} (${shortAddress(r.address)})` : shortAddress(r.address))

  // 1. Duplicate recipients
  const seen = new Map<string, ScanRow[]>()
  for (const r of rows) seen.set(r.address.toLowerCase(), [...(seen.get(r.address.toLowerCase()) ?? []), r])
  const dupes = [...seen.values()].filter((g) => g.length > 1)
  for (const g of dupes) {
    findings.push({ id: `dup-${g[0].address}`, severity: 'warning', title: 'Duplicate wallet address', detail: `${shortAddress(g[0].address)} appears ${g.length} times, ${unit(g.reduce((s, r) => s + r.amount, 0n))} in total.` })
  }
  checks.push({ label: 'No duplicate addresses', state: dupes.length === 0 })

  // 2. Reserved or self-referential addresses
  const reserved: Array<[Address | undefined, string]> = [
    [ZERO, 'the zero address'],
    [DEAD, 'a burn address'],
    [token, 'the token contract itself'],
    [BATCH_PAYMENT_ADDRESS, 'the batch payment contract'],
    [VAULT_ADDRESS, 'the staking vault'],
  ]
  let reservedHit = false
  for (const r of rows) {
    const hit = reserved.find(([a]) => a && isAddressEqual(a, r.address))
    if (hit) {
      reservedHit = true
      findings.push({ id: `res-${r.address}`, severity: 'critical', title: 'Payment to a protocol address', detail: `${who(r)} is ${hit[1]}. Funds sent there would be lost.` })
    } else if (payer && isAddressEqual(payer, r.address)) {
      findings.push({ id: `self-${r.address}`, severity: 'warning', title: 'Paying yourself', detail: `${who(r)} is the paying wallet.` })
    }
  }
  checks.push({ label: 'No reserved or burn addresses', state: !reservedHit })

  // 3. Token issuer blocklist (Circle's own list, read onchain)
  try {
    const unique = [...new Map(rows.map((r) => [r.address.toLowerCase(), r.address])).values()]
    const res = await client.multicall({
      contracts: unique.map((a) => ({ address: token, abi: blocklistAbi, functionName: 'isBlacklisted' as const, args: [a] as const })),
      allowFailure: true,
    })
    if (res.every((x) => x.status === 'failure')) {
      checks.push({ label: `${symbol} issuer blocklist`, state: 'unavailable' })
    } else {
      let blocked = 0
      res.forEach((x, i) => {
        if (x.status === 'success' && x.result) {
          blocked += 1
          findings.push({ id: `bl-${unique[i]}`, severity: 'critical', title: `Blocklisted by the ${symbol} issuer`, detail: `${shortAddress(unique[i])} cannot receive ${symbol}. A strict batch would fail; a skip-failed batch would skip it.` })
        }
      })
      checks.push({ label: `${symbol} issuer blocklist`, state: blocked === 0 })
    }
  } catch {
    checks.push({ label: `${symbol} issuer blocklist`, state: 'unavailable' })
  }

  // 4. Your watchlist
  const watch = getWatchlist()
  const watched = rows.filter((r) => watch.some((w) => w.toLowerCase() === r.address.toLowerCase()))
  for (const r of watched) findings.push({ id: `watch-${r.address}`, severity: 'critical', title: 'On your watchlist', detail: `${who(r)} is on your own watchlist.` })
  checks.push({ label: 'Not on your watchlist', state: watched.length === 0 })

  // 5. Amounts against what this wallet has paid the same recipient before
  if (payer) {
    try {
      const transfers = await fetchTokenTransfers(payer, token, 500)
      const history = new Map<string, bigint[]>()
      let sentCount = 0
      for (const t of transfers) {
        if (t.from.toLowerCase() !== payer.toLowerCase() || !(BigInt(t.value) > 0n)) continue
        sentCount += 1
        const key = t.to.toLowerCase()
        const list = history.get(key) ?? []
        if (list.length < 12) list.push(BigInt(t.value))
        history.set(key, list)
      }
      let flagged = 0
      for (const r of rows) {
        const prev = history.get(r.address.toLowerCase())
        if (!prev || prev.length === 0) continue
        const m = median(prev)
        if (m === 0n) continue
        const pct = Number(((r.amount - m) * 100n) / m)
        if (r.amount * 10n >= m * 100n) {
          flagged += 1
          findings.push({ id: `spike-${r.address}-${r.amount}`, severity: 'critical', title: 'Very large jump from the usual amount', detail: `${who(r)}: ${unit(r.amount)} is ${pct >= 0 ? '+' : ''}${pct}% against a typical ${unit(m)} from this wallet.` })
        } else if (r.amount * 10n >= m * 30n) {
          flagged += 1
          findings.push({ id: `spike-${r.address}-${r.amount}`, severity: 'warning', title: 'Salary spike', detail: `${who(r)}: ${unit(r.amount)} is +${pct}% against a typical ${unit(m)}.` })
        } else if (r.amount * 2n <= m) {
          flagged += 1
          findings.push({ id: `drop-${r.address}-${r.amount}`, severity: 'warning', title: 'Salary drop', detail: `${who(r)}: ${unit(r.amount)} is ${pct}% against a typical ${unit(m)}.` })
        }
      }
      const fresh = rows.filter((r) => !history.has(r.address.toLowerCase()))
      if (sentCount >= 3 && fresh.length > 0) {
        findings.push({ id: 'new-recipients', severity: 'info', title: `${fresh.length} new recipient${fresh.length === 1 ? '' : 's'}`, detail: `No earlier ${symbol} payment from this wallet to ${fresh.slice(0, 3).map((r) => shortAddress(r.address)).join(', ')}${fresh.length > 3 ? ' and others' : ''}.` })
      }
      checks.push({ label: 'Amounts match payment history', state: sentCount === 0 ? 'unavailable' : flagged === 0 })
    } catch {
      checks.push({ label: 'Amounts match payment history', state: 'unavailable' })
    }
  }

  // 6. Outliers inside this batch
  if (rows.length >= 5) {
    const m = median(rows.map((r) => r.amount))
    const outliers = m > 0n ? rows.filter((r) => r.amount >= m * 5n) : []
    for (const r of outliers) findings.push({ id: `out-${r.address}-${r.amount}`, severity: 'warning', title: 'Much larger than the rest of this batch', detail: `${who(r)}: ${unit(r.amount)} against a batch median of ${unit(m)}.` })
    checks.push({ label: 'No outliers inside this batch', state: outliers.length === 0 })
  }

  const order: Record<Severity, number> = { critical: 0, warning: 1, info: 2 }
  findings.sort((a, b) => order[a.severity] - order[b.severity])
  return { findings, checks, hasCritical: findings.some((f) => f.severity === 'critical'), hasWarning: findings.some((f) => f.severity === 'warning') }
}
