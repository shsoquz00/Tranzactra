import { CONFIG } from './config'
import { migrate } from './db'
import { readCurveParams, type CurveParams } from './chain'
import { createHandler } from './api'
import { runIndexer } from './indexer'

/**
 * Launchpad API and indexer. One process: it scans the launchpad contract's events into Postgres, stores uploaded
 * token metadata, and serves the REST API under /api/launchpad. Start it with `bun run launchpad:server`.
 */
if (!CONFIG.address) {
  console.error('[launchpad] LAUNCHPAD_ADDRESS is not set. Deploy MemeLaunchpad and add its address to .env.')
  process.exit(1)
}

await migrate()

let params: CurveParams | undefined
for (let attempt = 1; !params; attempt++) {
  try {
    params = await readCurveParams()
  } catch (error) {
    console.error(`[launchpad] cannot read the launchpad contract (try ${attempt}): ${error instanceof Error ? error.message.split('\n')[0] : error}`)
    if (attempt >= 5) {
      console.error(`[launchpad] Check LAUNCHPAD_ADDRESS (${CONFIG.address}) and LAUNCHPAD_RPC_URL: the RPC must serve chain ${CONFIG.chainId}.`)
      process.exit(1)
    }
    await new Promise((r) => setTimeout(r, 2_000 * attempt))
  }
}

void runIndexer(params)
const handle = createHandler(params)
const server = Bun.serve({ hostname: CONFIG.host, port: CONFIG.port, maxRequestBodySize: CONFIG.maxImageBytes + 128 * 1024, fetch: (req, srv) => handle(req, srv) })
console.log(`[launchpad] ${CONFIG.chainName}, contract ${CONFIG.address}, listening on http://${server.hostname}:${server.port}`)
