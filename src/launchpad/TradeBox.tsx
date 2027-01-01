'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { ConnectKitButton } from 'connectkit'
import { erc20Abi, formatUnits, parseUnits, type Address } from 'viem'
import { useAccount, useReadContract, useReadContracts } from 'wagmi'
import { TxLink } from '@/components/ui'
import { useLpConfig, type LpToken } from './api'
import { LAUNCHPAD, LAUNCHPAD_CHAIN_ID, TOKEN_DECIMALS, USDC_ADDRESS, USDC_DECIMALS, launchpadAbi } from './chain'
import { fmtTokens, fmtUsdcRaw } from './format'
import { useQuote, useTrade, type Side } from './useTrade'

const SLIPPAGE = [100, 300, 1000] as const
const field = 'min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 text-right font-mono text-lg text-slate-900 outline-none placeholder:text-slate-400 focus:border-sky-400'

const clean = (value: string, decimals: number): string | null => {
  const v = value.replace(/,/g, '')
  if (v === '') return ''
  if (!/^\d*\.?\d*$/.test(v)) return null
  const fraction = v.split('.')[1]
  return fraction !== undefined && fraction.length > decimals ? null : v
}
const parse = (text: string, decimals: number): bigint | null => {
  if (!text || text === '.') return null
  try {
    const n = parseUnits(text, decimals)
    return n > 0n ? n : null
  } catch {
    return null
  }
}

