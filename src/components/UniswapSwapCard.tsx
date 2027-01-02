'use client'

import { useEffect, useState } from 'react'
import { ArrowDown, Loader2, Plus, ShieldAlert, X } from 'lucide-react'
import { ConnectKitButton } from 'connectkit'
import { formatUnits, isAddress, type Address } from 'viem'
import { useAccount, useConfig, useReadContracts } from 'wagmi'
import { erc20Abi } from 'viem'
import { FeeBreakdown } from './FeeBreakdown'
import { SlippageControl } from './SlippageControl'
import { ChainIcon, Skeleton, TxLink } from './ui'
import { useDeploymentCheck, useLegQuotes, useUniswapSwap, type LegInput, type SwapLeg } from '@/hooks/useUniswap'
import { useGasUsd } from '@/hooks/useGasUsd'
import { useNow } from '@/hooks/useNow'
import { fmtUsdc } from '@/lib/format'
import { BRIDGE_CHAINS, getBridgeChain } from '@/lib/networks'
import { autoSlippageBps, formatBps, resolveSlippage, type SlippageChoice } from '@/lib/slippage'
import { addPin, usePins, verifyToken } from '@/lib/pins'
import { DEADLINE_SECONDS, MAX_BATCH_LEGS, UNISWAP_CHAINS, feeLabel, getDeployment, minReceived, type UniToken } from '@/lib/uniswap'
import { getUChain } from '@/lib/universal'
import { getUsdc } from '@/onchain-facts'
import { parseUnitsExact } from '@/onchain-money'

interface Leg {
  id: number
  inAddr: string
  outAddr: string
  amount: string
}

const field = 'min-h-11 rounded-xl border border-white/10 bg-white/[0.04] px-3 font-mono text-sm text-white outline-none placeholder:text-slate-500 focus:border-sky-300/60 focus-visible:ring-2 focus-visible:ring-sky-300/40'

/** Plain decimal text of a token amount, at most six decimals and never rounded up. */
function fmt(raw: bigint, decimals: number): string {
  const [whole, fraction = ''] = formatUnits(raw, decimals).split('.')
  const trimmed = fraction.slice(0, 6).replace(/0+$/, '')
  return trimmed ? `${whole}.${trimmed}` : whole
}

/** Keeps only a plain decimal number with at most `decimals` places, or returns null to ignore the keystroke. */
function cleanAmount(value: string, decimals: number): string | null {
  const cleaned = value.replace(/,/g, '')
  if (cleaned === '') return ''
  if (!/^\d*\.?\d*$/.test(cleaned)) return null
  const fraction = cleaned.split('.')[1]
  return fraction !== undefined && fraction.length > decimals ? null : cleaned
}

const tryParse = (text: string, decimals: number): bigint | null => {
  if (!text || text === '.') return null
  try {
    const v = parseUnitsExact(text, decimals)
    return v > 0n ? v : null
  } catch {
    return null
  }
}

/** Waits a moment after typing stops so each keystroke does not trigger a new quote. */
function useDebounced<T>(value: T, ms = 500): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return debounced
}

