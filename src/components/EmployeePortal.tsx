'use client'

import { useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import { CircleAlert, Download, FileCheck2, Loader2, Printer, RefreshCw } from 'lucide-react'
import type { Hex } from 'viem'
import { useAccount, useSignMessage } from 'wagmi'
import { Skeleton, TxLink } from './ui'
import { usePaystubs, type ReceivedPayment } from '@/hooks/usePaystubs'
import { fmtUsdc, shortAddress } from '@/lib/format'
import { ARC_CHAIN_ID, BATCH_PAYMENT_ADDRESS } from '@/lib/networks'
import { fingerprint, paystubHtml, signingMessage, type PaystubData } from '@/lib/paystub'
import { downloadText, plainAmount } from '@/lib/payoutReport'
import { requireChain } from '@/onchain-facts'

/** Employee portal: payroll received by the connected wallet, with a verifiable paystub for each payment. */
export function EmployeePortal() {
  const { address, isConnected } = useAccount()
  const data = usePaystubs()
  const { signMessageAsync } = useSignMessage()
  const [sign, setSign] = useState(false)
  const [workingOn, setWorkingOn] = useState<Hex>()
  const [error, setError] = useState<string>()

  if (!isConnected || !address) {
    return (
      <div className="glass-inner space-y-3 p-4">
        <p className="text-sm text-slate-300">Connect the wallet you are paid to, to see your payroll history and generate paystubs.</p>
        <ConnectKitButton.Custom>
          {({ show }) => (
            <button type="button" className="btn-primary" onClick={show}>
              Connect Wallet
            </button>
          )}
        </ConnectKitButton.Custom>
      </div>
    )
  }

  const totals = (['USDC', 'EURC'] as const).map((s) => ({ s, total: data.payments.filter((p) => p.symbol === s).reduce((sum, p) => sum + p.amount, 0n) }))

  const build = async (p: ReceivedPayment) => {
    const facts: PaystubData = {
      chainId: ARC_CHAIN_ID,
      chainName: requireChain(ARC_CHAIN_ID).name,
      txHash: p.hash,
      blockNumber: p.blockNumber,
      paidAt: new Date(p.ts * 1000).toISOString(),
      employer: p.employer,
      employee: address,
      token: p.token,
      symbol: p.symbol,
      amount: plainAmount(p.amount),
      paymentContract: BATCH_PAYMENT_ADDRESS!,
    }
    const signature = sign ? { signer: address, signature: await signMessageAsync({ message: signingMessage(facts, fingerprint(facts)) }) } : undefined
    return paystubHtml(facts, signature)
  }

  const run = async (p: ReceivedPayment, mode: 'print' | 'download') => {
    setError(undefined)
    setWorkingOn(p.hash)
    // Open the window inside the click so the browser does not block it, then fill it once the paystub is ready.
    const w = mode === 'print' ? window.open('', '_blank') : null
    if (w) w.opener = null
    try {
      const html = await build(p)
      if (mode === 'print') {
        if (!w) throw new Error('Allow pop-ups to print or save the paystub as a PDF.')
        w.document.write(html)
        w.document.close()
        w.focus()
        w.print()
      } else {
        downloadText(`paystub-${p.hash.slice(0, 10)}.html`, html, 'text/html;charset=utf-8')
      }
    } catch (e) {
      w?.close()
      const message = e instanceof Error ? e.message : ''
      if (!/reject|denied|cancel/i.test(message)) setError(message || 'Could not build the paystub.')
    } finally {
      setWorkingOn(undefined)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-slate-400">Payroll sent to your wallet through the batch payment contract on Arc Testnet.</p>
        <button type="button" onClick={() => void data.refetch()} aria-label="Refresh payroll history" className="btn-ghost !min-h-9 !px-3 text-xs">
          <RefreshCw className="size-4" aria-hidden />
        </button>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-sm" aria-label="Income summary">
        <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
          <dt className="text-[11px] text-slate-500">Payments</dt>
          <dd className="font-semibold tabular-nums text-white">{data.isLoading ? <Skeleton className="h-4 w-8" /> : data.payments.length}</dd>
        </div>
        {totals.map(({ s, total }) => (
          <div key={s} className="rounded-xl bg-white/[0.04] px-3 py-2.5">
            <dt className="text-[11px] text-slate-500">Received ({s})</dt>
            <dd className="truncate font-semibold tabular-nums text-white">{data.isLoading ? <Skeleton className="h-4 w-14" /> : fmtUsdc(total, 2)}</dd>
          </div>
        ))}
      </dl>

      <label className="flex items-start gap-2 text-xs text-slate-300">
        <input name="employeeportal-checkbox-1" type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} className="mt-0.5 size-4 accent-sky-500" />
        <span className="text-pretty">Sign each paystub with my wallet. Adds a signature over the paystub fingerprint, so a third party can check that this wallet requested it.</span>
      </label>

      {data.error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {data.error}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}

      {data.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : data.payments.length === 0 ? (
        <p className="glass-inner p-4 text-sm text-slate-400">No payroll payments to this wallet yet. Payments made with the Batch Payment tool appear here.</p>
      ) : (
        <ul className="space-y-2" aria-label="Received payroll">
          {data.payments.map((p) => {
            const working = workingOn === p.hash
            return (
              <li key={`${p.hash}-${p.token}`} className="glass-inner space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold tabular-nums text-white">
                      {fmtUsdc(p.amount, 2)} {p.symbol}
                    </p>
                    <p className="text-xs text-slate-400">
                      {new Date(p.ts * 1000).toLocaleDateString([], { dateStyle: 'medium' })} · from <span className="font-mono">{shortAddress(p.employer)}</span>
                    </p>
                  </div>
                  <TxLink chainId={ARC_CHAIN_ID} hash={p.hash} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-primary !min-h-10 !w-auto !px-4 text-xs" disabled={working} onClick={() => void run(p, 'print')}>
                    {working ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileCheck2 className="size-4" aria-hidden />} Generate Verifiable Paystub
                  </button>
                  <button type="button" className="btn-ghost !min-h-10 !px-3 text-xs" disabled={working} onClick={() => void run(p, 'download')}>
                    <Download className="size-4" aria-hidden /> Download
                  </button>
                  <span className="hidden items-center gap-1 text-[11px] text-slate-500 sm:inline-flex">
                    <Printer className="size-3.5" aria-hidden /> Print or save as PDF from the new tab
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
