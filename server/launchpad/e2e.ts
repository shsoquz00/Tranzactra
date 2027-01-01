/**
 * End-to-end check of the launchpad contracts, indexer and API on a throwaway local chain.
 *
 *   bun run launchpad:e2e
 *
 * It starts anvil on port 8599, deploys a 6-decimal USDC stand-in and MemeLaunchpad, starts the real launchpad server
 * against a scratch Postgres database (created from LAUNCHPAD_DATABASE_URL and dropped at the end), then launches a coin,
 * trades it through graduation and the pool, moves tokens between wallets, and checks what the API reports.
 * The three private keys below are anvil's public development keys and only ever hold play money on this local chain.
 */
import { readFileSync } from 'node:fs'
import { SQL } from 'bun'
import { createPublicClient, createWalletClient, http, keccak256, parseAbi, toBytes, type Abi, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { foundry } from 'viem/chains'

const RPC = 'http://127.0.0.1:8599'
const PORT = 3092
const API = `http://127.0.0.1:${PORT}/api/launchpad`
const KEYS: Hex[] = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
]
const [creator, alice, bob] = KEYS.map((k) => privateKeyToAccount(k))
const TOTAL_SUPPLY = 1_000_000_000n * 10n ** 18n

const baseUrl = process.env.LAUNCHPAD_DATABASE_URL
if (!baseUrl) throw new Error('Set LAUNCHPAD_DATABASE_URL in .env so the test can create a scratch database.')
const scratchUrl = baseUrl.replace(/\/[^/?]+(\?|$)/, '/launchpad_e2e$1')