export function TradeBox({ token }: { token: LpToken }) {
  const { address, isConnected } = useAccount()
  const config = useLpConfig()
  const [side, setSide] = useState<Side>('buy')
  const [text, setText] = useState('')
  const [slippage, setSlippage] = useState<(typeof SLIPPAGE)[number]>(300)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000)
    return () => window.clearInterval(id)
  }, [])

  const inDecimals = side === 'buy' ? USDC_DECIMALS : TOKEN_DECIMALS
  const amount = parse(text, inDecimals)
  const quote = useQuote(token.address, side, amount, token.graduated)

  const balances = useReadContracts({
    allowFailure: true,
    contracts: [
      { address: USDC_ADDRESS, abi: erc20Abi, functionName: 'balanceOf', args: [address as Address], chainId: LAUNCHPAD_CHAIN_ID },
      { address: token.address as Address, abi: erc20Abi, functionName: 'balanceOf', args: [address as Address], chainId: LAUNCHPAD_CHAIN_ID },
    ],
    query: { enabled: !!address, refetchInterval: 8_000 },
  })
  const usdcBal = balances.data?.[0]?.result
  const tokenBal = balances.data?.[1]?.result

  const trade = useTrade(() => {
    setText('')
    void balances.refetch()
  })

  // The first seconds after a launch cap how much one wallet can buy. Read what this wallet already bought.
  const age = nowSec - Math.floor(new Date(token.createdAt).getTime() / 1000)
  const earlyWindow = Number(config.data?.earlyWindow ?? 0)
  const early = !token.graduated && side === 'buy' && age < earlyWindow
  const bought = useReadContract({ address: LAUNCHPAD, abi: launchpadAbi, functionName: 'earlyPurchased', args: [token.address as Address, address as Address], chainId: LAUNCHPAD_CHAIN_ID, query: { enabled: early && !!address && !!LAUNCHPAD } })
  const cap = config.data ? (BigInt(config.data.curveTokens) * BigInt(config.data.earlyCapBps)) / 10_000n : 0n
  const remaining = early ? (cap > (bought.data ?? 0n) ? cap - (bought.data ?? 0n) : 0n) : null

  const q = quote.data
  const minOut = q ? (q.receive * BigInt(10_000 - slippage)) / 10_000n : 0n
  const have = side === 'buy' ? usdcBal : tokenBal
  const problem = ((): string | null => {
    if (!amount) return 'Enter an amount'
    if (quote.isFetching && !q) return 'Getting a live price'
    if (quote.isError) return 'This amount cannot be quoted'
    if (!q || q.receive === 0n) return 'Amount too small'
    if (typeof have === 'bigint' && q.pay > have) return side === 'buy' ? 'Not enough USDC' : 'Not enough tokens'
    if (remaining !== null && q.receive > remaining) return `First-minute limit: at most ${fmtTokens(remaining)} per wallet`
    return null
  })()
  const working = trade.state.step === 'working'

  const setFraction = (num: bigint, den: bigint) => {
    if (typeof have !== 'bigint') return
    setText(formatUnits((have * num) / den, inDecimals))
  }

  return (
    <section aria-label="Trade" className="glass-inner space-y-3 p-3 font-mono">
      <div role="radiogroup" aria-label="Buy or sell" className="grid grid-cols-2 gap-1.5">
        {(['buy', 'sell'] as const).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={side === s} disabled={working} onClick={() => { setSide(s); setText(''); trade.reset() }} className={`min-h-10 rounded-lg border text-sm font-bold capitalize ${side === s ? (s === 'buy' ? 'border-green-500 bg-green-50 text-green-800' : 'border-red-500 bg-red-50 text-red-800') : 'border-sky-100 bg-white text-slate-500'}`}>
            {s}
          </button>
        ))}
      </div>

      <label className="block space-y-1">
        <span className="flex justify-between text-xs text-slate-500">
          <span>You pay ({side === 'buy' ? 'USDC' : token.symbol})</span>
          <span>{typeof have === 'bigint' ? `Balance ${side === 'buy' ? fmtUsdcRaw(have) : fmtTokens(have)}` : isConnected ? 'Reading balance' : ''}</span>
        </span>
        <input inputMode="decimal" value={text} disabled={working} placeholder="0.00" onChange={(e) => { const n = clean(e.target.value, inDecimals); if (n !== null) setText(n) }} className={field} />
      </label>
      <div className="flex flex-wrap gap-1.5">
        {side === 'buy'
          ? [1, 5, 25].map((u) => <button key={u} type="button" disabled={working} onClick={() => setText(String(u))} className="min-h-8 rounded-md border border-sky-100 bg-white px-2.5 text-[11px] font-bold text-slate-600">${u}</button>)
          : ([[1n, 4n, '25%'], [1n, 2n, '50%'], [1n, 1n, 'Max']] as const).map(([n, d, label]) => <button key={label} type="button" disabled={working || typeof have !== 'bigint'} onClick={() => setFraction(n, d)} className="min-h-8 rounded-md border border-sky-100 bg-white px-2.5 text-[11px] font-bold text-slate-600">{label}</button>)}
      </div>

      <div className="space-y-1 rounded-xl bg-sky-50/70 p-3 text-xs text-slate-600">
        <p className="flex justify-between"><span>You receive</span><b className="tabular-nums text-slate-900">{q && amount ? (side === 'buy' ? `${fmtTokens(q.receive)} ${token.symbol}` : `${fmtUsdcRaw(q.receive)} USDC`) : '--'}</b></p>
        {q && amount && q.fee > 0n && <p className="flex justify-between"><span>Fee ({Number(config.data?.tradeFeeBps ?? 0) / 100}%)</span><span className="tabular-nums">{fmtUsdcRaw(q.fee, 4)} USDC</span></p>}
        {q && amount && <p className="flex justify-between"><span>Minimum guaranteed ({slippage / 100}% slippage)</span><span className="tabular-nums">{side === 'buy' ? `${fmtTokens(minOut)} ${token.symbol}` : `${fmtUsdcRaw(minOut)} USDC`}</span></p>}
        {q?.graduates && <p className="font-bold text-green-700">This buy completes the curve and moves the coin to its pool.</p>}
        {q && side === 'buy' && amount && q.pay < amount && <p>Only {fmtUsdcRaw(q.pay)} USDC is needed to finish the curve; the rest stays in your wallet.</p>}
        {remaining !== null && <p className="text-amber-700">First {earlyWindow}s: each wallet may buy up to {fmtTokens(cap)} tokens ({fmtTokens(remaining)} left for you).</p>}
      </div>

      <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
        <span>Slippage</span>
        {SLIPPAGE.map((s) => <button key={s} type="button" disabled={working} aria-pressed={slippage === s} onClick={() => setSlippage(s)} className={`min-h-8 rounded-md border px-2 font-bold ${slippage === s ? 'border-sky-400 bg-sky-50 text-sky-800' : 'border-sky-100 bg-white text-slate-500'}`}>{s / 100}%</button>)}
      </div>

      {working && <p className="flex items-center gap-2 text-xs text-slate-600" aria-live="polite"><Loader2 className="size-4 animate-spin" aria-hidden /> {trade.state.detail}</p>}
      {trade.state.step === 'error' && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-800">{trade.state.error}</p>}
      {trade.state.step === 'done' && trade.state.tx && <p role="status" className="rounded-xl border border-green-300 bg-green-50 p-3 text-xs text-green-800">Trade confirmed. <TxLink chainId={LAUNCHPAD_CHAIN_ID} hash={trade.state.tx} label="View transaction" /></p>}

      {!isConnected ? (
        <ConnectKitButton.Custom>{({ show }) => <button type="button" onClick={show} className="btn-primary w-full">Connect Wallet</button>}</ConnectKitButton.Custom>
      ) : (
        <button type="button" disabled={!!problem || working} onClick={() => amount && q && void trade.run({ token: token.address, side, graduated: token.graduated, amount: side === 'buy' ? q.pay : amount, minOut })} className="btn-primary w-full">
          {working ? 'Waiting for your wallet' : (problem ?? `${side === 'buy' ? 'Buy' : 'Sell'} ${token.symbol}`)}
        </button>
      )}
      <p className="text-[11px] text-slate-400">Testnet only. Coins are created by anyone and can lose all value. Your wallet approves exactly the amount you trade.</p>
    </section>
  )
}
