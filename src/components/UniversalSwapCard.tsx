'use client'

import { useState } from 'react'
import { ArrowDownUp, Check, Loader2, ShieldAlert } from 'lucide-react'
import { erc20Abi } from 'viem'
import { useAccount, useReadContract, useSwitchChain } from 'wagmi'
import { ConnectKitButton } from 'connectkit'
import { FeeBreakdown } from './FeeBreakdown'
import { SlippageControl } from './SlippageControl'
import { UniversalSelect, type UOption } from './UniversalSelect'
import { ChainIcon, Skeleton, TokenIcon, TxLink } from './ui'
import { useUniversalExecute, useUniversalQuote, type UPlan } from '@/hooks/useUniversalRoute'
import { fmtUsdc, sanitizeAmountInput, tryParseUsdc } from '@/lib/format'
import { U_CHAINS, getUChain, routeLabel, routeMode, uTokenAddress, uTokensOn, type UToken } from '@/lib/universal'
import { formatUsdc } from '@/onchain-money'
import { ARC_CHAIN_ID } from '@/lib/networks'
import { autoSlippageBps, formatBps, resolveSlippage, type SlippageChoice } from '@/lib/slippage'

const ARC_GAS_RESERVE = 100_000n // 0.10 USDC kept back on Arc, where fees are paid in USDC

const chainOptions: UOption<number>[] = U_CHAINS.map((c) => ({ value: c.chainId, label: c.name, icon: <ChainIcon chainId={c.chainId} size={20} />, hint: 'Testnet' }))

