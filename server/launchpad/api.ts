import { createHash, timingSafeEqual } from 'node:crypto'
import { CONFIG, PREFIX, TOTAL_SUPPLY } from './config'
import type { CurveParams } from './chain'
import { sql } from './db'
import { indexerState } from './indexer'
import { Rejected, storeMetadata, verifiedMetadata } from './meta'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const SHA = /^[0-9a-f]{64}$/
const INTERVALS: Record<string, string> = { '1m': '1 minute', '5m': '5 minutes', '15m': '15 minutes', '1h': '1 hour', '1d': '1 day' }

const SECURITY = { 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'cross-origin' }
const json = (body: unknown, status = 200, cache = 'no-store'): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': cache, ...SECURITY } })
const fail = (status: number, code: string, message: string): Response => json({ error: { code, message } }, status)

const hits = new Map<string, number[]>()
function rateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5_000) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k)
  return recent.length > limit
}

type Server = { requestIP(req: Request): { address: string } | null }
const clientKey = (req: Request, server: Server): string => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || server.requestIP(req)?.address || 'unknown'

function isAdmin(req: Request): boolean {
  if (!CONFIG.adminToken) return false
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(CONFIG.adminToken).digest()
  return timingSafeEqual(a, b)
}

const clampInt = (raw: string | null, fallback: number, min: number, max: number): number => {
  if (raw === null || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback
}

type Row = Record<string, unknown>
const num = (v: unknown): number => Number(v ?? 0)

/** Public shape of a token. Raw reserves stay as strings so nothing is rounded. */
function tokenView(r: Row, params: CurveParams) {
  const meta = verifiedMetadata(r.body as string | null, String(r.metadata_hash))
  const price = num(r.price)
  const progress = r.graduated ? 1 : Math.min(1, num(r.usdc_reserve) / Number(params.targetUsdc))
  return {
    address: r.address,
    creator: r.creator,
    name: r.name,
    symbol: r.symbol,
    metadataURI: r.metadata_uri,
    metadataHash: r.metadata_hash,
    metadataVerified: meta !== null,
    description: meta ? (meta.description ?? '') : '',
    image: meta ? (meta.image ?? null) : null,
    website: meta ? (meta.website ?? '') : '',
    twitter: meta ? (meta.twitter ?? '') : '',
    telegram: meta ? (meta.telegram ?? '') : '',
    createdAt: new Date(String(r.created_at)).toISOString(),
    graduated: r.graduated,
    usdcReserve: String(r.usdc_reserve),
    tokenReserve: String(r.token_reserve),
    poolUsdc: String(r.pool_usdc),
    poolTokens: String(r.pool_tokens),
    price,
    marketCap: price * Number(TOTAL_SUPPLY / 10n ** 18n),
    progress,
    volumeUsdc: num(r.volume_usdc) / 1e6,
    volume1h: num(r.vol1h) / 1e6,
    trades: r.trades,
    lastTradeAt: r.last_trade_at ? new Date(String(r.last_trade_at)).toISOString() : null,
    hidden: r.hidden,
    hiddenReason: r.hidden ? r.hidden_reason : null,
  }
}

const TOKEN_SELECT = `select t.*, m.body,
    coalesce((select sum(usdc) from lp_trades x where x.token = t.address and x.ts > now() - interval '1 hour'), 0) as vol1h
  from lp_tokens t left join lp_metadata m on m.hash = t.metadata_hash`

export function createHandler(params: CurveParams) {
  const lp = CONFIG.address?.toLowerCase() ?? ''

  async function route(req: Request, server: Server): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    if (!path.startsWith(PREFIX)) return fail(404, 'not_found', 'Not found')
    const sub = path.slice(PREFIX.length) || '/'
    const q = url.searchParams
    const ip = clientKey(req, server)

    if (req.method === 'GET') {
      if (rateLimited(`get:${ip}`, 300, 60_000)) return fail(429, 'rate_limited', 'Too many requests.')

      if (sub === '/health') {
        const count = (await sql`select count(*)::int as n from lp_tokens`) as Array<{ n: number }>
        const lag = indexerState.head > indexerState.cursor ? Number(indexerState.head - indexerState.cursor) : 0
        return json({ ok: indexerState.lastError === '' && lag < 50, chainId: CONFIG.chainId, launchpad: CONFIG.address, head: String(indexerState.head), cursor: String(indexerState.cursor), blocksBehind: lag, tokens: count[0]?.n ?? 0, lastError: indexerState.lastError || null })
      }

      if (sub === '/config') {
        return json({
          chainId: CONFIG.chainId,
          network: CONFIG.chainName,
          launchpad: CONFIG.address,
          deployBlock: String(CONFIG.deployBlock),
          virtualUsdc: String(params.virtualUsdc),
          virtualTokens: String(params.virtualTokens),
          curveTokens: String(params.curveTokens),
          targetUsdc: String(params.targetUsdc),
          tradeFeeBps: String(params.tradeFeeBps),
          createFee: String(params.createFee),
          earlyWindow: String(params.earlyWindow),
          earlyCapBps: String(params.earlyCapBps),
          poolFeeBps: String(params.poolFeeBps),
          createCooldown: String(params.createCooldown),
          totalSupply: String(TOTAL_SUPPLY),
          maxImageBytes: CONFIG.maxImageBytes,
        }, 200, 'public, max-age=30')
      }

      if (sub === '/tokens') {
        const sort = q.get('sort') ?? 'new'
        const search = (q.get('q') ?? '').trim().slice(0, 64)
        const creator = (q.get('creator') ?? '').toLowerCase()
        const limit = clampInt(q.get('limit'), 24, 1, 60)
        const offset = clampInt(q.get('offset'), 0, 0, 10_000)
        const order: Record<string, string> = {
          new: 'created_at desc',
          trending: 'vol1h desc, created_at desc',
          graduating: 'usdc_reserve desc, created_at desc',
          mcap: 'price desc',
          active: 'last_trade_at desc nulls last',
          graduated: 'last_trade_at desc nulls last',
        }
        if (!order[sort]) return fail(400, 'bad_sort', 'Unknown sort.')
        const where = ['not hidden']
        const args: unknown[] = []
        if (sort === 'graduating') where.push('not graduated')
        if (sort === 'graduated') where.push('graduated')
        if (creator) {
          if (!ADDRESS.test(creator)) return fail(400, 'bad_address', 'Bad creator address.')
          args.push(creator)
          where.push(`creator = $${args.length}`)
        }
        if (search) {
          args.push(`%${search.replace(/[%_\\]/g, (c) => `\\${c}`)}%`)
          where.push(`(name ilike $${args.length} or symbol ilike $${args.length} or address ilike $${args.length})`)
        }
        args.push(limit, offset)
        const rows = (await sql.unsafe(`select * from (${TOKEN_SELECT}) s where ${where.join(' and ')} order by ${order[sort]} limit $${args.length - 1} offset $${args.length}`, args)) as Row[]
        return json({ tokens: rows.map((r) => tokenView(r, params)) })
      }

      const tokenMatch = sub.match(/^\/tokens\/(0x[0-9a-fA-F]{40})(?:\/(trades|candles|holders))?$/)
      if (tokenMatch) {
        const token = tokenMatch[1].toLowerCase()
        const part = tokenMatch[2]
        if (!part) {
          const rows = (await sql.unsafe(`select * from (${TOKEN_SELECT}) s where address = $1`, [token])) as Row[]
          if (!rows[0]) return fail(404, 'not_found', 'Unknown token.')
          const holders = (await sql`select count(*)::int as n from lp_holders where token = ${token} and holder <> ${lp}`) as Array<{ n: number }>
          return json({ token: tokenView(rows[0], params), holders: holders[0]?.n ?? 0 })
        }
        if (part === 'trades') {
          const limit = clampInt(q.get('limit'), 50, 1, 100)
          const rows = (await sql`select trader, kind, is_buy, usdc, tokens, price, extract(epoch from ts)::bigint as ts, tx from lp_trades where token = ${token} order by ts desc, id desc limit ${limit}`) as Row[]
          return json({ trades: rows.map((r) => ({ trader: r.trader, kind: r.kind, isBuy: r.is_buy, usdc: String(r.usdc), tokens: String(r.tokens), price: num(r.price), ts: num(r.ts), tx: r.tx })) })
        }
        if (part === 'candles') {
          const interval = INTERVALS[q.get('interval') ?? '5m']
          if (!interval) return fail(400, 'bad_interval', 'Use 1m, 5m, 15m, 1h or 1d.')
          const limit = clampInt(q.get('limit'), 200, 1, 500)
          const rows = (await sql`
            select extract(epoch from bucket)::bigint as time,
                   (array_agg(price order by ts, id))[1] as open, max(price) as high, min(price) as low,
                   (array_agg(price order by ts desc, id desc))[1] as close, sum(usdc) / 1e6 as volume
            from (select date_bin(${interval}::interval, ts, timestamptz 'epoch') as bucket, price, usdc, ts, id from lp_trades where token = ${token}) s
            group by bucket order by bucket desc limit ${limit}`) as Row[]
          return json({ candles: rows.reverse().map((r) => ({ time: num(r.time), open: num(r.open), high: num(r.high), low: num(r.low), close: num(r.close), volume: num(r.volume) })) })
        }
        const rows = (await sql`select holder, balance from lp_holders where token = ${token} order by balance desc limit 50`) as Row[]
        return json({ holders: rows.map((r) => ({ holder: r.holder, balance: String(r.balance), share: num(r.balance) / Number(TOTAL_SUPPLY), isCurve: r.holder === lp })) })
      }

      if (sub === '/activity') {
        const limit = clampInt(q.get('limit'), 30, 1, 60)
        const rows = (await sql`select x.token, t.symbol, t.name, x.trader, x.is_buy, x.usdc, x.tokens, extract(epoch from x.ts)::bigint as ts, x.tx
          from lp_trades x join lp_tokens t on t.address = x.token where not t.hidden order by x.ts desc, x.id desc limit ${limit}`) as Row[]
        return json({ activity: rows.map((r) => ({ token: r.token, symbol: r.symbol, name: r.name, trader: r.trader, isBuy: r.is_buy, usdc: String(r.usdc), tokens: String(r.tokens), ts: num(r.ts), tx: r.tx })) })
      }

      const metaMatch = sub.match(/^\/meta\/(0x[0-9a-fA-F]{64})\.json$/)
      if (metaMatch) {
        const rows = (await sql`select body from lp_metadata where hash = ${metaMatch[1].toLowerCase()}`) as Array<{ body: string }>
        if (!rows[0]) return fail(404, 'not_found', 'Unknown metadata.')
        return new Response(rows[0].body, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=31536000, immutable', ...SECURITY } })
      }

      const imgMatch = sub.match(/^\/img\/([0-9a-f]{64})$/)
      if (imgMatch && SHA.test(imgMatch[1])) {
        const rows = (await sql`select mime, bytes from lp_images where sha256 = ${imgMatch[1]}`) as Array<{ mime: string; bytes: Uint8Array }>
        if (!rows[0]) return fail(404, 'not_found', 'Unknown image.')
        return new Response(rows[0].bytes as unknown as BodyInit, { headers: { 'content-type': rows[0].mime, 'cache-control': 'public, max-age=31536000, immutable', 'content-security-policy': "default-src 'none'", ...SECURITY } })
      }

      if (sub === '/admin/reports') {
        if (!isAdmin(req)) return fail(401, 'unauthorized', 'Admin token required.')
        const rows = (await sql`select r.id, r.token, t.symbol, t.hidden, r.reason, r.created_at from lp_reports r left join lp_tokens t on t.address = r.token order by r.id desc limit 100`) as Row[]
        return json({ reports: rows })
      }
      return fail(404, 'not_found', 'Not found')
    }

    if (req.method === 'POST') {
      if (sub === '/metadata') {
        if (rateLimited(`meta-min:${ip}`, 5, 60_000) || rateLimited(`meta-hour:${ip}`, 20, 3_600_000)) return fail(429, 'rate_limited', 'Too many uploads. Try again later.')
        const length = Number(req.headers.get('content-length') ?? '0')
        if (!length || length > CONFIG.maxImageBytes + 64 * 1024) return fail(413, 'too_large', 'The upload is too large.')
        return json(await storeMetadata(await req.formData()))
      }
      if (sub === '/reports') {
        if (rateLimited(`report:${ip}`, 5, 3_600_000)) return fail(429, 'rate_limited', 'Too many reports.')
        const body = (await req.json().catch(() => ({}))) as { token?: unknown; reason?: unknown }
        const token = typeof body.token === 'string' ? body.token.toLowerCase() : ''
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
        if (!ADDRESS.test(token) || reason.length < 3) return fail(400, 'bad_request', 'Send a token address and a reason.')
        await sql`insert into lp_reports (token, reason, reporter) values (${token}, ${reason}, ${createHash('sha256').update(ip).digest('hex').slice(0, 16)})`
        return json({ ok: true })
      }
      if (sub === '/admin/hide') {
        if (!isAdmin(req)) return fail(401, 'unauthorized', 'Admin token required.')
        const body = (await req.json().catch(() => ({}))) as { token?: unknown; hidden?: unknown; reason?: unknown }
        const token = typeof body.token === 'string' ? body.token.toLowerCase() : ''
        if (!ADDRESS.test(token) || typeof body.hidden !== 'boolean') return fail(400, 'bad_request', 'Send token and hidden (true or false).')
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : null
        await sql`update lp_tokens set hidden = ${body.hidden}, hidden_reason = ${body.hidden ? reason : null} where address = ${token}`
        return json({ ok: true })
      }
    }
    return fail(405, 'method_not_allowed', 'Method not allowed.')
  }

  return async function handle(req: Request, server: Server): Promise<Response> {
    const origin = req.headers.get('origin')
    const allowed = origin !== null && CONFIG.corsOrigins.has(origin.toLowerCase().replace(/\/+$/, ''))
    const cors: Record<string, string> = allowed
      ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', vary: 'Origin' }
      : {}
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-max-age': '600' } })
    let res: Response
    try {
      res = await route(req, server)
    } catch (error) {
      if (error instanceof Rejected) res = fail(error.status, error.code, error.message)
      else {
        console.error('[launchpad] request failed:', error instanceof Error ? error.message : error)
        res = fail(500, 'server_error', 'Something went wrong.')
      }
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v)
    return res
  }
}
