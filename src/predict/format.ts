export const usd = (n: number | null | undefined, digits = 2): string =>
  n === null || n === undefined ? '--' : `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`

export const points = (n: number | null | undefined): string => (n === null || n === undefined ? '--' : n.toLocaleString('en-US'))

export function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export const minutes = (durationS: number): string => `${durationS / 60}m`

export function timeOfDay(ms: number | null | undefined): string {
  if (!ms) return '--'
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function dateTime(ms: number | null | undefined): string {
  if (!ms) return '--'
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export const pct = (v: number | null | undefined, digits = 0): string => (v === null || v === undefined ? '--' : `${(v * 100).toFixed(digits)}%`)

/** What a winning prediction of `stake` on a side would pay, given the pools as they are now (an estimate: pools move until the lock). */
export function estimatePayout(stake: number, sidePool: number, otherPool: number, feeBps: number): number {
  const distributable = Math.floor((otherPool * (10_000 - feeBps)) / 10_000)
  const winPool = sidePool + stake
  return stake + Math.floor((stake * distributable) / winPool)
}

export const VOID_TEXT: Record<string, string> = {
  no_bets: 'No predictions',
  one_sided: 'Nobody took the other side',
  no_entry_price: 'No live price at the lock',
  no_exit_price: 'No live price at the end',
}
