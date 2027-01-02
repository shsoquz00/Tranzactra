'use client'

import { useState } from 'react'
import { Loader2, Lock, Plus, Trash2 } from 'lucide-react'
import { isAddress, type Address } from 'viem'
import { useAccount } from 'wagmi'
import { RiskScanner } from './RiskScanner'
import { useNow } from '@/hooks/useNow'
import { useRiskScan } from '@/hooks/useRiskScan'
import { MAX_MILESTONES } from '@/lib/escrow'
import { fmtUsdc, sanitizeAmountInput, tryParseUsdc } from '@/lib/format'
import { ARC, tokenAddress, type TokenSymbol } from '@/lib/networks'

const field = 'min-h-10 w-full min-w-0 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-sm text-white outline-none placeholder:text-slate-600 focus:border-sky-300/60 disabled:opacity-60'
const ZERO: Address = '0x0000000000000000000000000000000000000000'

interface Milestone {
  id: number
  title: string
  amount: string
}

interface Props {
  busy: boolean
  detail?: string
  onCreate: (input: { token: Address; contributor: Address; arbiter: Address; deadline: number; titles: string[]; amounts: bigint[] }) => Promise<boolean>
}

/** Lock funds for a contributor in milestones. Nothing is released until you approve submitted proof. */
export function EscrowCreate({ busy, detail, onCreate }: Props) {
  const { address } = useAccount()
  const now = useNow(60_000)
  const [token, setToken] = useState<TokenSymbol>('USDC')
  const [contributor, setContributor] = useState('')
  const [arbiter, setArbiter] = useState('')
  const [deadlineText, setDeadlineText] = useState('')
  const [rows, setRows] = useState<Milestone[]>([{ id: 1, title: '', amount: '' }])
  const [nextId, setNextId] = useState(2)
  const [ack, setAck] = useState<string>()

  const tokenAddr = tokenAddress(ARC, token)
  const amounts = rows.map((r) => tryParseUsdc(r.amount))
  const total = amounts.reduce<bigint>((s, a) => s + (a ?? 0n), 0n)
  const contributorOk = isAddress(contributor.trim(), { strict: false })
  const arbiterTrim = arbiter.trim()
  const arbiterOk = arbiterTrim === '' || isAddress(arbiterTrim, { strict: false })
  // End of the chosen day, local time.
  const deadline = deadlineText ? Math.floor(new Date(`${deadlineText}T23:59:59`).getTime() / 1000) : 0

  const risk = useRiskScan(contributorOk && tokenAddr && total > 0n ? { payer: address, token: tokenAddr, symbol: token, rows: [{ address: contributor.trim() as Address, amount: total }] } : undefined)
  const blocked = !!risk.scan?.hasCritical && ack !== risk.signature

  const problem = ((): string | null => {
    if (!tokenAddr) return `${token} is not available on Arc Testnet`
    if (!contributorOk) return 'Enter the contributor wallet'
    if (!arbiterOk) return 'Arbiter address is not valid'
    if (contributor.trim().toLowerCase() === address?.toLowerCase()) return 'Contributor must be a different wallet'
    if (arbiterTrim && [contributor.trim().toLowerCase(), address?.toLowerCase()].includes(arbiterTrim.toLowerCase())) return 'Arbiter must be a third party'
    if (!deadline || deadline * 1000 <= now) return 'Pick a future deadline'
    if (rows.some((r, i) => !r.title.trim() || !amounts[i] || amounts[i] === 0n)) return 'Give every milestone a title and amount'
    if (rows.some((r) => new TextEncoder().encode(r.title).length > 120)) return 'Milestone titles are limited to 120 characters'
    if (blocked) return 'Review the critical findings'
    return null
  })()

  const submit = async () => {
    if (problem || !tokenAddr) return
    const ok = await onCreate({
      token: tokenAddr,
      contributor: contributor.trim() as Address,
      arbiter: (arbiterTrim || ZERO) as Address,
      deadline,
      titles: rows.map((r) => r.title.trim()),
      amounts: amounts.map((a) => a ?? 0n),
    })
    if (ok) {
      setRows([{ id: nextId, title: '', amount: '' }])
      setNextId(nextId + 1)
      setContributor('')
      setArbiter('')
      setDeadlineText('')
    }
  }

  return (
    <section className="glass-inner space-y-3 p-3 sm:p-4" aria-label="Create an escrow">
      <div className="flex items-center gap-2">
        <Lock className="size-5 text-sky-300" aria-hidden />
        <h3 className="display text-base font-bold text-white">New milestone escrow</h3>
      </div>
      <p className="text-xs text-slate-400 text-pretty">Funds are locked now and released milestone by milestone when you approve the contributor's proof of work.</p>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-slate-400">
          Contributor wallet
          <input name="escrowcreate-input-1" value={contributor} disabled={busy} onChange={(e) => setContributor(e.target.value)} placeholder="0x..." spellCheck={false} autoComplete="off" className={`${field} font-mono text-xs`} />
        </label>
        <label className="space-y-1 text-xs text-slate-400">
          Arbiter wallet (optional)
          <input name="neutral-third-party" value={arbiter} disabled={busy} onChange={(e) => setArbiter(e.target.value)} placeholder="Neutral third party" spellCheck={false} autoComplete="off" className={`${field} font-mono text-xs`} />
        </label>
        <label className="space-y-1 text-xs text-slate-400">
          Delivery deadline
          <input name="escrowcreate-date-1" autoComplete="off" type="date" value={deadlineText} disabled={busy} onChange={(e) => setDeadlineText(e.target.value)} className={field} />
        </label>
        <div className="space-y-1 text-xs text-slate-400">
          Asset
          <div role="radiogroup" aria-label="Escrow asset" className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1">
            {(['USDC', 'EURC'] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={token === s}
                disabled={busy || !tokenAddress(ARC, s)}
                onClick={() => setToken(s)}
                className={`min-h-8 rounded-lg font-mono text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-40 ${token === s ? 'bg-sky-400/10 text-white ring-1 ring-sky-400/40' : 'text-slate-400'}`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="text-[11px] text-slate-500 text-pretty">
        With an arbiter, a disputed milestone is settled by that person after the 14-day review period. Without one, the contributor can claim a submitted milestone if you do not respond within 14 days.
      </p>

      <ul className="space-y-2" aria-label="Milestones">
        {rows.map((r, i) => (
          <li key={r.id} className="grid grid-cols-[1fr_7rem_2.5rem] items-center gap-2">
            <input name="escrowcreate-input-3" autoComplete="off" value={r.title} disabled={busy} onChange={(e) => setRows((cur) => cur.map((x) => (x.id === r.id ? { ...x, title: e.target.value } : x)))} aria-label={`Milestone ${i + 1} title`} placeholder={`Milestone ${i + 1}, for example "Landing page in Figma"`} className={field} />
            <input name="escrowcreate-input-4" autoComplete="off"
              inputMode="decimal"
              value={r.amount}
              disabled={busy}
              onChange={(e) => {
                const next = sanitizeAmountInput(e.target.value)
                if (next !== null) setRows((cur) => cur.map((x) => (x.id === r.id ? { ...x, amount: next } : x)))
              }}
              aria-label={`Milestone ${i + 1} amount`}
              placeholder="0.00"
              className={`${field} text-right tabular-nums`}
            />
            <button type="button" disabled={busy || rows.length <= 1} onClick={() => setRows((cur) => cur.filter((x) => x.id !== r.id))} aria-label={`Remove milestone ${i + 1}`} className="btn-ghost !min-h-10 !w-10 !p-0">
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={busy || rows.length >= MAX_MILESTONES}
          onClick={() => {
            setRows((cur) => [...cur, { id: nextId, title: '', amount: '' }])
            setNextId(nextId + 1)
          }}
          className="btn-ghost !min-h-9 !px-3 text-xs"
        >
          <Plus className="size-4" aria-hidden /> Add milestone
        </button>
        <span className="text-sm font-semibold tabular-nums text-white">
          Total locked: {fmtUsdc(total, 2)} {token}
        </span>
      </div>

      <RiskScanner scan={risk.scan} isLoading={risk.isLoading} signature={risk.signature} acknowledgedFor={ack} onAcknowledge={setAck} subject="the contributor" />

      <button type="button" className="btn-primary" disabled={busy || !!problem} onClick={() => void submit()}>
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden /> {detail ?? 'Working...'}
          </>
        ) : (
          (problem ?? `Lock ${fmtUsdc(total, 2)} ${token} in escrow`)
        )}
      </button>
    </section>
  )
}
