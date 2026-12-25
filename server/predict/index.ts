import { CONFIG } from './config'
import { migrate, sql } from './db'
import { ExchangeFeed } from './feed'
import { createHandler } from './http'
import { PointsLedger } from './ledger'
import { Scheduler } from './scheduler'
import { PointsSettlement } from './settlement'
import { chainConfig, operator } from './chain'
import { startIndexer } from './usdcIndexer'
import { startSettler } from './usdcSync'

await migrate()

// v1 wiring. A later version swaps PointsLedger and PointsSettlement for Arc and USDC implementations of the same interfaces.
const feed = new ExchangeFeed()
const ledger = new PointsLedger()
const settlement = new PointsSettlement(feed, ledger)
const scheduler = new Scheduler(settlement)

feed.start()
scheduler.start()

// USDC mode: mirror escrow events and post prices. Without a deployed escrow this stays off and virtual points keep working.
let stopUsdc = () => {}
if (chainConfig.enabled) {
  const stopIndexer = startIndexer()
  const stopSettler = operator ? startSettler(feed) : () => console.log('[predict] PREDICT_OPERATOR_PRIVATE_KEY is not set: prices will not be posted on chain.')
  stopUsdc = () => {
    stopIndexer()
    stopSettler()
  }
  console.log(`[predict] USDC mode on: ${chainConfig.label}, escrow ${chainConfig.escrowAddress}`)
} else {
  console.log(`[predict] USDC mode off: ${chainConfig.problems.join(' ')}`)
}

const handler = createHandler({ feed, ledger, scheduler })
const server = Bun.serve({
  port: CONFIG.port,
  hostname: CONFIG.host,
  fetch: (req, srv) => handler(req, srv),
})

console.log(`[predict] listening on http://${CONFIG.host}:${server.port}`)
console.log(`[predict] CORS allows: ${[...CONFIG.corsOrigins].join(', ')}`)
if (CONFIG.adminAddresses.size === 0) console.log('[predict] PREDICT_ADMIN_ADDRESSES is empty, so nobody can open the admin dashboard.')

const shutdown = async () => {
  feed.stop()
  scheduler.stop()
  stopUsdc()
  server.stop()
  await sql.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
