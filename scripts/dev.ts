/**
 * `bun run dev`: starts the Next.js dev server (webpack) on 0.0.0.0:5173.
 *
 * Arc Studio's preview restarts the app with Vite-style flags appended, for example
 *   bun run dev --host "0.0.0.0" --port "5173" --strictPort
 * `next dev` rejects `--host` and `--strictPort`, so this wrapper translates them (`--host` -> `-H`, `--port` -> `-p`) and drops
 * the ones Next has no use for (Next never picks another port by itself, so strict-port behaviour is already the default).
 */
import { spawn } from 'node:child_process'

const args = process.argv.slice(2)
let host = '0.0.0.0'
let port = '5173'
const rest: string[] = []

for (let i = 0; i < args.length; i++) {
  const arg = args[i] ?? ''
  const next = args[i + 1]
  const takesValue = next !== undefined && !next.startsWith('-')
  if (arg === '--host' || arg === '-H' || arg === '--hostname') {
    if (takesValue) host = args[++i] ?? host
  } else if (arg.startsWith('--host=') || arg.startsWith('--hostname=')) host = arg.slice(arg.indexOf('=') + 1) || host
  else if (arg === '--port' || arg === '-p') {
    if (takesValue) port = args[++i] ?? port
  } else if (arg.startsWith('--port=')) port = arg.slice('--port='.length) || port
  else if (arg === '--strictPort' || arg === '--open' || arg === '--force') continue
  else rest.push(arg)
}

const child = spawn('next', ['dev', '--webpack', '-H', host, '-p', port, ...rest], { stdio: 'inherit', env: process.env })
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
