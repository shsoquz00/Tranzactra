import type { Asset } from './config'

/**
 * Reference data shown beside the chart. It is read from public sources, cached on the server so a page of
 * users does not hit rate limits, and never invented: if a source fails and nothing recent is cached, the
 * caller gets an error and the UI shows an error state.
 */

export interface MarketInfo {
  asset: Asset
  name: string
  symbol: string
  marketCapUsd: number | null
  circulatingSupply: number | null
  /** null when the source reports no fixed maximum (for example ETH). */
  maxSupply: number | null
  /** ISO date (YYYY-MM-DD) of the first block or launch. */
  issueDate: string | null
  athUsd: number | null
  athDate: string | null
  atlUsd: number | null
  atlDate: string | null
  brief: string
  website: string | null
  source: string
  fetchedAt: number
  stale: boolean
}

export interface NetworkRow {
  id: string
  name: string
  status: string
  minWithdrawal: number | null
  maxWithdrawal: number | null
  confirmations: number | null
  processingSeconds: number | null
  explorer: string | null
}

export interface NetworkInfo {
  asset: Asset
  currencyStatus: string
  statusMessage: string
  defaultNetwork: string | null
  networks: NetworkRow[]
  source: string
  fetchedAt: number
  stale: boolean
}

/** Future providers (an on-chain Arc oracle, another aggregator) implement the same two calls. */
export interface MarketReferenceProvider {
  info(asset: Asset): Promise<MarketInfo>
  networks(asset: Asset): Promise<NetworkInfo>
}

const COINGECKO_ID: Record<Asset, string> = { BTC: 'bitcoin', ETH: 'ethereum' }
const INFO_TTL_MS = 10 * 60_000
const INFO_STALE_MS = 6 * 3_600_000
const NETWORK_TTL_MS = 60_000
const NETWORK_STALE_MS = 10 * 60_000

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

function plainText(html: string): string {
  const text = html
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= 640) return text
  const cut = text.slice(0, 640)
  const lastStop = cut.lastIndexOf('. ')
  return lastStop > 240 ? cut.slice(0, lastStop + 1) : `${cut.trimEnd()}...`
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000), headers: { accept: 'application/json', 'user-agent': 'tranzactra-predict/1.0' } })
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`)
  const body: unknown = await res.json()
  if (typeof body !== 'object' || body === null) throw new Error('Unexpected response shape')
  return body as Record<string, unknown>
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})

export class CoinGeckoCoinbaseReference implements MarketReferenceProvider {
  private infoCache = new Map<Asset, MarketInfo>()
  private networkCache = new Map<Asset, NetworkInfo>()
  private infoInflight = new Map<Asset, Promise<MarketInfo>>()
  private networkInflight = new Map<Asset, Promise<NetworkInfo>>()

  async info(asset: Asset): Promise<MarketInfo> {
    const cached = this.infoCache.get(asset)
    if (cached && Date.now() - cached.fetchedAt < INFO_TTL_MS) return cached
    const running = this.infoInflight.get(asset)
    if (running) return running
    const job = this.fetchInfo(asset)
      .then((fresh) => {
        this.infoCache.set(asset, fresh)
        return fresh
      })
      .catch((error: unknown) => {
        if (cached && Date.now() - cached.fetchedAt < INFO_STALE_MS) return { ...cached, stale: true }
        throw error
      })
      .finally(() => this.infoInflight.delete(asset))
    this.infoInflight.set(asset, job)
    return job
  }

  async networks(asset: Asset): Promise<NetworkInfo> {
    const cached = this.networkCache.get(asset)
    if (cached && Date.now() - cached.fetchedAt < NETWORK_TTL_MS) return cached
    const running = this.networkInflight.get(asset)
    if (running) return running
    const job = this.fetchNetworks(asset)
      .then((fresh) => {
        this.networkCache.set(asset, fresh)
        return fresh
      })
      .catch((error: unknown) => {
        if (cached && Date.now() - cached.fetchedAt < NETWORK_STALE_MS) return { ...cached, stale: true }
        throw error
      })
      .finally(() => this.networkInflight.delete(asset))
    this.networkInflight.set(asset, job)
    return job
  }

  private async fetchInfo(asset: Asset): Promise<MarketInfo> {
    const body = await getJson(`https://api.coingecko.com/api/v3/coins/${COINGECKO_ID[asset]}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`)
    const market = obj(body.market_data)
    const usd = (key: string) => num(obj(market[key]).usd)
    const usdDate = (key: string) => str(obj(market[key]).usd)
    const links = obj(body.links)
    const homepage = Array.isArray(links.homepage) ? str(links.homepage[0]) : null
    const marketCap = usd('market_cap')
    if (marketCap === null) throw new Error('Source returned no market data')
    return {
      asset,
      name: str(body.name) ?? asset,
      symbol: (str(body.symbol) ?? asset).toUpperCase(),
      marketCapUsd: marketCap,
      circulatingSupply: num(market.circulating_supply),
      maxSupply: num(market.max_supply),
      issueDate: str(body.genesis_date),
      athUsd: usd('ath'),
      athDate: usdDate('ath_date'),
      atlUsd: usd('atl'),
      atlDate: usdDate('atl_date'),
      brief: plainText(str(obj(body.description).en) ?? ''),
      website: homepage,
      source: 'CoinGecko',
      fetchedAt: Date.now(),
      stale: false,
    }
  }

  private async fetchNetworks(asset: Asset): Promise<NetworkInfo> {
    const body = await getJson(`https://api.exchange.coinbase.com/currencies/${asset}`)
    const rows = Array.isArray(body.supported_networks) ? body.supported_networks : []
    const networks: NetworkRow[] = rows.map((row) => {
      const n = obj(row)
      return {
        id: str(n.id) ?? 'unknown',
        name: str(n.name) ?? str(n.id) ?? 'Unknown',
        status: str(n.status) ?? 'unknown',
        minWithdrawal: num(n.min_withdrawal_amount),
        maxWithdrawal: num(n.max_withdrawal_amount),
        confirmations: num(n.network_confirmations),
        processingSeconds: num(n.processing_time_seconds),
        explorer: str(n.crypto_transaction_link),
      }
    })
    if (networks.length === 0) throw new Error('Source returned no networks')
    return {
      asset,
      currencyStatus: str(body.status) ?? 'unknown',
      statusMessage: str(body.message) ?? '',
      defaultNetwork: str(body.default_network),
      networks,
      source: 'Coinbase',
      fetchedAt: Date.now(),
      stale: false,
    }
  }
}
