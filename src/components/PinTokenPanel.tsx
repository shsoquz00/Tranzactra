'use client'

import { useState } from 'react'
import { Pin as PinIcon, X } from 'lucide-react'
import { useConfig } from 'wagmi'
import { addPin, pinKey, removePin, verifyToken, type Pin } from '@/lib/pins'
import { PORTFOLIO_CHAINS } from '@/hooks/usePortfolioAssets'
import { shortAddress } from '@/lib/format'
import { ChainIcon } from './ui'

const field = 'min-h-11 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 font-mono text-sm text-white outline-none placeholder:text-slate-500 focus:border-sky-300/60 focus-visible:ring-2 focus-visible:ring-sky-300/40'

/** Pin a custom testnet token (chain and contract address) so its balance is read with the defaults. */
export function PinTokenPanel({ account, pins }: { account: string; pins: readonly Pin[] }) {
  const config = useConfig()
  const [chainId, setChainId] = useState<number>(PORTFOLIO_CHAINS[0].chainId)
  const [address, setAddress] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const submit = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const pin = await verifyToken(config, chainId, address.trim(), label)
      addPin(account, pin)
      setAddress('')
      setLabel('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not pin that token.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="glass-inner group p-2.5 sm:p-3">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 font-mono text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
        <PinIcon className="size-4 text-sky-300" aria-hidden />
        Pin a testnet token
        <span className="ml-auto rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] font-normal text-slate-300">{pins.length} pinned</span>
      </summary>
      <div className="mt-3 space-y-2.5">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-xs text-slate-300">
            Chain
            <select name="pintokenpanel-select-1" value={chainId} onChange={(e) => setChainId(Number(e.target.value))} className={`${field} mt-1`}>
              {PORTFOLIO_CHAINS.map((c) => (
                <option key={c.chainId} value={c.chainId}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-slate-300">
            Symbol (optional label)
            <input name="read-from-the-contract" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={12} placeholder="Read from the contract" className={`${field} mt-1`} />
          </label>
        </div>
        <label className="block text-xs text-slate-300">
          Contract address
          <input name="pintokenpanel-input-2" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x..." spellCheck={false} autoComplete="off" className={`${field} mt-1`} />
        </label>
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {error}
          </p>
        )}
        <button type="button" onClick={() => void submit()} disabled={busy || !address.trim()} className="btn-primary !w-auto px-5">
          {busy ? 'Checking token...' : 'Pin token'}
        </button>
        {pins.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 pt-1" aria-label="Pinned tokens">
            {pins.map((p) => (
              <li key={pinKey(p)} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 py-1 pl-2 pr-1 font-mono text-[11px] text-slate-200">
                <ChainIcon chainId={p.chainId} size={14} />
                {p.symbol} <span className="text-slate-500">{shortAddress(p.address)}</span>
                <button type="button" onClick={() => removePin(account, p)} aria-label={`Unpin ${p.symbol}`} className="inline-flex size-6 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}
