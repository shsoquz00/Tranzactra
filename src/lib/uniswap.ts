import { getAddress, isAddress, parseAbi, type Address, type PublicClient } from 'viem'
import { withTimeout } from './withTimeout'

/** Uniswap V3 contracts on a test network, from Uniswap's published deployment list (set in .env, never typed here). */
export interface UniswapDeployment {
  factory: Address
  quoter: Address
  router: Address
  weth: Address
}

/** Reads the JSON in NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES: { "<chainId>": { factory, quoter, router, weth } }. Bad entries are dropped. */
export function parseDeployments(raw: string): Record<number, UniswapDeployment> {
  const text = raw.trim()
  if (!text) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null) return {}
    const out: Record<number, UniswapDeployment> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as Partial<Record<keyof UniswapDeployment, unknown>>
      const keys = ['factory', 'quoter', 'router', 'weth'] as const
      if (!keys.every((k) => typeof v[k] === 'string' && isAddress(v[k], { strict: false }))) continue
      out[Number(id)] = { factory: getAddress(v.factory as string), quoter: getAddress(v.quoter as string), router: getAddress(v.router as string), weth: getAddress(v.weth as string) }
    }
    return out
  } catch {
    return {}
  }
}

const DEPLOYMENTS = parseDeployments(process.env.NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES ?? '')

/** Test networks with a configured Uniswap V3 deployment. */
export const UNISWAP_CHAINS: ReadonlyArray<{ chainId: number; name: string }> = [
  { chainId: 84532, name: 'Base Sepolia' },
  { chainId: 421614, name: 'Arbitrum Sepolia' },
  { chainId: 11155111, name: 'Ethereum Sepolia' },
].filter((c) => !!DEPLOYMENTS[c.chainId])

/**
 * Direct swaps are on whenever at least one deployment is configured. They are locked only when
 * NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES is empty, and then `getDeployment` returns nothing, so quotes and swaps stay off.
 * Every swap reads the pools and QuoterV2 and signs one SwapRouter02 call from the user's wallet. No routing API is involved.
 */
export const UNISWAP_LOCKED = Object.keys(DEPLOYMENTS).length === 0
export const UNISWAP_NOT_READY = 'Uniswap V3 is not ready yet.'

/** The usable deployment for swaps on a chain; nothing while swaps are locked. */
export const getDeployment = (chainId: number): UniswapDeployment | undefined => (UNISWAP_LOCKED ? undefined : DEPLOYMENTS[chainId])

/**
 * The gas top-up after a bridge also swaps through Uniswap, but its pools are not checked yet, so it has its own switch.
 * It stays locked until you set this to false.
 */
export const REFUEL_LOCKED = true
/** The deployment the gas top-up may use; nothing while it is locked. */
export const getRefuelDeployment = (chainId: number): UniswapDeployment | undefined => (REFUEL_LOCKED ? undefined : DEPLOYMENTS[chainId])
/** Whether Uniswap V3 exists on a chain at all, for showing why something is locked. Never use this to enable an action. */
export const hasDeployment = (chainId: number): boolean => !!DEPLOYMENTS[chainId]

/** Pool fee tiers in hundredths of a basis point: 0.01%, 0.05%, 0.3%, 1%. */
export const FEE_TIERS = [100, 500, 3000, 10000] as const
export const feeLabel = (fee: number): string => `${fee / 10000}%`

export const MAX_BATCH_LEGS = 5
/** A signed swap stops being valid after this long, so a stuck transaction cannot execute at a stale price later. */
export const DEADLINE_SECONDS = 20 * 60

export const factoryAbi = parseAbi(['function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)'])
export const poolAbi = parseAbi(['function liquidity() view returns (uint128)'])
export const quoterAbi = parseAbi([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
])
export const routerAbi = parseAbi([
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
  'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)',
])

/** Uniswap's periphery contracts (QuoterV2, SwapRouter02) record the factory and WETH they were deployed with. */
export const peripheryAbi = parseAbi(['function factory() view returns (address)', 'function WETH9() view returns (address)'])

export interface DeploymentCheck {
  ok: boolean
  /** Plain-language reason when the configured addresses do not match each other. */
  reason?: string
}

/**
 * Proves the configured addresses belong together before anything is quoted or signed: the router and the quoter must
 * both point at the configured factory and WETH. A typo in .env fails here instead of sending a trade to the wrong contract.
 */
export async function verifyDeployment(client: Pick<PublicClient, 'readContract'>, dep: UniswapDeployment): Promise<DeploymentCheck> {
  const read = (address: Address, functionName: 'factory' | 'WETH9') => withTimeout(client.readContract({ address, abi: peripheryAbi, functionName }), 12_000)
  try {
    const [routerFactory, routerWeth, quoterFactory, quoterWeth] = await Promise.all([read(dep.router, 'factory'), read(dep.router, 'WETH9'), read(dep.quoter, 'factory'), read(dep.quoter, 'WETH9')])
    const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase()
    if (!same(routerFactory, dep.factory) || !same(quoterFactory, dep.factory)) return { ok: false, reason: 'The configured Uniswap router or quoter does not use the configured factory, so swaps are blocked. Check NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES.' }
    if (!same(routerWeth, dep.weth) || !same(quoterWeth, dep.weth)) return { ok: false, reason: 'The configured WETH does not match the one Uniswap uses on this network, so swaps are blocked. Check NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES.' }
    return { ok: true }
  } catch {
    return { ok: false, reason: 'Could not read the Uniswap contracts on this network. The address may be wrong or the network may be busy. Try again in a moment.' }
  }
}

export interface UniToken {
  address: Address
  symbol: string
  decimals: number
  /** Saved by the user: shown with a caution because test tokens can be unusual. */
  custom: boolean
}

/** Smallest amount that is still acceptable after slippage. */
export const minReceived = (amountOut: bigint, slippageBps: number): bigint => (amountOut * BigInt(10_000 - slippageBps)) / 10_000n
