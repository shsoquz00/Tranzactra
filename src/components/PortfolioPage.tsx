'use client'

import { useState } from 'react'
import { ArrowLeftRight, Download, RefreshCw, Repeat2, Search, Wallet, X } from 'lucide-react'
import { ConnectKitButton } from 'connectkit'
import { formatUnits } from 'viem'
import { useAccount } from 'wagmi'
import { ChainIcon, Skeleton, TokenIcon } from './ui'
import { PORTFOLIO_CHAINS, usePortfolioAssets, useReferencePrices, type AssetRow, type ReferencePrices } from '@/hooks/usePortfolioAssets'
import { AllocationBar } from './AllocationBar'
import { PinTokenPanel } from './PinTokenPanel'
import { removePin, usePins } from '@/lib/pins'
import { downloadSnapshot, type ExportRow } from '@/lib/portfolioExport'
import { getBridgeChain } from '@/lib/networks'
import { getUChain } from '@/lib/universal'
import { fmtAssetBalance, timeAgo } from '@/lib/format'
import { TokenETH } from '@web3icons/react'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })

const CHAIN_COLORS: Record<number, string> = { 5042002: '#22d3ee', 11155111: '#818cf8', 421614: '#38bdf8', 84532: '#2563eb', 11155420: '#f87171' }

const isStable = (symbol: string): symbol is 'USDC' | 'EURC' => symbol === 'USDC' || symbol === 'EURC'

