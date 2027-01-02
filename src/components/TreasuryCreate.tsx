'use client'

import { useState } from 'react'
import { Loader2, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { isAddress, type Address } from 'viem'
import { useAccount } from 'wagmi'
import { MAX_TREASURY_OWNERS } from '@/lib/treasury'

const field = 'min-h-10 w-full min-w-0 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 font-mono text-xs text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60 disabled:opacity-60'

/** Create a new M-of-N treasury. Owners and the approval threshold are fixed at creation. */
export function TreasuryCreate({ busy, onCreate }: { busy: boolean; onCreate: (owners: Address[], threshold: number) => void }) {
  const { address } = useAccount()
  const [owners, setOwners] = useState<string[]>(() => [address ?? '', '', ''])
  const [threshold, setThreshold] = useState(2)

  const cleaned = owners.map((o) => o.trim()).filter(Boolean)
  const lower = cleaned.map((o) => o.toLowerCase())
  const invalid = cleaned.find((o) => !isAddress(o, { strict: false }))
  const duplicate = lower.length !== new Set(lower).size
  const effectiveThreshold = Math.min(threshold, Math.max(cleaned.length, 1))
  const problem = cleaned.length < 2 ? 'Add at least 2 owners' : invalid ? 'One owner address is not valid' : duplicate ? 'Owner addresses must be different' : null

  return (
    <section className="glass-inner space-y-3 p-3" aria-label="Create a treasury">
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-5 text-sky-300" aria-hidden />
        <h3 className="display text-base font-bold text-white">Create a multi-sig treasury</h3>
      </div>
      <p className="text-xs text-slate-400">
        Funds in the treasury move only after the required number of owners approve. Owners and the approval rule are fixed at creation, so a different setup means a new treasury.
      </p>

      <ul className="space-y-2" aria-label="Treasury owners">
        {owners.map((owner, i) => (
          <li key={i} className="flex items-center gap-2">
            <input name="treasurycreate-input-1"
              value={owner}
              disabled={busy}
              onChange={(e) => setOwners((cur) => cur.map((o, j) => (j === i ? e.target.value : o)))}
              aria-label={`Owner ${i + 1} wallet address`}
              placeholder={`Owner ${i + 1} wallet address`}
              autoComplete="off"
              spellCheck={false}
              className={field}
            />
            <button type="button" disabled={busy || owners.length <= 2} onClick={() => setOwners((cur) => cur.filter((_, j) => j !== i))} aria-label={`Remove owner ${i + 1}`} className="btn-ghost !min-h-10 !w-10 shrink-0 !p-0">
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" disabled={busy || owners.length >= MAX_TREASURY_OWNERS} onClick={() => setOwners((cur) => [...cur, ''])} className="btn-ghost !min-h-9 !px-3 text-xs">
          <Plus className="size-4" aria-hidden /> Add owner
        </button>
        <label className="flex items-center gap-2 text-xs text-slate-300">
          Approvals required
          <select name="treasurycreate-select-1"
            value={effectiveThreshold}
            disabled={busy}
            onChange={(e) => setThreshold(Number(e.target.value))}
            className="min-h-9 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-sm text-white outline-none focus:border-sky-300/60"
          >
            {Array.from({ length: Math.max(cleaned.length, 1) }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n} of {Math.max(cleaned.length, 1)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <button type="button" className="btn-primary" disabled={busy || !!problem} onClick={() => onCreate(cleaned as Address[], effectiveThreshold)}>
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden /> Creating treasury...
          </>
        ) : (
          (problem ?? `Create ${effectiveThreshold}-of-${cleaned.length} treasury`)
        )}
      </button>
    </section>
  )
}
