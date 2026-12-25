'use client'

import { useEffect, useRef, useState } from 'react'
import { TokenBTC, TokenETH } from '@web3icons/react'
import { ChevronDown } from 'lucide-react'
import type { PredictAsset } from './types'

const ASSETS: PredictAsset[] = ['BTC', 'ETH']
const AssetIcon = ({ asset }: { asset: PredictAsset }) => (asset === 'BTC' ? <TokenBTC variant="branded" size={20} /> : <TokenETH variant="branded" size={20} />)

/** A small icon-only dropdown to switch between BTC/USD and ETH/USD. The market name is in the list and the labels. */
export function AssetSwitcher({ asset, onChange }: { asset: PredictAsset; onChange: (a: PredictAsset) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Market ${asset}/USD. Change market`}
        title={`${asset}/USD`}
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-400/10 px-2 ring-1 ring-sky-400/30 transition hover:bg-sky-400/20"
      >
        <AssetIcon asset={asset} />
        <ChevronDown className={`size-4 text-slate-600 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <ul role="listbox" aria-label="Market" className="glass-card absolute left-0 top-full z-30 mt-1 w-36 space-y-0.5 p-1 shadow-xl">
          {ASSETS.map((a) => (
            <li key={a} role="option" aria-selected={a === asset}>
              <button
                type="button"
                onClick={() => {
                  onChange(a)
                  setOpen(false)
                }}
                className={`flex min-h-9 w-full items-center gap-2 rounded-md px-2 font-mono text-xs font-bold ${a === asset ? 'bg-sky-400/10 text-slate-900 ring-1 ring-sky-400/40' : 'text-slate-600 hover:bg-white/60'}`}
              >
                <AssetIcon asset={a} /> {a}/USD
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
