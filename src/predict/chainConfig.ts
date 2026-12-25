import { getChain } from '../onchain-facts'

/**
 * The one place Predict.live reads chain settings. The browser passes its NEXT_PUBLIC_ variables (named one by one, as Next.js requires) with that prefix and the
 * server passes `process.env` with no prefix, so both sides see the same variable names:
 *
 *   PREDICT_CHAIN_ID          chain the USDC escrow lives on (default 5042002, Arc Testnet)
 *   PREDICT_NETWORK_NAME      label shown in the app (default: the chain's registry name)
 *   PREDICT_RPC_URL           JSON-RPC endpoint (default: the registry's first RPC for that chain)
 *   PREDICT_USDC_ADDRESS      USDC token address (default: the registry's USDC for that chain)
 *   PREDICT_USDC_DECIMALS     token decimals (default: the registry's value, 6 for USDC)
 *   PREDICT_EXPLORER_URL      block explorer base URL (default: the registry's explorer for that chain)
 *   PREDICT_ESCROW_ADDRESS    deployed PredictEscrow (no default: USDC mode stays off until it is set)
 *   PREDICT_ESCROW_DEPLOY_BLOCK  block the escrow was deployed at, where the event scan starts (default 0)
 *
 * Switching networks later is a matter of changing these values and redeploying the escrow there. A chain that is
 * in the registry needs only PREDICT_CHAIN_ID plus the escrow address. A chain that is not needs every value set.
 * Nothing here is a secret. The operator key is read separately, on the server only.
 */

export interface EnvLike {
  [key: string]: string | undefined
}

export interface PredictChainConfig {
  /** True only when every value is valid and an escrow address is set. */
  enabled: boolean
  chainId: number
  /** Human name of the network, for example "Arc Testnet". */
  network: string
  isTestnet: boolean
  rpcUrl: string
  usdcAddress: `0x${string}`
  decimals: number
  /** Short badge text, for example "Arc Testnet USDC". */
  label: string
  explorerUrl: string
  escrowAddress: `0x${string}` | null
  escrowDeployBlock: number
  /** Reasons the config is not usable. Empty when `enabled` is true. */
  problems: string[]
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/

function pick(env: EnvLike, prefix: string, name: string): string | undefined {
  const value = env[`${prefix}${name}`]?.trim()
  return value ? value : undefined
}

export function resolvePredictChain(env: EnvLike, prefix: string): PredictChainConfig {
  const problems: string[] = []
  const rawId = pick(env, prefix, 'PREDICT_CHAIN_ID') ?? '5042002'
  const chainId = Number(rawId)
  if (!Number.isInteger(chainId) || chainId <= 0) problems.push(`PREDICT_CHAIN_ID "${rawId}" is not a chain id.`)
  const known = Number.isInteger(chainId) ? getChain(chainId) : undefined

  const rpcUrl = pick(env, prefix, 'PREDICT_RPC_URL') ?? known?.rpcUrls[0] ?? ''
  if (!/^https?:\/\//.test(rpcUrl)) problems.push('PREDICT_RPC_URL is missing or not an http(s) URL.')

  const usdcAddress = pick(env, prefix, 'PREDICT_USDC_ADDRESS') ?? known?.usdc?.address ?? ''
  if (!ADDRESS.test(usdcAddress)) problems.push('PREDICT_USDC_ADDRESS is missing or not an address.')

  const rawDecimals = pick(env, prefix, 'PREDICT_USDC_DECIMALS') ?? (known?.usdc ? String(known.usdc.decimals) : '')
  const decimals = Number(rawDecimals)
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) problems.push('PREDICT_USDC_DECIMALS is missing or invalid.')

  const explorerUrl = (pick(env, prefix, 'PREDICT_EXPLORER_URL') ?? known?.explorerBase ?? '').replace(/\/+$/, '')
  if (!/^https?:\/\//.test(explorerUrl)) problems.push('PREDICT_EXPLORER_URL is missing or not an http(s) URL.')

  const escrow = pick(env, prefix, 'PREDICT_ESCROW_ADDRESS') ?? null
  if (!escrow) problems.push('PREDICT_ESCROW_ADDRESS is not set, so USDC predictions are off.')
  else if (!ADDRESS.test(escrow)) problems.push('PREDICT_ESCROW_ADDRESS is not an address.')

  const rawBlock = pick(env, prefix, 'PREDICT_ESCROW_DEPLOY_BLOCK') ?? '0'
  const escrowDeployBlock = Number(rawBlock)
  if (!Number.isInteger(escrowDeployBlock) || escrowDeployBlock < 0) problems.push('PREDICT_ESCROW_DEPLOY_BLOCK is invalid.')

  const network = pick(env, prefix, 'PREDICT_NETWORK_NAME') ?? known?.name ?? `Chain ${rawId}`
  return {
    enabled: problems.length === 0,
    chainId: Number.isInteger(chainId) ? chainId : 0,
    network,
    isTestnet: known?.isTestnet ?? true,
    rpcUrl,
    usdcAddress: usdcAddress as `0x${string}`,
    decimals: Number.isInteger(decimals) ? decimals : 6,
    label: `${network} USDC`,
    explorerUrl,
    escrowAddress: escrow && ADDRESS.test(escrow) ? (escrow as `0x${string}`) : null,
    escrowDeployBlock: Number.isInteger(escrowDeployBlock) ? escrowDeployBlock : 0,
    problems,
  }
}

export const txUrl = (cfg: Pick<PredictChainConfig, 'explorerUrl'>, hash: string) => `${cfg.explorerUrl}/tx/${hash}`
export const addressUrl = (cfg: Pick<PredictChainConfig, 'explorerUrl'>, address: string) => `${cfg.explorerUrl}/address/${address}`
