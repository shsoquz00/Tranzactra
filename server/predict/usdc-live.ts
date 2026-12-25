/**
 * Live check on the real Arc Testnet: two throwaway wallets stake on opposite sides of a real 5-minute BTC round, the
 * running server's operator locks and settles it with the real Coinbase price, and the winner claims real USDC.
 * Wallets are funded with a little USDC from the operator and swept back at the end. Nothing here prints a private key.
 */
import { createPublicClient, createWalletClient, defineChain, erc20Abi, http, parseUnits } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { resolvePredictChain } from '../../src/predict/chainConfig'
import { escrowAbi } from '../../src/predict/usdcAbi'

const cfg = resolvePredictChain(process.env as Record<string, string | undefined>, '')
if (!cfg.enabled || !cfg.escrowAddress) throw new Error(`USDC mode is not configured: ${cfg.problems.join(' ')}`)
const chain = defineChain({ id: cfg.chainId, name: cfg.network, nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [cfg.rpcUrl] } } })
const pub = createPublicClient({ chain, transport: http(cfg.rpcUrl) })
const escrow = cfg.escrowAddress
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a)

const opKey = process.env.PREDICT_OPERATOR_PRIVATE_KEY as `0x${string}`
const operator = privateKeyToAccount(opKey)
const opWallet = createWalletClient({ account: operator, chain, transport: http(cfg.rpcUrl) })
const A = privateKeyToAccount(generatePrivateKey())
const B = privateKeyToAccount(generatePrivateKey())
const wA = createWalletClient({ account: A, chain, transport: http(cfg.rpcUrl) })
const wB = createWalletClient({ account: B, chain, transport: http(cfg.rpcUrl) })

const send = async (w: typeof wA, req: Parameters<typeof wA.writeContract>[0]) => {
  const hash = await w.writeContract(req)
  const r = await pub.waitForTransactionReceipt({ hash })
  if (r.status !== 'success') throw new Error(`tx reverted ${hash}`)
  return hash
}
const bal = (a: `0x${string}`) => pub.readContract({ address: cfg.usdcAddress, abi: erc20Abi, functionName: 'balanceOf', args: [a] })
const U = (n: string) => parseUnits(n, cfg.decimals)
const fmt = (n: bigint) => (Number(n) / 10 ** cfg.decimals).toFixed(6)

const opBal = await bal(operator.address)
log('operator USDC', fmt(opBal))
if (opBal < U('2.2')) throw new Error('operator has too little USDC for the live check')

for (const [name, acct] of [['A', A], ['B', B]] as const) {
  await send(opWallet, { address: cfg.usdcAddress, abi: erc20Abi, functionName: 'transfer', args: [acct.address, U('1')] } as never)
  log(`funded ${name} with 1 USDC`)
}

const lane = 0 // BTC, 5 minutes
const D = 300
let idx = 0
for (;;) {
  const now = Math.floor(Date.now() / 1000)
  idx = Math.floor(now / D)
  if ((idx + 1) * D - now > 60) break
  log('waiting for a fresh round, closes in', (idx + 1) * D - now, 's')
  await new Promise((r) => setTimeout(r, 5000))
}
const stake = U('0.5')
for (const [name, w, side] of [['A', wA, 1], ['B', wB, 2]] as const) {
  await send(w, { address: cfg.usdcAddress, abi: erc20Abi, functionName: 'approve', args: [escrow, stake] } as never)
  const hash = await send(w, { address: escrow, abi: escrowAbi, functionName: 'predict', args: [lane, BigInt(idx), side, stake] } as never)
  log(`${name} staked 0.5 USDC on ${side === 1 ? 'UP' : 'DOWN'} tx`, hash)
}
const pools = await pub.readContract({ address: escrow, abi: escrowAbi, functionName: 'getRound', args: [lane, BigInt(idx)] })
log('pools', pools.poolUp, pools.poolDown)

// The running server's operator locks at the close and settles one round later with the real price.
const endsAt = (idx + 2) * D
let round = pools
for (;;) {
  round = await pub.readContract({ address: escrow, abi: escrowAbi, functionName: 'getRound', args: [lane, BigInt(idx)] })
  const st = Number(round.status)
  log('round status', ['Open', 'Locked', 'Settled', 'Refunded'][st], 'entry', round.entryPrice, 'exit', round.exitPrice, `ends in ${endsAt - Math.floor(Date.now() / 1000)}s`)
  if (st >= 2) break
  if (Math.floor(Date.now() / 1000) > endsAt + 300) throw new Error('round was not settled in time')
  await new Promise((r) => setTimeout(r, 15_000))
}
const outcome = Number(round.outcome)
log('result', round.status, 'outcome', outcome, 'fee/payoutPool', round.payoutPool)
const winner = outcome === 1 ? [A, wA] : [B, wB]
const loser = outcome === 1 ? [B, wB] : [A, wA]
const before = await bal(winner[0].address)
if (Number(round.status) === 2) {
  const claimTx = await send(winner[1] as typeof wA, { address: escrow, abi: escrowAbi, functionName: 'claim', args: [lane, BigInt(idx)] } as never)
  const after = await bal(winner[0].address)
  log('winner claimed', fmt(after - before), 'USDC (expected 0.985) tx', claimTx)
  const lost = await pub.simulateContract({ address: escrow, abi: escrowAbi, functionName: 'claim', args: [lane, BigInt(idx)], account: loser[0].address }).then(() => 'claimable (BUG)', () => 'loser cannot claim (ok)')
  log(lost)
} else {
  log('round refunded, reason', round.refundReason)
}
// Sweep leftovers back to the operator.
for (const [name, acct, w] of [['A', A, wA], ['B', B, wB]] as const) {
  const left = await bal(acct.address)
  if (left > U('0.05')) {
    await send(w, { address: cfg.usdcAddress, abi: erc20Abi, functionName: 'transfer', args: [operator.address, left - U('0.03')] } as never).catch((e) => log('sweep skipped', name, String(e).slice(0, 80)))
  }
}
log('LIVE CHECK DONE')
process.exit(0)
