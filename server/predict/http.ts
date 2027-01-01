import { CONFIG, PUBLIC_RULES, isAsset } from './config'
import { createNonce, isAdmin, normalizeAddress, rateLimited, sessionAddress, verifySignIn } from './auth'
import type { PriceFeed, WalletLedger } from './interfaces'
import { Scheduler, setPaused } from './scheduler'
import { CoinGeckoCoinbaseReference, type MarketReferenceProvider } from './marketinfo'
import { pauseOnChain } from './usdcSync'
import { usdcAdmin, usdcPredictions, usdcPublic } from './usdc'
import { adminActivity, reportActivity } from './activity'
import { adminPredictions } from './usdcAdminList'
import { Rejected, adminOverview, me, publicState, ticks } from './service'

const PREFIX = '/api/predict'
/** Reference data comes through one interface so another provider can replace it later. */
const reference: MarketReferenceProvider = new CoinGeckoCoinbaseReference()
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })

const fail = (status: number, code: string, message: string): Response => json({ error: { code, message } }, status)

async function readJson(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > 4_096) throw new Rejected(413, 'too_large', 'Request body is too large.')
  try {
    const value: unknown = JSON.parse(text || '{}')
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object')
    return value as Record<string, unknown>
  } catch {
    throw new Rejected(400, 'bad_json', 'Send a JSON object.')
  }
}

/** Integers only, as a number or a digit string. */

function clientKey(req: Request, server: { requestIP(req: Request): { address: string } | null }): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || server.requestIP(req)?.address || 'unknown'
}

/** Only named origins get these. No cookies are used (sign-in is a bearer token), so credentials are never allowed. */
function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type',
    vary: 'Origin',
  }
}

