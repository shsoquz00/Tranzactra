/**
 * Creates the Predict.live operator key for the USDC escrow and saves it to the server-only .env.
 * The key is never printed. Only the public address is shown. Run once: it refuses to replace an existing key.
 *   bun run scripts/predict-operator.ts
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

const ENV = new URL('../.env', import.meta.url).pathname
const NAME = 'PREDICT_OPERATOR_PRIVATE_KEY'

const existing = existsSync(ENV) ? readFileSync(ENV, 'utf8') : ''
const line = existing.split('\n').find((l) => l.startsWith(`${NAME}=`))
if (line && line.slice(NAME.length + 1).trim()) {
  const account = privateKeyToAccount(line.slice(NAME.length + 1).trim() as `0x${string}`)
  console.log(`Operator key already set. Address: ${account.address}`)
} else {
  const key = generatePrivateKey()
  appendFileSync(ENV, `${existing && !existing.endsWith('\n') ? '\n' : ''}${NAME}=${key}\n`)
  console.log(`Operator key created and saved to .env. Address: ${privateKeyToAccount(key).address}`)
}
