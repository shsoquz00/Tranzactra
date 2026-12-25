'use client'

import { useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import { ExternalLink, Loader2 } from 'lucide-react'
import { useAccount } from 'wagmi'
import { predictChain } from './chainEnv'
import { txUrl } from './chainConfig'
import { Countdown } from './Countdown'
import { TxStatus } from './TxStatus'
import { dateTime, minutes, pct, usd } from './format'
import { REFUND_TEXT, usdcText } from './usdcFormat'
import { useUsdcActions, useUsdcBalance, useUsdcPredictions } from './useUsdc'
import type { UsdcPrediction, UsdcState } from './types'

const TONE: Record<UsdcPrediction['status'], string> = {
  pending: 'border-sky-300 bg-sky-50 text-sky-800',
  won: 'border-green-400 bg-green-50 text-green-800',
  lost: 'border-red-300 bg-red-50 text-red-800',
  refunded: 'border-slate-300 bg-slate-50 text-slate-700',
  stale: 'border-orange-300 bg-orange-50 text-orange-800',
}

function resultText(p: UsdcPrediction): string {
  if (p.status === 'refunded') return REFUND_TEXT[p.refundReason ?? ''] ?? 'Refunded'
  if (p.status === 'stale') return 'Not settled in time: unlock your refund'
  return { pending: 'Pending', won: 'Won', lost: 'Lost' }[p.status]
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="glass-inner p-2.5">
      <dt className="font-mono text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className={`font-mono text-lg font-bold tabular-nums ${tone ?? 'text-slate-900'}`}>{value}</dd>
    </div>
  )
}

