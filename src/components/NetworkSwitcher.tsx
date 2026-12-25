'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Globe, RefreshCw } from 'lucide-react'
import { useAccount, useSwitchChain } from 'wagmi'
import { ChainIcon } from './ui'
import { RPC_DOT, RPC_LABEL, useRpcHealth } from '@/hooks/useRpcHealth'
import { PORTFOLIO_CHAINS } from '@/hooks/usePortfolioAssets'
import { getBridgeChain } from '@/lib/networks'
import { getChain } from '@/onchain-facts'

/** Header control showing the wallet's network and switching it to any supported chain. */
export function NetworkSwitcher() {
  const { isConnected, chainId } = useAccount()
  const { switchChain, isPending, variables } = useSwitchChain()
  const { health, isChecking, recheck } = useRpcHealth()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = chainId !== undefined ? getBridgeChain(chainId) : undefined
  const supported = !!current
  let label = 'Not connected'
  if (isConnected && chainId !== undefined) label = current?.name ?? getChain(chainId)?.name ?? 'Unsupported network'

  const currentHealth = chainId !== undefined ? health?.[chainId] : undefined
  const ring = !isConnected
    ? 'border-white/10'
    : !supported
      ? 'border-amber-400/50 shadow-[0_0_16px_rgba(251,191,36,0.25)]'
      : currentHealth?.status === 'down'
        ? 'border-red-400/50 shadow-[0_0_16px_rgba(248,113,113,0.3)]'
        : currentHealth?.status === 'slow'
          ? 'border-amber-400/50 shadow-[0_0_16px_rgba(251,191,36,0.25)]'
          : 'border-green-400/40 shadow-[0_0_16px_rgba(74,222,128,0.25)]'

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-label={`Network: ${label}`}
        aria-expanded={open}
        title={isConnected ? `${label}. Switch network and check RPC health` : 'Check RPC health. Connect a wallet to switch networks.'}
        onClick={() => setOpen((v) => !v)}
        className={`flex size-10 shrink-0 items-center justify-center gap-0.5 rounded-full border bg-white/5 text-slate-100 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 sm:w-auto sm:gap-1.5 sm:px-3 ${ring}`}
      >
        {isConnected && chainId !== undefined ? <ChainIcon chainId={chainId} size={18} /> : <Globe className="size-[18px] text-slate-400" aria-hidden />}
        <ChevronDown className={`size-3 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur-md">
        <ul role="listbox" aria-label="Test networks">
          {PORTFOLIO_CHAINS.map((chain) => {
            const active = chain.chainId === chainId
            const h = health?.[chain.chainId]
            const switching = isPending && variables?.chainId === chain.chainId
            return (
              <li key={chain.chainId} role="option" aria-selected={active}>
                <button
                  type="button"
                  disabled={active || isPending || !isConnected}
                  onClick={() =>
                    switchChain(
                      { chainId: chain.chainId },
                      { onSuccess: () => setOpen(false) },
                    )
                  }
                  className={`flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${
                    active ? 'bg-sky-400/10 text-sky-300' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <ChainIcon chainId={chain.chainId} size={20} />
                  <span className="flex-1 truncate">
                    {chain.name}
                    {!getBridgeChain(chain.chainId) && <span className="ml-1 text-[10px] text-slate-500">view only</span>}
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px] text-slate-400" title={h ? RPC_LABEL[h.status] : 'Checking RPC'}>
                    <span className={`size-1.5 rounded-full ${RPC_DOT[h?.status ?? 'unknown']}`} aria-hidden />
                    {h ? (h.ms !== undefined ? `${h.ms}ms` : 'down') : '...'}
                  </span>
                  {active && <Check className="size-4" aria-hidden />}
                  {switching && <span className="text-xs text-slate-400">Switching...</span>}
                </button>
              </li>
            )
          })}
        </ul>
          <div className="flex items-center justify-between gap-2 border-t border-white/10 px-3 pb-1 pt-2 text-[10px] text-slate-500">
            <span>{isConnected ? 'Testnet only. Public nodes can be slow.' : 'Connect a wallet to switch networks.'}</span>
            <button type="button" onClick={recheck} disabled={isChecking} className="inline-flex min-h-7 items-center gap-1 rounded-full px-2 text-slate-300 hover:text-sky-300 disabled:opacity-60">
              <RefreshCw className={`size-3 ${isChecking ? 'animate-spin' : ''}`} aria-hidden /> Recheck
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
