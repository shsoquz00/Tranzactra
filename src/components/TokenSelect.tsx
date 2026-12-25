'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { TokenIcon } from './ui'
import { TOKEN_SYMBOLS, tokenAddress, type BridgeChain, type TokenSymbol } from '@/lib/networks'

const NAMES: Record<TokenSymbol, string> = { USDC: 'USD Coin', EURC: 'Euro Coin' }

/** Compact USDC / EURC dropdown. A token is disabled when it has no address on the source chain. */
export function TokenSelect({
  value,
  chain,
  disabled,
  onPick,
}: {
  value: TokenSymbol
  chain: BridgeChain
  disabled?: boolean
  onPick: (token: TokenSymbol) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !rootRef.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Token: ${value}`}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-10 items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 font-mono text-sm font-semibold text-white transition hover:border-sky-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-50"
      >
        <TokenIcon token={value} size={20} />
        {value}
        <ChevronDown className={`size-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>

      {open && (
        <ul role="listbox" aria-label="Token" className="absolute right-0 z-30 mt-2 w-60 overflow-hidden rounded-2xl border border-sky-500/30 bg-slate-900/95 p-1 shadow-2xl backdrop-blur-md">
          {TOKEN_SYMBOLS.map((token) => {
            const available = !!tokenAddress(chain, token)
            const selected = token === value
            return (
              <li key={token} role="option" aria-selected={selected} aria-disabled={!available}>
                <button
                  type="button"
                  disabled={!available}
                  onClick={() => {
                    onPick(token)
                    setOpen(false)
                  }}
                  className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-45 ${
                    selected ? 'bg-sky-400/10 text-sky-300' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <TokenIcon token={token} size={22} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono font-semibold">{token}</span>
                    <span className="block text-[11px] text-slate-500">{available ? NAMES[token] : `Not available on ${chain.name}`}</span>
                  </span>
                  {selected && <Check className="size-4" aria-hidden />}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
