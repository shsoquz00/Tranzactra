'use client'

import { useState } from 'react'
import { ArrowLeft, ExternalLink, Flag, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { ApiError, reportToken, safeLink, useLpHolders, useLpToken, useLpTrades } from './api'
import { CHAIN } from './chain'
import { PriceChart } from './PriceChart'
import { CoinImage, ProgressBar } from './TokenCard'
import { TradeBox } from './TradeBox'
import { ago, fmtPrice, fmtTokens, fmtUsd, fmtUsdcRaw, shortAddr } from './format'

type Tab = 'trades' | 'holders' | 'about'
const explorer = (path: string) => `${CHAIN.explorerBase.replace(/\/+$/, '')}/${path}`

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass-inner p-2.5">
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="truncate font-bold tabular-nums text-slate-900">{value}</p>
    </div>
  )
}

export function CoinPage({ address, onBack }: { address: string; onBack: () => void }) {
  const { data, error, isLoading } = useLpToken(address)
  const trades = useLpTrades(address)
  const holders = useLpHolders(address)
  const [tab, setTab] = useState<Tab>('trades')
  const [reported, setReported] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle')

  const back = (
    <button type="button" onClick={onBack} className="btn-ghost !min-h-9 !w-auto px-3 font-mono text-xs"><ArrowLeft className="size-4" aria-hidden /> All coins</button>
  )
  if (error instanceof ApiError && error.status === 404) {
    return (
      <div className="space-y-3">
        {back}
        <p className="glass-inner flex items-center gap-2 p-4 font-mono text-sm text-slate-700"><Loader2 className="size-4 animate-spin" aria-hidden /> Waiting for this coin to appear. New launches are picked up within a few seconds.</p>
      </div>
    )
  }
  if (isLoading || !data) {
    return <div className="space-y-3">{back}<p className="glass-inner p-4 font-mono text-sm text-slate-600">{error ? error.message : 'Loading the coin…'}</p></div>
  }
  const t = data.token
  if (t.hidden) {
    return <div className="space-y-3">{back}<p role="alert" className="glass-inner p-4 font-mono text-sm text-slate-700">This coin was hidden by the launchpad operator{t.hiddenReason ? `: ${t.hiddenReason}` : '.'} It still exists onchain.</p></div>
  }
  const links = [['Website', t.website], ['X', t.twitter], ['Telegram', t.telegram]].flatMap(([label, url]) => {
    const safe = url ? safeLink(url) : null
    return safe ? [{ label, url: safe }] : []
  })

  return (
    <div className="space-y-3 font-mono">
      {back}
      <header className="glass-inner flex items-start gap-3 p-3">
        <CoinImage token={t} size={64} />
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="truncate text-lg font-bold text-slate-900">{t.name} <span className="text-sm text-slate-500">${t.symbol}</span></h3>
          <p className="text-xs text-slate-500">Created {ago(new Date(t.createdAt).getTime())} by <a className="text-sky-700 underline" href={explorer(`address/${t.creator}`)} target="_blank" rel="noopener noreferrer">{shortAddr(t.creator)}</a></p>
          <p className={`inline-flex items-center gap-1 text-[11px] ${t.metadataVerified ? 'text-green-700' : 'text-amber-700'}`}>
            {t.metadataVerified ? <ShieldCheck className="size-3.5" aria-hidden /> : <ShieldAlert className="size-3.5" aria-hidden />}
            {t.metadataVerified ? 'Description and image match the hash recorded onchain.' : 'Description unavailable or does not match the onchain hash.'}
          </p>
        </div>
        <a href={explorer(`address/${t.address}`)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-sky-100 bg-white px-2 text-[11px] text-sky-700"><ExternalLink className="size-3.5" aria-hidden /> Contract</a>
      </header>

      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <Stat label="Price (USDC)" value={fmtPrice(t.price)} />
        <Stat label="Market cap" value={fmtUsd(t.marketCap)} />
        <Stat label="Volume" value={fmtUsd(t.volumeUsdc)} />
        <Stat label="Holders" value={String(data.holders)} />
      </div>
      <div className="glass-inner space-y-1.5 p-3 text-xs text-slate-600">
        <p className="flex justify-between"><span>{t.graduated ? 'Graduated to its pool' : 'Progress to graduation'}</span><b className="text-slate-900">{t.graduated ? 'Done' : `${Math.round(t.progress * 100)}%`}</b></p>
        <ProgressBar value={t.progress} graduated={t.graduated} />
        {t.graduated && <p>Liquidity {fmtUsdcRaw(BigInt(t.poolUsdc))} USDC and {fmtTokens(BigInt(t.poolTokens))} tokens, locked forever in the pool.</p>}
      </div>

      <div className="grid gap-3 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-3">
          <PriceChart address={t.address} />
          <div role="tablist" aria-label="Coin details" className="flex gap-1.5">
            {(['trades', 'holders', 'about'] as const).map((id) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`min-h-9 rounded-lg border px-3 text-xs font-bold capitalize ${tab === id ? 'border-sky-400 bg-sky-50 text-sky-800' : 'border-sky-100 bg-white/70 text-slate-600'}`}>{id}</button>
            ))}
          </div>
          <div role="tabpanel" className="glass-inner overflow-x-auto p-2 text-xs">
            {tab === 'trades' && (trades.data && trades.data.length > 0 ? (
              <table className="w-full min-w-[30rem] text-left tabular-nums">
                <thead className="text-[10px] uppercase text-slate-500"><tr><th className="p-1.5">Time</th><th>Side</th><th>USDC</th><th>Tokens</th><th>Trader</th><th><span className="sr-only">Transaction</span></th></tr></thead>
                <tbody>{trades.data.map((x) => (
                  <tr key={`${x.tx}-${x.ts}-${x.trader}-${x.tokens}`} className="border-t border-sky-50">
                    <td className="p-1.5">{ago(x.ts * 1000)}</td>
                    <td className={x.isBuy ? 'font-bold text-green-700' : 'font-bold text-red-700'}>{x.isBuy ? 'Buy' : 'Sell'}{x.kind === 'pool' ? ' (pool)' : ''}</td>
                    <td>{fmtUsdcRaw(BigInt(x.usdc))}</td><td>{fmtTokens(BigInt(x.tokens))}</td><td>{shortAddr(x.trader)}</td>
                    <td><a href={explorer(`tx/${x.tx}`)} target="_blank" rel="noopener noreferrer" aria-label="View transaction" className="text-sky-700"><ExternalLink className="size-3.5" aria-hidden /></a></td>
                  </tr>))}</tbody>
              </table>
            ) : <p className="p-3 text-slate-500">{trades.isLoading ? 'Loading trades…' : 'No trades yet.'}</p>)}
            {tab === 'holders' && (holders.data && holders.data.length > 0 ? (
              <ul className="divide-y divide-sky-50">{holders.data.map((h) => (
                <li key={h.holder} className="flex justify-between gap-2 p-1.5 tabular-nums"><span>{h.isCurve ? (t.graduated ? 'Pool' : 'Bonding curve') : shortAddr(h.holder)}</span><span>{fmtTokens(BigInt(h.balance))} · {(h.share * 100).toFixed(2)}%</span></li>))}</ul>
            ) : <p className="p-3 text-slate-500">{holders.isLoading ? 'Loading holders…' : 'No holders yet.'}</p>)}
            {tab === 'about' && (
              <div className="space-y-2 p-2 text-slate-700">
                <p className="whitespace-pre-wrap break-words">{t.description || 'No description.'}</p>
                {links.length > 0 && <p className="flex flex-wrap gap-3">{links.map((l) => <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer nofollow" className="text-sky-700 underline">{l.label}</a>)}</p>}
                <p className="break-all text-[11px] text-slate-500">Metadata hash {t.metadataHash}</p>
                <button type="button" disabled={reported === 'sending' || reported === 'sent'} onClick={() => { setReported('sending'); void reportToken(t.address, 'Reported from the coin page').then(() => setReported('sent')).catch(() => setReported('failed')) }} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-100 bg-white px-2.5 text-[11px] font-bold text-slate-600">
                  <Flag className="size-3.5" aria-hidden /> {reported === 'sent' ? 'Reported. Thank you.' : reported === 'failed' ? 'Report failed, try again' : 'Report this coin'}
                </button>
              </div>
            )}
          </div>
        </div>
        <TradeBox token={t} />
      </div>
    </div>
  )
}
