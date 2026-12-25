'use client'

import { useState } from 'react'
import { Check, Copy, Fuel } from 'lucide-react'
import { shortAddress } from '@/lib/format'

/** Optional switch: mint to a gasless smart account so the claim on the destination chain is paid by a sponsor. */
export function GaslessClaimToggle({
  on,
  onChange,
  destName,
  account,
  loading,
  error,
  disabled,
}: {
  on: boolean
  onChange: (next: boolean) => void
  destName: string
  account: string | undefined
  loading: boolean
  error: string | undefined
  disabled: boolean
}) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    if (!account) return
    void navigator.clipboard.writeText(account).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  const blocked = disabled || (!on && (loading || !account))

  return (
    <section className="glass-inner space-y-2 p-3" aria-label="Gasless claim">
      <div className="flex items-start gap-3">
        <Fuel className="mt-0.5 size-5 shrink-0 text-sky-300" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-mono text-sm font-semibold text-white">Gasless claim on {destName}</p>
          <p className="text-xs text-slate-400">A paymaster sponsors the gas for your claim, so your wallet needs no {destName} gas funds.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Gasless claim"
          disabled={blocked}
          onClick={() => onChange(!on)}
          className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50 ${on ? 'border-sky-400 bg-sky-400/80' : 'border-white/20 bg-white/10'}`}
        >
          <span className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-amber-200">{error}</p>}
      {on && account && (
        <div className="space-y-1.5 rounded-xl border border-sky-400/25 bg-sky-400/[0.06] p-2.5 text-xs text-slate-300">
          <p className="flex flex-wrap items-center gap-1.5">
            Your gasless account:
            <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px]" title={account}>{shortAddress(account)}</code>
            <button type="button" onClick={copy} aria-label="Copy gasless account address" className="inline-flex size-6 items-center justify-center rounded-full text-slate-400 hover:text-sky-300">
              {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
            </button>
          </p>
          <ul className="list-disc space-y-0.5 pl-4 text-slate-400">
            <li>The USDC is minted to this account (owned by your wallet), then moved to your wallet in the same sponsored step.</li>
            <li>If the sponsor is out of budget or declines, the claim waits until it can be sponsored. Your funds stay safe in your account.</li>
          </ul>
        </div>
      )}
    </section>
  )
}
