'use client'

import { useCallback, useEffect, useState } from 'react'
import { useAccount } from 'wagmi'
import { CreateCoin } from './CreateCoin'
import { Explore } from './Explore'
import { CoinPage } from './CoinPage'
import { TokenCard } from './TokenCard'
import { useLpTokens } from './api'
import { LAUNCHPAD } from './chain'

type Tab = 'explore' | 'create' | 'mine'
const COIN = /^0x[0-9a-fA-F]{40}$/

/** The coin being viewed lives in `?coin=`, so a coin page can be shared and the Back button works. */
const readCoin = (): string | null => {
  const v = new URLSearchParams(window.location.search).get('coin')
  return v && COIN.test(v) ? v.toLowerCase() : null
}

function MyCoins({ onOpen }: { onOpen: (a: string) => void }) {
  const { address } = useAccount()
  const mine = useLpTokens('new', '', address?.toLowerCase())
  if (!address) return <p className="glass-inner p-4 font-mono text-sm text-slate-600">Connect your wallet to see the coins you launched.</p>
  if (!mine.data) return <p className="glass-inner p-4 font-mono text-sm text-slate-600">Loading your coins…</p>
  if (mine.data.length === 0) return <p className="glass-inner p-4 font-mono text-sm text-slate-600">You have not launched a coin yet.</p>
  return <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">{mine.data.map((t) => <li key={t.address}><TokenCard token={t} onOpen={onOpen} /></li>)}</ul>
}

/** Memecoin launchpad on Arc Testnet: explore coins, trade on the bonding curve, launch your own. */
export function LaunchpadPage() {
  const [tab, setTab] = useState<Tab>('explore')
  const [coin, setCoin] = useState<string | null>(() => readCoin())

  useEffect(() => {
    const onPop = () => setCoin(readCoin())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const open = useCallback((address: string | null) => {
    const url = new URL(window.location.href)
    if (address) url.searchParams.set('coin', address)
    else url.searchParams.delete('coin')
    window.history.pushState(null, '', url)
    setCoin(address)
  }, [])

  if (!LAUNCHPAD) {
    return <p className="glass-inner p-4 font-mono text-sm text-slate-700">The launchpad is not set up yet. Deploy the contract and set NEXT_PUBLIC_LAUNCHPAD_ADDRESS.</p>
  }
  if (coin) return <CoinPage address={coin} onBack={() => open(null)} />

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Launchpad" className="flex gap-1.5 font-mono">
        {([['explore', 'Explore'], ['create', 'Launch'], ['mine', 'My coins']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`min-h-10 rounded-lg border px-3 text-xs font-bold ${tab === id ? 'border-sky-400 bg-sky-50 text-sky-800 ring-1 ring-sky-300' : 'border-sky-100 bg-white/70 text-slate-600'}`}>{label}</button>
        ))}
      </div>
      {tab === 'explore' && <Explore onOpen={open} onCreate={() => setTab('create')} />}
      {tab === 'create' && <CreateCoin onCreated={(a) => { setTab('explore'); open(a) }} />}
      {tab === 'mine' && <MyCoins onOpen={open} />}
    </div>
  )
}
