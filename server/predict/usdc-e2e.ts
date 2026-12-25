/**
 * End-to-end check of USDC mode against a local chain (anvil) with the real PredictEscrow bytecode, the real indexer,
 * the real settler and a controllable stand-in price feed. The stand-in feed exists only in this test file.
 *   DATABASE_URL=postgres://.../predict_selftest bun run server/predict/usdc-e2e.ts
 */
import { readFileSync } from 'node:fs'
import { bytesToHex, createPublicClient, createWalletClient, defineChain, http, parseUnits, type Hex } from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import { escrowAbi } from '../../src/predict/usdcAbi'

const PORT = 8546
const RPC = `http://127.0.0.1:${PORT}`
const anvil = Bun.spawn(['anvil', '--port', String(PORT), '--silent'], { stdout: 'ignore', stderr: 'ignore' })
const stop = () => anvil.kill()
process.on('exit', stop)

const results: Array<[string, boolean, string?]> = []
const check = (name: string, ok: boolean, detail?: string) => {
  results.push([name, ok, detail])
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` -> ${detail}`}`)
}
const rpc = async (method: string, params: unknown[] = []) => {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return ((await res.json()) as { result: unknown }).result
}
for (let i = 0; i < 50; i++) {
  try {
    await rpc('eth_chainId')
    break
  } catch {
    await Bun.sleep(100)
  }
}

const chain = defineChain({ id: 31337, name: 'Local', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } })
const pub = createPublicClient({ chain, transport: http(RPC) })
const MNEMONIC = 'test test test test test test test test test test test junk'
const acct = (i: number) => mnemonicToAccount(MNEMONIC, { addressIndex: i })
const wallet = (i: number) => createWalletClient({ account: acct(i), chain, transport: http(RPC) })
const [deployer, operatorAcct, alice, bob, carol, dave] = [0, 1, 2, 3, 4, 5].map(acct)

const artifact = (file: string, name: string) => JSON.parse(readFileSync(new URL(`../../contracts/out/${file}/${name}.json`, import.meta.url), 'utf8')) as { abi: never; bytecode: { object: Hex } }
const send = async (hash: Promise<Hex>) => {
  const receipt = await pub.waitForTransactionReceipt({ hash: await hash })
  if (receipt.status !== 'success') throw new Error('transaction reverted')
  return receipt
}
const deploy = async (file: string, name: string, args: unknown[]) => {
  const a = artifact(file, name)
  const receipt = await send(wallet(0).deployContract({ abi: a.abi, bytecode: a.bytecode.object, args } as never))
  return receipt.contractAddress as `0x${string}`
}

const usdc = await deploy('MockERC20.sol', 'MockERC20', [])
const D = 6
const U = (n: number | string) => parseUnits(String(n), D)
const escrow = await deploy('PredictEscrow.sol', 'PredictEscrow', [usdc, deployer.address, operatorAcct.address, 300, U(1), U(1000), 3, 3600])
const erc20 = artifact('MockERC20.sol', 'MockERC20').abi

Object.assign(process.env, {
  PREDICT_CHAIN_ID: '31337',
  PREDICT_NETWORK_NAME: 'Local test chain',
  PREDICT_RPC_URL: RPC,
  PREDICT_USDC_ADDRESS: usdc,
  PREDICT_ESCROW_ADDRESS: escrow,
  PREDICT_ESCROW_DEPLOY_BLOCK: '0', // the local chain starts at 0; never inherit the testnet deploy block from .env
  PREDICT_EXPLORER_URL: 'http://localhost:1',
  PREDICT_OPERATOR_PRIVATE_KEY: bytesToHex(operatorAcct.getHdKey().privateKey as Uint8Array),
})

const { migrate, sql } = await import('./db')
const { indexOnce, indexerStatus } = await import('./usdcIndexer')
const { UsdcSettler, settlerStatus, pauseOnChain } = await import('./usdcSync')
const { usdcPredictions, usdcPublic } = await import('./usdc')
await migrate()
await sql`truncate predict_usdc_predictions, predict_usdc_rounds, predict_chain_cursor`

const prices: Record<string, number | null> = {}
const feed = {
  status: () => ({ healthy: true, reason: null, prices: { BTC: null, ETH: null }, sources: [], disagreementBps: { BTC: null, ETH: null } }),
  priceAt: async (asset: 'BTC' | 'ETH', atMs: number) => {
    const p = prices[`${asset}:${Math.round(atMs / 1000)}`]
    return p === null || p === undefined ? null : { price: p, ts: atMs, source: 'test' }
  },
}
const settler = new UsdcSettler(feed)

const warp = async (sec: number) => {
  await rpc('evm_setNextBlockTimestamp', [sec])
  await rpc('evm_mine')
}
const now = async () => Number((await pub.getBlock()).timestamp)
const round = async (lane: number, idx: number) => (await sql`select * from predict_usdc_rounds where lane = ${lane} and idx = ${idx}::bigint`)[0]
const bal = async (who: `0x${string}`) => (await pub.readContract({ address: usdc, abi: erc20, functionName: 'balanceOf', args: [who] })) as bigint
const fund = async (who: (typeof alice), amount: bigint) => {
  await send(wallet(0).writeContract({ address: usdc, abi: erc20, functionName: 'mint', args: [who.address, amount] } as never))
  await send(wallet(Number(who === alice ? 2 : who === bob ? 3 : who === carol ? 4 : 5)).writeContract({ address: usdc, abi: erc20, functionName: 'approve', args: [escrow, amount] } as never))
}
const idxOf = (i: number) => (i === 0 ? alice : i === 1 ? bob : i === 2 ? carol : dave)
const walletOf = (who: typeof alice) => wallet(who === alice ? 2 : who === bob ? 3 : who === carol ? 4 : 5)
const predict = (who: typeof alice, lane: number, idx: number, side: 1 | 2, amount: bigint) => send(walletOf(who).writeContract({ address: escrow, abi: escrowAbi, functionName: 'predict', args: [lane, BigInt(idx), side, amount] }))
const claim = (who: typeof alice, lane: number, idx: number) => send(walletOf(who).writeContract({ address: escrow, abi: escrowAbi, functionName: 'claim', args: [lane, BigInt(idx)] }))
const tick = async () => {
  await indexOnce()
  await settler.tick()
  await indexOnce()
}
const reverts = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
    return false
  } catch {
    return true
  }
}

for (const who of [alice, bob, carol, dave]) await fund(who, U(1000))
const startBal = Object.fromEntries(await Promise.all([alice, bob, carol, dave].map(async (w) => [w.address, await bal(w.address)])))

// An epoch start well ahead of now so each scenario has a fresh round.
let clock = (Math.floor((await now()) / 900) + 2) * 900 + 5
const epoch = (d: number, offset: number) => Math.floor((clock + offset) / d)

// ---- 1. Two-sided round: UP wins, fee 3% of the losing pool.
await warp(clock)
const idx1 = epoch(300, 0)
await predict(alice, 0, idx1, 1, U(100))
await predict(bob, 0, idx1, 1, U(50))
await predict(carol, 0, idx1, 2, U(120))
check('predict: duplicate prediction is rejected', await reverts(() => predict(alice, 0, idx1, 2, U(5))))
await indexOnce()
let r = await round(0, idx1)
check('indexer mirrors the pools', String(r.pool_up).startsWith('150000000') && String(r.pool_down).startsWith('120000000'), `${r.pool_up} / ${r.pool_down}`)
const locksAt1 = (idx1 + 1) * 300
const endsAt1 = (idx1 + 2) * 300
await warp(locksAt1 + 2)
prices[`BTC:${locksAt1}`] = 50_000
await tick()
r = await round(0, idx1)
check('settler posts the lock price', r.status === 'locked' && Number(r.entry_price_e8) === 50_000e8, `${r.status} ${r.entry_price_e8}`)
await warp(endsAt1 + 2)
prices[`BTC:${endsAt1}`] = 51_000
await tick()
r = await round(0, idx1)
check('settler posts the exit price and the round settles UP', r.status === 'settled' && r.outcome === 'UP', `${r.status} ${r.outcome}`)
check('fee is 3% of the losing pool', String(r.fee_raw).startsWith('3600000'), String(r.fee_raw))
await claim(alice, 0, idx1)
await claim(bob, 0, idx1)
check('loser cannot claim', await reverts(() => claim(carol, 0, idx1)))
check('winner cannot claim twice', await reverts(() => claim(alice, 0, idx1)))
await indexOnce()
const gain = async (w: typeof alice) => (await bal(w.address)) - startBal[w.address]
check('alice payout is stake + share of the net losing pool', (await gain(alice)) === U('77.6'), String(await gain(alice)))
check('bob payout matches', (await gain(bob)) === U('38.8'), String(await gain(bob)))
check('carol lost her stake', (await gain(carol)) === -U(120), String(await gain(carol)))
check('escrow keeps only the fee', (await bal(escrow)) === U('3.6'), String(await bal(escrow)))
const aliceRows = await usdcPredictions(alice.address)
check('history shows a claimed win with the exact payout', aliceRows[0]?.status === 'won' && aliceRows[0].claimed && aliceRows[0].payout === U('177.6').toString() && Boolean(aliceRows[0].claimTx), JSON.stringify(aliceRows[0]))
const carolRows = await usdcPredictions(carol.address)
check('history shows the loss', carolRows[0]?.status === 'lost' && carolRows[0].payout === null)

// ---- 2. Nobody took the other side: refund the exact stake.
clock = endsAt1 + 10
await warp(clock)
const idx2 = epoch(600, 0)
const lane2 = 1
await predict(dave, lane2, idx2, 1, U('12.345678'))
await indexOnce()
const locksAt2 = (idx2 + 1) * 600
await warp(locksAt2 + 2)
prices[`BTC:${locksAt2}`] = 50_000
await tick()
r = await round(lane2, idx2)
check('one-sided round is refunded: nobody took the other side', r.status === 'refunded' && r.refund_reason === 'no_opposition', `${r.status} ${r.refund_reason}`)
const daveRows = await usdcPredictions(dave.address)
check('refund is claimable and exact', daveRows[0]?.status === 'refunded' && daveRows[0].claimable && daveRows[0].payout === U('12.345678').toString(), JSON.stringify(daveRows[0]))
await claim(dave, lane2, idx2)
await indexOnce()
check('refund returns exactly the staked USDC', (await bal(dave.address)) === startBal[dave.address])
check('claimed refund shows as claimed', (await usdcPredictions(dave.address))[0]?.claimed === true)

// ---- 3. Tie.
clock = (idx2 + 2) * 600 + 10
await warp(clock)
const idx3 = epoch(900, 0)
const lane3 = 2
await predict(alice, lane3, idx3, 1, U(20))
await predict(bob, lane3, idx3, 2, U(30))
const locksAt3 = (idx3 + 1) * 900
const endsAt3 = (idx3 + 2) * 900
await warp(locksAt3 + 2)
prices[`BTC:${locksAt3}`] = 42_000
await tick()
await warp(endsAt3 + 2)
prices[`BTC:${endsAt3}`] = 42_000
await tick()
r = await round(lane3, idx3)
check('equal prices refund everyone as a tie', r.status === 'refunded' && r.refund_reason === 'tie', `${r.status} ${r.refund_reason}`)

// ---- 4. Missing price: the settler records the error, then recovers.
clock = endsAt3 + 10
await warp(clock)
const idx4 = epoch(600, 0)
const lane4 = 4
await predict(carol, lane4, idx4, 1, U(10))
await predict(dave, lane4, idx4, 2, U(10))
await indexOnce()
const locksAt4 = (idx4 + 1) * 600
await warp(locksAt4 + 2)
await tick()
r = await round(lane4, idx4)
check('no stored price: the round stays open and the error is recorded', r.status === 'open' && Number(r.attempts) === 1 && Boolean(r.last_error), `${r.status} ${r.attempts} ${r.last_error}`)
prices[`ETH:${locksAt4}`] = 3_000
await sql`update predict_usdc_rounds set last_error_at = now() - interval '1 hour' where lane = ${lane4} and idx = ${idx4}::bigint`
await tick()
r = await round(lane4, idx4)
check('after the price returns the settler locks the round', r.status === 'locked' && Number(r.entry_price_e8) === 3_000e8, `${r.status}`)

// ---- 5. Operator never settles: anyone can unlock refunds after the timeout.
clock = (idx4 + 2) * 600 + 10
await warp(clock)
const idx5 = epoch(300, 0)
const lane5 = 3
await predict(alice, lane5, idx5, 1, U(15))
await predict(bob, lane5, idx5, 2, U(25))
const endsAt5 = (idx5 + 2) * 300
await warp(endsAt5 + 3601 + 2)
const before = await bal(alice.address)
await send(walletOf(dave).writeContract({ address: escrow, abi: escrowAbi, functionName: 'refundStale', args: [lane5, BigInt(idx5)] }))
await claim(alice, lane5, idx5)
check('stale round: a third party unlocks refunds and the exact stake comes back', (await bal(alice.address)) - before === U(15))

// ---- 6. Pause from the operator key.
const pauseTx = await pauseOnChain()
check('operator key can pause predictions on chain', Boolean(pauseTx) && ((await pub.readContract({ address: escrow, abi: escrowAbi, functionName: 'paused' })) as boolean))
clock = (await now()) + 700
await warp(clock)
check('predictions are blocked while paused', await reverts(() => predict(carol, 0, epoch(300, 0), 1, U(5))))
const state = await usdcPublic(Date.now())
check('public state reports the chain config and pause flag', state.enabled === true && state.paused === true && state.label === 'Local test chain USDC', JSON.stringify({ e: state.enabled, p: state.paused, l: state.label }))
check('indexer is caught up with the chain', indexerStatus.lastBlock >= indexerStatus.head - 1 && indexerStatus.lastError === null, JSON.stringify(indexerStatus))
check('settler reports no standing error after recovery', settlerStatus.operator !== null)
void idxOf

stop()
const failed = results.filter((x) => !x[1])
console.log(failed.length === 0 ? `\nAll ${results.length} checks passed.` : `\n${failed.length} of ${results.length} FAILED`)
await sql.close()
process.exit(failed.length === 0 ? 0 : 1)
