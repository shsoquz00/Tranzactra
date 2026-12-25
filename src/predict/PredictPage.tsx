'use client'

import { useState } from 'react'
import { useAccount } from 'wagmi'
import { Info, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { AdminPanel } from './AdminPanel'
import { AssetSwitcher } from './AssetSwitcher'
import { Markets } from './Markets'
import { UsdcDashboard } from './UsdcDashboard'
import { useUsdcPredictions } from './useUsdc'
import { useApiStatus } from './useApiStatus'
import { describeBase } from './api'
import type { PredictAsset } from './types'
import { useMe, usePredictSession, usePredictState, useServerNow } from './usePredict'

type View = 'markets' | 'mine' | 'admin'

const Card = ({ children }: { children: React.ReactNode }) => <div className="glass-inner p-4 font-mono text-sm text-slate-700">{children}</div>

/**
 * Predict.live: short BTC and ETH rounds, staked in real Arc Testnet USDC. Prices, round times and results come from the
 * server and the escrow contract. This page is self-contained and light themed: white surfaces, blue terminal accents.
 */
export function PredictPage() {
  const [view, setView] = useState<View>('markets')
  const [asset, setAsset] = useState<PredictAsset>('BTC')
  const [infoOpen, setInfoOpen] = useState(false)
  const state = usePredictState()
  const session = usePredictSession()
  const me = useMe(session.token, session.signOut)
  const nowMs = useServerNow(state.data?.clockOffsetMs ?? 0)
  const { address: walletAddress } = useAccount()
  const usdcList = useUsdcPredictions(walletAddress)
  const apiStatus = useApiStatus()

  // One failed poll should not blank the page: show the last good state and retry. The card appears when there is no
  // data yet, or the server has stayed unreachable for several polls in a row.
  if (state.error && (!state.data || apiStatus.consecutiveFailures >= 3)) {
    const unreachable = state.error.code === 'unavailable'
    return (
      <Card>
        <p className="font-bold text-orange-700">Predict.live is not available right now.</p>
        <p className="mt-1 text-slate-600">{unreachable ? 'The Predict.live server cannot be reached from here, so predictions are disabled. It keeps retrying every second.' : state.error.message}</p>
        {unreachable && apiStatus.failures.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs text-slate-500">
            {apiStatus.failures.map((f) => (
              <li key={f.base}>
                Tried <b className="text-slate-700">{describeBase(f.base)}</b>: {f.reason}
              </li>
            ))}
          </ul>
        )}
        {unreachable && apiStatus.configured && (
          <p className="mt-2 text-xs text-slate-500">
            This build points at <b className="text-slate-700">{describeBase(apiStatus.configured)}</b> (NEXT_PUBLIC_PREDICT_API_URL). Check that the server is running there and that its PREDICT_CORS_ORIGINS includes this site&apos;s address.
          </p>
        )}
        <button type="button" onClick={() => void state.refetch()} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-sky-500 bg-sky-50 px-3 text-xs font-bold text-sky-800">
          <RefreshCw className="size-4" aria-hidden /> Try again
        </button>
      </Card>
    )
  }
  if (!state.data) {
    return (
      <Card>
        <span className="inline-flex items-center gap-2">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Connecting to live markets…
        </span>
      </Card>
    )
  }

  const usdc = state.data.usdc
  const isOwner = Boolean(walletAddress && usdc?.owner && walletAddress.toLowerCase() === usdc.owner.toLowerCase())
  const showAdmin = isOwner || Boolean(me.data?.admin)
  const btn = (on: boolean) => `inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition ${on ? 'border-sky-400/60 bg-sky-400/10 text-slate-900 ring-1 ring-sky-400/50' : 'border-white/10 bg-white/5 text-slate-600 hover:border-sky-400/50'}`
  const active: View = view === 'admin' && !showAdmin ? 'markets' : view

  return (
    <section aria-label="Predict.live" className="glass-card vault-glass space-y-3 p-3 font-mono sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <AssetSwitcher
          asset={asset}
          onChange={(a) => {
            setAsset(a)
            setView('markets')
          }}
        />
        <button
          type="button"
          aria-pressed={active === 'markets' && infoOpen}
          onClick={() => {
            setView('markets')
            setInfoOpen((o) => (active === 'markets' ? !o : true))
          }}
          className={btn(active === 'markets' && infoOpen)}
        >
          <Info className="size-4" aria-hidden /> Info
        </button>
        <button type="button" aria-pressed={active === 'mine'} onClick={() => setView(active === 'mine' ? 'markets' : 'mine')} className={btn(active === 'mine')}>
          My predictions
        </button>
        {showAdmin && (
          <button type="button" aria-pressed={active === 'admin'} onClick={() => setView(active === 'admin' ? 'markets' : 'admin')} className={btn(active === 'admin')}>
            Admin
          </button>
        )}
      </div>

      {apiStatus.usingFallback && apiStatus.configured && (
        <p role="status" className="rounded-lg border border-sky-300/60 bg-sky-50 px-2.5 py-1.5 text-xs text-sky-900">
          The configured server ({describeBase(apiStatus.configured)}) did not answer, so this preview is using the local Predict.live server instead.
        </p>
      )}
      {state.error && state.data && (
        <p role="status" className="rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-1.5 text-xs text-orange-900">
          Lost contact with the Predict.live server. Reconnecting… prices shown may be a few seconds old.
        </p>
      )}

      {active === 'markets' && <Markets state={state.data} nowMs={nowMs} usdcMine={usdcList.data?.predictions ?? []} asset={asset} infoOpen={infoOpen} />}
      {active === 'mine' && (usdc?.enabled ? <UsdcDashboard usdc={usdc} nowMs={nowMs} /> : <Card>USDC predictions are not available right now, so there is nothing to show yet.</Card>)}
      {active === 'admin' &&
        (session.token && me.data?.admin ? (
          <AdminPanel token={session.token} />
        ) : (
          <Card>
            <p>Admin tools need a signed-in admin wallet.</p>
            {!session.isConnected ? (
              <p className="mt-1 text-slate-500">Connect your wallet first.</p>
            ) : (
              <button type="button" onClick={() => void session.signIn()} disabled={session.busy} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-sky-500 bg-sky-500 px-3 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-60">
                {session.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />} Sign in as admin
              </button>
            )}
            {session.error && <p role="alert" className="mt-2 text-xs text-red-700">{session.error}</p>}
            {session.token && me.data && !me.data.admin && <p role="alert" className="mt-2 text-xs text-red-700">This wallet is not an admin. Add its address to PREDICT_ADMIN_ADDRESSES on the server.</p>}
          </Card>
        ))}
    </section>
  )
}
