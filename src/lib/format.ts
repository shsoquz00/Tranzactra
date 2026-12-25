import { formatUnits } from 'viem'
import { USDC_DECIMALS } from '@/onchain-facts'
import { formatUnitsFixed, parseUsdc } from '@/onchain-money'

/** Parse a user-typed USDC amount; null when empty, invalid, or over-precise. */
export function tryParseUsdc(value: string): bigint | null {
  if (!value || value === '.') return null
  try {
    return parseUsdc(value)
  } catch {
    return null
  }
}

/** Format USDC base units with grouping and fixed decimals (truncated, never rounded up). */
/** Balance as text: 6-decimal stablecoins use fmtUsdc, anything else (such as 18-decimal ETH) shows six decimals. Never rounds up. */
export function fmtAssetBalance(raw: bigint | undefined, decimals: number): string {
  if (raw === undefined) return '--'
  if (decimals === 6) return fmtUsdc(raw, 4)
  const [whole, fraction = ''] = formatUnits(raw, decimals).split('.')
  return `${whole}.${fraction.slice(0, 6).padEnd(6, '0')}`
}

export function fmtUsdc(raw: bigint | undefined, fractionDigits = 2): string {
  if (raw === undefined) return '--'
  const fixed = formatUnitsFixed(raw, USDC_DECIMALS, fractionDigits)
  const [whole, fraction] = fixed.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction ? `${grouped}.${fraction}` : grouped
}

export const shortHash = (hash: string) => `${hash.slice(0, 6)}...${hash.slice(-4)}`

export const shortAddress = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`

export function timeAgo(timestampMs: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - timestampMs) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

/** bps -> "5.00%" */
export const fmtBps = (bps: number) => `${(bps / 100).toFixed(2)}%`

/** Digits-only decimal input sanitizer with at most 6 fractional digits. */
export function sanitizeAmountInput(value: string): string | null {
  const cleaned = value.replace(/,/g, '')
  if (cleaned === '') return ''
  if (!/^\d*\.?\d*$/.test(cleaned)) return null
  const [, fraction] = cleaned.split('.')
  if (fraction !== undefined && fraction.length > USDC_DECIMALS) return null
  return cleaned
}