let failures = 0
const check = (ok: boolean, label: string, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail && !ok ? `  (${detail})` : ''}`)
  if (!ok) failures++
}

const artifact = (name: string) => {
  const a = JSON.parse(readFileSync(`contracts/out/${name}.sol/${name}.json`, 'utf8')) as { abi: Abi; bytecode: { object: Hex } }
  return { abi: a.abi, bytecode: a.bytecode.object }
}

const anvil = Bun.spawn(['anvil', '--port', '8599', '--block-time', '1', '--silent'], { stdout: 'ignore', stderr: 'ignore' })
let server: ReturnType<typeof Bun.spawn> | undefined
const admin = new SQL(baseUrl)

async function cleanup() {
  server?.kill()
  anvil.kill()
  await admin.unsafe('drop database if exists launchpad_e2e with (force)').catch(() => undefined)
}

try {
  const publicClient = createPublicClient({ chain: foundry, transport: http(RPC) })
  for (let i = 0; i < 50; i++) {
    try {
      await publicClient.getChainId()
      break
    } catch {
      await Bun.sleep(200)
    }
  }
  const wallet = (account: typeof creator) => createWalletClient({ account, chain: foundry, transport: http(RPC) })
  const send = async (hash: Hex) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new Error(`transaction reverted: ${hash}`)
    return receipt
  }

  // --- deploy
  const usdcArt = artifact('MockERC20')
  const lpArt = artifact('MemeLaunchpad')
  const usdcReceipt = await send(await wallet(creator).deployContract({ abi: usdcArt.abi, bytecode: usdcArt.bytecode }))
  const usdc = usdcReceipt.contractAddress as Address
  const params = { createFee: 1_000_000n, tradeFeeBps: 100n, graduationFeeBps: 200n, poolFeeBps: 30n, virtualUsdc: 170_000_000n, virtualTokens: 1_073_000_000n * 10n ** 18n, curveTokens: 800_000_000n * 10n ** 18n, createCooldown: 30n, earlyWindow: 60n, earlyCapBps: 200n }
  const lpReceipt = await send(await wallet(creator).deployContract({ abi: lpArt.abi, bytecode: lpArt.bytecode, args: [usdc, creator.address, creator.address, params] }))
  const launchpad = lpReceipt.contractAddress as Address
  const erc20 = parseAbi(['function mint(address,uint256)', 'function approve(address,uint256) returns (bool)', 'function transfer(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)'])
  for (const a of [creator, alice, bob]) {
    await send(await wallet(creator).writeContract({ address: usdc, abi: erc20, functionName: 'mint', args: [a.address, 1_000_000n * 1_000_000n] }))
    await send(await wallet(a).writeContract({ address: usdc, abi: erc20, functionName: 'approve', args: [launchpad, 2n ** 255n] }))
  }

  // --- start the real server against a scratch database
  await admin.unsafe('drop database if exists launchpad_e2e with (force)')
  await admin.unsafe('create database launchpad_e2e')
  server = Bun.spawn(['bun', 'run', 'server/launchpad/index.ts'], {
    env: { ...process.env, LAUNCHPAD_ADDRESS: launchpad, LAUNCHPAD_DEPLOY_BLOCK: String(lpReceipt.blockNumber), LAUNCHPAD_RPC_URL: RPC, LAUNCHPAD_DATABASE_URL: scratchUrl, LAUNCHPAD_PORT: String(PORT), LAUNCHPAD_ADMIN_TOKEN: 'e2e-admin-token', LAUNCHPAD_PUBLIC_URL: '' },
    stdout: 'ignore',
    stderr: 'inherit',
  })
  for (let i = 0; i < 100; i++) {
    const ok = await fetch(`${API}/health`).then((r) => r.ok, () => false)
    if (ok) break
    await Bun.sleep(200)
  }

  // --- upload metadata (a real 1x1 PNG)
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
  const form = new FormData()
  form.set('name', 'E2E Coin')
  form.set('symbol', 'E2E')
  form.set('description', 'Created by the end-to-end test')
  form.set('image', new File([png], 'pixel.png', { type: 'image/png' }))
  const meta = (await fetch(`${API}/metadata`, { method: 'POST', body: form }).then((r) => r.json())) as { metadataURI: string; metadataHash: Hex }
  check(/^0x[0-9a-f]{64}$/.test(meta.metadataHash), 'metadata upload returns a hash')
  const stored = await fetch(`${API}/meta/${meta.metadataHash}.json`).then((r) => r.text())
  check(keccak256(toBytes(stored)) === meta.metadataHash, 'stored metadata hashes to the committed hash')
  const badImage = new FormData()
  for (const [k, v] of form.entries()) badImage.set(k, v)
  badImage.set('image', new File([new TextEncoder().encode('<svg onload=alert(1)>')], 'x.svg', { type: 'image/svg+xml' }))
  check((await fetch(`${API}/metadata`, { method: 'POST', body: badImage })).status === 400, 'an SVG upload is refused')

  // --- launch, trade, graduate, pool
  const lp = (account: typeof creator) => ({ address: launchpad, abi: lpArt.abi, account }) as const
  await send(await wallet(creator).writeContract({ ...lp(creator), functionName: 'createToken', args: ['E2E Coin', 'E2E', meta.metadataURI, meta.metadataHash, 2_000_000n] }))
  const token = (await publicClient.readContract({ address: launchpad, abi: lpArt.abi, functionName: 'tokenAt', args: [0n] })) as Address
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
  await send(await wallet(alice).writeContract({ ...lp(alice), functionName: 'buy', args: [token, 2_000_000n, 1n, deadline] }))
  const aliceTokens = (await publicClient.readContract({ address: token, abi: erc20, functionName: 'balanceOf', args: [alice.address] }))
  await send(await wallet(alice).writeContract({ address: token, abi: erc20, functionName: 'approve', args: [launchpad, 2n ** 255n] }))
  await send(await wallet(alice).writeContract({ ...lp(alice), functionName: 'sell', args: [token, aliceTokens / 2n, 1n, deadline] }))
  await publicClient.request({ method: 'evm_increaseTime' as never, params: [120] as never })
  await publicClient.request({ method: 'evm_mine' as never, params: [] as never })
  const later = BigInt(Math.floor(Date.now() / 1000) + 7200)
  await send(await wallet(bob).writeContract({ ...lp(bob), functionName: 'buy', args: [token, 100_000n * 1_000_000n, 1n, later] }))
  const curve = (await publicClient.readContract({ address: launchpad, abi: lpArt.abi, functionName: 'curveOf', args: [token] })) as { graduated: boolean }
  check(curve.graduated === true, 'the big buy graduates the coin')
  await send(await wallet(alice).writeContract({ ...lp(alice), functionName: 'poolBuy', args: [token, 10_000_000n, 1n, later] }))
  const bobTokens = (await publicClient.readContract({ address: token, abi: erc20, functionName: 'balanceOf', args: [bob.address] }))
  await send(await wallet(bob).writeContract({ address: token, abi: erc20, functionName: 'transfer', args: [alice.address, bobTokens / 10n] }))
  await send(await wallet(bob).writeContract({ address: token, abi: erc20, functionName: 'approve', args: [launchpad, 2n ** 255n] }))
  await send(await wallet(bob).writeContract({ ...lp(bob), functionName: 'poolSell', args: [token, bobTokens / 20n, 1n, later] }))

  // --- wait for the indexer, then read it all back
  const head = await publicClient.getBlockNumber()
  for (let i = 0; i < 100; i++) {
    const h = (await fetch(`${API}/health`).then((r) => r.json())) as { cursor: string }
    if (BigInt(h.cursor) >= head) break
    await Bun.sleep(300)
  }
  const list = (await fetch(`${API}/tokens`).then((r) => r.json())) as { tokens: Array<Record<string, unknown>> }
  const t = list.tokens[0]
  check(list.tokens.length === 1 && String(t?.address).toLowerCase() === token.toLowerCase(), 'the launch is listed')
  check(t?.metadataVerified === true && typeof t?.image === 'string', 'metadata verified against the onchain hash', JSON.stringify(t?.metadataVerified))
  check(t?.graduated === true && t?.progress === 1, 'graduation is indexed')
  const detail = (await fetch(`${API}/tokens/${token}`).then((r) => r.json())) as { holders: number }
  check(detail.holders >= 2, 'holders are counted', String(detail.holders))
  const trades = (await fetch(`${API}/tokens/${token}/trades`).then((r) => r.json())) as { trades: Array<{ kind: string; isBuy: boolean }> }
  check(trades.trades.length === 6, 'all six trades are indexed', String(trades.trades.length))
  check(trades.trades.filter((x) => x.kind === 'pool').length === 2 && trades.trades.filter((x) => x.kind === 'curve').length === 4, 'curve and pool trades are told apart')
  const candles = (await fetch(`${API}/tokens/${token}/candles?interval=1m`).then((r) => r.json())) as { candles: Array<{ high: number; low: number; open: number; close: number }> }
  check(candles.candles.length > 0 && candles.candles.every((c) => c.high >= c.low && c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close)), 'candles are well formed')
  const holders = (await fetch(`${API}/tokens/${token}/holders`).then((r) => r.json())) as { holders: Array<{ balance: string; isCurve: boolean }> }
  const sum = holders.holders.reduce((s, h) => s + BigInt(h.balance), 0n)
  check(sum === TOTAL_SUPPLY, 'holder balances add up to the total supply (transfers indexed)', `${sum} vs ${TOTAL_SUPPLY}`)
  check(holders.holders.some((h) => h.isCurve), 'the launchpad is flagged as the curve holder')
  const activity = (await fetch(`${API}/activity`).then((r) => r.json())) as { activity: unknown[] }
  check(activity.activity.length === 6, 'the activity feed lists the trades')
  const search = (await fetch(`${API}/tokens?q=e2e`).then((r) => r.json())) as { tokens: unknown[] }
  check(search.tokens.length === 1, 'search finds the coin by name')

  // --- moderation
  const auth = { authorization: 'Bearer e2e-admin-token', 'content-type': 'application/json' }
  check((await fetch(`${API}/reports`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, reason: 'test report' }) })).ok, 'a report is accepted')
  check((await fetch(`${API}/admin/reports`)).status === 401, 'reports need the admin token')
  check((await fetch(`${API}/admin/hide`, { method: 'POST', headers: auth, body: JSON.stringify({ token, hidden: true, reason: 'test' }) })).ok, 'admin can hide a coin')
  const hidden = (await fetch(`${API}/tokens`).then((r) => r.json())) as { tokens: unknown[] }
  check(hidden.tokens.length === 0, 'a hidden coin leaves the lists')
  await fetch(`${API}/admin/hide`, { method: 'POST', headers: auth, body: JSON.stringify({ token, hidden: false }) })
  const img = await fetch(String((t as { image: string }).image).replace(/^https?:\/\/[^/]+/, '').replace(/^/, API.replace('/api/launchpad', '')))
  check(img.headers.get('content-type') === 'image/png', 'the image is served with the right type', String(img.headers.get('content-type')))
} catch (error) {
  failures++
  console.log('FAIL  test run crashed:', error instanceof Error ? error.message : error)
} finally {
  await cleanup()
  await admin.close()
}

console.log(failures === 0 ? '\nAll launchpad end-to-end checks passed.' : `\n${failures} check(s) failed.`)
process.exit(failures === 0 ? 0 : 1)
