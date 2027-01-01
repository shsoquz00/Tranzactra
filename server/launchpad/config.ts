import { getAddress, isAddress, type Address } from 'viem'
import { requireChain } from '../../src/onchain-facts'

const env = (name: string, fallback = ''): string => (process.env[name] ?? fallback).trim()

/** Every launchpad setting in one place. Nothing here is a secret except the admin token and the database URL. */
const chainId = Number(env('LAUNCHPAD_CHAIN_ID') || '5042002')
const chain = requireChain(chainId)
const rawAddress = env('LAUNCHPAD_ADDRESS')

export const CONFIG = {
  chainId,
  chainName: chain.name,
  explorerBase: chain.explorerBase,
  rpcUrl: env('LAUNCHPAD_RPC_URL') || env('PREDICT_RPC_URL') || chain.rpcUrls[0],
  address: (isAddress(rawAddress, { strict: false }) ? getAddress(rawAddress) : undefined) as Address | undefined,
  deployBlock: BigInt(env('LAUNCHPAD_DEPLOY_BLOCK') || '0'),
  databaseUrl: env('LAUNCHPAD_DATABASE_URL'),
  host: env('LAUNCHPAD_HOST', '127.0.0.1'),
  port: Number(env('LAUNCHPAD_PORT') || env('PORT') || '3002'),
  /** Where the uploaded metadata is served from, used to build the URI stored onchain. Empty keeps the path relative. */
  publicBase: env('LAUNCHPAD_PUBLIC_URL').replace(/\/+$/, ''),
  corsOrigins: new Set(env('LAUNCHPAD_CORS_ORIGINS').split(',').map((s) => s.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean)),
  adminToken: env('LAUNCHPAD_ADMIN_TOKEN'),
  maxImageBytes: 256 * 1024,
  pollMs: 2_000,
  blocksPerScan: 2_000n,
}

export const PREFIX = '/api/launchpad'
export const TOTAL_SUPPLY = 1_000_000_000n * 10n ** 18n
