'use client'

import { useState, type ReactNode } from 'react'
import { useAccount } from 'wagmi'
import { RiskScanner } from './RiskScanner'
import { useRiskScan } from '@/hooks/useRiskScan'
import { ARC, tokenAddress } from '@/lib/networks'
import { summarize, type Payroll } from '@/lib/payroll'

/** Scans a saved payroll's roster and tells its action buttons whether a critical finding still needs acknowledging. */
export function PayrollRiskGate({ payroll, children }: { payroll: Payroll; children: (blocked: boolean) => ReactNode }) {
  const { address } = useAccount()
  const [ack, setAck] = useState<string>()
  const tokenAddr = tokenAddress(ARC, payroll.token)
  const sum = summarize(payroll.recipients)
  const risk = useRiskScan(
    tokenAddr && sum.good.length > 0 && sum.errorCount === 0
      ? { payer: address, token: tokenAddr, symbol: payroll.token, rows: sum.good.map((c) => ({ address: c.address, amount: c.amount, name: c.row.name.trim() || undefined })) }
      : undefined,
  )
  const blocked = !!risk.scan?.hasCritical && ack !== risk.signature
  return (
    <>
      <RiskScanner scan={risk.scan} isLoading={risk.isLoading} signature={risk.signature} acknowledgedFor={ack} onAcknowledge={setAck} subject="this roster" />
      {children(blocked)}
    </>
  )
}
