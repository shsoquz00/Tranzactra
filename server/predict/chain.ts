import { createPublicClient, createWalletClient, defineChain, http, type Address } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { resolvePredictChain } from '../../src/predict/chainConfig'
import { escrowAbi } from '../../src/predict/usdcAbi'

/** Chain settings for USDC mode, read from the same PREDICT_* variables the browser uses (without the NEXT_PUBLIC_ prefix). */
export const chainConfig = resolvePredictChain(process.env as Record<string, string | undefined>, '')

export const viemChain = defineChain({
  id: chainConfig.chainId || 1,
  name: chainConfig.network,
  nativeCurrency: { name: 'USD Coin', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [chainConfig.rpcUrl || 'http://127.0.0.1:8545'] } },
})

export const publicClient = createPublicClient({ chain: viemChain, transport: http(chainConfig.rpcUrl || 'http://127.0.0.1:8545') })

/** The price operator. Its key lives only in the server environment and is never sent anywhere or logged. */
const rawKey = process.env.PREDICT_OPERATOR_PRIVATE_KEY?.trim()
export const operator = rawKey && /^0x[0-9a-fA-F]{64}$/.test(rawKey) ? privateKeyToAccount(rawKey as `0x${string}`) : null
export const walletClient = operator ? createWalletClient({ account: operator, chain: viemChain, transport: http(chainConfig.rpcUrl || 'http://127.0.0.1:8545') }) : null

export interface EscrowRules {
  feeBps: number
  minStake: bigint
  maxStake: bigint
  lockBuffer: number
  staleTimeout: number
  operator: Address
  owner: Address
}

/** Immutable settings of the deployed escrow. Null when it is not deployed or the RPC cannot be reached. */
export async function readRules(): Promise<EscrowRules | null> {
  const address = chainConfig.escrowAddress
  if (!address) return null
  try {
    const call = <F extends 'feeBps' | 'minStake' | 'maxStake' | 'lockBuffer' | 'staleTimeout' | 'operator' | 'owner'>(functionName: F) => publicClient.readContract({ address, abi: escrowAbi, functionName })
    const [feeBps, minStake, maxStake, lockBuffer, staleTimeout, op, owner] = await Promise.all([call('feeBps'), call('minStake'), call('maxStake'), call('lockBuffer'), call('staleTimeout'), call('operator'), call('owner')])
    return { feeBps: Number(feeBps), minStake, maxStake, lockBuffer: Number(lockBuffer), staleTimeout: Number(staleTimeout), operator: op, owner }
  } catch (error) {
    console.error('[predict] cannot read escrow rules:', await explainReadFailure(address, error))
    return null
  }
}

/** Turns "returned no data" into the actual cause: the wrong network, a wrong address, or an unreachable RPC. Logs only the RPC host, never its path or key. */
async function explainReadFailure(address: string, error: unknown): Promise<string> {
  const first = (error instanceof Error ? error.message : String(error)).split('\n')[0]
  let host = 'unknown host'
  try {
    host = new URL(chainConfig.rpcUrl).host
  } catch {
    // keep the placeholder
  }
  try {
    const rpcChainId = await publicClient.getChainId()
    if (rpcChainId !== chainConfig.chainId) {
      return `${host} is chain ${rpcChainId}, but PREDICT_CHAIN_ID is ${chainConfig.chainId} (${chainConfig.network}). Point PREDICT_RPC_URL at a ${chainConfig.network} RPC (or fix PREDICT_CHAIN_ID).`
    }
    const code = await publicClient.getCode({ address: address as `0x${string}` })
    if (!code || code === '0x') {
      return `${host} is the right chain (${rpcChainId}) but has no contract at ${address}. Check PREDICT_ESCROW_ADDRESS, or the RPC node may be behind.`
    }
    return `${host} (chain ${rpcChainId}) has code at ${address} but the call failed: ${first}`
  } catch (e) {
    return `${host} could not be reached (${e instanceof Error ? e.message.split('\n')[0] : e}). Original error: ${first}`
  }
}

/** Prices go on chain as integers scaled by 1e8. */
export const toE8 = (price: number): bigint => BigInt(Math.round(price * 1e8))
