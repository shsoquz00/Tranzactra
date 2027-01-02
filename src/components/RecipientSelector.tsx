'use client'

import { isAddress } from 'viem'
import { RiskScanner } from './RiskScanner'
import type { ScanResult } from '@/lib/risk'

export type RecipientMode = 'wallet' | 'custom'

/**
 * Who receives the USDC: you, or another address. A custom address is checked before it can be used
 * (format, reserved addresses, issuer blocklist, your watchlist) and critical findings need an acknowledgement.
 */
export function RecipientSelector({
  mode,
  onModeChange,
  custom,
  onCustomChange,
  destName,
  disabled,
  lockedReason,
  scan,
  scanLoading,
  signature,
  acknowledgedFor,
  onAcknowledge,
}: {
  mode: RecipientMode
  onModeChange: (mode: RecipientMode) => void
  custom: string
  onCustomChange: (value: string) => void
  destName: string
  disabled: boolean
  /** When set, only My Wallet is possible and this explains why. */
  lockedReason?: string
  scan: ScanResult | undefined
  scanLoading: boolean
  signature: string
  acknowledgedFor: string | undefined
  onAcknowledge: (signature: string | undefined) => void
}) {
  const trimmed = custom.trim()
  const invalid = trimmed !== '' && !isAddress(trimmed, { strict: false })
  const options: ReadonlyArray<{ id: RecipientMode; label: string }> = [
    { id: 'wallet', label: 'My Wallet' },
    { id: 'custom', label: 'Custom Address' },
  ]

  return (
    <div className="space-y-2" aria-label="Recipient">
      <div role="radiogroup" aria-label="Recipient" className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1">
        {options.map((option) => {
          const selected = mode === option.id
          const blocked = disabled || (option.id === 'custom' && !!lockedReason)
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={blocked}
              title={option.id === 'custom' ? lockedReason : undefined}
              onClick={() => onModeChange(option.id)}
              className={`min-h-9 rounded-lg px-2 font-mono text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-40 ${
                selected ? 'bg-sky-400/10 text-white ring-1 ring-sky-400/40' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {option.label}
            </button>
          )
        })}
      </div>

      {mode === 'wallet' ? (
        <p className="text-[11px] text-slate-500 text-pretty max-sm:hidden">{lockedReason ?? `USDC arrives in your connected wallet on ${destName}.`}</p>
      ) : (
        <div className="space-y-2">
          <label className="block">
            <span className="sr-only">Recipient address on {destName}</span>
            <input name="recipientselector-input-1"
              value={custom}
              onChange={(e) => onCustomChange(e.target.value)}
              disabled={disabled}
              placeholder={`0x... recipient on ${destName}`}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={invalid}
              className={`w-full rounded-xl border bg-white/[0.04] px-3 py-2 font-mono text-xs text-white outline-none transition placeholder:text-slate-600 focus:border-sky-300/60 ${invalid ? 'border-red-400/60' : 'border-white/10'}`}
            />
          </label>
          {invalid && <p role="alert" className="text-xs text-red-300">That is not a valid address.</p>}
          <p className="text-[11px] text-slate-500 text-pretty">
            The USDC is minted to this address on {destName}. Anyone could submit the claim, but it can only ever go to this recipient. Check the address: a transfer to a wrong address cannot be undone.
          </p>
          {!invalid && trimmed !== '' && (
            <RiskScanner scan={scan} isLoading={scanLoading} signature={signature} acknowledgedFor={acknowledgedFor} onAcknowledge={onAcknowledge} subject="recipient" />
          )}
        </div>
      )}
    </div>
  )
}
