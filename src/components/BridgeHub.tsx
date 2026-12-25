'use client'

import { useRef, useState } from 'react'
import { ListChecks, Lock } from 'lucide-react'
import { BridgeCard } from './BridgeCard'
import { ProgressDrawer } from './ProgressDrawer'
import { UniswapSwapCard } from './UniswapSwapCard'
import { UniversalSwapCard } from './UniversalSwapCard'
import type { BridgeFlow } from '@/hooks/useBridgeFlow'
import { useEurcBridge } from '@/hooks/useEurcBridge'
import { isInFlight } from '@/lib/history'
import { UNISWAP_LOCKED, UNISWAP_NOT_READY } from '@/lib/uniswap'
import type { BridgeChain, TokenSymbol } from '@/lib/networks'

export type BridgeTool = 'cctp' | 'universal' | 'uniswap'

const TABS: ReadonlyArray<{ id: BridgeTool; short: string; label: string }> = [
  { id: 'cctp', short: 'CCTP Bridge', label: 'CCTP Bridge' },
  { id: 'universal', short: 'Universal', label: 'Universal Bridge (Swap & Bridge)' },
  { id: 'uniswap', short: 'Uniswap V3', label: 'Uniswap V3' },
]

interface Props {
  tool: BridgeTool
  onToolChange: (tool: BridgeTool) => void
  flow: BridgeFlow
  route: { from: BridgeChain; to: BridgeChain }
  onRouteChange: (from: BridgeChain, to: BridgeChain) => void
  bridgePrefill: { token: TokenSymbol; n: number } | undefined
  swapPrefill: { chainId: number; token: TokenSymbol; n: number } | undefined
  /** Opens the Universal Bridge on a chain with a starting token (the swap step of a two-step route). */
  onOpenSwap: (chainId: number, token: TokenSymbol) => void
}

/** One section for all three tools. Every tool stays mounted, so a quote, an amount or a transfer in progress survives a tab switch. */
export function BridgeHub({ tool, onToolChange, flow, route, onRouteChange, bridgePrefill, swapPrefill, onOpenSwap }: Props) {
  const refs = useRef<Record<BridgeTool, HTMLButtonElement | null>>({ cctp: null, universal: null, uniswap: null })
  const eurc = useEurcBridge()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const eurcBusy = ['approve', 'transfer', 'attestation', 'forward'].includes(eurc.state.step)
  const usdcBusy = flow.burn.step === 'approve' || flow.burn.step === 'burn'
  const refuelsWaiting = flow.records.filter((r) => r.refuel && !r.refuel.done && r.status === 'minted').length
  const inFlight = flow.records.filter(isInFlight).length + (eurcBusy ? 1 : 0) + (usdcBusy ? 1 : 0) + refuelsWaiting

  const onKeyDown = (e: React.KeyboardEvent) => {
    const index = TABS.findIndex((t) => t.id === tool)
    let next = -1
    if (e.key === 'ArrowRight') next = (index + 1) % TABS.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = TABS.length - 1
    if (next === -1) return
    e.preventDefault()
    onToolChange(TABS[next].id)
    refs.current[TABS[next].id]?.focus()
  }

  return (
    <div className="space-y-2 sm:space-y-3">
      <div className="flex justify-end max-sm:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="relative flex min-h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 font-mono text-xs font-semibold text-slate-300 transition hover:border-sky-400/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          aria-label={inFlight > 0 ? `Transfers, ${inFlight} in progress` : 'Transfers'}
        >
          <ListChecks className="size-4" aria-hidden />
          Transfers
          {inFlight > 0 && <span className="rounded-full bg-sky-400 px-1.5 text-[11px] font-bold tabular-nums text-slate-950">{inFlight}</span>}
        </button>
      </div>
      <div className="flex items-stretch gap-1.5">
      <div role="tablist" aria-label="Bridge and swap tools" onKeyDown={onKeyDown} className="glass-inner grid min-w-0 flex-1 grid-cols-3 gap-1 p-1">
        {TABS.map((t) => {
          const selected = tool === t.id
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[t.id] = el
              }}
              type="button"
              role="tab"
              id={`tool-tab-${t.id}`}
              aria-selected={selected}
              aria-controls={`tool-panel-${t.id}`}
              aria-label={t.id === 'uniswap' && UNISWAP_LOCKED ? `${t.label} (locked, not ready)` : t.label}
              title={t.id === 'uniswap' && UNISWAP_LOCKED ? 'Not ready' : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => onToolChange(t.id)}
              className={`min-h-10 rounded-xl px-2 font-mono text-xs font-semibold leading-tight transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 sm:min-h-11 sm:text-sm lg:min-h-12 lg:text-base ${
                selected ? 'bg-sky-400/10 text-white shadow-[0_0_16px_rgba(56,189,248,0.25)] ring-1 ring-sky-400/50' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="inline-flex items-center justify-center gap-1">
                {t.id === 'uniswap' && UNISWAP_LOCKED && <Lock className="size-3.5 shrink-0 text-amber-300" aria-hidden />}
                <span className="sm:hidden">{t.short}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </span>
            </button>
          )
        })}
      </div>
      <button
        type="button"
        onClick={() => setDrawerOpen(true)}
        aria-label={inFlight > 0 ? `Transfers, ${inFlight} in progress` : 'Transfers'}
        className="glass-inner relative flex w-11 shrink-0 items-center justify-center text-slate-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 sm:hidden"
      >
        <ListChecks className="size-5" aria-hidden />
        {inFlight > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-sky-400 px-1.5 text-[11px] font-bold tabular-nums text-slate-950">{inFlight}</span>}
      </button>
      </div>

      <div role="tabpanel" id="tool-panel-cctp" aria-labelledby="tool-tab-cctp" hidden={tool !== 'cctp'}>
        <BridgeCard key={bridgePrefill?.n ?? 0} flow={flow} eurc={eurc} onStarted={() => setDrawerOpen(true)} onOpenSwap={onOpenSwap} from={route.from} to={route.to} initialToken={bridgePrefill?.token} onRouteChange={onRouteChange} />
      </div>
      <div role="tabpanel" id="tool-panel-universal" aria-labelledby="tool-tab-universal" hidden={tool !== 'universal'}>
        <UniversalSwapCard key={swapPrefill?.n ?? 0} initialChainId={swapPrefill?.chainId} initialToken={swapPrefill?.token} />
      </div>
      <div role="tabpanel" id="tool-panel-uniswap" aria-labelledby="tool-tab-uniswap" hidden={tool !== 'uniswap'}>
        {UNISWAP_LOCKED ? (
          <section role="status" aria-label="Uniswap V3 locked" className="glass-inner space-y-2 p-5 text-center">
            <Lock className="mx-auto size-6 text-amber-300" aria-hidden />
            <p className="font-mono text-sm font-semibold text-white">{UNISWAP_NOT_READY}</p>
            <p className="text-xs text-slate-400 text-pretty">
              Swaps through Uniswap V3 are locked for now, so nothing here can be quoted or signed. Use the Universal Bridge to swap USDC and EURC on Arc Testnet, or the CCTP Bridge to move USDC between chains.
            </p>
            <p className="font-mono text-[11px] text-slate-500">Testnet only</p>
          </section>
        ) : (
          <UniswapSwapCard />
        )}
      </div>
      <ProgressDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} flow={flow} eurc={eurc} />
    </div>
  )
}
