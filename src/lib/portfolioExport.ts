import { formatUnits } from 'viem'
import { downloadText, toCsv } from './payoutReport'

export interface ExportRow {
  chain: string
  chainId: number
  symbol: string
  contract: string | undefined
  raw: bigint | undefined
  decimals: number
  usd: number | undefined
  pinned: boolean
}

export interface SnapshotMeta {
  wallet: string
  generatedAt: Date
  totalUsd: number
  prices: { eurUsd: number | undefined; ethUsd: number | undefined }
}

const stamp = (d: Date) => d.toISOString().slice(0, 10)

/** Exact decimal text of a balance, never rounded. */
const exactBalance = (r: ExportRow) => (r.raw === undefined ? '' : formatUnits(r.raw, r.decimals))

export function snapshotJson(rows: readonly ExportRow[], meta: SnapshotMeta): string {
  return JSON.stringify(
    {
      app: 'Tranzactra',
      network: 'testnet only',
      note: 'Estimated values use a public reference quote for EURC and ETH and treat USDC as 1 USD. Test tokens have no real value.',
      generatedAt: meta.generatedAt.toISOString(),
      wallet: meta.wallet,
      totalEstimatedUsd: Number(meta.totalUsd.toFixed(2)),
      referencePrices: meta.prices,
      assets: rows.map((r) => ({
        chain: r.chain,
        chainId: r.chainId,
        token: r.symbol,
        contract: r.contract ?? null,
        balance: exactBalance(r) || null,
        estimatedUsd: r.usd === undefined ? null : Number(r.usd.toFixed(2)),
        pinned: r.pinned,
      })),
    },
    null,
    2,
  )
}

export function snapshotCsv(rows: readonly ExportRow[], meta: SnapshotMeta): string {
  const head = ['Network', 'Chain', 'Chain ID', 'Token', 'Contract', 'Balance', 'Est. USD value (testnet)', 'Pinned', 'Snapshot (UTC)']
  const body = rows.map((r) => ['Testnet only', r.chain, r.chainId, r.symbol, r.contract ?? 'native or default', exactBalance(r), r.usd === undefined ? '' : r.usd.toFixed(2), r.pinned ? 'yes' : 'no', meta.generatedAt.toISOString()])
  return toCsv([head, ...body])
}

export function downloadSnapshot(kind: 'json' | 'csv', rows: readonly ExportRow[], partial: Omit<SnapshotMeta, 'generatedAt'>) {
  const meta: SnapshotMeta = { ...partial, generatedAt: new Date() }
  if (kind === 'json') downloadText(`tranzactra-portfolio-${stamp(meta.generatedAt)}.json`, snapshotJson(rows, meta), 'application/json;charset=utf-8')
  else downloadText(`tranzactra-portfolio-${stamp(meta.generatedAt)}.csv`, snapshotCsv(rows, meta))
}
