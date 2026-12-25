import { isAddress, parseAbi, type Address } from 'viem'

/** Uniswap V3 contracts on a test network, from Uniswap's published deployment list (set in .env, never typed here). */
export interface UniswapDeployment {
  factory: Address
  quoter: Address
  router: Address
  weth: Address
}

function readDeployments(): Record<number, UniswapDeployment> {
  const raw = (process.env.NEXT_PUBLIC_UNISWAP_V3_TESTNET_ADDRESSES ?? '').trim()
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return {}
    const out: Record<number, UniswapDeployment> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as Partial<Record<keyof UniswapDeployment, unknown>>
      const ok = (['factory', 'quoter', 'router', 'weth'] as const).every((k) => typeof v[k] === 'string' && isAddress(v[k]))
      if (ok) out[Number(id)] = v as unknown as UniswapDeployment
    }
    return out
  } catch {
    return {}
  }
}

const DEPLOYMENTS = readDeployments()

/** Test networks with a configured Uniswap V3 deployment. */
export const UNISWAP_CHAINS: ReadonlyArray<{ chainId: number; name: string }> = [
  { chainId: 84532, name: 'Base Sepolia' },
  { chainId: 421614, name: 'Arbitrum Sepolia' },
  { chainId: 11155111, name: 'Ethereum Sepolia' },
].filter((c) => !!DEPLOYMENTS[c.chainId])

/**
 * Uniswap V3 is locked while it is not ready: this one switch keeps it visible in the UI but takes it out of every
 * route and execution path. `getDeployment` returns nothing while locked, so quotes, swaps, the gas top-up and the
 * intent bar's suggestions all stay off. Set to false to turn the feature back on.
 */
export const UNISWAP_LOCKED = true
export const UNISWAP_NOT_READY = 'Uniswap V3 is not ready yet.'

/** The usable deployment on a chain; nothing while Uniswap V3 is locked. */
export const getDeployment = (chainId: number): UniswapDeployment | undefined => (UNISWAP_LOCKED ? undefined : DEPLOYMENTS[chainId])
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

export interface UniToken {
  address: Address
  symbol: string
  decimals: number
  /** Saved by the user: shown with a caution because test tokens can be unusual. */
  custom: boolean
}

/** Smallest amount that is still acceptable after slippage. */
export const minReceived = (amountOut: bigint, slippageBps: number): bigint => (amountOut * BigInt(10_000 - slippageBps)) / 10_000n
