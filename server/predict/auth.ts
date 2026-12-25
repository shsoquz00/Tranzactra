import { verifyMessage } from 'viem'
import { CONFIG } from './config'
import { sql } from './db'
import type { WalletLedger } from './interfaces'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/

export const normalizeAddress = (v: unknown): string | null => (typeof v === 'string' && ADDRESS.test(v) ? v.toLowerCase() : null)

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
const randomHex = (n: number): string => hex(crypto.getRandomValues(new Uint8Array(n)))
const hashToken = (token: string): string => new Bun.CryptoHasher('sha256').update(token).digest('hex')

export function signInMessage(address: string, nonce: string, expiresAt: Date): string {
  return `Predict.live sign-in\nAddress: ${address}\nNonce: ${nonce}\nExpires: ${expiresAt.toISOString()}`
}

export async function createNonce(address: string): Promise<{ nonce: string; message: string }> {
  const nonce = randomHex(16)
  const expiresAt = new Date(Date.now() + CONFIG.nonceTtlMs)
  await sql`insert into predict_nonces (nonce, address, expires_at) values (${nonce}, ${address}, ${expiresAt})`
  await sql`delete from predict_nonces where expires_at < now() - interval '1 hour'`
  return { nonce, message: signInMessage(address, nonce, expiresAt) }
}

/** Checks the signature on the issued message, burns the nonce, and returns a session token. New accounts get the starting points. */
export async function verifySignIn(
  address: string,
  nonce: string,
  signature: string,
  ledger: WalletLedger,
): Promise<{ token: string; balance: bigint } | { error: 'bad_nonce' | 'bad_signature' }> {
  const result = await sql.begin(async (tx) => {
    const rows = await tx`select nonce, address, expires_at, used from predict_nonces where nonce = ${nonce} for update`
    const row = rows[0]
    if (!row || row.used || String(row.address) !== address || new Date(row.expires_at).getTime() < Date.now()) return 'bad_nonce' as const
    const message = signInMessage(address, nonce, new Date(row.expires_at))
    let valid = false
    try {
      valid = await verifyMessage({ address: address as `0x${string}`, message, signature: signature as `0x${string}` })
    } catch {
      valid = false
    }
    if (!valid) return 'bad_signature' as const
    await tx`update predict_nonces set used = true where nonce = ${nonce}`

    const created = await tx`insert into predict_users (address, balance) values (${address}, 0) on conflict (address) do nothing returning address`
    if (created[0]) await ledger.credit(tx, address, CONFIG.signupGrant, { reason: 'signup_grant', refType: 'user', refId: 0 })

    const token = randomHex(32)
    await tx`insert into predict_sessions (token_hash, address, expires_at) values (${hashToken(token)}, ${address}, ${new Date(Date.now() + CONFIG.sessionTtlMs)})`
    return { token, balance: await ledger.balance(tx, address) }
  })
  return typeof result === 'string' ? { error: result } : result
}

/** The signed-in address for a request, or null. */
export async function sessionAddress(req: Request): Promise<string | null> {
  const header = req.headers.get('authorization') ?? ''
  const m = /^Bearer ([0-9a-f]{64})$/.exec(header)
  if (!m) return null
  const rows = await sql`select address from predict_sessions where token_hash = ${hashToken(m[1])} and expires_at > now()`
  return rows[0] ? String(rows[0].address) : null
}

export const isAdmin = (address: string | null): boolean => address !== null && CONFIG.adminAddresses.has(address)

/** A small in-memory limiter: at most `limit` hits per `windowMs` for a key. */
const hits = new Map<string, number[]>()
export function rateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5_000) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k)
  return recent.length > limit
}
