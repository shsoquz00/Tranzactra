'use client'

import { useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import { Loader2, TrendingDown, TrendingUp } from 'lucide-react'
import { useAccount, useSwitchChain } from 'wagmi'
import { clock } from './format'
import { predictChain } from './chainEnv'
import { txUrl } from './chainConfig'
import { TxStatus } from './TxStatus'
import { estimateUsdcPayout, fromRaw, toRaw, usdcText } from './usdcFormat'
import { useUsdcActions, useUsdcBalance } from './useUsdc'
import type { UsdcPrediction, UsdcRound, UsdcState } from './types'

interface Props {
  usdc: UsdcState
  lane: number
  idx: number
  opensAtMs: number
  locksAtMs: number
  nowMs: number
  feedHealthy: boolean
  round: UsdcRound | undefined
  mine: UsdcPrediction | undefined
}

const CHIPS = ['1', '5', '10', '25']

/**
 * Stake real Arc Testnet USDC on UP or DOWN. The wallet network is checked first, USDC is approved only for the exact
 * stake when needed, and every transaction step shows its state and explorer link.
 */
export function UsdcBetSheet({ usdc, lane, idx, opensAtMs, locksAtMs, nowMs, feedHealthy, round, mine }: Props) {
  const { isConnected, chainId } = useAccount()
  const { switchChain, isPending: switching } = useSwitchChain()
  const balance = useUsdcBalance()
  const actions = useUsdcActions()
  const [stake, setStake] = useState('5')
  const rules = usdc.rules
  if (!rules) return null

  const amount = toRaw(stake)
  const min = BigInt(rules.minStake)
  const max = BigInt(rules.maxStake)
  const closed = nowMs >= locksAtMs - rules.lockBuffer * 1000 || nowMs < opensAtMs
  // Time left to predict in this round, shown inside the UP and DOWN buttons.
  const remainingMs = Math.max(0, locksAtMs - rules.lockBuffer * 1000 - nowMs)
  const mismatch = usdc.chainId !== predictChain.chainId || usdc.escrowAddress?.toLowerCase() !== predictChain.escrowAddress?.toLowerCase()
  const wrongNetwork = isConnected && chainId !== predictChain.chainId

  let blocker: string | null = null
  if (mismatch) blocker = 'This app and the Predict.live server are set to different networks. USDC predictions are off.'
  else if (!balance.supported) blocker = `${predictChain.network} is not set up in this wallet connection.`
  else if (usdc.paused) blocker = 'USDC predictions are paused right now.'
  else if (!feedHealthy) blocker = 'Live prices are unavailable, so new predictions are paused.'
  else if (closed) blocker = 'Predictions for this round have closed.'
  else if (amount === null) blocker = 'Enter a USDC amount.'
  else if (amount < min || amount > max) blocker = `Stake between ${fromRaw(min)} and ${fromRaw(max)} USDC.`
  else if (isConnected && !wrongNetwork && balance.raw !== undefined && amount > balance.raw) blocker = 'Not enough USDC in your wallet.'
  else if (isConnected && !wrongNetwork && balance.isError) blocker = 'Your USDC balance could not be read. Try again in a moment.'

  const poolUp = BigInt(round?.poolUp ?? '0')
  const poolDown = BigInt(round?.poolDown ?? '0')
  const upEst = amount !== null && !blocker ? estimateUsdcPayout(amount, poolUp, poolDown, rules.feeBps) : null
  const downEst = amount !== null && !blocker ? estimateUsdcPayout(amount, poolDown, poolUp, rules.feeBps) : null

  if (mine) {
    return (
      <div className="space-y-1.5 rounded-xl border border-sky-300 bg-sky-50 p-3 font-mono text-sm text-slate-700">
        <p>
          You staked <span className="font-bold">{usdcText(mine.amount)}</span> on <span className={mine.side === 'UP' ? 'font-bold text-green-700' : 'font-bold text-red-700'}>{mine.side}</span>. Good luck.
        </p>
        <a href={txUrl(predictChain, mine.txHash)} target="_blank" rel="noopener noreferrer" className="text-xs font-bold text-sky-700 underline">
          View transaction
        </a>
      </div>
    )
  }

  if (!isConnected) {
    return (
      <ConnectKitButton.Custom>
        {({ show }) => (
          <button type="button" onClick={show} className="flex min-h-12 w-full items-center justify-center rounded-xl border border-sky-500 bg-sky-500 px-4 font-mono text-sm font-bold text-white transition hover:bg-sky-600">
            Connect wallet to stake USDC
          </button>
        )}
      </ConnectKitButton.Custom>
    )
  }

  const disabled = Boolean(blocker) || actions.busy
  const send = (side: 1 | 2) => {
    if (amount === null || blocker) return
    void actions.place({ lane, idx, side, amount }).then((ok) => ok && void balance.refetch())
  }

  return (
    <div className="space-y-2.5">
      <p className="flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] text-slate-600">
        <span>
          Wallet balance:{' '}
          <b className="tabular-nums text-slate-900">{wrongNetwork ? 'switch network' : balance.isLoading ? 'loading...' : balance.raw === undefined ? 'unavailable' : usdcText(balance.raw)}</b>
        </span>
        <span>
          Stake {fromRaw(min)}-{fromRaw(max)} USDC
        </span>
      </p>

      {wrongNetwork ? (
        <button
          type="button"
          onClick={() => switchChain({ chainId: predictChain.chainId })}
          disabled={switching}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-orange-500 bg-orange-100 px-4 font-mono text-sm font-bold text-orange-900 transition hover:bg-orange-200 disabled:opacity-60"
        >
          {switching && <Loader2 className="size-4 animate-spin" aria-hidden />} Switch wallet to {predictChain.network}
        </button>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Stake in USDC">
            {CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setStake(c)}
                className={`min-h-7 flex-1 rounded-md border px-1.5 font-mono text-[11px] font-semibold transition ${stake === c ? 'border-sky-500 bg-sky-100 text-sky-800' : 'border-sky-200 bg-white text-slate-600 hover:border-sky-400'}`}
              >
                {c}
              </button>
            ))}
            <label className="relative flex-[2]">
              <span className="sr-only">Stake in USDC</span>
              <input name="usdcbetsheet-input-1" autoComplete="off"
                inputMode="decimal"
                value={stake}
                onChange={(e) => new RegExp(`^\\d{0,6}(\\.\\d{0,${predictChain.decimals}})?$`).test(e.target.value) && setStake(e.target.value)}
                className="min-h-7 w-full rounded-md border border-sky-300 bg-white px-2 pr-11 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-200"
              />
              <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 font-mono text-[9px] text-slate-400">USDC</span>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {([1, 2] as const).map((side) => {
              const isUp = side === 1
              const est = isUp ? upEst : downEst
              const Icon = isUp ? TrendingUp : TrendingDown
              return (
                <button
                  key={side}
                  type="button"
                  disabled={disabled}
                  onClick={() => send(side)}
                  className={`flex min-h-[4.5rem] flex-col items-center justify-center rounded-xl border-2 px-2 py-1.5 font-mono transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${
                    isUp ? 'border-green-500 bg-green-50 text-green-800 hover:bg-green-100' : 'border-red-500 bg-red-50 text-red-800 hover:bg-red-100'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-sm font-bold">
                    {actions.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Icon className="size-4" aria-hidden />} {isUp ? 'UP' : 'DOWN'}
                  </span>
                  <span className={`text-lg font-bold leading-tight tabular-nums ${closed ? 'text-slate-500' : remainingMs < 30_000 ? 'text-orange-700' : ''}`} aria-label={closed ? 'Predictions closed' : `${clock(remainingMs)} left to predict`}>
                    {closed ? 'closed' : clock(remainingMs)}
                  </span>
                  <span className="text-[10px] opacity-80">{est !== null ? `wins ≈ ${usdcText(est)}` : ' '}</span>
                </button>
              )
            })}
          </div>
        </>
      )}

      {blocker && !wrongNetwork && (
        <p role="alert" className="rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-1.5 font-mono text-xs text-orange-800">
          {blocker}
        </p>
      )}
      <TxStatus steps={actions.steps} doneText="Your prediction is on chain." />
    </div>
  )
}
