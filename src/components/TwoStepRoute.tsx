'use client'

import { ArrowRight, Info } from 'lucide-react'
import { isArc, type BridgeChain, type TokenSymbol } from '@/lib/networks'

/**
 * Shown when the two sides use different tokens. CCTP moves a token as it is, and Circle's swaps run only on Arc Testnet,
 * so a mixed route is two separate steps. This lays them out and opens the tool for each one.
 */
export function TwoStepRoute({
  from,
  to,
  token,
  tokenOut,
  onOpenSwap,
  onBridgeToken,
  onSameToken,
}: {
  from: BridgeChain
  to: BridgeChain
  token: TokenSymbol
  tokenOut: TokenSymbol
  /** Open the swap tool on a chain with the given token as the starting token. */
  onOpenSwap: (chainId: number, token: TokenSymbol) => void
  /** Make this card bridge a different token (used after a swap on Arc). */
  onBridgeToken: (token: TokenSymbol) => void
  /** Use the source token on both sides. */
  onSameToken: () => void
}) {
  const swapFirst = isArc(from.chainId)
  const swapAfter = !swapFirst && isArc(to.chainId)

  const step = 'flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-2.5'
  const num = 'flex size-6 shrink-0 items-center justify-center rounded-full border border-sky-400/40 bg-sky-400/10 font-mono text-xs font-semibold text-sky-300'
  const btn = 'btn-ghost !min-h-9 !w-auto shrink-0 px-3 text-xs'

  return (
    <section className="glass-inner space-y-2 p-3" aria-label="Two-step route">
      <p className="flex items-start gap-2 text-xs text-slate-300 text-pretty">
        <Info className="mt-0.5 size-4 shrink-0 text-sky-300" aria-hidden />
        <span>
          <span className="font-semibold text-white">
            {token} to {tokenOut} across chains takes two steps.
          </span>{' '}
          The bridge moves a token as it is, and swaps run on Arc Testnet.
        </span>
      </p>

      {swapFirst && (
        <ol className="space-y-1.5">
          <li className={step}>
            <span className={num}>1</span>
            <span className="min-w-0 flex-1 text-xs text-slate-300">Swap {token} to {tokenOut} on {from.name}.</span>
            <button type="button" className={btn} onClick={() => onOpenSwap(from.chainId, token)}>
              Open swap
            </button>
          </li>
          <li className={step}>
            <span className={num}>2</span>
            <span className="min-w-0 flex-1 text-xs text-slate-300">
              Bridge {tokenOut} <ArrowRight className="inline size-3" aria-hidden /> {to.name}.
            </span>
            <button type="button" className={btn} onClick={() => onBridgeToken(tokenOut)}>
              Bridge {tokenOut}
            </button>
          </li>
        </ol>
      )}

      {swapAfter && (
        <ol className="space-y-1.5">
          <li className={step}>
            <span className={num}>1</span>
            <span className="min-w-0 flex-1 text-xs text-slate-300">
              Bridge {token} <ArrowRight className="inline size-3" aria-hidden /> {to.name}.
            </span>
            <button type="button" className={btn} onClick={onSameToken}>
              Bridge {token}
            </button>
          </li>
          <li className={step}>
            <span className={num}>2</span>
            <span className="min-w-0 flex-1 text-xs text-slate-300">After it arrives and you claim it, swap {token} to {tokenOut} on {to.name}.</span>
            <button type="button" className={btn} onClick={() => onOpenSwap(to.chainId, token)}>
              Open swap
            </button>
          </li>
        </ol>
      )}

      {!swapFirst && !swapAfter && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200 text-pretty">
          Swaps run only on Arc Testnet, and neither {from.name} nor {to.name} is Arc. Bridge {token} to Arc, swap it there, then bridge on, or pick the same token on both sides.
        </p>
      )}

      <button type="button" className="text-xs font-semibold text-sky-300 underline" onClick={onSameToken}>
        Use {token} on both sides instead
      </button>
    </section>
  )
}
