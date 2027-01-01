'use client'

import { Rocket, Send, Terminal, Vault, WalletCards, Zap } from 'lucide-react'
import { AgentConsole } from './AgentConsole'

export type ToolView = 'bridge' | 'vault' | 'payments' | 'agent' | 'portfolio' | 'predict' | 'launchpad'

export function Hero({ onSelect }: { onSelect: (view: ToolView) => void }) {
  return (
    <section aria-labelledby="hero-title" className="flex min-h-[calc(100dvh-9rem)] items-center py-6">
      <div className="min-w-0 max-w-2xl space-y-4 sm:space-y-6 lg:max-w-3xl">
        <p
          className="inline-flex max-w-full items-center rounded-lg border border-sky-400/50 bg-white/75 px-3 py-2 font-mono text-xs text-slate-800 shadow-[0_0_20px_rgba(14,165,233,0.15)] backdrop-blur-sm sm:text-sm"
          aria-label="initialising tranzactra.sh --secure"
        >
          <span className="mr-2 font-bold text-sky-600" aria-hidden>
            &gt;
          </span>
          <span className="truncate" aria-hidden>
            initialising tranzactra.sh --secure
          </span>
          <span className="caret" aria-hidden />
        </p>

        <h2
          id="hero-title"
          className="font-mono text-2xl font-bold leading-tight text-balance text-slate-900 [text-shadow:0_0_28px_rgba(255,255,255,0.95)] sm:text-4xl lg:text-5xl xl:text-6xl"
        >
          Secure Multi-Chain <span className="text-sky-600">USDC Bridge</span> &amp; <span className="text-cyan-600">Yield Vault</span>
        </h2>

        <p className="max-w-xl text-pretty text-sm text-slate-600 sm:text-base lg:max-w-2xl lg:text-lg [text-shadow:0_0_18px_rgba(255,255,255,0.95)]">
          Execute lightning-fast CCTP transfers across Ethereum, Arbitrum, Base and Arc Network with automated vault staking.
        </p>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:gap-3">
          <div className="sm:basis-full">
            <button
              type="button"
              onClick={() => onSelect('predict')}
              className="group inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border sm:min-h-12 lg:min-h-14 lg:text-base border-orange-500 bg-gradient-to-r from-orange-400 to-orange-500 px-4 font-mono text-sm font-semibold sm:w-auto sm:px-5 text-slate-950 shadow-lg shadow-orange-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300"
            >
              <Zap className="size-4" aria-hidden />
              <span aria-hidden className="text-slate-900/60">
                $
              </span>
              Predict.live
            </button>
          </div>
          <div className="sm:basis-full" role="group" aria-label="Memecoins">
            <p className="mb-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-fuchsia-700">Memecoins</p>
            <button
              type="button"
              onClick={() => onSelect('launchpad')}
              className="group inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-fuchsia-500 bg-gradient-to-r from-fuchsia-400 to-violet-500 px-4 font-mono text-sm font-semibold text-slate-950 shadow-lg shadow-fuchsia-500/30 transition hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-600 sm:min-h-12 sm:w-auto sm:px-5 lg:min-h-14 lg:text-base"
            >
              <Rocket className="size-4" aria-hidden />
              <span aria-hidden className="text-slate-900/60">
                $
              </span>
              Memecoins
            </button>
          </div>
          <button
            type="button"
            onClick={() => onSelect('bridge')}
            className="group inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border sm:min-h-12 lg:min-h-14 lg:text-base border-sky-500/70 bg-gradient-to-r from-sky-400 to-sky-500 px-4 font-mono text-sm font-semibold sm:px-5 text-slate-950 shadow-lg shadow-sky-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            <Terminal className="size-4" aria-hidden />
            <span aria-hidden className="text-slate-900/60">
              $
            </span>
            Bridge &amp; Swap
          </button>
          <button
            type="button"
            onClick={() => onSelect('vault')}
            className="group inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border sm:min-h-12 lg:min-h-14 lg:text-base border-sky-500/60 bg-white/80 px-4 font-mono text-sm font-semibold sm:px-5 text-sky-700 shadow-sm backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            <Vault className="size-4" aria-hidden />
            <span aria-hidden className="text-sky-500">
              $
            </span>
            Explore Vault
          </button>
          <button
            type="button"
            onClick={() => onSelect('payments')}
            className="group inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border sm:min-h-12 lg:min-h-14 lg:text-base border-sky-500/60 bg-white/80 px-4 font-mono text-sm font-semibold sm:px-5 text-sky-700 shadow-sm backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            <Send className="size-4" aria-hidden />
            <span aria-hidden className="text-sky-500">
              $
            </span>
            Multi Payment
          </button>
          <button
            type="button"
            onClick={() => onSelect('portfolio')}
            className="group inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border sm:min-h-12 lg:min-h-14 lg:text-base border-sky-500/60 bg-white/80 px-4 font-mono text-sm font-semibold sm:px-5 text-sky-700 shadow-sm backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            <WalletCards className="size-4" aria-hidden />
            <span aria-hidden className="text-sky-500">
              $
            </span>
            Portfolio
          </button>
        </div>

        <AgentConsole variant="hero" />

        <p className="font-mono text-xs text-slate-500">
          <span className="text-sky-600">chains</span>: ethereum-sepolia, arbitrum-sepolia, base-sepolia, arc-testnet
        </p>
      </div>
    </section>
  )
}
