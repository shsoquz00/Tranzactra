import { useQuery } from '@tanstack/react-query'

/** Same origin by default (the dev proxy or one host serves both). Set NEXT_PUBLIC_LAUNCHPAD_API_URL when the API lives elsewhere. */
const BASE = (process.env.NEXT_PUBLIC_LAUNCHPAD_API_URL ?? '').trim().replace(/\/+$/, '')
export const API = `${BASE}/api/launchpad`

export interface LpToken {
  address: string
  creator: string
  name: string
  symbol: string
  metadataURI: string
  metadataHash: string
  metadataVerified: boolean
  description: string
  image: string | null
  website: string
  twitter: string
  telegram: string
  createdAt: string
  graduated: boolean
  usdcReserve: string
  tokenReserve: string
  poolUsdc: string
  poolTokens: string
  price: number
  marketCap: number
  progress: number
  volumeUsdc: number
  volume1h: number
  trades: number
  lastTradeAt: string | null
  hidden: boolean
  hiddenReason: string | null
}
export interface LpTrade { trader: string; kind: 'curve' | 'pool'; isBuy: boolean; usdc: string; tokens: string; price: number; ts: number; tx: string }
export interface LpCandle { time: number; open: number; high: number; low: number; close: number; volume: number }
export interface LpHolder { holder: string; balance: string; share: number; isCurve: boolean }
export interface LpActivity { token: string; symbol: string; name: string; trader: string; isBuy: boolean; usdc: string; tokens: string; ts: number; tx: string }
export interface LpConfig {
  launchpad: string
  virtualUsdc: string
  virtualTokens: string
  curveTokens: string
  targetUsdc: string
  tradeFeeBps: string
  createFee: string
  earlyWindow: string
  earlyCapBps: string
  poolFeeBps: string
  createCooldown: string
  totalSupply: string
  maxImageBytes: number
}
export type LpSort = 'new' | 'trending' | 'graduating' | 'mcap' | 'active' | 'graduated'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function get<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API}${path}`)
  } catch {
    throw new ApiError(0, 'The launchpad server cannot be reached.')
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null
  if (!res.ok || !body) throw new ApiError(res.status, body?.error?.message ?? `The launchpad server answered ${res.status}.`)
  return body
}

export const useLpConfig = () => useQuery({ queryKey: ['lp', 'config'], queryFn: () => get<LpConfig>('/config'), staleTime: 60_000, retry: 1 })

export const useLpTokens = (sort: LpSort, search: string, creator?: string) =>
  useQuery({
    queryKey: ['lp', 'tokens', sort, search, creator],
    queryFn: () => get<{ tokens: LpToken[] }>(`/tokens?sort=${sort}&limit=48${search ? `&q=${encodeURIComponent(search)}` : ''}${creator ? `&creator=${creator}` : ''}`).then((r) => r.tokens),
    refetchInterval: 5_000,
    placeholderData: (previous) => previous,
    retry: 1,
  })

export const useLpToken = (address: string) =>
  useQuery({
    queryKey: ['lp', 'token', address],
    queryFn: () => get<{ token: LpToken; holders: number }>(`/tokens/${address}`),
    refetchInterval: 3_000,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  })

export const useLpTrades = (address: string) => useQuery({ queryKey: ['lp', 'trades', address], queryFn: () => get<{ trades: LpTrade[] }>(`/tokens/${address}/trades?limit=40`).then((r) => r.trades), refetchInterval: 4_000 })
export const useLpHolders = (address: string) => useQuery({ queryKey: ['lp', 'holders', address], queryFn: () => get<{ holders: LpHolder[] }>(`/tokens/${address}/holders`).then((r) => r.holders), refetchInterval: 10_000 })
export const useLpCandles = (address: string, interval: string) => useQuery({ queryKey: ['lp', 'candles', address, interval], queryFn: () => get<{ candles: LpCandle[] }>(`/tokens/${address}/candles?interval=${interval}&limit=300`).then((r) => r.candles), refetchInterval: 5_000 })
export const useLpActivity = () => useQuery({ queryKey: ['lp', 'activity'], queryFn: () => get<{ activity: LpActivity[] }>('/activity?limit=20').then((r) => r.activity), refetchInterval: 5_000, retry: 1 })

export async function uploadMetadata(form: FormData): Promise<{ metadataURI: string; metadataHash: `0x${string}`; imageUrl: string }> {
  let res: Response
  try {
    res = await fetch(`${API}/metadata`, { method: 'POST', body: form })
  } catch {
    throw new ApiError(0, 'The launchpad server cannot be reached, so the image could not be saved.')
  }
  const body = (await res.json().catch(() => null)) as ({ error?: { message?: string } } & { metadataURI: string; metadataHash: `0x${string}`; imageUrl: string }) | null
  if (!res.ok || !body) throw new ApiError(res.status, body?.error?.message ?? 'The upload failed.')
  return body
}

export async function reportToken(token: string, reason: string): Promise<void> {
  const res = await fetch(`${API}/reports`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, reason }) })
  if (!res.ok) throw new ApiError(res.status, 'The report could not be sent.')
}

/** A coin's picture always comes from this launchpad's own image store, whatever host the stored metadata names. */
export function safeImage(url: string | null): string | null {
  const sha = url ? /\/api\/launchpad\/img\/([0-9a-f]{64})$/.exec(url)?.[1] : undefined
  return sha ? `${API}/img/${sha}` : null
}

/** Links from a coin's description are shown only when they are plain https. */
export const safeLink = (url: string): string | null => {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}
