'use client'

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pause, Play } from 'lucide-react'
import { api, ApiError } from './api'
import { VOID_TEXT, dateTime, minutes, points, timeOfDay, usd } from './format'
import { AdminActivity } from './AdminActivity'
import { AdminFees } from './AdminFees'
import { AdminPredictions } from './AdminPredictions'
import { UsdcAdmin } from './UsdcAdmin'
import { useAdminOverview } from './usePredict'
import type { Round } from './types'

const Pill = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${ok ? 'border-green-400 bg-green-50 text-green-800' : 'border-red-300 bg-red-50 text-red-800'}`}>
    <span className={`size-1.5 rounded-full ${ok ? 'bg-green-500' : 'bg-red-500'}`} aria-hidden />
    {children}
  </span>
)

function RoundsTable({ rounds, empty }: { rounds: Round[]; empty: string }) {
  if (rounds.length === 0) return <p className="rounded-xl border border-dashed border-sky-300 bg-white/70 px-3 py-3 text-center font-mono text-xs text-slate-500">{empty}</p>
  return (
    <div className="glass-inner overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left font-mono text-xs">
        <thead className="bg-sky-50 text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2">#</th>
            <th className="px-3 py-2">Round</th>
            <th className="px-3 py-2">Status</th>
            <th className="px-3 py-2">Locks</th>
            <th className="px-3 py-2">Ends</th>
            <th className="px-3 py-2">Entry → exit</th>
            <th className="px-3 py-2 text-right">Pools UP / DOWN</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-sky-100 tabular-nums text-slate-800">
          {rounds.map((r) => (
            <tr key={r.id}>
              <td className="px-3 py-2">{r.id}</td>
              <td className="whitespace-nowrap px-3 py-2">{r.asset} {minutes(r.durationS)}</td>
              <td className="px-3 py-2">
                {r.status}
                {r.outcome ? ` · ${r.outcome}` : ''}
                {r.voidReason ? ` · ${VOID_TEXT[r.voidReason] ?? r.voidReason}` : ''}
              </td>
              <td className="whitespace-nowrap px-3 py-2">{timeOfDay(r.locksAt)}</td>
              <td className="whitespace-nowrap px-3 py-2">{timeOfDay(r.endsAt)}</td>
              <td className="whitespace-nowrap px-3 py-2">{r.entryPrice ? `${usd(r.entryPrice)} → ${usd(r.exitPrice)}` : '--'}</td>
              <td className="px-3 py-2 text-right">{points(r.poolUp)} / {points(r.poolDown)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Admin only: the server refuses these calls for any wallet that is not on its admin list. */
export function AdminPanel({ token }: { token: string }) {
  const queryClient = useQueryClient()
  const overview = useAdminOverview(token, true)
  const [confirming, setConfirming] = useState(false)
  const toggle = useMutation<unknown, ApiError, boolean>({
    mutationFn: (pause) => api(pause ? '/admin/pause' : '/admin/resume', { method: 'POST', token }),
    onSuccess: () => {
      setConfirming(false)
      void queryClient.invalidateQueries({ queryKey: ['predict'] })
    },
  })

  if (overview.error) {
    return (
      <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-3 font-mono text-sm text-red-800">
        {overview.error.status === 403 ? 'This wallet is not an admin. Add its address to PREDICT_ADMIN_ADDRESSES on the server.' : overview.error.message}
      </p>
    )
  }
  const o = overview.data
  if (!o) return <p className="font-mono text-sm text-slate-500">Loading admin data…</p>

  return (
    <div className="space-y-3">
      <section className="glass-inner p-3" aria-label="Round creation">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wide text-slate-500">Round creation</h3>
            <Pill ok={!o.paused}>{o.paused ? 'Paused' : 'Running'}</Pill>
          </div>
          {!confirming ? (
            <button type="button" onClick={() => setConfirming(true)} className={`inline-flex min-h-11 items-center gap-2 rounded-xl border-2 px-4 font-mono text-sm font-bold ${o.paused ? 'border-green-500 bg-green-50 text-green-800' : 'border-orange-500 bg-orange-50 text-orange-800'}`}>
              {o.paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />} {o.paused ? 'Resume' : 'Pause'} round creation
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-slate-600">{o.paused ? 'Start creating rounds again?' : 'Stop creating new rounds? Running rounds still settle.'}</span>
              <button type="button" onClick={() => toggle.mutate(!o.paused)} disabled={toggle.isPending} className="min-h-10 rounded-lg border border-sky-600 bg-sky-600 px-3 font-mono text-xs font-bold text-white disabled:opacity-60">
                Confirm
              </button>
              <button type="button" onClick={() => setConfirming(false)} className="min-h-10 rounded-lg border border-sky-300 bg-white px-3 font-mono text-xs font-bold text-slate-700">
                Cancel
              </button>
            </div>
          )}
        </div>
        {toggle.error && <p role="alert" className="mt-2 font-mono text-xs text-red-700">{toggle.error.message}</p>}
      </section>

      {o.usdc && <UsdcAdmin info={o.usdc} />}
      {o.usdc?.enabled && <AdminFees owner={o.usdc.owner} />}
      {o.usdc?.enabled && <AdminPredictions token={token} />}
      <AdminActivity token={token} />

      <section className="glass-inner p-3" aria-label="Price feed">
        <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wide text-slate-500">Price feed</h3>
        <div className="mb-2 flex flex-wrap gap-2">
          <Pill ok={o.feed.healthy}>{o.feed.healthy ? 'Healthy' : 'Unhealthy'}</Pill>
          <Pill ok={!o.scheduler.lastError && o.serverNow - o.scheduler.lastRunAt < 10_000}>Scheduler {o.scheduler.lastRunAt ? timeOfDay(o.scheduler.lastRunAt) : 'not run'}</Pill>
        </div>
        {o.feed.reason && <p className="mb-2 font-mono text-xs text-red-700">{o.feed.reason}</p>}
        {o.scheduler.lastError && <p className="mb-2 font-mono text-xs text-red-700">Scheduler error: {o.scheduler.lastError}</p>}
        <dl className="grid gap-2 sm:grid-cols-2">
          {o.feed.sources.map((s) => (
            <div key={s.source} className="rounded-lg bg-sky-50 p-2 font-mono text-xs">
              <dt className="flex items-center justify-between font-bold text-slate-800">
                {s.source}
                <Pill ok={s.ok}>{s.ok ? 'ok' : 'error'}</Pill>
              </dt>
              <dd className="mt-1 text-slate-600">
                last ok {s.lastOkAt ? timeOfDay(s.lastOkAt) : 'never'}
                {s.lastError ? ` · last error "${s.lastError}" at ${timeOfDay(s.lastErrorAt)}` : ''}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 font-mono text-xs text-slate-600">
          BTC {usd(o.feed.prices.BTC?.price)} · ETH {usd(o.feed.prices.ETH?.price)}
        </p>
      </section>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ['Open', o.counts.open ?? 0],
          ['Live', o.counts.locked ?? 0],
          ['Settled', o.counts.settled ?? 0],
          ['Voided', o.counts.void ?? 0],
          ['Players', o.totals.users],
          ['Points held', o.totals.points],
          ['Pending bets', o.totals.pendingPredictions],
        ].map(([label, value]) => (
          <div key={String(label)} className="glass-inner p-2.5">
            <dt className="font-mono text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
            <dd className="font-mono text-lg font-bold tabular-nums text-slate-900">{points(Number(value))}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-1.5">
        <h3 className="font-mono text-xs font-bold uppercase tracking-wide text-slate-500">Live and upcoming rounds</h3>
        <RoundsTable rounds={o.live} empty="No open or live rounds." />
      </section>
      <section className="space-y-1.5">
        <h3 className="font-mono text-xs font-bold uppercase tracking-wide text-slate-500">Recently settled · {dateTime(o.serverNow)}</h3>
        <RoundsTable rounds={o.settled} empty="Nothing settled yet." />
      </section>
    </div>
  )
}
