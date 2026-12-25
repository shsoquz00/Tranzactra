'use client'

import { erc20Abi, isAddressEqual, parseEventLogs, type Address, type Hex } from 'viem'
import type { PayoutEvent } from '@/hooks/usePayoutHistory'
import { STABLE_DECIMALS, ARC, tokenAddress } from '@/lib/networks'
import type { Payroll } from '@/lib/payroll'
import { formatUnitsFixed } from '@/onchain-money'

export type TokenName = 'USDC' | 'EURC' | 'Other'

export function tokenName(token: Address): TokenName {
  if (isAddressEqual(token, ARC.usdc)) return 'USDC'
  const eurc = tokenAddress(ARC, 'EURC')
  if (eurc && isAddressEqual(token, eurc)) return 'EURC'
  return 'Other'
}

/** Plain decimal text with no grouping, safe for spreadsheets. */
export const plainAmount = (raw: bigint) => formatUnitsFixed(raw, STABLE_DECIMALS, STABLE_DECIMALS)

/** Local-time month key, for example "2026-11". */
export function monthKey(tsSeconds: number): string {
  const d = new Date(tsSeconds * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export const monthLabel = (key: string) => {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString([], { month: 'short', year: 'numeric' })
}

export interface MonthBucket {
  key: string
  label: string
  total: bigint
  batches: number
  recipients: number
}

/** The last `count` calendar months for one token, oldest first, with empty months included. */
export function monthlyBuckets(events: readonly PayoutEvent[], token: TokenName, count = 6, nowMs = Date.now()): MonthBucket[] {
  const now = new Date(nowMs)
  const buckets: MonthBucket[] = []
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    buckets.push({ key, label: d.toLocaleDateString([], { month: 'short' }), total: 0n, batches: 0, recipients: 0 })
  }
  for (const e of events) {
    if (tokenName(e.token) !== token) continue
    const bucket = buckets.find((b) => b.key === monthKey(e.ts))
    if (!bucket) continue
    bucket.total += BigInt(e.total)
    bucket.batches += 1
    bucket.recipients += e.paid
  }
  return buckets
}

export const totalFor = (events: readonly PayoutEvent[], token: TokenName) =>
  events.filter((e) => tokenName(e.token) === token).reduce((sum, e) => sum + BigInt(e.total), 0n)

const csvCell = (value: string | number) => {
  const text = String(value)
  // Guard against spreadsheet formula injection from user-typed names, then quote when needed.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export const toCsv = (rows: ReadonlyArray<ReadonlyArray<string | number>>) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n'

const isoDate = (ts: number) => new Date(ts * 1000).toISOString()

/** One row per batch payment. */
export function summaryCsv(events: readonly PayoutEvent[]): string {
  return toCsv([
    ['Date (UTC)', 'Month', 'Asset', 'Transaction', 'Paid from', 'Recipients submitted', 'Recipients paid', 'Total paid'],
    ...events.map((e) => [isoDate(e.ts), monthKey(e.ts), tokenName(e.token), e.tx, e.payer, e.recipientCount, e.paid, plainAmount(BigInt(e.total))]),
  ])
}

interface ReceiptClient {
  getTransactionReceipt(args: { hash: Hex }): Promise<{ logs: Array<{ address: Address; topics: readonly Hex[]; data: Hex }> }>
}

/** One row per recipient payment, read from the token transfers inside each batch transaction. */
export async function detailedCsv(client: ReceiptClient, events: readonly PayoutEvent[], payrolls: readonly Payroll[]): Promise<string> {
  const people = new Map<string, { name: string; role: string }>()
  for (const p of payrolls) for (const r of p.recipients) people.set(r.address.toLowerCase(), { name: r.name, role: r.role })
  const rows: Array<Array<string | number>> = [['Date (UTC)', 'Month', 'Asset', 'Transaction', 'Recipient wallet', 'Name', 'Role', 'Amount']]
  for (const e of events) {
    const receipt = await client.getTransactionReceipt({ hash: e.tx })
    const transfers = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs as never })
    for (const t of transfers) {
      if (!isAddressEqual(t.address, e.token) || !isAddressEqual(t.args.from, e.payer)) continue
      const who = people.get(t.args.to.toLowerCase())
      rows.push([isoDate(e.ts), monthKey(e.ts), tokenName(e.token), e.tx, t.args.to, who?.name ?? '', who?.role ?? '', plainAmount(t.args.value)])
    }
  }
  return toCsv(rows)
}

export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** A self-contained printable page; the browser's print dialog can save it as a PDF. */
export function reportHtml(title: string, events: readonly PayoutEvent[]): string {
  const totals = (['USDC', 'EURC'] as const).map((t) => `${plainAmount(totalFor(events, t))} ${t}`).join(' &middot; ')
  const rows = events
    .map(
      (e) =>
        `<tr><td>${esc(new Date(e.ts * 1000).toLocaleString())}</td><td>${tokenName(e.token)}</td><td class="n">${e.paid}/${e.recipientCount}</td><td class="n">${plainAmount(BigInt(e.total))}</td><td class="m">${esc(e.tx)}</td></tr>`,
    )
    .join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:14px/1.5 system-ui,sans-serif;color:#0f172a;margin:32px}h1{font-size:20px;margin:0 0 4px}p{color:#475569;margin:0 0 16px}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #e2e8f0;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f1f5f9;font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.n{text-align:right;font-variant-numeric:tabular-nums}.m{font:11px ui-monospace,monospace;word-break:break-all}
</style></head><body><h1>${esc(title)}</h1><p>${events.length} batch payment${events.length === 1 ? '' : 's'} on Arc Testnet &middot; ${totals}</p>
<table><thead><tr><th>Date</th><th>Asset</th><th>Paid</th><th>Total</th><th>Transaction</th></tr></thead><tbody>${rows}</tbody></table></body></html>`
}
