'use client'

import { useSyncExternalStore } from 'react'
import type { Address, Hex } from 'viem'
import { checkRows, emptyRow, isPayable, type PayRow } from './batch'
import type { TokenSymbol } from './networks'

/** One saved recipient. Every field is the text the user typed, so edits round-trip exactly. */
export interface PayrollRecipient {
  name: string
  address: string
  role: string
  amount: string
}

export type PayrollRunStatus = 'paid' | 'failed' | 'skipped'

export interface PayrollRun {
  at: number
  /** Month the run covers, for example "Dec 2026", or "Manual" for an off-schedule run. */
  period: string
  status: PayrollRunStatus
  tx?: Hex
  paid: number
  /** Amount actually paid, in token base units (decimal string). */
  total: string
  skipped: number
  error?: string
}

export interface Payroll {
  id: string
  account: Address
  name: string
  token: TokenSymbol
  recipients: PayrollRecipient[]
  /** Day of the month, 1 to 28. 0 means the last day of the month. */
  day: number
  /** Local time, "HH:MM". */
  time: string
  status: 'active' | 'paused'
  skipFailed: boolean
  /** How many monthly runs the user pre-approved when saving (informational). */
  allowanceCycles: number
  /** Next scheduled run, epoch milliseconds, in the browser's time zone. */
  nextRunAt: number
  createdAt: number
  runs: PayrollRun[]
}

export const MAX_RUN_HISTORY = 24
export const DEFAULT_TIME = '10:00'

/** First scheduled moment strictly after `fromMs`, using the browser's local time zone. */
export function nextRunAfter(day: number, time: string, fromMs: number): number {
  const [h = 10, m = 0] = time.split(':').map((part) => Number.parseInt(part, 10))
  const from = new Date(fromMs)
  for (let i = 0; i < 3; i += 1) {
    const month = from.getMonth() + i
    const dayOfMonth = day === 0 ? new Date(from.getFullYear(), month + 1, 0).getDate() : day
    const candidate = new Date(from.getFullYear(), month, dayOfMonth, h, m, 0, 0).getTime()
    if (candidate > fromMs) return candidate
  }
  return fromMs + 31 * 24 * 3600 * 1000
}

const ordinal = (n: number) => {
  const rem = n % 100
  if (rem >= 11 && rem <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

export const describeSchedule = (p: Pick<Payroll, 'day' | 'time'>) =>
  `Monthly on ${p.day === 0 ? 'the last day' : `the ${ordinal(p.day)}`} at ${p.time}`

export const formatWhen = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
export const periodLabel = (ms: number) => new Date(ms).toLocaleDateString([], { month: 'short', year: 'numeric' })

export const isDue = (p: Payroll, now: number) => p.status === 'active' && p.nextRunAt <= now

export const toPayRows = (recipients: readonly PayrollRecipient[]): PayRow[] => recipients.map((r) => emptyRow(r))

/** Counts and totals for a saved roster, using the same validation as the one-off batch. */
export function summarize(recipients: readonly PayrollRecipient[]) {
  const checked = checkRows(toPayRows(recipients))
  const active = checked.filter((c) => !c.empty)
  const good = checked.filter(isPayable)
  return {
    checked,
    good,
    activeCount: active.length,
    errorCount: active.length - good.length,
    total: good.reduce((sum, c) => sum + c.amount, 0n),
  }
}

// --- Storage: one list per wallet, kept in this browser only ---------------------------------------------------

const KEY_PREFIX = 'arc-payroll:v1:'
const EMPTY: readonly Payroll[] = []
const cache = new Map<string, readonly Payroll[]>()
const listeners = new Set<() => void>()

function isWellFormed(p: unknown): p is Payroll {
  if (typeof p !== 'object' || p === null) return false
  const x = p as Record<string, unknown>
  return (
    typeof x.id === 'string' &&
    typeof x.name === 'string' &&
    (x.token === 'USDC' || x.token === 'EURC') &&
    Array.isArray(x.recipients) &&
    (x.recipients as unknown[]).every((r) => typeof r === 'object' && r !== null && typeof (r as Record<string, unknown>).address === 'string' && typeof (r as Record<string, unknown>).amount === 'string') &&
    typeof x.day === 'number' &&
    typeof x.time === 'string' &&
    typeof x.nextRunAt === 'number' &&
    Array.isArray(x.runs)
  )
}

function load(account: string): readonly Payroll[] {
  const key = account.toLowerCase()
  const hit = cache.get(key)
  if (hit) return hit
  let parsed: readonly Payroll[] = EMPTY
  try {
    const raw = localStorage.getItem(KEY_PREFIX + key)
    if (raw) {
      const data: unknown = JSON.parse(raw)
      parsed = Array.isArray(data) ? (data as Payroll[]).filter(isWellFormed) : EMPTY
    }
  } catch {
    parsed = EMPTY
  }
  cache.set(key, parsed)
  return parsed
}

function save(account: string, list: readonly Payroll[]): void {
  const key = account.toLowerCase()
  cache.set(key, list)
  try {
    localStorage.setItem(KEY_PREFIX + key, JSON.stringify(list))
  } catch {
    // storage may be unavailable (private mode); the in-memory copy still serves this session
  }
  for (const l of listeners) l()
}

export function upsertPayroll(payroll: Payroll): void {
  const current = load(payroll.account)
  const exists = current.some((p) => p.id === payroll.id)
  save(payroll.account, exists ? current.map((p) => (p.id === payroll.id ? payroll : p)) : [payroll, ...current])
}

export function patchPayroll(account: Address, id: string, patch: (p: Payroll) => Payroll): void {
  const found = load(account).find((p) => p.id === id)
  if (found) upsertPayroll(patch(found))
}

export function deletePayroll(account: Address, id: string): void {
  save(account, load(account).filter((p) => p.id !== id))
}

export const recordRun = (p: Payroll, run: PayrollRun): Payroll => ({ ...p, runs: [run, ...p.runs].slice(0, MAX_RUN_HISTORY) })

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function usePayrolls(account: Address | undefined): readonly Payroll[] {
  return useSyncExternalStore(
    subscribe,
    () => (account ? load(account) : EMPTY),
    () => EMPTY,
  )
}
