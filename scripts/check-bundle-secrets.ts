/**
 * Fails the build if a server-only secret or the Gemini key ended up in the browser bundle. Run after `next build`:
 *   bun run build:client
 * It reads the values from the environment (Bun loads .env) and never prints them.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const NAMES = ['DATABASE_URL', 'PREDICT_OPERATOR_PRIVATE_KEY', 'NEXT_PUBLIC_GEMINI_API_KEY', 'LAUNCHPAD_DATABASE_URL', 'LAUNCHPAD_ADMIN_TOKEN']
// The Gemini key is built empty by `build:client`, so a value in the environment here must not appear in the bundle either.
const secrets = NAMES.map((name) => [name, (process.env[name] ?? '').trim()] as const).filter(([, value]) => value.length >= 8)

const files: string[] = []
const walk = (dir: string) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path)
    else if (/\.(js|css|html|map)$/.test(entry.name)) files.push(path)
  }
}
for (const dir of ['out', '.next/static']) if (existsSync(dir)) walk(dir)

let hits = 0
for (const file of files) {
  const text = readFileSync(file, 'utf8')
  for (const [name] of secrets.filter(([, value]) => text.includes(value))) {
    hits++
    console.error(`SECRET FOUND: ${name} appears in ${file}`)
  }
}
if (hits > 0) process.exit(1)
console.log(`Bundle check passed: ${secrets.length} secrets looked for in ${files.length} files, none found.`)
