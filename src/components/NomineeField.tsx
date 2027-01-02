'use client'

import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { isAddress } from 'viem'
import { RiskScanner } from './RiskScanner'
import type { ScanResult } from '@/lib/risk'

interface Props {
  value: string
  onChange: (value: string) => void
  disabled: boolean
  /** The risk scan of the nominee address, run by the parent so it can also block the deposit. */
  scan: ScanResult | undefined
  isScanning: boolean
  signature: string
  acknowledgedFor: string | undefined
  onAcknowledge: (signature: string | undefined) => void
}

/** Optional nominee input for a vault lock. A nominee can sweep the position 60 days after the lock ends if you have not withdrawn. */
export function NomineeField({ value, onChange, disabled, scan, isScanning, signature, acknowledgedFor, onAcknowledge }: Props) {
  const [open, setOpen] = useState(value !== '')
  const trimmed = value.trim()
  const valid = trimmed !== '' && isAddress(trimmed, { strict: false })

  return (
    <div className="space-y-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 underline-offset-2 hover:underline">
        <UserPlus className="size-4" aria-hidden /> {open ? 'Hide nominee' : 'Add a nominee (optional)'}
      </button>
      {open && (
        <div className="space-y-2 rounded-xl bg-white/[0.04] p-3">
          <label className="block space-y-1 text-xs text-slate-400">
            Nominee wallet address
            <input name="0x-wallet-that-may-inherit-this-lock"
              value={value}
              disabled={disabled}
              onChange={(e) => onChange(e.target.value)}
              placeholder="0x... wallet that may inherit this lock"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={trimmed !== '' && !valid}
              className="min-h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-2.5 font-mono text-xs text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60"
            />
          </label>
          {trimmed !== '' && !valid && <p className="text-xs text-red-300">That is not a valid wallet address.</p>}
          <RiskScanner scan={scan} isLoading={isScanning} signature={signature} acknowledgedFor={acknowledgedFor} onAcknowledge={onAcknowledge} subject="the nominee" />
        </div>
      )}
    </div>
  )
}