const TxLink = ({ hash, label }: { hash: string | null; label: string }) =>
  hash ? (
    <a href={txUrl(predictChain, hash)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-bold text-sky-700 underline">
      {label} <ExternalLink className="size-3" aria-hidden />
    </a>
  ) : null

/** Real USDC predictions of the connected wallet: stake, payout, refund status, prices, fee and every transaction. */
export function UsdcDashboard({ usdc, nowMs }: { usdc: UsdcState; nowMs: number }) {
  const { address, isConnected } = useAccount()
  const balance = useUsdcBalance()
  const list = useUsdcPredictions(address)
  const actions = useUsdcActions()
  const [claimingId, setClaimingId] = useState<number | null>(null)

  if (!isConnected) {
    return (
      <div className="glass-inner space-y-2 p-4 text-center font-mono text-sm text-slate-700">
        <p>Connect your wallet to see your {usdc.label ?? 'USDC'} predictions.</p>
        <ConnectKitButton.Custom>
          {({ show }) => (
            <button type="button" onClick={show} className="inline-flex min-h-11 items-center rounded-xl border border-sky-500 bg-sky-500 px-4 text-sm font-bold text-white hover:bg-sky-600">
              Connect wallet
            </button>
          )}
        </ConnectKitButton.Custom>
      </div>
    )
  }
  if (list.isError) {
    return (
      <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-3 font-mono text-sm text-red-800">
        Your USDC predictions could not be loaded. <button type="button" onClick={() => void list.refetch()} className="font-bold underline">Try again</button>
      </p>
    )
  }

  const rows = list.data?.predictions ?? []
  const active = rows.filter((p) => p.status === 'pending')
  const decided = rows.filter((p) => p.status === 'won' || p.status === 'lost')
  const wins = decided.filter((p) => p.status === 'won').length
  const net = decided.reduce((sum, p) => sum + (p.status === 'won' ? BigInt(p.payout ?? '0') - BigInt(p.amount) : -BigInt(p.amount)), 0n)
  const staked = rows.reduce((sum, p) => sum + BigInt(p.amount), 0n)
  const claimable = rows.filter((p) => p.claimable || p.status === 'stale')

  const claim = (p: UsdcPrediction) => {
    setClaimingId(p.id)
    void actions.claim({ lane: p.lane, idx: p.idx, unlockStale: p.status === 'stale' })
  }

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Wallet USDC" value={balance.raw === undefined ? '--' : usdcText(balance.raw)} />
        <Stat label="Win rate" value={decided.length ? pct(wins / decided.length, 0) : '--'} />
        <Stat label="Total staked" value={usdcText(staked)} />
        <Stat label="Net result" value={`${net >= 0n ? '+' : ''}${usdcText(net)}`} tone={net > 0n ? 'text-green-700' : net < 0n ? 'text-red-700' : undefined} />
      </dl>

      {claimable.length > 0 && <p className="rounded-xl border border-green-300 bg-green-50 px-3 py-2 font-mono text-xs text-green-900">You have {claimable.length} {claimable.length === 1 ? 'payout or refund' : 'payouts or refunds'} to claim.</p>}

      <section aria-label="Active predictions" className="space-y-1.5">
        <h3 className="px-1 font-mono text-xs font-bold uppercase tracking-wide text-slate-500">Active</h3>
        {active.length === 0 ? (
          <p className="rounded-xl border border-dashed border-sky-300 bg-white/70 px-3 py-4 text-center font-mono text-xs text-slate-500">No active USDC predictions.</p>
        ) : (
          <ul className="space-y-2">
            {active.map((p) => (
              <li key={p.id} className="glass-inner p-3">
                <div className="flex items-center justify-between font-mono text-sm font-bold text-slate-900">
                  <span>{p.asset} · {minutes(p.durationS)}</span>
                  <span className={p.side === 'UP' ? 'text-green-700' : 'text-red-700'}>{p.side}</span>
                </div>
                <p className="font-mono text-xs text-slate-600">
                  Staked {usdcText(p.amount)} · entry {p.round.entryPrice !== null ? usd(p.round.entryPrice) : 'locks soon'} · <TxLink hash={p.txHash} label="Stake tx" />
                </p>
                <div className="mt-1.5">
                  <Countdown targetMs={p.round.endsAt} nowMs={nowMs} totalMs={p.durationS * 2000} label="Settles in" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="History" className="space-y-1.5">
        <h3 className="px-1 font-mono text-xs font-bold uppercase tracking-wide text-slate-500">History</h3>
        {list.isLoading ? (
          <p role="status" className="px-1 font-mono text-xs text-slate-500">Loading...</p>
        ) : rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-sky-300 bg-white/70 px-3 py-4 text-center font-mono text-xs text-slate-500">Your USDC predictions will show up here.</p>
        ) : (
          <div className="glass-inner overflow-x-auto">
            <table className="w-full min-w-[56rem] text-left font-mono text-xs">
              <thead className="text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  {['Time', 'Market', 'Side', 'Stake', 'Result', 'Entry → settle', 'Fee', 'Payout', 'Transactions', ''].map((h) => (
                    <th key={h} className="px-2 py-2 font-bold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-sky-100 tabular-nums text-slate-800">
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap px-2 py-2">{dateTime(p.blockTime)}</td>
                    <td className="whitespace-nowrap px-2 py-2 font-bold">{p.asset} {minutes(p.durationS)}</td>
                    <td className={`px-2 py-2 font-bold ${p.side === 'UP' ? 'text-green-700' : 'text-red-700'}`}>{p.side}</td>
                    <td className="whitespace-nowrap px-2 py-2">{usdcText(p.amount)}</td>
                    <td className="px-2 py-2">
                      <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-bold ${TONE[p.status]}`}>{resultText(p)}</span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2">{p.round.entryPrice !== null && p.round.exitPrice !== null ? `${usd(p.round.entryPrice)} → ${usd(p.round.exitPrice)}` : '--'}</td>
                    <td className="whitespace-nowrap px-2 py-2">{p.round.status === 'settled' && p.round.fee !== null ? usdcText(p.round.fee) : '--'}</td>
                    <td className="whitespace-nowrap px-2 py-2 font-bold">{p.payout !== null ? usdcText(p.payout) : '--'}</td>
                    <td className="space-x-2 whitespace-nowrap px-2 py-2">
                      <TxLink hash={p.txHash} label="Stake" />
                      <TxLink hash={p.round.settleTx} label="Settled" />
                      <TxLink hash={p.claimTx} label="Claim" />
                    </td>
                    <td className="px-2 py-2">
                      {p.claimed ? (
                        <span className="text-slate-500">Claimed</span>
                      ) : p.claimable || p.status === 'stale' ? (
                        <button type="button" disabled={actions.busy} onClick={() => claim(p)} className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-green-500 bg-green-50 px-2.5 text-xs font-bold text-green-800 hover:bg-green-100 disabled:opacity-50">
                          {actions.busy && claimingId === p.id && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                          {p.status === 'stale' ? 'Unlock & claim' : p.status === 'refunded' ? 'Claim Refund' : 'Claim USDC'}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <TxStatus steps={actions.steps} doneText="Done. Your USDC is in your wallet." />
      </section>
    </div>
  )
}