export function createHandler(deps: { feed: PriceFeed; ledger: WalletLedger; scheduler: Scheduler }) {
  const { feed, ledger, scheduler } = deps

  async function route(req: Request, server: { requestIP(req: Request): { address: string } | null }): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    if (!path.startsWith(PREFIX)) return fail(404, 'not_found', 'Not found')
    const sub = path.slice(PREFIX.length) || '/'
    const method = req.method

    // ---- public
    if (method === 'GET' && sub === '/health') {
      const s = feed.status()
      return json({ ok: true, serverNow: Date.now(), feedHealthy: s.healthy, feedReason: s.reason })
    }
    if (method === 'GET' && sub === '/state') {
      const state = await publicState(feed)
      // USDC mode must never take the virtual points mode down with it.
      const usdc = await usdcPublic(Date.now()).catch((error: unknown) => ({ enabled: false, problems: [error instanceof Error ? error.message : 'USDC mode is unavailable.'] }))
      return json({ ...state, usdc })
    }
    if (method === 'GET' && sub === '/usdc/predictions') {
      const wallet = normalizeAddress(url.searchParams.get('address'))
      if (!wallet) return fail(400, 'bad_address', 'Send a wallet address.')
      if (rateLimited(`usdcp:${clientKey(req, server)}`, 120, 60_000)) return fail(429, 'rate_limited', 'Too many requests.')
      return json({ predictions: await usdcPredictions(wallet, Math.min(Math.max(Number(url.searchParams.get('limit') ?? 50) || 50, 1), 100)) })
    }
    if (method === 'GET' && sub === '/ticks') {
      const asset = url.searchParams.get('asset') ?? ''
      if (!isAsset(asset)) return fail(400, 'bad_asset', 'Unknown asset')
      return json({ asset, ticks: await ticks(asset, Number(url.searchParams.get('seconds') ?? 900)) })
    }
    if (method === 'GET' && sub === '/rules') return json(PUBLIC_RULES)
    if (method === 'GET' && (sub === '/market/info' || sub === '/market/network')) {
      const asset = url.searchParams.get('asset') ?? ''
      if (!isAsset(asset)) return fail(400, 'bad_asset', 'Unknown asset')
      if (rateLimited(`market:${clientKey(req, server)}`, 120, 60_000)) return fail(429, 'rate_limited', 'Too many requests.')
      try {
        return json(sub === '/market/info' ? await reference.info(asset) : await reference.networks(asset))
      } catch (error) {
        console.error('[predict] market reference failed', sub, error instanceof Error ? error.message : error)
        return fail(503, 'market_reference_unavailable', 'This data source is not responding right now.')
      }
    }

    // ---- bridge and swap activity (public report; the server verifies the transaction on chain itself)
    if (method === 'POST' && sub === '/activity') {
      if (rateLimited(`activity:${clientKey(req, server)}`, 60, 60_000)) return fail(429, 'rate_limited', 'Too many requests.')
      return json(await reportActivity(await readJson(req)), 202)
    }

    // ---- sign in
    if (method === 'POST' && sub === '/auth/nonce') {
      if (rateLimited(`nonce:${clientKey(req, server)}`, 20, 60_000)) return fail(429, 'rate_limited', 'Too many requests.')
      const body = await readJson(req)
      const address = normalizeAddress(body.address)
      if (!address) return fail(400, 'bad_address', 'Send a wallet address.')
      return json(await createNonce(address))
    }
    if (method === 'POST' && sub === '/auth/verify') {
      if (rateLimited(`verify:${clientKey(req, server)}`, 20, 60_000)) return fail(429, 'rate_limited', 'Too many requests.')
      const body = await readJson(req)
      const address = normalizeAddress(body.address)
      if (!address || typeof body.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(body.nonce) || typeof body.signature !== 'string' || !SIGNATURE.test(body.signature)) {
        return fail(400, 'bad_request', 'Address, nonce and signature are required.')
      }
      const result = await verifySignIn(address, body.nonce, body.signature, ledger)
      if ('error' in result) return fail(401, result.error, result.error === 'bad_nonce' ? 'That sign-in request expired. Try again.' : 'The signature did not match.')
      return json({ token: result.token, address, balance: Number(result.balance), admin: isAdmin(address) })
    }

    // ---- signed in
    const address = await sessionAddress(req)
    if (!address) return fail(401, 'unauthorized', 'Sign in first.')

    if (method === 'GET' && sub === '/me') return json({ ...(await me(ledger, address)), admin: isAdmin(address) })
    // Virtual-points predictions were removed: Predict.live now stakes Arc Testnet USDC. The old tables stay in the database.
    if (sub === '/predictions' || sub === '/bet' || sub === '/refill') {
      return fail(410, 'virtual_points_removed', 'Virtual points predictions have been removed. Predict.live now uses Arc Testnet USDC.')
    }

    // ---- admin
    if (sub.startsWith('/admin/')) {
      if (!isAdmin(address)) return fail(403, 'forbidden', 'This wallet is not an admin.')
      if (method === 'GET' && sub === '/admin/overview') return json({ ...(await adminOverview(feed, scheduler)), usdc: await usdcAdmin().catch((error: unknown) => ({ enabled: false, problems: [error instanceof Error ? error.message : 'unavailable'] })) })
      if (method === 'GET' && sub === '/admin/activity') {
        const q = new URL(req.url).searchParams
        return json(await adminActivity({ kind: q.get('kind'), address: q.get('address'), limit: q.get('limit'), offset: q.get('offset') }))
      }
      if (method === 'GET' && sub === '/admin/predictions') {
        const q = new URL(req.url).searchParams
        return json(await adminPredictions({ state: q.get('state'), address: q.get('address'), limit: q.get('limit'), offset: q.get('offset') }))
      }
      if (method === 'POST' && sub === '/admin/pause') {
        await setPaused(true)
        let chainTx: string | null = null
        let chainError: string | null = null
        try {
          chainTx = await pauseOnChain()
        } catch (error) {
          chainError = error instanceof Error ? ((error as { shortMessage?: string }).shortMessage ?? error.message) : 'Pausing the escrow failed.'
        }
        return json({ paused: true, chainTx, chainError })
      }
      if (method === 'POST' && sub === '/admin/resume') {
        await setPaused(false)
        // Unpausing the escrow is owner-only on chain. The admin page offers it to the owner wallet.
        return json({ paused: false })
      }
    }
    return fail(404, 'not_found', 'Not found')
  }

  return async (req: Request, server: { requestIP(req: Request): { address: string } | null }): Promise<Response> => {
    const origin = req.headers.get('origin')
    const allowed = origin !== null && CONFIG.corsOrigins.has(origin.toLowerCase())

    // Browsers send an OPTIONS preflight before a cross-origin request that carries Authorization or a JSON body.
    if (req.method === 'OPTIONS' && new URL(req.url).pathname.startsWith(PREFIX)) {
      if (origin !== null && !allowed) return new Response(null, { status: 403, headers: { vary: 'Origin' } })
      return new Response(null, { status: 204, headers: { ...(allowed ? corsHeaders(origin) : {}), 'access-control-max-age': '600' } })
    }

    let res: Response
    try {
      res = await route(req, server)
    } catch (e) {
      if (e instanceof Rejected) res = fail(e.status, e.code, e.message)
      else {
        console.error('[predict] request failed:', e instanceof Error ? e.message : e)
        res = fail(500, 'server_error', 'Something went wrong.')
      }
    }
    // Every answer, errors included, carries the CORS headers, or the browser would hide the real error behind a CORS one.
    res.headers.append('vary', 'Origin')
    if (allowed) for (const [k, v] of Object.entries(corsHeaders(origin))) res.headers.set(k, v)
    return res
  }
}
