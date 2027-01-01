import { createPublicClient, http, parseAbi } from 'viem'
import { CONFIG } from './config'

/** Only the events and getters the indexer and API need. */
export const launchpadEvents = parseAbi([
  'event TokenCreated(address indexed token, address indexed creator, string name, string symbol, string metadataURI, bytes32 metadataHash, uint256 createdAt)',
  'event Trade(address indexed token, address indexed trader, bool isBuy, uint256 usdcAmount, uint256 tokenAmount, uint256 fee, uint256 usdcReserve, uint256 tokenReserve, uint256 timestamp)',
  'event Graduated(address indexed token, uint256 poolUsdc, uint256 poolTokens, uint256 graduationFee)',
  'event PoolSwap(address indexed token, address indexed trader, bool isBuy, uint256 usdcAmount, uint256 tokenAmount, uint256 poolUsdc, uint256 poolTokens, uint256 timestamp)',
])
export const transferEvent = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])
const getters = parseAbi([
  'function virtualUsdc() view returns (uint256)',
  'function virtualTokens() view returns (uint256)',
  'function curveTokens() view returns (uint256)',
  'function tradeFeeBps() view returns (uint256)',
  'function createFee() view returns (uint256)',
  'function earlyWindow() view returns (uint256)',
  'function earlyCapBps() view returns (uint256)',
  'function poolFeeBps() view returns (uint256)',
  'function createCooldown() view returns (uint256)',
])

export const client = createPublicClient({ transport: http(CONFIG.rpcUrl, { timeout: 15_000, retryCount: 2 }) })

export interface CurveParams {
  virtualUsdc: bigint
  virtualTokens: bigint
  curveTokens: bigint
  tradeFeeBps: bigint
  createFee: bigint
  earlyWindow: bigint
  earlyCapBps: bigint
  poolFeeBps: bigint
  createCooldown: bigint
  /** Real USDC the curve holds when it graduates (before the graduation fee). */
  targetUsdc: bigint
}

/** Reads the immutable curve settings once, so prices and progress always match the deployed contract. */
export async function readCurveParams(): Promise<CurveParams> {
  if (!CONFIG.address) throw new Error('LAUNCHPAD_ADDRESS is not set')
  const address = CONFIG.address
  const read = (functionName: 'virtualUsdc' | 'virtualTokens' | 'curveTokens' | 'tradeFeeBps' | 'createFee' | 'earlyWindow' | 'earlyCapBps' | 'poolFeeBps' | 'createCooldown') => client.readContract({ address, abi: getters, functionName })
  const [virtualUsdc, virtualTokens, curveTokens, tradeFeeBps, createFee, earlyWindow, earlyCapBps, poolFeeBps, createCooldown] = await Promise.all([read('virtualUsdc'), read('virtualTokens'), read('curveTokens'), read('tradeFeeBps'), read('createFee'), read('earlyWindow'), read('earlyCapBps'), read('poolFeeBps'), read('createCooldown')])
  const endTokens = virtualTokens - curveTokens
  const targetUsdc = (virtualUsdc * virtualTokens) / endTokens - virtualUsdc
  return { virtualUsdc, virtualTokens, curveTokens, tradeFeeBps, createFee, earlyWindow, earlyCapBps, poolFeeBps, createCooldown, targetUsdc }
}
