'use client'

/** Always visible in USDC mode so nobody mistakes it for the practice mode, or for mainnet. */
export function UsdcBadge({ label, isTestnet = true }: { label: string; isTestnet?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-400 bg-orange-50 px-2.5 py-1 font-mono text-[11px] font-bold text-orange-900" title={isTestnet ? 'Real USDC on a test network. It has no real-world value.' : 'Real USDC on a live network.'}>
      <span className="size-2 rounded-full bg-orange-500" aria-hidden />
      {label}
      {isTestnet && <span className="rounded bg-orange-200 px-1 text-[10px] uppercase">testnet</span>}
    </span>
  )
}
