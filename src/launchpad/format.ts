import { formatUnits } from 'viem'
import { TOKEN_DECIMALS, USDC_DECIMALS } from './chain'

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

/** Compact dollars: $1.2K, $3.4M. */
export function fmtUsd(value: number): string {
  if (!Number.isFinite(value)) return '$0'
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`
  if (value >= 10_000) return `$${(value / 1_000).toFixed(1)}K`
  if (value >= 100) return `$${value.toFixed(0)}`
  return `$${value.toFixed(2)}`
}

const SUB = '₀₁₂₃₄₅₆₇₈₉'
/** Tiny prices stay readable: 0.000000158 shows as 0.0₆158. */
export function fmtPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0'
  if (price >= 0.01) return price.toFixed(4)
  const fixed = price.toFixed(12)
  const zeros = /^0\.(0*)/.exec(fixed)?.[1].length ?? 0
  const digits = fixed.slice(2 + zeros).replace(/0+$/, '').slice(0, 4) || '0'
  return zeros > 2 ? `0.0${String(zeros).split('').map((d) => SUB[Number(d)]).join('')}${digits}` : `0.${'0'.repeat(zeros)}${digits}`
}

export function fmtTokens(raw: bigint): string {
  const n = Number(formatUnits(raw, TOKEN_DECIMALS))
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return n.toFixed(2)
}

export const fmtUsdcRaw = (raw: bigint, digits = 2): string => Number(formatUnits(raw, USDC_DECIMALS)).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ms) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
