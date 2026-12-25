import { encodeFunctionData, parseAbi, type Address, type Hex } from 'viem'
import { FEE_TIERS, factoryAbi, poolAbi, quoterAbi, routerAbi, type UniswapDeployment } from './uniswap'

/** Shares of the bridged amount that can be turned into destination gas. A refuel is a top-up, not a swap of the whole transfer. */
export const REFUEL_PRESETS_BPS = [200, 500, 1000] as const
export const MAX_REFUEL_BPS = 2500
/** Tolerance on the USDC to gas swap. */
export const REFUEL_SLIPPAGE_BPS = 100

/** SwapRouter02 treats this recipient as "the router itself", so the swapped WETH stays there until it is unwrapped. */
const ADDRESS_THIS: Address = '0x0000000000000000000000000000000000000002'

const unwrapAbi = parseAbi(['function unwrapWETH9(uint256 amountMinimum, address recipient) payable'])

export const refuelAmount = (gross: bigint, bps: number): bigint => (gross * BigInt(Math.min(bps, MAX_REFUEL_BPS))) / 10_000n

export interface RefuelQuote {
  fee: number
  /** Native gas token you would receive (18 decimals, wei). */
  gasOut: bigint
}

interface QuoteClient {
  readContract(args: { address: Address; abi: typeof factoryAbi; functionName: 'getPool'; args: readonly [Address, Address, number] }): Promise<Address>
  readContract(args: { address: Address; abi: typeof poolAbi; functionName: 'liquidity' }): Promise<bigint>
  simulateContract(args: { address: Address; abi: typeof quoterAbi; functionName: 'quoteExactInputSingle'; args: readonly [{ tokenIn: Address; tokenOut: Address; amountIn: bigint; fee: number; sqrtPriceLimitX96: bigint }] }): Promise<{ result: readonly [bigint, bigint, number, bigint] }>
}

const ZERO: Address = '0x0000000000000000000000000000000000000000'

/** Best price for USDC -> WETH across Uniswap's fee tiers, among pools that have liquidity. null when none does. */
export async function quoteRefuel(client: QuoteClient, dep: UniswapDeployment, usdc: Address, amountIn: bigint): Promise<RefuelQuote | null> {
  const answers = await Promise.all(
    FEE_TIERS.map(async (fee) => {
      try {
        const pool = await client.readContract({ address: dep.factory, abi: factoryAbi, functionName: 'getPool', args: [usdc, dep.weth, fee] })
        if (pool === ZERO) return undefined
        const liquidity = await client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' })
        if (liquidity === 0n) return undefined
        const { result } = await client.simulateContract({
          address: dep.quoter,
          abi: quoterAbi,
          functionName: 'quoteExactInputSingle',
          args: [{ tokenIn: usdc, tokenOut: dep.weth, amountIn, fee, sqrtPriceLimitX96: 0n }],
        })
        return { fee, gasOut: result[0] }
      } catch {
        return undefined
      }
    }),
  )
  let best: RefuelQuote | null = null
  for (const a of answers) if (a && a.gasOut > 0n && (!best || a.gasOut > best.gasOut)) best = a
  return best
}

/**
 * The two router calls of a refuel: swap USDC for WETH into the router, then unwrap it straight to your wallet as native gas.
 * Run both inside one multicall so they succeed or fail together.
 */
export function buildRefuelCalls({ usdc, weth, fee, amountIn, minGasOut, recipient }: { usdc: Address; weth: Address; fee: number; amountIn: bigint; minGasOut: bigint; recipient: Address }): Hex[] {
  return [
    encodeFunctionData({
      abi: routerAbi,
      functionName: 'exactInputSingle',
      args: [{ tokenIn: usdc, tokenOut: weth, fee, recipient: ADDRESS_THIS, amountIn, amountOutMinimum: minGasOut, sqrtPriceLimitX96: 0n }],
    }),
    encodeFunctionData({ abi: unwrapAbi, functionName: 'unwrapWETH9', args: [minGasOut, recipient] }),
  ]
}
