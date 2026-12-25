'use client'

/**
 * wagmi configuration
 * Built with Arc Studio — https://studio.arc.io
 */

import { http, createConfig } from 'wagmi'
import { mainnet, sepolia, arbitrumSepolia, baseSepolia, optimismSepolia } from 'wagmi/chains'
import { arcTestnet } from 'viem/chains'
import { injected } from 'wagmi/connectors'
import { registerChain } from './tracing'
import { requireChain } from './onchain-facts'

const rpcFor = (chainId: number) => requireChain(chainId).rpcUrls[0]

// Pre-register chain RPC URLs so trace events show correct chain names immediately
registerChain(arcTestnet.id, arcTestnet.rpcUrls.default.http[0])
registerChain(sepolia.id, rpcFor(sepolia.id))
registerChain(arbitrumSepolia.id, rpcFor(arbitrumSepolia.id))
registerChain(baseSepolia.id, rpcFor(baseSepolia.id))
registerChain(optimismSepolia.id, rpcFor(optimismSepolia.id))

export const config = createConfig({
  // Arc Testnet is the CCTP destination; the Sepolia family are the sources. Optimism Sepolia is read-only (portfolio balances). Mainnet is for ENS only.
  chains: [arcTestnet, arbitrumSepolia, sepolia, baseSepolia, optimismSepolia, mainnet],
  connectors: [injected()],
  transports: {
    [arcTestnet.id]: http(arcTestnet.rpcUrls.default.http[0]),
    [arbitrumSepolia.id]: http(rpcFor(arbitrumSepolia.id)),
    [sepolia.id]: http(rpcFor(sepolia.id)),
    [baseSepolia.id]: http(rpcFor(baseSepolia.id)),
    [optimismSepolia.id]: http(rpcFor(optimismSepolia.id)),
    [mainnet.id]: http(), // ENS resolution uses mainnet
  },
})

export type ConfiguredChainId = (typeof config)['chains'][number]['id']
