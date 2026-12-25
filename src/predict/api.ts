/**
 * Where the Predict.live server lives. With `NEXT_PUBLIC_PREDICT_API_URL` set (for example `https://predict.example.com`) every
 * request goes to that server, with or without a trailing slash and even if `/api/predict` was pasted on the end. Unset or
 * not an http(s) URL, requests stay relative (`/api/predict/...`), which the local preview proxies to the loopback server.
 * A bare host without a scheme is accepted too. Only a public URL belongs here: it is bundled into the browser app, so never put a secret in it.
 */
/** Relative path: in the preview, Next.js rewrites it to the Predict.live server on this machine. */
const LOCAL_BASE = '/api/predict'

/** The external server's /api/predict base, or null when none is configured (or it is not a usable URL). */
export function resolveExternalBase(raw: unknown): string | null {
  let value = typeof raw === 'string' ? raw.trim() : ''
  // A bare host such as `predict-api.example.com` (no scheme) is accepted: https, or http for a local address.
  if (value && !/^https?:\/\//i.test(value) && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?(\/\S*)?$/i.test(value) && /[.:]|^localhost/i.test(value)) {
    value = `${/^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(value) ? 'http' : 'https'}://${value}`
  }
  if (!/^https?:\/\//i.test(value)) return null
  return `${value.replace(/\/+$/, '').replace(/\/api\/predict$/i, '')}/api/predict`
}

/** Same, with the relative `/api/predict` path (served by the preview proxy) when no external server is set. */
export function resolveApiBase(raw: unknown): string {
  return resolveExternalBase(raw) ?? LOCAL_BASE
}


export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

interface Options {
  method?: 'GET' | 'POST'
  body?: unknown
  token?: string | null
  signal?: AbortSignal
}

// ---- which server answers
const EXTERNAL = resolveExternalBase(process.env.NEXT_PUBLIC_PREDICT_API_URL)
/**
 * Bases to try, in order. A configured external server comes first. The relative path (the preview's own proxy to the local
 * server) is the fallback only while developing or previewing: on a deployed static site it would just return the web page.
 */
const CANDIDATES = [...(EXTERNAL ? [EXTERNAL] : []), ...(!EXTERNAL || process.env.NODE_ENV !== 'production' ? [LOCAL_BASE] : [])]
const ATTEMPT_TIMEOUT_MS = 6_000

export interface ApiFailure {
  base: string
  reason: string
}
export interface ApiStatus {
  /** The external server from `NEXT_PUBLIC_PREDICT_API_URL`, if one is configured. */
  configured: string | null
  /** The base that last answered, or null if none has. */
  active: string | null
  /** True when a configured server did not answer and the local preview server is being used instead. */
  usingFallback: boolean
  failures: ApiFailure[]
  consecutiveFailures: number
}

let active: string | null = null
let status: ApiStatus = { configured: EXTERNAL, active: null, usingFallback: false, failures: [], consecutiveFailures: 0 }
const listeners = new Set<() => void>()

function publish(next: ApiStatus) {
  if (JSON.stringify(next) === JSON.stringify(status)) return
  status = next
  for (const listener of listeners) listener()
}
export const getApiStatus = (): ApiStatus => status
export function subscribeApiStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const describeBase = (base: string): string => (base.startsWith('/') ? 'the local preview server' : base.replace(/^https?:\/\//, '').replace(/\/api\/predict$/, ''))

type Attempt<T> = { kind: 'ok'; data: T } | { kind: 'app-error'; error: ApiError } | { kind: 'down'; reason: string }

async function attempt<T>(base: string, path: string, { method = 'GET', body, token, signal }: Options): Promise<Attempt<T>> {
  const timeout = AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${base}${path}`, {
      method,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    if (signal?.aborted) throw e
    return { kind: 'down', reason: timeout.aborted ? 'did not answer in time' : 'unreachable (offline, or blocked by CORS)' }
  }
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) return { kind: 'down', reason: `not the Predict.live server (HTTP ${res.status})` }
  const data = (await res.json().catch(() => null)) as ({ error?: { code?: string; message?: string }; message?: string } & T) | null
  if (data === null) return { kind: 'down', reason: `unreadable answer (HTTP ${res.status})` }
  if (res.ok) return { kind: 'ok', data }
  // Our server always answers failures as { error: { code, message } }. Anything else is a hosting platform talking.
  if (data.error?.code) return { kind: 'app-error', error: new ApiError(res.status, data.error.code, data.error.message ?? 'Request failed.') }
  return { kind: 'down', reason: `${data.message ?? 'error'} (HTTP ${res.status})` }
}

/**
 * Talks to the Predict.live server. If a configured external server is down (or blocks this origin) while previewing, the local
 * preview server answers instead, and the page says so. No data is ever invented: when nothing answers, this throws
 * an "unavailable" error that lists what was tried.
 */
export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const order = active ? [active, ...CANDIDATES.filter((b) => b !== active)] : CANDIDATES
  const failures: ApiFailure[] = []
  for (const base of order) {
    const result = await attempt<T>(base, path, options)
    if (result.kind === 'ok' || result.kind === 'app-error') {
      active = base
      publish({ configured: EXTERNAL, active: base, usingFallback: EXTERNAL !== null && base !== EXTERNAL, failures, consecutiveFailures: 0 })
      if (result.kind === 'ok') return result.data
      throw result.error
    }
    failures.push({ base, reason: result.reason })
  }
  active = null
  publish({ configured: EXTERNAL, active: null, usingFallback: false, failures, consecutiveFailures: status.consecutiveFailures + 1 })
  throw new ApiError(0, 'unavailable', failures.map((f) => `${describeBase(f.base)}: ${f.reason}`).join('; ') || 'The Predict.live server is not available here.')
}
