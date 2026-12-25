'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { NetworkBinanceSmartChainTestnet } from '@web3icons/react'
import { Check, ChevronDown } from 'lucide-react'
import { BRIDGE_CHAINS, type BridgeChain } from '@/lib/networks'
import { ChainIcon } from './ui'

function TestnetBadge() {
  return (
    <span className="shrink-0 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-400" style={{ letterSpacing: '0.06em' }}>
      Testnet
    </span>
  )
}

/**
 * Shown so the list matches what people expect, but never selectable: Circle's CCTP supports BNB Chain for
 * USYC only, so there is no USDC route to or from it.
 */
const UNAVAILABLE = [{ key: 'bnb', name: 'BNB Chain Testnet', reason: 'No CCTP USDC route' }] as const

/** Compact dropdown listing the supported chains with icons, names and testnet badges. */
export function ChainSelect({
  label,
  value,
  otherId,
  disabled,
  onPick,
}: {
  label: string
  value: BridgeChain
  otherId: number
  disabled?: boolean
  onPick: (chain: BridgeChain) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    // Focus the selected option so keyboard users start where they are.
    listRef.current?.querySelector<HTMLButtonElement>('button[aria-selected="true"]')?.focus()
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      setOpen(false)
      buttonRef.current?.focus()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? items[index + 1] ?? items[0] : items[index - 1] ?? items[items.length - 1]
    next?.focus()
  }

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`${label}: ${value.name}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`flex min-h-11 w-full items-center gap-2 rounded-xl border bg-white/[0.04] px-3 text-left text-sm font-medium text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50 ${
          open ? 'border-sky-400/60 shadow-[0_0_18px_rgba(56,189,248,0.2)]' : 'border-white/10 hover:border-sky-500/40'
        }`}
      >
        <ChainIcon chainId={value.chainId} size={20} />
        <span className="min-w-0 flex-1 truncate">{value.name}</span>
        <ChevronDown className={`size-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={label}
          onKeyDown={onListKey}
          className="absolute left-0 z-30 mt-2 w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-sky-500/30 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur-md"
        >
          {BRIDGE_CHAINS.map((chain) => {
            const selected = chain.chainId === value.chainId
            const taken = chain.chainId === otherId
            return (
              <li key={chain.chainId} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={taken}
                  title={taken ? 'Already chosen on the other side' : undefined}
                  onClick={() => {
                    onPick(chain)
                    setOpen(false)
                    buttonRef.current?.focus()
                  }}
                  className={`flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-40 ${
                    selected ? 'bg-sky-400/10 text-sky-300' : 'text-slate-100 hover:bg-white/10 disabled:hover:bg-transparent'
                  }`}
                >
                  <ChainIcon chainId={chain.chainId} size={22} />
                  <span className="min-w-0 flex-1 truncate">{chain.name}</span>
                  <TestnetBadge />
                  {selected && <Check className="size-4 shrink-0" aria-hidden />}
                </button>
              </li>
            )
          })}
          {UNAVAILABLE.map((chain) => (
            <li key={chain.key} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected="false"
                aria-disabled="true"
                disabled
                title="Circle CCTP supports BNB Chain for USYC only, not USDC"
                className="flex min-h-11 w-full cursor-not-allowed items-center gap-2.5 rounded-xl px-3 text-left text-sm text-slate-500 opacity-70"
              >
                <NetworkBinanceSmartChainTestnet variant="mono" size={22} />
                <span className="min-w-0 flex-1 truncate">{chain.name}</span>
                <span className="shrink-0 rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                  {chain.reason}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
