import { getAddress, isAddress, parseAbi, type Address } from 'viem'
import { getUsdc, requireChain } from '@/onchain-facts'

/** The launchpad lives on Arc Testnet. Its address comes from NEXT_PUBLIC_LAUNCHPAD_ADDRESS, so the page stays off until one is set. */
export const LAUNCHPAD_CHAIN_ID = 5042002
const raw = process.env.NEXT_PUBLIC_LAUNCHPAD_ADDRESS ?? ''
export const LAUNCHPAD: Address | undefined = isAddress(raw, { strict: false }) ? getAddress(raw) : undefined
export const CHAIN = requireChain(LAUNCHPAD_CHAIN_ID)
export const USDC_ADDRESS = getUsdc(LAUNCHPAD_CHAIN_ID)?.address as Address
/** USDC has 6 decimals and every launchpad token has 18. USDC's count is read from the registry. */
export const USDC_DECIMALS = getUsdc(LAUNCHPAD_CHAIN_ID)?.decimals ?? 6
export const TOKEN_DECIMALS = 18

export const launchpadAbi = parseAbi([
  'function createToken(string name, string symbol, string metadataURI, bytes32 metadataHash, uint256 initialBuyUsdc) returns (address token)',
  'function buy(address token, uint256 maxUsdcIn, uint256 minTokensOut, uint256 deadline)',
  'function sell(address token, uint256 tokensIn, uint256 minUsdcOut, uint256 deadline)',
  'function poolBuy(address token, uint256 usdcIn, uint256 minTokensOut, uint256 deadline)',
  'function poolSell(address token, uint256 tokensIn, uint256 minUsdcOut, uint256 deadline)',
  'function quoteBuy(address token, uint256 usdcIn) view returns (uint256 usdcUsed, uint256 tokensOut, uint256 fee, bool graduates)',
  'function quoteSell(address token, uint256 tokensIn) view returns (uint256 usdcOut, uint256 fee)',
  'function poolQuoteBuy(address token, uint256 usdcIn) view returns (uint256 tokensOut)',
  'function poolQuoteSell(address token, uint256 tokensIn) view returns (uint256 usdcOut)',
  'function earlyPurchased(address token, address buyer) view returns (uint256)',
  'function lastCreatedAt(address creator) view returns (uint256)',
  'function launchesPaused() view returns (bool)',
  'event TokenCreated(address indexed token, address indexed creator, string name, string symbol, string metadataURI, bytes32 metadataHash, uint256 createdAt)',
])

/** Plain-English messages for the launchpad's custom errors, keyed by error name. */
export const ERROR_TEXT: Record<string, string> = {
  LaunchesPaused: 'New launches are paused right now.',
  CreationCooldown: 'You launched a coin a moment ago. Wait a little before launching another.',
  EarlyBuyCap: 'This coin is in its first minute and one wallet may only buy a small share. Try a smaller amount or wait.',
  Slippage: 'The price moved past your slippage limit. Try again or allow more slippage.',
  DeadlineExpired: 'The trade took too long and expired. Try again.',
  CurveGraduated: 'This coin has graduated and now trades in its pool.',
  PoolNotReady: 'This coin has not graduated yet.',
  ZeroOutput: 'That amount is too small to trade.',
  InvalidMetadata: 'The name, symbol or image details were not accepted.',
  MaximumInputExceeded: 'That buy needs more USDC than you allowed.',
}
