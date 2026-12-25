'use client'

import { motion } from 'framer-motion'
import { Check, CircleAlert, Loader2 } from 'lucide-react'
import type { BurnState } from '@/hooks/useBridgeFlow'
import type { BridgeRecord } from '@/lib/history'
import { fmtUsdc } from '@/lib/format'
import { destOf } from '@/lib/history'
import { TxLink } from './ui'

type StepState = 'pending' | 'active' | 'done' | 'error'

interface Step {
  title: string
  state: StepState
  detail: string
  link?: { chainId: number; hash: string }
}

function buildSteps(burn: BurnState, record: BridgeRecord | undefined): Step[] {
  const burning = burn.step === 'approve' || burn.step === 'burn'
  const status = record?.status

  const burnState: StepState = burn.step === 'error' ? 'error' : burning ? 'active' : record ? 'done' : 'pending'
  const attestState: StepState =
    status === 'initiated' && !burning ? 'active' : status === 'attested' || status === 'minted' || status === 'vaulted' ? 'done' : 'pending'
  const claimState: StepState = status === 'attested' ? 'active' : status === 'minted' || status === 'vaulted' ? 'done' : 'pending'

  const auto = !!record?.autoClaim
  const attestDetail =
    attestState === 'active' && auto
      ? 'Circle signs the proof and mints for you. No claim step.'
      : attestState === 'done'
      ? 'Circle signed the burn proof'
      : attestState === 'active'
        ? record?.speed === 'fast'
          ? 'Waiting for Circle to sign (fast transfers usually take under a minute)'
          : 'Waiting for source-chain finality (standard transfers can take around 15 minutes)'
        : 'Circle signs a proof that the USDC was burned'

  const claimDetail =
    status === 'minted' && auto
      ? `Delivered by Circle${record?.recipient ? ' to the recipient' : ' to your wallet'}`
      : auto
        ? 'Circle mints on the destination chain for you'
        : status === 'minted'
      ? `${fmtUsdc(BigInt(record?.net ?? '0'))} USDC minted to your wallet`
      : status === 'vaulted'
        ? `${fmtUsdc(BigInt(record?.net ?? '0'))} USDC locked in the vault for ${record?.lockDays} days`
        : status === 'attested'
          ? 'Claim to your wallet to finish'
          : 'Claim to your wallet on the destination chain'

  return [
    {
      title: '1. Burning USDC',
      state: burnState,
      detail: burn.step === 'error' ? (burn.error ?? 'Burn failed') : burning ? (burn.detail ?? 'Working...') : record ? 'USDC burned on the source chain' : 'Approve and burn USDC on the source chain',
      link: record ? { chainId: record.srcChainId, hash: record.burnTx } : undefined,
    },
    { title: '2. Circle Attestation', state: attestState, detail: attestDetail },
    {
      title: auto ? '3. Delivered by Circle' : '3. Ready to Claim',
      state: claimState,
      detail: claimDetail,
      link: record?.claimTx ? { chainId: destOf(record), hash: record.claimTx } : undefined,
    },
  ]
}

function Marker({ state, index }: { state: StepState; index: number }) {
  const base = 'relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums'
  if (state === 'done')
    return (
      <span className={`${base} border-green-400/50 bg-green-400/15 text-green-300`}>
        <Check className="size-4" aria-hidden />
      </span>
    )
  if (state === 'error')
    return (
      <span className={`${base} border-red-400/50 bg-red-400/15 text-red-300`}>
        <CircleAlert className="size-4" aria-hidden />
      </span>
    )
  if (state === 'active')
    return (
      <span className={`${base} border-sky-300/60 bg-sky-400/15 text-sky-300 shadow-[0_0_18px_rgba(56,189,248,0.45)]`}>
        <Loader2 className="size-4 animate-spin" aria-hidden />
      </span>
    )
  return <span className={`${base} border-white/10 bg-white/5 text-slate-500`}>{index + 1}</span>
}

export function ProgressTracker({
  burn,
  record,
  onChooseClaim,
  onDismiss,
}: {
  burn: BurnState
  record: BridgeRecord | undefined
  onChooseClaim: (id: BridgeRecord['id']) => void
  onDismiss: () => void
}) {
  const steps = buildSteps(burn, record)
  const complete = record?.status === 'minted' || record?.status === 'vaulted'

  // One detail line under the stepper: the failing step, else the running one, else the last finished one.
  const focus =
    steps.find((s) => s.state === 'error') ?? steps.find((s) => s.state === 'active') ?? [...steps].reverse().find((s) => s.state === 'done') ?? steps[0]
  const links = steps.filter((s) => s.link)
  const canChoose = steps[2].state === 'active' && !!record

  return (
    <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} aria-label="Bridge progress" className="glass-inner p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="eyebrow">Transfer progress</span>
        {(complete || burn.step === 'error') && (
          <button
            type="button"
            onClick={onDismiss}
            className="rounded text-xs font-semibold text-slate-400 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            {complete ? 'Start a new bridge' : 'Dismiss'}
          </button>
        )}
      </div>

      <ol className="relative grid grid-cols-3 gap-2">
        <span className="absolute left-[16.6%] right-[16.6%] top-4 h-px bg-white/10" aria-hidden />
        {steps.map((step, i) => (
          <li key={step.title} className="relative flex flex-col items-center gap-1.5 text-center" aria-current={step.state === 'active' ? 'step' : undefined}>
            <Marker state={step.state} index={i} />
            <span className={`font-mono text-[11px] font-semibold leading-tight ${step.state === 'pending' ? 'text-slate-500' : 'text-slate-100'}`}>{step.title}</span>
          </li>
        ))}
      </ol>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-white/10 pt-3">
        <p className={`min-w-0 flex-1 text-xs text-pretty ${focus.state === 'error' ? 'text-red-300' : 'text-slate-400'}`}>{focus.detail}</p>
        <div className="flex items-center gap-3">
          {links.map((s) => (
            <TxLink key={s.title} chainId={s.link!.chainId} hash={s.link!.hash} />
          ))}
        </div>
      </div>

      {canChoose && record && (
        <button type="button" className="btn-ghost mt-3 w-full !min-h-10 border-sky-400/40 text-sky-300" onClick={() => onChooseClaim(record.id)}>
          Claim to wallet
        </button>
      )}
    </motion.section>
  )
}
