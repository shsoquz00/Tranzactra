'use client'

import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Eye, Loader2, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { isAddress } from 'viem'
import { addToWatchlist, removeFromWatchlist, useWatchlist, type Finding, type ScanResult, type Severity } from '@/lib/risk'
import { shortAddress } from '@/lib/format'

interface Props {
  scan: ScanResult | undefined
  isLoading: boolean
  /** Signature of the scanned list. An acknowledgement only counts for the list it was given for. */
  signature: string
  acknowledgedFor: string | undefined
  onAcknowledge: (signature: string | undefined) => void
  /** What is being checked, for example "recipients" or "treasury payment". */
  subject?: string
}

const TONE: Record<Severity, string> = {
  critical: 'border-red-400/40 bg-red-400/10 text-red-200',
  warning: 'border-amber-400/40 bg-amber-400/10 text-amber-200',
  info: 'border-sky-400/30 bg-sky-400/10 text-sky-200',
}

function FindingRow({ f }: { f: Finding }) {
  const Icon = f.severity === 'info' ? Eye : f.severity === 'warning' ? AlertTriangle : ShieldAlert
  return (
    <li className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${TONE[f.severity]}`}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 text-pretty">
        <span className="font-semibold">{f.title}.</span> {f.detail}
      </span>
    </li>
  )
}

/**
 * Pre-payment risk widget. Green "Security Verified" when every check passes, otherwise the findings.
 * Critical findings need an explicit acknowledgement before the parent allows the payment.
 */
export function RiskScanner({ scan, isLoading, signature, acknowledgedFor, onAcknowledge, subject = 'recipients' }: Props) {
  const watchlist = useWatchlist()
  const [draft, setDraft] = useState('')
  const watchInvalid = draft.trim() !== '' && !isAddress(draft.trim(), { strict: false })

  if (isLoading) {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-slate-400" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Scanning {subject} for risks...
      </p>
    )
  }
  if (!scan) return null

  const acknowledged = acknowledgedFor === signature
  const unavailable = scan.checks.filter((c) => c.state === 'unavailable')
  const passed = scan.checks.filter((c) => c.state === true).length
  const clean = scan.findings.every((f) => f.severity === 'info')

  return (
    <section className="space-y-2" aria-label="Risk and anomaly scan">
      {clean ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-green-400/40 bg-green-400/10 px-3 py-2">
          <ShieldCheck className="size-5 text-green-300" aria-hidden />
          <span className="font-mono text-sm font-bold text-green-300">Security Verified</span>
          <span className="text-xs text-slate-400">
            {passed} check{passed === 1 ? '' : 's'} passed{unavailable.length > 0 ? `, ${unavailable.length} could not run` : ''}
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2">
          <ShieldAlert className="size-5 text-amber-300" aria-hidden />
          <span className="font-mono text-sm font-bold text-amber-300">
            {scan.hasCritical ? 'Review required' : 'Warnings found'}
          </span>
          <span className="text-xs text-slate-400">{scan.findings.filter((f) => f.severity !== 'info').length} to review</span>
        </div>
      )}

      {scan.findings.length > 0 && (
        <ul className="space-y-1.5">
          {scan.findings.map((f) => (
            <FindingRow key={f.id} f={f} />
          ))}
        </ul>
      )}

      {scan.hasCritical && (
        <label className="flex items-start gap-2 text-xs text-slate-200">
          <input name="riskscanner-checkbox-1" type="checkbox" checked={acknowledged} onChange={(e) => onAcknowledge(e.target.checked ? signature : undefined)} className="mt-0.5 size-4 accent-sky-500" />
          <span>I reviewed the critical findings above and still want to continue.</span>
        </label>
      )}

      <details className="text-xs text-slate-400">
        <summary className="cursor-pointer select-none font-medium text-slate-300">What was checked</summary>
        <ul className="mt-2 space-y-1">
          {scan.checks.map((c) => (
            <li key={c.label} className="flex items-center gap-1.5">
              {c.state === true ? <CheckCircle2 className="size-3.5 text-green-400" aria-hidden /> : c.state === false ? <AlertTriangle className="size-3.5 text-amber-400" aria-hidden /> : <Eye className="size-3.5 text-slate-500" aria-hidden />}
              {c.label}
              {c.state === 'unavailable' && <span className="text-slate-500"> (not available right now)</span>}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-pretty">These are rule-based checks, not a machine-learning model or a legal sanctions screen. Spike and drop checks compare against what this wallet has paid before.</p>

        <div className="mt-3 space-y-1.5">
          <p className="font-medium text-slate-300">Your watchlist</p>
          <div className="flex gap-2">
            <input name="address-to-add-to-your-watchlist" autoComplete="off"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Wallet address to always flag"
              aria-label="Address to add to your watchlist"
              spellCheck={false}
              className="min-h-9 min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 font-mono text-xs text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60"
            />
            <button
              type="button"
              disabled={!draft.trim() || watchInvalid}
              onClick={() => {
                addToWatchlist(draft.trim() as `0x${string}`)
                setDraft('')
              }}
              className="btn-ghost !min-h-9 !px-3 text-xs"
            >
              Add
            </button>
          </div>
          {watchlist.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {watchlist.map((a) => (
                <li key={a} className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono">
                  {shortAddress(a)}
                  <button type="button" onClick={() => removeFromWatchlist(a)} aria-label={`Remove ${a} from watchlist`} className="text-slate-500 hover:text-red-300">
                    <X className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </section>
  )
}
