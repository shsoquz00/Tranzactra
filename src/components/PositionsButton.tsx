'use client'

import { LockKeyhole } from 'lucide-react'
import { useVaultData } from '@/hooks/useVaultData'

/** Header icon button (styled like History) that opens the vault positions popup. */
export function PositionsButton({ onClick, labelAlways = false }: { onClick: () => void; labelAlways?: boolean }) {
  const vault = useVaultData()
  const active = vault.positions.filter((p) => !p.withdrawn).length
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={active > 0 ? `Your positions, ${active} active` : 'Your positions'}
      className="relative inline-flex min-h-10 items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 font-mono text-sm font-medium text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
    >
      <LockKeyhole className="size-4" aria-hidden />
      <span className={labelAlways ? undefined : 'hidden sm:inline'}>Positions</span>
      {active > 0 && (
        <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-sky-400 font-mono text-[11px] font-bold text-slate-950 shadow-[0_0_12px_rgba(56,189,248,0.6)]">
          {active}
        </span>
      )}
    </button>
  )
}
