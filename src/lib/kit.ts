'use client'

import { numberToHex, type Chain, type EIP1193Provider } from 'viem'
import { arbitrumSepolia, arcTestnet, baseSepolia, sepolia } from 'viem/chains'
import type { Connector } from 'wagmi'

const SUPPORTED_CHAINS: readonly Chain[] = [arcTestnet, sepolia, baseSepolia, arbitrumSepolia]

const isUnrecognizedChain = (error: unknown) => {
  const e = error as { code?: number; data?: { originalError?: { code?: number } } } | null
  return e?.code === 4902 || e?.data?.originalError?.code === 4902
}

/**
 * Wrap a wallet provider so a chain-switch to a network the wallet lacks adds that network first.
 * Without it a transfer could burn on the source chain and then fail on the destination switch.
 */
function withAddChainFallback(provider: EIP1193Provider, chains: readonly Chain[]): EIP1193Provider {
  const send = provider.request.bind(provider) as (args: { method: string; params?: unknown }) => Promise<unknown>
  const request = (async (args: { method: string; params?: unknown }) => {
    try {
      return await send(args)
    } catch (error) {
      if (args.method !== 'wallet_switchEthereumChain' || !isUnrecognizedChain(error)) throw error
      const [{ chainId }] = args.params as [{ chainId: string }]
      const chain = chains.find((c) => c.id === Number(chainId))
      if (!chain) throw error
      await send({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: numberToHex(chain.id),
            chainName: chain.name,
            nativeCurrency: chain.nativeCurrency,
            rpcUrls: [...chain.rpcUrls.default.http],
            blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : undefined,
          },
        ],
      })
      return send(args)
    }
  }) as EIP1193Provider['request']

  // A Proxy rather than a spread: wallet providers are class instances.
  return new Proxy(provider, {
    get(target, prop) {
      if (prop === 'request') return request
      const value: unknown = Reflect.get(target, prop, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

/** Viem adapter for Circle's kits, built from the connected browser wallet. Loaded on demand. */
export async function createKitAdapter(connector: Connector) {
  const { createViemAdapterFromProvider } = await import('@circle-fin/adapter-viem-v2')
  const provider = (await connector.getProvider()) as EIP1193Provider
  return createViemAdapterFromProvider({ provider: withAddChainFallback(provider, SUPPORTED_CHAINS) })
}

/** The App Kit client, created once and loaded only when EURC is used. */
export async function getAppKit() {
  const { AppKit, TransferSpeed } = await import('@circle-fin/app-kit')
  return { kit: (kitSingleton ??= new AppKit()), TransferSpeed }
}
let kitSingleton: InstanceType<(typeof import('@circle-fin/app-kit'))['AppKit']> | undefined