function SymbolIcon({ row, size = 22 }: { row: AssetRow; size?: number }) {
  if (row.symbol === 'ETH') return <TokenETH variant="branded" size={size} />
  if (!row.pin && isStable(row.symbol)) return <TokenIcon token={row.symbol} size={size} />
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full border border-sky-400/30 bg-sky-400/10 font-mono text-[10px] font-bold text-sky-300" style={{ width: size, height: size }}>
      {row.symbol.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** Shortcut targets: only USDC and EURC on chains the app can route. */
const bridgeable = (r: AssetRow) => !r.pin && (r.symbol === 'USDC' || r.symbol === 'EURC') && !!getBridgeChain(r.chainId)
/** Circle's testnet swap routes exist on Arc Testnet only. */
const swappable = (r: AssetRow) => !r.pin && isStable(r.symbol) && getUChain(r.chainId)?.kitChain === 'Arc_Testnet'

const fmtBalance = (row: AssetRow) => fmtAssetBalance(row.balance, row.decimals)

/** Estimated dollars for a row, or undefined when there is no reference price for it. */
function usdValue(row: AssetRow, prices: ReferencePrices | undefined): number | undefined {
  if (row.balance === undefined) return undefined
  const units = Number(formatUnits(row.balance, row.decimals))
  if (row.pin) return undefined // pinned custom tokens are not priced
  if (row.symbol === 'USDC') return units // USDC is treated as one dollar
  const price = row.symbol === 'EURC' ? prices?.eur : prices?.eth
  return price === undefined ? undefined : units * price
}

/** Everything the connected wallet holds across the supported test networks. Testnet only. */
export function PortfolioPage({ onBridge, onSwap }: { onBridge: (chainId: number, token: 'USDC' | 'EURC') => void; onSwap: (chainId: number, token: 'USDC' | 'EURC') => void }) {
  const { isConnected, address } = useAccount()
  const pins = usePins(address)
  const { rows, isLoading, isRefreshing, updatedAt, refetch } = usePortfolioAssets(pins)
  const prices = useReferencePrices()
  const [chainFilter, setChainFilter] = useState<number | 'all'>('all')
  const [query, setQuery] = useState('')
  const [showZero, setShowZero] = useState(false)

  if (!isConnected) {
    return (
      <div className="space-y-4">
        <div className="glass-inner flex flex-col items-center gap-3 p-6 text-center sm:p-8">
          <Wallet className="size-9 text-sky-300" aria-hidden />
          <h3 className="display text-lg font-bold text-white">Connect your wallet</h3>
          <ConnectKitButton.Custom>
            {({ show }) => (
              <button type="button" className="btn-primary !w-auto px-6" onClick={show}>
                Connect Wallet
              </button>
            )}
          </ConnectKitButton.Custom>
        </div>
      </div>
    )
  }

  const all = rows ?? []
  const failedChains = PORTFOLIO_CHAINS.filter((c) => all.some((r) => r.chainId === c.chainId && r.failed))
  const priced = all.map((r) => ({ row: r, usd: usdValue(r, prices.data) }))
  const total = priced.reduce((sum, p) => sum + (p.usd ?? 0), 0)
  const held = all.filter((r) => r.balance !== undefined && r.balance > 0n)
  const chainsWithAssets = new Set(held.map((r) => r.chainId)).size

  const needle = query.trim().toLowerCase()
  const visible = priced
    .filter(({ row }) => chainFilter === 'all' || row.chainId === chainFilter)
    .filter(({ row }) => showZero || (row.balance !== undefined && row.balance > 0n))
    .filter(({ row }) => !needle || row.symbol.toLowerCase().includes(needle) || row.chainName.toLowerCase().includes(needle))
    .sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1))
  const allocation = PORTFOLIO_CHAINS.map((c) => ({
    id: c.chainId,
    label: c.short,
    color: CHAIN_COLORS[c.chainId] ?? '#94a3b8',
    usd: priced.filter((p) => p.row.chainId === c.chainId).reduce((sum, p) => sum + (p.usd ?? 0), 0),
  }))
  const exportRows: ExportRow[] = priced
    .filter(({ row }) => row.balance !== undefined && (row.balance > 0n || !!row.pin))
    .map(({ row, usd }) => ({ chain: row.chainName, chainId: row.chainId, symbol: row.symbol, contract: row.pin?.address, raw: row.balance, decimals: row.decimals, usd, pinned: !!row.pin }))
  const doExport = (kind: 'json' | 'csv') =>
    downloadSnapshot(kind, exportRows, { wallet: address ?? '', totalUsd: total, prices: { eurUsd: prices.data?.eur, ethUsd: prices.data?.eth } })
  const filterName = chainFilter === 'all' ? 'these chains' : (PORTFOLIO_CHAINS.find((c) => c.chainId === chainFilter)?.name ?? 'this chain')
  const filterFailed = chainFilter !== 'all' && failedChains.some((c) => c.chainId === chainFilter)

  return (
    <div className="space-y-2.5 sm:space-y-4">
      <section className="glass-inner space-y-0.5 p-3 sm:space-y-1 sm:p-4" aria-label="Total portfolio value">
        <div className="flex items-center justify-between gap-2">
          <span className="eyebrow">Total portfolio value</span>
          <div className="flex items-center gap-1.5">
            {(['json', 'csv'] as const).map((kind) => (
              <button key={kind} type="button" onClick={() => doExport(kind)} disabled={isLoading || exportRows.length === 0} aria-label={`Export portfolio snapshot as ${kind.toUpperCase()}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 font-mono text-xs font-medium text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300 disabled:opacity-50">
                <Download className="size-3.5" aria-hidden /> {kind.toUpperCase()}
              </button>
            ))}
            <button type="button" onClick={refetch} disabled={isRefreshing} aria-label="Refresh balances" className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 font-mono text-xs font-medium text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300 disabled:opacity-60">
              <RefreshCw className={`size-3.5 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden /> <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
        <p className="font-mono text-2xl font-bold tabular-nums text-white sm:text-4xl" aria-live="polite">
          {isLoading ? <Skeleton className="h-8 w-36" /> : money.format(total)}
        </p>
        <p className="text-xs text-slate-400">
          {isLoading ? 'Reading balances' : `${held.length} asset${held.length === 1 ? '' : 's'} on ${chainsWithAssets} chain${chainsWithAssets === 1 ? '' : 's'}`}
          {updatedAt ? ` · updated ${timeAgo(updatedAt)}` : ''}
        </p>
      </section>

      <AllocationBar segments={allocation} />

      {address && <PinTokenPanel account={address} pins={pins} />}

      <div className="space-y-1.5 sm:space-y-2">
        <div role="group" aria-label="Filter by chain" className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
          {[{ id: 'all' as const, label: 'All Chains' }, ...PORTFOLIO_CHAINS.map((c) => ({ id: c.chainId, label: c.short }))].map((pill) => {
            const on = chainFilter === pill.id
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={on}
                onClick={() => setChainFilter(pill.id)}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 font-mono text-xs font-semibold transition sm:min-h-10 ${on ? 'border-sky-400/60 bg-sky-400/15 text-sky-200 shadow-[0_0_14px_rgba(14,165,233,0.25)]' : 'border-white/10 bg-white/5 text-slate-300 hover:text-sky-300'}`}
              >
                {pill.id !== 'all' && <ChainIcon chainId={pill.id} size={16} />}
                {pill.label}
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-2">
          <label className="relative block flex-1">
            <span className="sr-only">Search tokens</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" aria-hidden />
            <input name="search-token-or-chain"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search token or chain"
              autoComplete="off"
              className="min-h-10 w-full rounded-xl border border-white/10 bg-white/[0.04] pl-9 pr-3 font-mono text-sm sm:min-h-11 text-white outline-none placeholder:text-slate-500 focus:border-sky-300/60 focus-visible:ring-2 focus-visible:ring-sky-300/40"
            />
          </label>
          <label className="flex min-h-8 items-center gap-2 px-1 text-xs text-slate-300 sm:min-h-11">
            <input name="portfoliopage-checkbox-1" type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} className="size-4 accent-sky-500" />
            Show zero balances
          </label>
        </div>
      </div>

      {failedChains.length > 0 && (
        <p role="alert" className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200">
          Could not read {failedChains.map((c) => c.name).join(', ')} right now. Public test network nodes are sometimes busy: try Refresh.
        </p>
      )}

      <section aria-label="Assets" className="overflow-hidden rounded-2xl border border-white/10">
        <div className="hidden grid-cols-[1.1fr_1.1fr_1fr_1fr_9rem] gap-3 border-b border-white/10 bg-white/[0.04] px-4 py-2 font-mono text-[11px] uppercase tracking-wide text-slate-400 md:grid">
          <span>Token</span>
          <span>Chain</span>
          <span className="text-right">Balance</span>
          <span className="text-right">Est. value (testnet)</span>
          <span className="text-right">Quick actions</span>
        </div>
        {isLoading ? (
          <ul className="divide-y divide-white/10">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="px-3 py-2 sm:px-4 sm:py-3">
                <Skeleton className="h-9 w-full" />
              </li>
            ))}
          </ul>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-6 text-center sm:gap-3 sm:py-10">
            <p className="text-sm font-semibold text-white">
              {filterFailed ? `Could not load ${filterName}` : needle ? `No assets match "${query.trim()}"` : `No assets found on ${filterName}`}
            </p>
            <button type="button" onClick={refetch} disabled={isRefreshing} className="btn-ghost !w-auto px-4">
              <RefreshCw className={`size-4 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden /> Refresh balances
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-white/10">
            {visible.map(({ row, usd }) => (
              <li key={row.id} className="grid grid-cols-2 items-center gap-x-3 gap-y-1 px-3 py-2 sm:px-4 sm:py-3 md:grid-cols-[1.1fr_1.1fr_1fr_1fr_9rem]">
                <span className="flex items-center gap-2 font-mono text-sm font-semibold text-white">
                  <SymbolIcon row={row} />
                  {row.symbol}
                  {row.pin && <span className="rounded-full border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">pinned</span>}
                  {!row.pin && row.symbol === 'USDC' && row.chainId === 5042002 && <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">gas token</span>}
                </span>
                <span className="flex items-center justify-end gap-1.5 text-xs text-slate-300 md:justify-start">
                  <ChainIcon chainId={row.chainId} size={16} />
                  <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 font-mono">{row.chainName}</span>
                </span>
                <span className="font-mono text-sm tabular-nums text-slate-200 md:text-right">
                  <span className="mr-1 text-[11px] text-slate-500 md:hidden">Balance</span>
                  {fmtBalance(row)}
                </span>
                <span className="text-right font-mono text-sm font-semibold tabular-nums text-white">
                  <span className="mr-1 text-[11px] font-normal text-slate-500 md:hidden">Value</span>
                  {usd === undefined ? '--' : money.format(usd)}
                </span>
                <span className="col-span-2 flex items-center justify-end gap-1.5 md:col-span-1">
                  {row.pin ? (
                    address && (
                      <button type="button" onClick={() => row.pin && removePin(address, row.pin)} aria-label={`Unpin ${row.symbol}`} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 font-mono text-xs text-slate-300 hover:text-red-300">
                        <X className="size-3.5" aria-hidden /> Unpin
                      </button>
                    )
                  ) : (
                    <>
                      {bridgeable(row) && (
                        <button type="button" onClick={() => onBridge(row.chainId, row.symbol as 'USDC' | 'EURC')} aria-label={`Bridge ${row.symbol} from ${row.chainName}`} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-sky-400/40 bg-sky-400/10 px-2.5 font-mono text-xs font-semibold text-sky-300 transition hover:bg-sky-400/20">
                          <ArrowLeftRight className="size-3.5" aria-hidden /> Bridge
                        </button>
                      )}
                      {swappable(row) && (
                        <button type="button" onClick={() => onSwap(row.chainId, row.symbol as 'USDC' | 'EURC')} aria-label={`Swap ${row.symbol} on ${row.chainName}`} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 font-mono text-xs font-semibold text-slate-200 transition hover:border-sky-400/50 hover:text-sky-300">
                          <Repeat2 className="size-3.5" aria-hidden /> Swap
                        </button>
                      )}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

    </div>
  )
}