/** Uniswap V3 swaps on test networks: one swap, or several in a single transaction. */
export function UniswapSwapCard({ initialChainId, initialIn, initialOut }: { initialChainId?: number; initialIn?: string; initialOut?: string } = {}) {
  const config = useConfig()
  const { address, isConnected } = useAccount()
  const nowMs = useNow(30_000)
  const pins = usePins(address)
  const [chainId, setChainId] = useState<number>(UNISWAP_CHAINS.find((c) => c.chainId === initialChainId)?.chainId ?? UNISWAP_CHAINS[0]?.chainId ?? 0)
  const [slippageChoice, setSlippageChoice] = useState<SlippageChoice>('auto')
  const [nextId, setNextId] = useState(2)
  const [legs, setLegs] = useState<Leg[]>([{ id: 1, inAddr: '', outAddr: '', amount: '' }])
  const [customText, setCustomText] = useState('')
  const [customBusy, setCustomBusy] = useState(false)
  const [customError, setCustomError] = useState<string>()
  const swap = useUniswapSwap()
  const dep = getDeployment(chainId)
  const deploymentCheck = useDeploymentCheck(chainId)
  const blocked = deploymentCheck.data && !deploymentCheck.data.ok ? deploymentCheck.data.reason : undefined

  // Tokens you can pick on this chain: WETH, USDC, EURC where it exists, and any token you saved.
  const tokens: UniToken[] = []
  if (dep) tokens.push({ address: dep.weth, symbol: 'WETH', decimals: 18, custom: false })
  const usdc = getUsdc(chainId)?.address
  if (usdc) tokens.push({ address: usdc as Address, symbol: 'USDC', decimals: 6, custom: false })
  const eurc = getUChain(chainId)?.eurc
  if (eurc) tokens.push({ address: eurc, symbol: 'EURC', decimals: 6, custom: false })
  for (const p of pins) if (p.chainId === chainId && !tokens.some((t) => t.address.toLowerCase() === p.address.toLowerCase())) tokens.push({ address: p.address, symbol: p.symbol, decimals: p.decimals, custom: true })
  const tokenOf = (addr: string) => tokens.find((t) => t.address.toLowerCase() === addr.toLowerCase())

  // Fall back to a sensible first pair (USDC to WETH) until you choose.
  const defaultIn = tokens.find((t) => t.symbol === (initialIn ?? 'USDC')) ?? tokens[0]
  const defaultOut = tokens.find((t) => t.symbol === (initialOut ?? 'WETH') && t !== defaultIn) ?? tokens.find((t) => t !== defaultIn)
  const view = legs.map((l) => {
    const tokenIn = tokenOf(l.inAddr) ?? defaultIn
    const tokenOut = tokenOf(l.outAddr) ?? defaultOut
    const amountIn = tokenIn ? tryParse(l.amount, tokenIn.decimals) : null
    return { leg: l, tokenIn, tokenOut, amountIn }
  })
  // Auto slippage is tight only when every swap is USDC <-> EURC; a volatile or custom token widens it.
  const stableSymbols = ['USDC', 'EURC']
  const allStable = view.every((v) => v.tokenIn && v.tokenOut && !v.tokenIn.custom && !v.tokenOut.custom && stableSymbols.includes(v.tokenIn.symbol) && stableSymbols.includes(v.tokenOut.symbol))
  const slippage = resolveSlippage(slippageChoice, allStable)
  const gasChain = getBridgeChain(chainId) ?? BRIDGE_CHAINS[0]
  const gas = useGasUsd(gasChain, BigInt(new Set(view.map((v) => v.tokenIn?.address)).size) * 60_000n + BigInt(view.length) * 180_000n)

  const debouncedInputs = useDebounced(view.map((v): LegInput | undefined => (v.tokenIn && v.tokenOut && v.amountIn ? { tokenIn: v.tokenIn, tokenOut: v.tokenOut, amountIn: v.amountIn } : undefined)))
  const quotes = useLegQuotes(chainId, debouncedInputs)
  const balances = useReadContracts({
    allowFailure: true,
    contracts: view.map((v) => ({ address: v.tokenIn?.address ?? '0x0000000000000000000000000000000000000000', abi: erc20Abi, functionName: 'balanceOf', args: [address ?? '0x0000000000000000000000000000000000000000'], chainId: chainId as never })),
    query: { enabled: !!address && !!dep && tokens.length > 0, refetchInterval: 20_000 },
  })

  const update = (id: number, patch: Partial<Leg>) => setLegs((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  const addLeg = () => {
    setLegs((ls) => [...ls, { id: nextId, inAddr: '', outAddr: '', amount: '' }])
    setNextId((n) => n + 1)
  }
  const removeLeg = (id: number) => setLegs((ls) => (ls.length > 1 ? ls.filter((l) => l.id !== id) : ls))
  const changeChain = (id: number) => {
    setChainId(id)
    setLegs((ls) => ls.map((l) => ({ ...l, inAddr: '', outAddr: '' })))
    swap.reset()
  }

  const addCustom = async () => {
    if (!address) return
    setCustomBusy(true)
    setCustomError(undefined)
    try {
      addPin(address, await verifyToken(config, chainId, customText.trim()))
      setCustomText('')
    } catch (e) {
      setCustomError(e instanceof Error ? e.message : 'Could not add that token.')
    } finally {
      setCustomBusy(false)
    }
  }

  // Everything must be quoted, funded and distinct before the swap button works.
  const ready = view.map((v, i) => {
    const quote = quotes[i]?.data
    const settled = debouncedInputs[i]?.amountIn === v.amountIn && debouncedInputs[i]?.tokenIn.address === v.tokenIn?.address && debouncedInputs[i]?.tokenOut.address === v.tokenOut?.address
    return { quote, settled, loading: !!v.amountIn && (!settled || quotes[i]?.isLoading) }
  })
  const spend = new Map<string, bigint>()
  view.forEach((v) => {
    if (v.tokenIn && v.amountIn) spend.set(v.tokenIn.address.toLowerCase(), (spend.get(v.tokenIn.address.toLowerCase()) ?? 0n) + v.amountIn)
  })
  const short = view.find((v, i) => {
    const bal = balances.data?.[i]?.result
    return v.tokenIn && v.amountIn && typeof bal === 'bigint' && (spend.get(v.tokenIn.address.toLowerCase()) ?? 0n) > bal
  })

  const problem = ((): string | null => {
    if (!dep) return 'Uniswap is not set up for this network'
    if (blocked) return 'Uniswap addresses failed the check'
    for (const [i, v] of view.entries()) {
      const n = view.length > 1 ? `Swap ${i + 1}: ` : ''
      if (!v.tokenIn || !v.tokenOut) return `${n}Pick two tokens`
      if (v.tokenIn.address === v.tokenOut.address) return `${n}Pick two different tokens`
      if (!v.amountIn) return `${n}Enter an amount`
      if (ready[i].loading) return 'Getting a live price'
      if (ready[i].quote === null || (ready[i].quote === undefined && quotes[i]?.isError)) return `${n}No Uniswap pool with liquidity for ${v.tokenIn.symbol} to ${v.tokenOut.symbol} here`
      if (!ready[i].quote) return 'Getting a live price'
    }
    if (short) return `Not enough ${short.tokenIn?.symbol}`
    return null
  })()

  const run = () => {
    if (problem || !dep) return
    const swapLegs: SwapLeg[] = []
    for (const [i, v] of view.entries()) {
      const q = ready[i].quote
      if (!v.tokenIn || !v.tokenOut || !v.amountIn || !q) return
      swapLegs.push({ tokenIn: v.tokenIn, tokenOut: v.tokenOut, amountIn: v.amountIn, fee: q.fee, minOut: minReceived(q.amountOut, slippage) })
    }
    void swap.run(chainId, swapLegs, BigInt(Math.floor(nowMs / 1000) + DEADLINE_SECONDS)).then((ok) => {
      if (ok) {
        setLegs((ls) => ls.map((l) => ({ ...l, amount: '' })))
        void balances.refetch()
      }
    })
  }

  const working = swap.state.step === 'working'
  const approvals = [...spend.entries()].map(([addr, total]) => ({ token: tokenOf(addr), total })).filter((a) => a.token)

  if (UNISWAP_CHAINS.length === 0) {
    return <p className="p-4 text-sm text-amber-200" role="alert">Uniswap addresses are not configured. Set NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES in .env.</p>
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wide text-amber-200">Testnet only</span>
        <span className="text-xs text-slate-400">Direct Uniswap V3 swaps on test networks. Prices come from the pools onchain and your wallet signs one router call. Pools can be thin or oddly priced: read each quote.</span>
      </div>
      {blocked && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-200">{blocked}</p>}

      <div role="radiogroup" aria-label="Network" className="flex flex-wrap gap-1.5">
        {UNISWAP_CHAINS.map((c) => (
          <button key={c.chainId} type="button" role="radio" aria-checked={chainId === c.chainId} disabled={working} onClick={() => changeChain(c.chainId)} className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 font-mono text-xs font-semibold transition disabled:opacity-50 ${chainId === c.chainId ? 'border-sky-400/60 bg-sky-400/15 text-sky-200' : 'border-white/10 bg-white/5 text-slate-300 hover:text-sky-300'}`}>
            <ChainIcon chainId={c.chainId} size={16} /> {c.name}
          </button>
        ))}
      </div>

      <ul className="space-y-2">
        {view.map((v, i) => {
          const q = ready[i].quote
          const bal = balances.data?.[i]?.result
          return (
            <li key={v.leg.id} className="glass-inner space-y-2 p-3">
              <div className="flex items-center justify-between">
                <span className="eyebrow">{view.length > 1 ? `Swap ${i + 1}` : 'Swap'}</span>
                {view.length > 1 && (
                  <button type="button" onClick={() => removeLeg(v.leg.id)} disabled={working} aria-label={`Remove swap ${i + 1}`} className="inline-flex size-8 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-red-300 disabled:opacity-50">
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-[auto_1fr] gap-2">
                <select name="uniswapswapcard-select-1" aria-label={`Swap ${i + 1} pay with`} value={v.tokenIn?.address ?? ''} onChange={(e) => update(v.leg.id, { inAddr: e.target.value })} disabled={working} className={`${field} w-28`}>
                  {tokens.map((t) => <option key={t.address} value={t.address}>{t.symbol}</option>)}
                </select>
                <input name="uniswapswapcard-input-1" autoComplete="off" aria-label={`Swap ${i + 1} amount`} inputMode="decimal" value={v.leg.amount} onChange={(e) => {
                  const next = cleanAmount(e.target.value, v.tokenIn?.decimals ?? 6)
                  if (next !== null) update(v.leg.id, { amount: next })
                }} disabled={working} placeholder="0.00" className={`${field} text-right text-lg`} />
              </div>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>{typeof bal === 'bigint' && v.tokenIn ? `Balance ${fmt(bal, v.tokenIn.decimals)} ${v.tokenIn.symbol}` : isConnected ? 'Reading balance' : 'Connect to see your balance'}</span>
                {typeof bal === 'bigint' && v.tokenIn && bal > 0n && (
                  <button type="button" onClick={() => update(v.leg.id, { amount: formatUnits(bal, v.tokenIn.decimals) })} disabled={working} className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300">Max</button>
                )}
              </div>
              <div className="flex items-center justify-center text-slate-500"><ArrowDown className="size-4" aria-hidden /></div>
              <div className="grid grid-cols-[auto_1fr] items-center gap-2">
                <select name="uniswapswapcard-select-2" aria-label={`Swap ${i + 1} receive`} value={v.tokenOut?.address ?? ''} onChange={(e) => update(v.leg.id, { outAddr: e.target.value })} disabled={working} className={`${field} w-28`}>
                  {tokens.map((t) => <option key={t.address} value={t.address}>{t.symbol}</option>)}
                </select>
                <p className="text-right font-mono text-lg tabular-nums text-white" aria-live="polite">
                  {ready[i].loading ? <Skeleton className="ml-auto h-6 w-28" /> : q && v.tokenOut ? fmt(q.amountOut, v.tokenOut.decimals) : '--'}
                </p>
              </div>
              {q && v.tokenIn && v.tokenOut && !!v.amountIn && (
                <p className="text-[11px] text-slate-400">
                  Pool {feeLabel(q.fee)}
                  {q.pools.length > 1 ? ` · best of ${q.pools.length} pools` : ''}
                </p>
              )}
              {(v.tokenIn?.custom || v.tokenOut?.custom) && <p className="flex items-start gap-1.5 text-[11px] text-amber-200"><ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> A token you added is involved. Test tokens can charge transfer fees or block transfers, which makes a swap fail.</p>}
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={addLeg} disabled={working || legs.length >= MAX_BATCH_LEGS} className="btn-ghost !w-auto px-3 text-xs">
          <Plus className="size-4" aria-hidden /> Add a swap to this batch ({legs.length}/{MAX_BATCH_LEGS})
        </button>
        <SlippageControl value={slippageChoice} onChange={setSlippageChoice} autoBps={autoSlippageBps(allStable)} disabled={working} />
      </div>

      {view.some((v, i) => ready[i].quote && v.tokenIn && v.tokenOut && !!v.amountIn) && (
        <FeeBreakdown
          caption={`Slippage ${formatBps(slippage)}`}
          rows={[
            ...view.flatMap((v, i) => {
              const q = ready[i].quote
              return q && v.tokenIn && v.tokenOut && v.amountIn ? [{ label: view.length > 1 ? `Swap ${i + 1} pool fee` : 'Pool fee', value: feeLabel(q.fee) }] : []
            }),
            { label: 'Router fee', value: 'None' },
            { label: 'Network gas (est.)', value: gas.native ? `${gas.native}${gas.usd !== undefined ? ` (~$${fmtUsdc(gas.usd, gas.usd < 10_000n ? 4 : 2)})` : ''}` : 'Unavailable' },
          ]}
          minimum={{
            label: 'Minimum guaranteed',
            value: view
              .flatMap((v, i) => {
                const q = ready[i].quote
                return q && v.tokenOut && v.amountIn ? [`${fmt(minReceived(q.amountOut, slippage), v.tokenOut.decimals)} ${v.tokenOut.symbol}`] : []
              })
              .join(' + '),
          }}
        />
      )}

      {legs.length > 1 && <p className="text-[11px] text-slate-400">A batch runs every swap in one transaction through the router. If one swap cannot meet its minimum, none of them execute.</p>}

      <details className="glass-inner p-3">
        <summary className="min-h-8 cursor-pointer list-none font-mono text-xs font-semibold text-white">Add a token by address</summary>
        <div className="mt-2 space-y-2">
          <div className="flex gap-2">
            <input name="token-contract-address" autoComplete="off" aria-label="Token contract address" value={customText} onChange={(e) => setCustomText(e.target.value)} placeholder="0x..." spellCheck={false} className={`${field} flex-1`} />
            <button type="button" onClick={() => void addCustom()} disabled={!isConnected || customBusy || !isAddress(customText.trim(), { strict: false })} className="btn-ghost !w-auto px-3 text-xs">{customBusy ? 'Checking...' : 'Add'}</button>
          </div>
          {!isConnected && <p className="text-[11px] text-slate-400">Connect a wallet to save a token.</p>}
          {customError && <p role="alert" className="text-xs text-red-300">{customError}</p>}
        </div>
      </details>

      {approvals.length > 0 && !problem && (
        <p className="text-[11px] text-slate-400">
          Your wallet will ask you to approve {approvals.map((a) => `${fmt(a.total, a.token!.decimals)} ${a.token!.symbol}`).join(', ')} for the router (exactly this much, never unlimited) if it has not been approved yet, then to sign the swap, which expires after {DEADLINE_SECONDS / 60} minutes.
        </p>
      )}

      {swap.state.step === 'working' && <p className="flex items-center gap-2 text-xs text-slate-300" aria-live="polite"><Loader2 className="size-4 animate-spin" aria-hidden /> {swap.state.detail}</p>}
      {swap.state.step === 'error' && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-200">{swap.state.error}</p>}
      {swap.state.step === 'done' && swap.state.tx && swap.state.chainId && (
        <div role="status" className="space-y-1 rounded-xl border border-green-400/30 bg-green-400/10 p-3 text-xs text-green-200">
          <p className="font-semibold">Swap submitted and confirmed.</p>
          <TxLink chainId={swap.state.chainId} hash={swap.state.tx} label="View transaction" />
        </div>
      )}

      {!isConnected ? (
        <ConnectKitButton.Custom>{({ show }) => <button type="button" className="btn-primary w-full" onClick={show}>Connect Wallet</button>}</ConnectKitButton.Custom>
      ) : (
        <button type="button" className="btn-primary w-full" disabled={!!problem || working} onClick={run}>
          {working ? 'Waiting for your wallet' : (problem ?? (legs.length > 1 ? `Swap ${legs.length} pairs in one transaction` : 'Swap on Uniswap'))}
        </button>
      )}
    </div>
  )
}
