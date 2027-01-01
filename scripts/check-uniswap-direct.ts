/**
 * Guard: the Uniswap swap path must stay direct. These files may read the chain through the wallet's RPC and
 * sign router calls, but they may not call a routing, quote or price API over HTTP.
 *
 *   bun run check:uniswap-direct
 */
import { readFileSync } from 'node:fs'

const FILES = ['src/lib/uniswap.ts', 'src/lib/refuel.ts', 'src/hooks/useUniswap.ts', 'src/hooks/useRefuel.ts', 'src/components/UniswapSwapCard.tsx']
const FORBIDDEN: ReadonlyArray<[RegExp, string]> = [
  [/\bfetch\s*\(/, 'fetch('],
  [/XMLHttpRequest/, 'XMLHttpRequest'],
  [/\bWebSocket\b/, 'WebSocket'],
  [/\baxios\b/i, 'axios'],
  [/https?:\/\//, 'a hard-coded URL'],
]

let bad = 0
for (const file of FILES) {
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '')
    for (const [pattern, label] of FORBIDDEN) {
      if (pattern.test(code)) {
        console.log(`${file}:${i + 1}  uses ${label}`)
        bad++
      }
    }
  })
}
console.log(bad === 0 ? `OK: ${FILES.length} Uniswap files make no HTTP calls.` : `${bad} problem(s) found.`)
process.exit(bad === 0 ? 0 : 1)
