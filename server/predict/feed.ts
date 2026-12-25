import { ASSETS, CONFIG, type Asset } from './config'
import { sql, toMs } from './db'
import type { FeedStatus, PriceFeed, PricePoint } from './interfaces'

const COINBASE: Record<Asset, string> = { BTC: 'BTC-USD', ETH: 'ETH-USD' }
const KRAKEN_PAIR = 'XBTUSD,ETHUSD'
const KRAKEN_KEY: Record<Asset, string> = { BTC: 'XXBTZUSD', ETH: 'XETHZUSD' }

interface SourceState {
  ok: boolean
  lastOkAt: number | null
  lastError: string | null
  lastErrorAt: number | null
  persistedAt: number
  persistedOk: boolean | null
}

const emptyPrices = (): Record<Asset, PricePoint | null> => ({ BTC: null, ETH: null })

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(CONFIG.requestTimeoutMs), headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

function parsePrice(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) throw new Error('invalid price')
  return n
}

/**
 * Real exchange prices only. Coinbase is the primary source, Kraken is an independent cross-check and a fallback.
 * There is no simulated fallback: when neither source answers, prices go stale and the feed reports unhealthy.
 */
export class ExchangeFeed implements PriceFeed {
  private coinbase = emptyPrices()
  private kraken = emptyPrices()
  private readonly sources = new Map<string, SourceState>()
  private timers: Array<ReturnType<typeof setInterval>> = []
  private primaryBusy = false
  private secondaryBusy = false
  private lastPrune = 0
  private recorded: Record<Asset, number> = { BTC: 0, ETH: 0 }

  constructor() {
    for (const s of ['coinbase', 'kraken']) {
      this.sources.set(s, { ok: false, lastOkAt: null, lastError: 'not polled yet', lastErrorAt: null, persistedAt: 0, persistedOk: null })
    }
  }

