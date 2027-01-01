/**
 * Read-only check of the Uniswap V3 deployments in NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES.
 * For every configured chain it proves router and quoter use the configured factory and WETH, then looks for
 * USDC/WETH pools in each fee tier and prints a sample quote. It sends no transaction and calls no external API.
 *
 *   bun run scripts/verify-uniswap.ts
 *
 * If a public RPC in the chain registry is rate limited, set VERIFY_RPC_<chainId> to your own endpoint for this run.
 */
import { createPublicClient, formatUnits, http, parseAbi, type Address } from 'viem'
import { requireChain, getUsdc } from '../src/onchain-facts'
import { FEE_TIERS, factoryAbi, parseDeployments, poolAbi, quoterAbi, verifyDeployment } from '../src/lib/uniswap'

const deployments = parseDeployments(process.env.NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES ?? '')
const ids = Object.keys(deployments).map(Number)
if (ids.length === 0) {
  console.log('No deployments found. Set NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES in .env.')
  process.exit(1)
}

const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)'])
const ZERO: Address = '0x0000000000000000000000000000000000000000'
let failed = false

async function checkChain(id: number): Promise<void> {
  const dep = deployments[id]
  const chain = requireChain(id)
  const client = createPublicClient({ transport: http(process.env[`VERIFY_RPC_${id}`] ?? chain.rpcUrls[0], { timeout: 10_000, retryCount: 0 }) })
  const actual = await client.getChainId()
  if (actual !== id) {
    console.log(`  FAIL  RPC reports chain ${actual}, expected ${id}`)
    failed = true
    return
  }
  const names = ['factory', 'quoter', 'router', 'weth'] as const
  const code = await Promise.all(names.map((n) => client.getCode({ address: dep[n] })))
  code.forEach((c, i) => {
    if (!c || c === '0x') {
      console.log(`  FAIL  no contract code at ${names[i]} ${dep[names[i]]}`)
      failed = true
    }
  })
  const check = await verifyDeployment(client, dep)
  console.log(check.ok ? '  OK    router and quoter use the configured factory and WETH' : `  FAIL  ${check.reason}`)
  if (!check.ok) failed = true

  const usdc = getUsdc(id)?.address as Address | undefined
  if (!usdc) {
    console.log('  --    no USDC in the chain registry, skipping pool check')
    return
  }
  const [sym, dec] = await Promise.all([client.readContract({ address: usdc, abi: erc20, functionName: 'symbol' }), client.readContract({ address: usdc, abi: erc20, functionName: 'decimals' })])
  let pools = 0
  for (const fee of FEE_TIERS) {
    const pool = await client.readContract({ address: dep.factory, abi: factoryAbi, functionName: 'getPool', args: [usdc, dep.weth, fee] })
    if (pool === ZERO) continue
    const liquidity = await client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' })
    let quote = 'no quote'
    if (liquidity > 0n) {
      try {
        const amountIn = 10n ** BigInt(dec)
        const { result } = await client.simulateContract({ address: dep.quoter, abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [{ tokenIn: usdc, tokenOut: dep.weth, amountIn, fee, sqrtPriceLimitX96: 0n }] })
        quote = `1 ${sym} -> ${formatUnits(result[0], 18)} WETH`
      } catch {
        quote = 'quote reverted'
      }
    }
    console.log(`  pool  ${fee / 10000}%  ${pool}  liquidity ${liquidity}  ${quote}`)
    if (liquidity > 0n) pools++
  }
  console.log(pools > 0 ? `  OK    ${pools} USDC/WETH pool(s) with liquidity` : '  NOTE  no USDC/WETH pool with liquidity here; the swap card will say so until one exists')
}

for (const id of ids) {
  console.log(`\n${requireChain(id).name} (${id})`)
  try {
    await checkChain(id)
  } catch (error) {
    failed = true
    const why = error instanceof Error ? error.message.split('\n')[0] : 'unknown error'
    console.log(`  FAIL  could not read this network (${why}). A public RPC may be rate limited: set VERIFY_RPC_${id} to your own endpoint.`)
  }
}

process.exit(failed ? 1 : 0)
