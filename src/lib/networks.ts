import type { Address } from 'viem'
import { getProtocolContractByName, getUsdc, requireChain } from '@/onchain-facts'
import type { ConfiguredChainId } from '@/config'

/** Arc Testnet hosts the vault; bridging to it unlocks the vault claim option. */
export const ARC_CHAIN_ID = 5042002 as const satisfies ConfiguredChainId

export interface BridgeChain {
  chainId: number
  name: string
  /** CCTP domain id */
  domain: number
  usdc: Address
  /** Gas token symbol (USDC on Arc, ETH elsewhere). */
  nativeSymbol: string
  nativeDecimals: number
  /** Circle kit chain name, used for EURC transfers (App Kit / CCTPx). */
  kitChain: string
  /** EURC token on this chain, when Circle lists one (set through NEXT_PUBLIC_EURC_* in .env). */
  eurc?: Address
}

export type TokenSymbol = 'USDC' | 'EURC'
export const TOKEN_SYMBOLS: readonly TokenSymbol[] = ['USDC', 'EURC']
/** USDC and EURC both use six decimals (EURC verified onchain on Arc Testnet). */
export const STABLE_DECIMALS = 6

const KIT_CHAIN: Record<number, string> = {
  421614: 'Arbitrum_Sepolia',
  11155111: 'Ethereum_Sepolia',
  84532: 'Base_Sepolia',
  5042002: 'Arc_Testnet',
}

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/
const asAddress = (raw: string | undefined): Address | undefined => (raw && ADDRESS_PATTERN.test(raw) ? (raw as Address) : undefined)

const EURC_BY_CHAIN: Record<number, Address | undefined> = {
  421614: undefined, // Circle lists no EURC on Arbitrum Sepolia
  11155111: asAddress(process.env.NEXT_PUBLIC_EURC_ETHEREUM_SEPOLIA),
  84532: asAddress(process.env.NEXT_PUBLIC_EURC_BASE_SEPOLIA),
  5042002: asAddress(process.env.NEXT_PUBLIC_EURC_ARC_TESTNET),
}

function toBridgeChain(chainId: number): BridgeChain {
  const chain = requireChain(chainId)
  const usdc = getUsdc(chainId)
  if (chain.cctpDomain === undefined || !usdc) {
    throw new Error(`${chain.name} is missing CCTP or USDC facts`)
  }
  return {
    chainId,
    name: chain.name,
    domain: chain.cctpDomain,
    usdc: usdc.address as Address,
    nativeSymbol: chain.nativeCurrency.symbol,
    nativeDecimals: chain.nativeCurrency.decimals,
    kitChain: KIT_CHAIN[chainId],
    eurc: EURC_BY_CHAIN[chainId],
  }
}

export const ARC: BridgeChain = toBridgeChain(ARC_CHAIN_ID)

/**
 * Every chain USDC can move between. BNB Chain is not listed: Circle's CCTP supports it for USYC only,
 * and Arc Studio's registry has no BNB testnet USDC.
 */
export const BRIDGE_CHAINS: readonly BridgeChain[] = [421614, 11155111, 84532, ARC_CHAIN_ID].map(toBridgeChain)

const tokenMessenger = getProtocolContractByName('TokenMessengerV2', 'testnet')
const messageTransmitter = getProtocolContractByName('MessageTransmitterV2', 'testnet')
if (!tokenMessenger || !messageTransmitter) throw new Error('CCTP V2 testnet contracts missing from onchain facts')

/** CCTP V2 testnet contracts share one address on every supported chain. */
export const TOKEN_MESSENGER = tokenMessenger.address as Address
export const MESSAGE_TRANSMITTER = messageTransmitter.address as Address

const rawVault = process.env.NEXT_PUBLIC_ARC_VAULT_ADDRESS
export const VAULT_ADDRESS: Address | undefined = /^0x[0-9a-fA-F]{40}$/.test(rawVault ?? '')
  ? (rawVault as Address)
  : undefined

/** Batch payment contract on Arc Testnet. */
export const BATCH_PAYMENT_ADDRESS: Address | undefined = asAddress(process.env.NEXT_PUBLIC_BATCH_PAYMENT_ADDRESS)

/** Address of a token on a bridge chain, or undefined when it is not available there. */
export function tokenAddress(chain: BridgeChain, token: TokenSymbol): Address | undefined {
  return token === 'USDC' ? chain.usdc : chain.eurc
}

export const IRIS_BASE_URL = 'https://iris-api-sandbox.circle.com'

export const LOCK_TIERS = [7, 30, 90] as const
export type LockDays = (typeof LOCK_TIERS)[number]
export const DEFAULT_LOCK_DAYS: LockDays = 30

export function getBridgeChain(chainId: number): BridgeChain | undefined {
  return BRIDGE_CHAINS.find((c) => c.chainId === chainId)
}

export const isArc = (chainId: number): boolean => chainId === ARC_CHAIN_ID