  start(): void {
    void this.pollPrimary()
    void this.pollSecondary()
    this.timers.push(setInterval(() => void this.pollPrimary(), CONFIG.pricePollMs))
    this.timers.push(setInterval(() => void this.pollSecondary(), CONFIG.crossCheckPollMs))
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t)
    this.timers = []
  }

  private mark(source: string, ok: boolean, error?: string): void {
    const s = this.sources.get(source)
    if (!s) return
    const now = Date.now()
    s.ok = ok
    if (ok) s.lastOkAt = now
    else {
      s.lastError = error ?? 'unknown error'
      s.lastErrorAt = now
    }
    // Persist on change and at most every 15 seconds otherwise, so the admin view survives a restart.
    if (s.persistedOk !== ok || now - s.persistedAt > 15_000) {
      s.persistedAt = now
      s.persistedOk = ok
      void sql`
        insert into predict_feed_status (source, ok, last_ok_at, last_error, last_error_at, updated_at)
        values (${source}, ${ok}, ${s.lastOkAt ? new Date(s.lastOkAt) : null}, ${s.lastError}, ${s.lastErrorAt ? new Date(s.lastErrorAt) : null}, now())
        on conflict (source) do update set ok = excluded.ok, last_ok_at = excluded.last_ok_at, last_error = excluded.last_error,
          last_error_at = excluded.last_error_at, updated_at = now()
      `.catch(() => undefined)
    }
  }

  private async pollPrimary(): Promise<void> {
    if (this.primaryBusy) return
    this.primaryBusy = true
    try {
      const results = await Promise.allSettled(
        ASSETS.map(async (asset) => {
          const body = (await getJson(`https://api.exchange.coinbase.com/products/${COINBASE[asset]}/ticker`)) as { price?: unknown; time?: unknown }
          const price = parsePrice(body.price)
          const sourceTime = typeof body.time === 'string' ? Date.parse(body.time) : NaN
          if (!Number.isFinite(sourceTime) || Date.now() - sourceTime > 60_000) throw new Error(`${asset} quote is more than a minute old`)
          return { asset, price }
        }),
      )
      let failure: string | undefined
      const now = Date.now()
      for (const r of results) {
        if (r.status === 'fulfilled') this.coinbase[r.value.asset] = { price: r.value.price, ts: now, source: 'coinbase' }
        else failure = r.reason instanceof Error ? r.reason.message : String(r.reason)
      }
      this.mark('coinbase', failure === undefined, failure)
      await this.recordTicks()
    } catch (e) {
      this.mark('coinbase', false, e instanceof Error ? e.message : String(e))
    } finally {
      this.primaryBusy = false
    }
  }

  private async pollSecondary(): Promise<void> {
    if (this.secondaryBusy) return
    this.secondaryBusy = true
    try {
      const body = (await getJson(`https://api.kraken.com/0/public/Ticker?pair=${KRAKEN_PAIR}`)) as { error?: unknown[]; result?: Record<string, { c?: unknown[] }> }
      if (Array.isArray(body.error) && body.error.length > 0) throw new Error(String(body.error[0]))
      const now = Date.now()
      for (const asset of ASSETS) {
        const last = body.result?.[KRAKEN_KEY[asset]]?.c?.[0]
        this.kraken[asset] = { price: parsePrice(last), ts: now, source: 'kraken' }
      }
      this.mark('kraken', true)
    } catch (e) {
      this.mark('kraken', false, e instanceof Error ? e.message : String(e))
    } finally {
      this.secondaryBusy = false
    }
  }

  /** The price to trust for an asset right now, and whether the two exchanges agree. */
  private resolve(asset: Asset, now: number): { point: PricePoint | null; disagreementBps: number | null; ok: boolean; reason: string | null } {
    const cb = this.coinbase[asset]
    const kr = this.kraken[asset]
    const cbFresh = cb !== null && now - cb.ts <= CONFIG.feedMaxAgeMs
    const krFresh = kr !== null && now - kr.ts <= CONFIG.crossCheckPollMs * 3
    const point = cbFresh ? cb : krFresh ? kr : null
    if (!point) return { point: null, disagreementBps: null, ok: false, reason: `no fresh ${asset} price from any exchange` }
    let disagreementBps: number | null = null
    if (cbFresh && krFresh && cb && kr) {
      disagreementBps = Math.round((Math.abs(cb.price - kr.price) / cb.price) * 10_000)
      if (disagreementBps > CONFIG.feedMaxDisagreementBps) {
        return { point, disagreementBps, ok: false, reason: `${asset} exchanges disagree by ${(disagreementBps / 100).toFixed(2)}%` }
      }
    }
    return { point, disagreementBps, ok: true, reason: null }
  }

  private async recordTicks(): Promise<void> {
    const now = Date.now()
    // One tick per fresh exchange reading, never a repeat of one already stored.
    const rows = ASSETS.map((asset) => ({ asset, r: this.resolve(asset, now) })).filter((x) => x.r.point !== null && x.r.point.ts > this.recorded[x.asset])
    if (rows.length === 0) return
    try {
      for (const { asset, r } of rows) {
        await sql`insert into predict_ticks (asset, ts, price, source, ok) values (${asset}, ${new Date(r.point!.ts)}, ${r.point!.price}, ${r.point!.source}, ${r.ok})`
        this.recorded[asset] = r.point!.ts
      }
      if (now - this.lastPrune > 60 * 60 * 1000) {
        this.lastPrune = now
        await sql`delete from predict_ticks where ts < ${new Date(now - CONFIG.tickRetentionMs)}`
      }
    } catch (e) {
      console.error('[predict] could not store price ticks:', e instanceof Error ? e.message : e)
    }
  }

  status(): FeedStatus {
    const now = Date.now()
    const prices = { BTC: null, ETH: null } as FeedStatus['prices']
    const disagreementBps = { BTC: null, ETH: null } as FeedStatus['disagreementBps']
    const problems: string[] = []
    for (const asset of ASSETS) {
      const r = this.resolve(asset, now)
      disagreementBps[asset] = r.disagreementBps
      if (r.point) prices[asset] = { ...r.point, ageMs: now - r.point.ts }
      if (!r.ok && r.reason) problems.push(r.reason)
    }
    return {
      healthy: problems.length === 0,
      reason: problems.length ? problems.join('; ') : null,
      prices,
      disagreementBps,
      sources: [...this.sources.entries()].map(([source, s]) => ({ source, ok: s.ok, lastOkAt: s.lastOkAt, lastError: s.lastError, lastErrorAt: s.lastErrorAt })),
    }
  }

  async priceAt(asset: Asset, atMs: number, maxAgeMs: number): Promise<PricePoint | null> {
    const rows = await sql`
      select price, ts, source from predict_ticks
      where asset = ${asset} and ok and ts <= ${new Date(atMs)} and ts >= ${new Date(atMs - maxAgeMs)}
      order by ts desc limit 1
    `
    const row = rows[0]
    if (!row) return null
    return { price: Number(row.price), ts: toMs(row.ts) ?? 0, source: String(row.source) }
  }
}
