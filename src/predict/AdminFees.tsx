'use client'

import { useState } from 'react'
import { isAddress, type Address } from 'viem'
import { useAccount, useConfig, useReadContract } from 'wagmi'
import { simulateContract, writeContract } from 'wagmi/actions'
import { predictChain } from './chainEnv'
import { addressUrl } from './chainConfig'
import { TxStatus } from './TxStatus'
import { escrowAbi } from './usdcAbi'
import { fromRaw, toRaw, usdcText } from './usdcFormat'
import { useTxFlow } from './useUsdc'

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`

/** Fees the escrow holds from settled rounds. Only the contract owner can move them, to any address they choose. Stakes are never withdrawable. */
export function AdminFees({ owner }: { owner: string | null | undefined }) {
  const { address } = useAccount()
  const config = useConfig()
  const flow = useTxFlow()
  const escrow = predictChain.escrowAddress
  const [amountText, setAmountText] = useState('')
  const [toText, setToText] = useState('')
  const [confirming, setConfirming] = useState(false)
  const fees = useReadContract({
    address: escrow ?? undefined,
    abi: escrowAbi,
    functionName: 'accruedFees',
    chainId: predictChain.chainId,
    query: { enabled: Boolean(escrow), refetchInterval: 6_000 },
  })
  const accrued = typeof fees.data === 'bigint' ? fees.data : null
  const isOwner = Boolean(address && owner && address.toLowerCase() === owner.toLowerCase())
  const recipient = (toText.trim() || address || '')
  const recipientOk = isAddress(recipient, { strict: false })
  const typed = amountText.trim() === '' ? accrued : toRaw(amountText.trim())
  const amount = typed ?? null
  const problem =
    accrued === null ? 'Reading the collected fees…'
    : accrued === 0n ? 'No fees to withdraw yet.'
    : !isOwner ? `Only the owner wallet${owner ? ` (${short(owner)})` : ''} can withdraw.`
    : !recipientOk ? 'Enter a valid recipient address.'
    : amount === null ? 'Enter an amount like 0.15, or leave it empty for everything.'
    : amount > accrued ? 'That is more than the collected fees.'
    : null

  const withdraw = () => {
    if (!escrow || problem || amount === null) return
    setConfirming(false)
    void flow
      .run([
        {
          key: 'withdraw',
          label: `Withdraw ${usdcText(amount)} of fees`,
          send: async (feeParams) => {
            const args = [recipient as Address, amount] as const
            await simulateContract(config, { address: escrow, abi: escrowAbi, functionName: 'withdrawFees', args, account: address, chainId: predictChain.chainId })
            return writeContract(config, { ...feeParams, address: escrow, abi: escrowAbi, functionName: 'withdrawFees', args, chainId: predictChain.chainId })
          },
        },
      ])
      .then((ok) => {
        if (ok) {
          setAmountText('')
          void fees.refetch()
        }
      })
  }

  return (
    <section aria-label="Collected fees" className="glass-inner space-y-2 p-3 font-mono">
      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Collected fees</h3>
      <p className="text-2xl font-bold text-slate-900">{accrued === null ? '--' : usdcText(accrued, 4)}</p>
      <p className="text-[11px] text-slate-500">
        The fee is taken from the losing side of each settled round and stays inside the escrow until the owner withdraws it. Players' stakes cannot be withdrawn here.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-[11px] uppercase tracking-wide text-slate-500">
          Amount (USDC)
          <span className="flex gap-1.5">
            <input name="adminfees-input-1" autoComplete="off" value={amountText} onChange={(e) => { setAmountText(e.target.value); setConfirming(false) }} inputMode="decimal" placeholder={accrued !== null ? `All (${fromRaw(accrued, 4)})` : 'All'} className="min-h-10 min-w-0 flex-1 rounded-lg border border-sky-200 bg-white px-3 text-sm normal-case text-slate-800 placeholder:text-slate-400" />
            <button type="button" onClick={() => { if (accrued !== null) setAmountText(fromRaw(accrued, 6)); setConfirming(false) }} className="min-h-10 rounded-lg border border-sky-300 bg-white px-3 text-xs font-bold normal-case text-slate-700">Max</button>
          </span>
        </label>
        <label className="space-y-1 text-[11px] uppercase tracking-wide text-slate-500">
          Send to
          <input name="adminfees-input-2" autoComplete="off" value={toText} onChange={(e) => { setToText(e.target.value); setConfirming(false) }} placeholder={address ? `${short(address)} (connected wallet)` : '0x… recipient'} className="min-h-10 w-full rounded-lg border border-sky-200 bg-white px-3 text-sm normal-case text-slate-800 placeholder:text-slate-400" />
        </label>
      </div>
      {!confirming ? (
        <button type="button" disabled={Boolean(problem) || flow.busy} onClick={() => setConfirming(true)} className="inline-flex min-h-11 items-center rounded-xl border-2 border-sky-600 bg-sky-600 px-4 text-sm font-bold text-white disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400">
          Withdraw fees
        </button>
      ) : (
        <div className="space-y-2 rounded-xl border border-orange-300 bg-orange-50 p-3 text-xs text-orange-900">
          <p>
            Send <strong>{amount !== null ? usdcText(amount, 4) : '--'}</strong> to{' '}
            <a className="font-bold underline" href={addressUrl(predictChain, recipient)} target="_blank" rel="noopener noreferrer">{short(recipient)}</a>? Check the address: a transfer onchain cannot be undone.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={withdraw} disabled={flow.busy} className="min-h-10 rounded-lg border border-sky-600 bg-sky-600 px-3 text-xs font-bold text-white disabled:opacity-60">Confirm withdrawal</button>
            <button type="button" onClick={() => setConfirming(false)} className="min-h-10 rounded-lg border border-sky-300 bg-white px-3 text-xs font-bold text-slate-700">Cancel</button>
          </div>
        </div>
      )}
      {problem && accrued !== 0n && <p className="text-[11px] text-slate-500">{problem}</p>}
      {accrued === 0n && <p className="text-[11px] text-slate-500">{problem}</p>}
      <TxStatus steps={flow.steps} />
    </section>
  )
}
