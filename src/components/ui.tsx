'use client'

import type { ReactNode } from 'react'
import { NetworkArbitrumSepolia, NetworkArc, NetworkBase, NetworkEthereum, NetworkOptimismSepolia, TokenEURC, TokenUSDC } from '@web3icons/react'
import { ExternalLink } from 'lucide-react'
import { buildTxExplorerUrl } from '@/onchain-facts'
import type { BridgeStatus } from '@/lib/history'
import { STATUS_LABEL } from '@/lib/history'
import { shortHash } from '@/lib/format'

export function ChainIcon({ chainId, size = 22 }: { chainId: number; size?: number }) {
  switch (chainId) {
    case 421614:
      return <NetworkArbitrumSepolia variant="branded" size={size} />
    case 11155111:
      return <NetworkEthereum variant="branded" size={size} />
    case 84532:
      return <NetworkBase variant="branded" size={size} />
    case 5042002:
      return <NetworkArc variant="branded" size={size} />
    case 11155420:
      return <NetworkOptimismSepolia variant="branded" size={size} />
    default:
      return <span className="inline-block rounded-full bg-slate-600" style={{ width: size, height: size }} />
  }
}

export function UsdcIcon({ size = 20 }: { size?: number }) {
  return <TokenUSDC variant="branded" size={size} />
}

export function TokenIcon({ token, size = 20 }: { token: 'USDC' | 'EURC'; size?: number }) {
  return token === 'EURC' ? <TokenEURC variant="branded" size={size} /> : <TokenUSDC variant="branded" size={size} />
}

const STATUS_STYLE: Record<BridgeStatus, string> = {
  initiated: 'border-sky-400/40 bg-sky-400/10 text-sky-200',
  attested: 'border-violet-400/40 bg-violet-400/10 text-violet-200',
  minted: 'border-green-400/30 bg-green-400/10 text-green-200',
  vaulted: 'border-green-400/60 bg-green-400/15 text-green-300 shadow-[0_0_14px_rgba(74,222,128,0.3)]',
}

export function StatusBadge({ status }: { status: BridgeStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-xs font-semibold ${STATUS_STYLE[status]}`}>
      <span className="size-1.5 rounded-full bg-current" />
      {STATUS_LABEL[status]}
    </span>
  )
}

/** Small mint metric badge used for APY and bonus values. */
export function MetricBadge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-green-400/40 bg-green-400/10 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-green-300 shadow-[0_0_14px_rgba(74,222,128,0.2)]">
      {children}
    </span>
  )
}

export function TxLink({ chainId, hash, label }: { chainId: number; hash: string; label?: string }) {
  return (
    <a
      href={buildTxExplorerUrl(chainId, hash)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-xs font-medium tabular-nums text-slate-300 underline-offset-2 transition hover:text-sky-300 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
    >
      {label ?? shortHash(hash)}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <span className={`inline-block animate-pulse rounded-md bg-white/10 ${className}`} aria-hidden />
}
