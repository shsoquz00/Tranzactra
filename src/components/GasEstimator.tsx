'use client'

import type { ReactNode } from 'react'
import { Skeleton } from './ui'
import type { GasUsd } from '@/hooks/useGasUsd'
import { fmtUsdc } from '@/lib/format'

const dollars = (micro: bigint | undefined) => (micro === undefined ? '' : ` (~$${fmtUsdc(micro, micro < 10_000n ? 4 : 2)})`)

function Line({ label, gas, none }: { label: string; gas: GasUsd; none?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs max-sm:gap-2 max-sm:text-[11px]">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-right tabular-nums text-slate-200">
        {none ? none : gas.isLoading ? <Skeleton className="inline-block h-3 w-20" /> : gas.native ? `${gas.native}${dollars(gas.usd)}` : 'Unavailable'}
      </dd>
    </div>
  )
}

/**
 * Gas on both ends of a transfer, in the chain's gas token and in dollars. These are planning estimates from the current
 * fee level; the wallet shows the real cost. Optional children hold the gas top-up switch.
 */
export function GasEstimator({
  sourceName,
  destName,
  source,
  dest,
  destGasNone,
  children,
}: {
  sourceName: string
  destName: string
  source: GasUsd
  dest: GasUsd
  /** Why there is no destination gas to pay, e.g. "None with Auto-claim". */
  destGasNone?: string
  children?: ReactNode
}) {
  return (
    <section aria-label="Gas estimate" className="glass-inner space-y-2 p-3 max-sm:space-y-1 max-sm:p-2">
      <div className="flex items-center justify-between max-sm:hidden">
        <span className="eyebrow">Gas estimate</span>
        <span className="font-mono text-[11px] text-slate-500">Estimates, testnet only</span>
      </div>
      <dl className="space-y-1 max-sm:space-y-0.5">
        <Line label={`Source gas on ${sourceName}`} gas={source} />
        <Line label={`Claim gas on ${destName}`} gas={dest} none={destGasNone} />
      </dl>
      {children}
    </section>
  )
}
