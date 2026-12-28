import { existsSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * Serves the static frontend export (the `out/` folder) from the same process as the API, so one Web Service can host the whole app.
 * Turned on only when PREDICT_STATIC_DIR points at an existing folder; without it every non-API path answers 404 as before.
 */
export function createStaticHandler(dir: string): ((req: Request) => Promise<Response | null>) | null {
  const root = path.resolve(dir)
  if (!dir || !existsSync(path.join(root, 'index.html'))) return null

  const isFile = (p: string): boolean => {
    try {
      return statSync(p).isFile()
    } catch {
      return false
    }
  }

  /** Maps a URL path to a file inside root, or null. Never leaves root. */
  const resolveFile = (pathname: string): string | null => {
    let decoded: string
    try {
      decoded = decodeURIComponent(pathname)
    } catch {
      return null
    }
    if (decoded.includes('\0')) return null
    const clean = decoded.replace(/\/+$/, '')
    const candidates = clean === '' ? ['index.html'] : [clean, `${clean}.html`, path.join(clean, 'index.html')]
    for (const candidate of candidates) {
      const full = path.resolve(root, `.${path.sep}${candidate}`)
      if (full !== root && !full.startsWith(root + path.sep)) return null
      if (isFile(full)) return full
    }
    return null
  }

  return async (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return null
    const { pathname } = new URL(req.url)
    let file = resolveFile(pathname)
    if (!file) {
      // A path with a file extension that does not exist is a real 404; an app route falls back to the page (one-page app).
      if (path.extname(pathname) !== '') return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } })
      file = path.join(root, 'index.html')
    }
    const immutable = pathname.startsWith('/_next/static/')
    const headers: Record<string, string> = {
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    }
    const body = Bun.file(file)
    return new Response(req.method === 'HEAD' ? null : body, { headers: { ...headers, 'content-type': body.type } })
  }
}