/** `initialChainId` and `initialToken` pre-select the source, for the shortcuts on the Portfolio page. */
export function UniversalSwapCard({ initialChainId, initialToken }: { initialChainId?: number; initialToken?: UToken } = {}) {
  const { address, isConnected, chainId: walletChainId } = useAccount()
  const { switchChain, isPending: switching } = useSwitchChain()
  const exec = useUniversalExecute()

  const [fromId, setFromId] = useState<number>(initialChainId ?? ARC_CHAIN_ID)
  const [toId, setToId] = useState<number>(initialChainId ?? ARC_CHAIN_ID)
  const [tokenIn, setTokenIn] = useState<UToken>(initialToken ?? 'USDC')
  const [tokenOut, setTokenOut] = useState<UToken>(initialToken === 'EURC' ? 'USDC' : 'EURC')
  const [amountText, setAmountText] = useState('')
  const [slippageChoice, setSlippageChoice] = useState<SlippageChoice>('auto')
  const [speed, setSpeed] = useState<'fast' | 'standard'>('fast')

  const from = getUChain(fromId) ?? U_CHAINS[0]
  const to = getUChain(toId) ?? U_CHAINS[0]
  const { mode, reason } = routeMode(from, to, tokenIn, tokenOut)
  // Only USDC and EURC are offered here, so a swap is always a stablecoin pair.
  const slippageBps = resolveSlippage(slippageChoice, true)
  const amount = tryParseUsdc(amountText)
  const working = exec.state.step === 'working'

  const tokenInAddr = uTokenAddress(from, tokenIn)
  const balanceQuery = useReadContract({
    address: tokenInAddr,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: from.chainId,
    query: { enabled: !!address && !!tokenInAddr, refetchInterval: 15_000 },
  })
  const balance = balanceQuery.data
  const reserve = from.chainId === ARC_CHAIN_ID && tokenIn === 'USDC' ? ARC_GAS_RESERVE : 0n
  const spendable = balance === undefined ? undefined : balance > reserve ? balance - reserve : 0n

  const plan: UPlan | undefined =
    (mode === 'swap' || mode === 'bridge') && amount !== null && amount > 0n
      ? { mode, from, to, tokenIn, tokenOut, amount: amountText, slippageBps, speed, source: 'page' }
      : undefined
  const onSource = walletChainId === from.chainId
  const quoteState = useUniversalQuote(plan, isConnected && onSource && !working)
  const quote = quoteState.quote

  const tokenOptions = (chainId: number): UOption<UToken>[] => {
    const chain = getUChain(chainId)
    return (chain ? uTokensOn(chain) : []).map((t) => ({ value: t, label: t, icon: <TokenIcon token={t} size={20} /> }))
  }

  const pickFrom = (id: number) => {
    setFromId(id)
    const c = getUChain(id)
    if (c && !uTokenAddress(c, tokenIn)) setTokenIn('USDC')
  }
  const pickTo = (id: number) => {
    setToId(id)
    const c = getUChain(id)
    if (c && !uTokenAddress(c, tokenOut)) setTokenOut('USDC')
  }
  const flip = () => {
    setFromId(toId)
    setToId(fromId)
    setTokenIn(tokenOut)
    setTokenOut(tokenIn)
  }

  const problem = ((): string | null => {
    if (mode === 'none' || mode === 'unsupported') return reason ?? 'This route is not available'
    if (amount === null || amount === 0n) return 'Enter an amount'
    if (balance !== undefined && amount > balance) return `Insufficient ${tokenIn} balance`
    if (spendable !== undefined && amount > spendable) return 'Leave some USDC to pay Arc fees'
    return null
  })()

  const submit = () => {
    if (!plan || problem) return
    void exec.run(plan, quote?.claimMode).then((ok) => {
      if (ok) {
        setAmountText('')
        void balanceQuery.refetch()
      }
    })
  }

  const cta = () => {
    if (!isConnected) return null
    if (working) return { label: exec.state.detail ?? 'Working', disabled: true, busy: true }
    if (problem) return { label: problem, disabled: true }
    if (!onSource) return { label: `Switch to ${from.name}`, disabled: switching, action: () => switchChain({ chainId: from.chainId }) }
    if (quoteState.isLoading) return { label: 'Getting a quote', disabled: true, busy: true }
    if (quoteState.unsupported) return { label: 'Circle has no route for this pair', disabled: true }
    if (quoteState.error || !quote) return { label: quoteState.error ?? 'Quote unavailable', disabled: true }
    return { label: `${mode === 'swap' ? 'Swap' : 'Bridge'} ${amountText} ${tokenIn}${mode === 'swap' ? ` to ${tokenOut}` : ` to ${to.short}`}`, disabled: false, action: submit }
  }
  const button = cta()

  return (
    <div className="space-y-3">
      <section className="glass-inner p-3" aria-label="From">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs text-slate-400">
          <span className="eyebrow">From</span>
          <span className="flex items-center gap-2">
            Balance: {!isConnected ? '--' : balanceQuery.isLoading ? <Skeleton className="h-3 w-12" /> : <span className="tabular-nums text-slate-200">{fmtUsdc(balance, 2)}</span>}
            <button
              type="button"
              disabled={spendable === undefined || spendable === 0n || working}
              onClick={() => spendable !== undefined && setAmountText(formatUsdc(spendable))}
              className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2.5 py-0.5 font-mono font-semibold text-sky-300 transition hover:bg-sky-400/20 disabled:opacity-40"
            >
              Max
            </button>
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <UniversalSelect label="Source chain" value={fromId} options={chainOptions} onChange={pickFrom} disabled={working} />
          <UniversalSelect label="Source token" value={tokenIn} options={tokenOptions(fromId)} onChange={setTokenIn} disabled={working} />
        </div>
        <input name="universalswapcard-input-1"
          inputMode="decimal"
          autoComplete="off"
          aria-label={`Amount of ${tokenIn}`}
          placeholder="0.00"
          value={amountText}
          disabled={working}
          onChange={(e) => {
            const next = sanitizeAmountInput(e.target.value)
            if (next !== null) setAmountText(next)
          }}
          className="mt-2 w-full bg-transparent font-mono text-3xl font-semibold tabular-nums text-white outline-none placeholder:text-slate-600"
        />
      </section>

      <div className="-my-1 flex justify-center">
        <button type="button" onClick={flip} disabled={working} aria-label="Swap direction" className="z-10 grid size-9 place-items-center rounded-full border border-white/10 bg-slate-900 text-sky-300 transition hover:border-sky-400/50 disabled:opacity-40">
          <ArrowDownUp className="size-4" aria-hidden />
        </button>
      </div>

      <section className="glass-inner p-3" aria-label="To">
        <div className="mb-2 flex items-center justify-between">
          <span className="eyebrow">To</span>
          <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300">{mode === 'swap' ? 'Swap' : mode === 'bridge' ? 'Bridge' : 'Route'}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <UniversalSelect label="Destination chain" value={toId} options={chainOptions} onChange={pickTo} disabled={working} />
          <UniversalSelect label="Destination token" value={tokenOut} options={tokenOptions(toId)} onChange={setTokenOut} disabled={working} />
        </div>
        <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-white" aria-live="polite">
          {quoteState.isLoading ? <Skeleton className="h-8 w-28" /> : quote ? Number(quote.output).toLocaleString(undefined, { maximumFractionDigits: 6 }) : '--'}
          <span className="ml-2 text-sm font-medium text-slate-400">{tokenOut}</span>
        </p>
      </section>

      {mode === 'swap' && <SlippageControl value={slippageChoice} onChange={setSlippageChoice} autoBps={autoSlippageBps(true)} disabled={working} />}
      {mode === 'bridge' && (
        <div role="radiogroup" aria-label="Transfer speed" className="grid grid-cols-2 gap-1.5">
          {(['fast', 'standard'] as const).map((v) => (
            <button key={v} type="button" role="radio" aria-checked={speed === v} onClick={() => setSpeed(v)} className={`min-h-10 rounded-xl border px-2 font-mono text-xs font-semibold transition ${speed === v ? 'border-sky-400/60 bg-sky-400/10 text-sky-200' : 'border-white/10 bg-white/[0.04] text-slate-300'}`}>
              {v === 'fast' ? 'Fast' : 'Standard'}
            </button>
          ))}
        </div>
      )}

      {quote && (
        <FeeBreakdown
          caption={routeLabel(mode, from, to, tokenIn, tokenOut)}
          rows={[
            ...quote.fees.filter((f) => f.amount).map((f) => ({ label: `${f.type.replace(/([a-z])([A-Z])/g, '$1 $2')} fee`, value: `${f.amount} ${f.token}` })),
            ...(quote.fees.some((f) => f.amount) ? [] : [{ label: 'Fees', value: 'None quoted' }]),
            ...(mode === 'swap' ? [{ label: 'Slippage tolerance', value: formatBps(slippageBps) }] : []),
            ...(quote.provider ? [{ label: 'Provider', value: quote.provider }] : []),
            ...(quote.claimMode ? [{ label: 'Delivery', value: quote.claimMode === 'forwarder' ? 'Circle delivers to your wallet' : 'Your wallet mints on arrival' }] : []),
          ]}
          minimum={quote.minOutput ? { label: 'Minimum guaranteed', value: `${quote.minOutput} ${tokenOut}` } : undefined}
        />
      )}

      {!isConnected ? (
        <ConnectKitButton.Custom>
          {({ show }) => (
            <button type="button" className="btn-primary w-full" onClick={show}>
              Connect Wallet
            </button>
          )}
        </ConnectKitButton.Custom>
      ) : (
        button && (
          <button type="button" className="btn-primary w-full" disabled={button.disabled} onClick={button.action}>
            {button.busy && <Loader2 className="mr-2 inline size-4 animate-spin" aria-hidden />}
            {button.label}
          </button>
        )
      )}

      {exec.state.step === 'error' && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-200">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="flex-1">{exec.state.error}</span>
          <button type="button" onClick={exec.reset} className="font-semibold underline">Dismiss</button>
        </div>
      )}
      {exec.state.step === 'done' && (
        <div className="space-y-1.5 rounded-xl border border-green-400/30 bg-green-400/10 p-3 text-xs text-green-200" role="status">
          <p className="flex items-center gap-1.5 font-semibold"><Check className="size-4" aria-hidden /> Done{exec.state.amountOut ? `: received ${exec.state.amountOut} ${tokenOut}` : ''}</p>
          {exec.state.explorerUrl ? <a href={exec.state.explorerUrl} target="_blank" rel="noopener noreferrer" className="underline">View transaction</a> : exec.state.tx && <TxLink chainId={from.chainId} hash={exec.state.tx} label="View transaction" />}
          <button type="button" onClick={exec.reset} className="block font-semibold underline">New transfer</button>
        </div>
      )}
      {working && exec.state.detail && <p className="px-1 text-xs text-slate-400" aria-live="polite">{exec.state.detail}</p>}
      <p className="px-1 text-center text-[11px] text-slate-500">Testnet only. Circle's routing providers may change. Nothing is signed until you press the button above.</p>
    </div>
  )
}
