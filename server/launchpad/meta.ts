import { keccak256, toBytes } from 'viem'
import { CONFIG, PREFIX } from './config'
import { sql } from './db'

export class Rejected extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

const SYMBOL = /^[A-Za-z0-9$._-]{1,10}$/
const sha256Hex = async (bytes: Uint8Array): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer))].map((b) => b.toString(16).padStart(2, '0')).join('')

/** Only real raster images. SVG is refused because it can carry scripts. The type comes from the bytes, never from the upload. */
export function sniffImage(b: Uint8Array): string | null {
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif'
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp'
  return null
}

const text = (form: FormData, key: string, max: number): string => {
  const v = form.get(key)
  const s = typeof v === 'string' ? v.trim() : ''
  if ([...s].some((c) => c.charCodeAt(0) < 32 && c !== '\n')) throw new Rejected(400, 'bad_text', `${key} has control characters.`)
  if (new TextEncoder().encode(s).length > max) throw new Rejected(400, 'too_long', `${key} is too long (max ${max} bytes).`)
  return s
}

const link = (form: FormData, key: string): string => {
  const s = text(form, key, 200)
  if (!s) return ''
  let url: URL
  try {
    url = new URL(s)
  } catch {
    throw new Rejected(400, 'bad_link', `${key} must be a full https link.`)
  }
  if (url.protocol !== 'https:') throw new Rejected(400, 'bad_link', `${key} must be a https link.`)
  return url.toString()
}

export interface StoredMetadata {
  metadataURI: string
  metadataHash: string
  imageUrl: string
}

/**
 * Stores the image and a canonical JSON description and returns the hash the token will commit to onchain.
 * The JSON names the image by its SHA-256, so neither the text nor the picture can be swapped later without the hash changing.
 */
export async function storeMetadata(form: FormData): Promise<StoredMetadata> {
  const name = text(form, 'name', 32)
  const symbol = text(form, 'symbol', 10)
  if (!name) throw new Rejected(400, 'bad_name', 'Give the coin a name.')
  if (!SYMBOL.test(symbol)) throw new Rejected(400, 'bad_symbol', 'The symbol is 1 to 10 letters, numbers or $ . _ -')
  const description = text(form, 'description', 500)
  const file = form.get('image')
  if (!(file instanceof File) || file.size === 0) throw new Rejected(400, 'no_image', 'Add an image.')
  if (file.size > CONFIG.maxImageBytes) throw new Rejected(413, 'image_too_large', `The image must be under ${CONFIG.maxImageBytes / 1024} KB.`)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const mime = sniffImage(bytes)
  if (!mime) throw new Rejected(400, 'bad_image', 'Use a PNG, JPEG, GIF or WebP image.')

  const total = (await sql`select count(*)::int as n from lp_images`) as Array<{ n: number }>
  if ((total[0]?.n ?? 0) > 20_000) throw new Rejected(503, 'storage_full', 'Uploads are paused.')

  const sha = await sha256Hex(bytes)
  const base = CONFIG.publicBase + PREFIX
  const imageUrl = `${base}/img/${sha}`
  const body = JSON.stringify({ name, symbol, description, image: imageUrl, imageSha256: sha, website: link(form, 'website'), twitter: link(form, 'twitter'), telegram: link(form, 'telegram') })
  const hash = keccak256(toBytes(body))
  await sql`insert into lp_images (sha256, mime, bytes) values (${sha}, ${mime}, ${bytes}) on conflict (sha256) do nothing`
  await sql`insert into lp_metadata (hash, body, image_sha256) values (${hash}, ${body}, ${sha}) on conflict (hash) do nothing`
  return { metadataURI: `${base}/meta/${hash}.json`, metadataHash: hash, imageUrl }
}

/** A token's stored description, returned only when it still hashes to what the contract recorded. */
export function verifiedMetadata(body: string | null | undefined, expectedHash: string): Record<string, unknown> | null {
  if (!body || keccak256(toBytes(body)).toLowerCase() !== expectedHash.toLowerCase()) return null
  try {
    const parsed: unknown = JSON.parse(body)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}
