'use client'

import { useAccount, useConfig } from 'wagmi'
import { writeContract } from 'wagmi/actions'
import { predictChain } from './chainEnv'
import { addressUrl } from './chainConfig'
import { TxStatus } from './TxStatus'
import { dateTime } from './format'
import { escrowAbi } from './usdcAbi'
import { useTxFlow } from './useUsdc'
import type { UsdcAdminInfo } from './types'

const Row = ({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) => (
  <div className="glass-inner p-2.5">
    <dt className="font-mono text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className={`break-all font-mono text-sm font-bold ${tone ?? 'text-slate-900'}`}>{value}</dd>
  </div>
)

const short = (a: string | null | undefined) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : '--')

/** USDC mode health for admins: operator balance, price posting, event indexing, on-chain pause and who may unpause. */
export function UsdcAdmin({ info }: { info: UsdcAdminInfo }) {
  const { address } = useAccount()
  const config = useConfig()
  const flow = useTxFlow()
  const isOwner = Boolean(address && info.owner && address.toLowerCase() === info.owner.toLowerCase())
  const escrow = predictChain.escrowAddress

  if (!info.enabled) {
    return (
      <section aria-label="USDC mode" className="glass-inner space-y-1 p-3 font-mono text-sm">
        <h3 className="font-bold text-slate-900">USDC mode</h3>
        <p className="text-slate-600">Off. {(info.problems ?? []).join(' ')}</p>
      </section>
    )
  }
  const unpause = () => {
    if (!escrow) return
    void flow.run([{ key: 'unpause', label: 'Unpause predictions', send: (fees) => writeContract(config, { ...fees, address: escrow, abi: escrowAbi, functionName: 'unpause', chainId: predictChain.chainId }) }])
  }

  return (
    <section aria-label="USDC mode" className="space-y-2 font-mono">
      <h3 className="px-1 text-xs font-bold uppercase tracking-wide text-slate-500">USDC mode · {info.label}</h3>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Row label="Escrow" value={info.escrowAddress ? <a className="text-sky-700 underline" href={addressUrl(predictChain, info.escrowAddress)} target="_blank" rel="noopener noreferrer">{short(info.escrowAddress)}</a> : '--'} />
        <Row label="Price operator" value={short(info.operator)} />
        <Row label="Operator gas" value={info.operatorBalance ? `${(Number(BigInt(info.operatorBalance) / 10n ** 12n) / 1e6).toFixed(4)} USDC` : '--'} tone={info.gasLow ? 'text-red-700' : undefined} />
        <Row label="On-chain predictions" value={info.paused ? 'Paused' : 'Open'} tone={info.paused ? 'text-orange-700' : 'text-green-700'} />
        <Row label="Owner" value={short(info.owner)} />
        <Row label="Rounds" value={Object.entries(info.rounds ?? {}).map(([k, v]) => `${k} ${v}`).join(' · ') || 'none yet'} />
        <Row label="Price posting" value={info.settler?.lastError ? 'Error' : info.settler?.running ? 'Running' : 'Stopped'} tone={info.settler?.lastError ? 'text-red-700' : undefined} />
        <Row label="Event index" value={info.indexer ? `block ${info.indexer.lastBlock}${info.indexer.lagBlocks > 0 ? ` (${info.indexer.lagBlocks} behind)` : ''}` : '--'} tone={info.indexer?.lastError ? 'text-red-700' : undefined} />
        <Row label="Rounds with errors" value={String(info.roundsWithErrors ?? 0)} tone={(info.roundsWithErrors ?? 0) > 0 ? 'text-red-700' : undefined} />
      </dl>
      {info.gasLow && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">The operator is low on gas. Prices cannot be posted until it is topped up, and rounds will become refundable.</p>}
      {info.settler?.lastError && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">Last posting error: {info.settler.lastError}</p>}
      {info.indexer?.lastError && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">Event indexing error: {info.indexer.lastError}</p>}
      {info.settler?.lastRunAt ? <p className="px-1 text-[11px] text-slate-500">Last check {dateTime(info.settler.lastRunAt)}.</p> : null}
      {info.paused && (
        <div className="glass-inner space-y-2 p-3 text-xs text-slate-700">
          <p>USDC predictions are paused on chain. Only the contract owner can unpause them{info.owner ? ` (${short(info.owner)})` : ''}.</p>
          {isOwner ? (
            <button type="button" disabled={flow.busy} onClick={unpause} className="inline-flex min-h-10 items-center rounded-lg border border-sky-500 bg-sky-50 px-3 text-xs font-bold text-sky-800 disabled:opacity-50">
              Unpause with this wallet
            </button>
          ) : (
            <p className="text-slate-500">Connect the owner wallet to unpause.</p>
          )}
          <TxStatus steps={flow.steps} />
        </div>
      )}
      <p className="px-1 text-[11px] text-slate-500">
        The price operator posts the entry and exit prices on chain from the live Coinbase feed. That trust is accepted for testnet only.
      </p>
    </section>
  )
}
