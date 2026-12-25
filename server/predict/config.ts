/** Predict.live backend settings. Everything here is server-side; nothing is sent to the browser except the public `rules`. */

export const ASSETS = ['BTC', 'ETH'] as const
export type Asset = (typeof ASSETS)[number]

/** Round lengths in seconds: 5, 10 and 15 minutes. */
export const DURATIONS_S = [300, 600, 900] as const
export type DurationS = (typeof DURATIONS_S)[number]

export const isAsset = (v: unknown): v is Asset => typeof v === 'string' && (ASSETS as readonly string[]).includes(v)
export const isDuration = (v: unknown): v is DurationS => typeof v === 'number' && (DURATIONS_S as readonly number[]).includes(v)

const env = (name: string, fallback = ''): string => (process.env[name] ?? fallback).trim()

/** Exact browser origins allowed to call the API cross-origin: scheme + host (+ port), no path, no trailing slash. */
function parseOrigins(raw: string): Set<string> {
  const out = new Set<string>()
  for (const item of raw.split(',')) {
    try {
      const url = new URL(item.trim())
      if (url.protocol === 'http:' || url.protocol === 'https:') out.add(url.origin.toLowerCase())
    } catch {
      // Skip anything that is not an origin.
    }
  }
  return out
}

export const CONFIG = {
  /** Many container hosts hand the port over as PORT. PREDICT_PORT wins when both are set. */
  port: Number(env('PREDICT_PORT') || env('PORT') || '3001'),
  /** 127.0.0.1 keeps the server private (the preview proxy reaches it there). Set 0.0.0.0 on a hosted server. */
  host: env('PREDICT_HOST', '127.0.0.1'),
  /** Browser origins allowed to call the API: set PREDICT_CORS_ORIGINS (comma separated) to your frontend origin, previews or local dev. */
  corsOrigins: parseOrigins(env('PREDICT_CORS_ORIGINS')),
  databaseUrl: env('DATABASE_URL'),
  /** Wallet addresses (lowercase) that may open the admin dashboard. Empty means nobody can. */
  adminAddresses: new Set(
    env('PREDICT_ADMIN_ADDRESSES')
      .split(',')
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
  ),

  // Virtual points (v1). Whole numbers only.
  minStake: 10n,
  maxStake: 1000n,
  signupGrant: 1000n,
  refillBelow: 100n,
  refillTo: 1000n,
  refillCooldownMs: 24 * 60 * 60 * 1000,
  /** Share of the losing pool kept by the house, in basis points. */
  feeBps: 300n,

  // Round timing. Bets close this long before the lock so nobody bets on a price they can already see.
  lockBufferMs: 3_000,

  // Price feed health.
  pricePollMs: 1_000,
  crossCheckPollMs: 5_000,
  /** A price older than this is stale: bets are refused and rounds that need it are voided. */
  feedMaxAgeMs: 10_000,
  /** Largest gap between the two exchanges before the feed is treated as unreliable, in basis points. */
  feedMaxDisagreementBps: 100,
  requestTimeoutMs: 4_000,
  tickRetentionMs: 48 * 60 * 60 * 1000,

  sessionTtlMs: 24 * 60 * 60 * 1000,
  nonceTtlMs: 5 * 60 * 1000,
} as const

/** What the browser is allowed to know about the rules. */
export const PUBLIC_RULES = {
  assets: ASSETS,
  durations: DURATIONS_S,
  minStake: Number(CONFIG.minStake),
  maxStake: Number(CONFIG.maxStake),
  feeBps: Number(CONFIG.feeBps),
  lockBufferMs: CONFIG.lockBufferMs,
}
