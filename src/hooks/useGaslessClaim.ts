'use client'

import { useQuery } from '@tanstack/react-query'
import { http, type Address, type Hex } from 'viem'
import { createBundlerClient, createPaymasterClient } from 'viem/account-abstraction'
import { useAccount, useConfig, type Config } from 'wagmi'
import { getPublicClient, getWalletClient } from 'wagmi/actions'
import { AA_BUNDLER_URL, AA_PAYMASTER_URL, AA_POLICY_ID, aaUrl, isGaslessChain } from '@/lib/aa'

type ContractCall = { to: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }

/** Your ERC-4337 smart account on a chain. Your connected wallet owns it and signs for it; no gas is ever taken from the wallet. */
async function buildAccount(config: Config, chainId: number) {
  const client = getPublicClient(config, { chainId: chainId })
  const owner = await getWalletClient(config, { chainId: chainId })
  if (!client || !owner) throw new Error('Connect your wallet first.')
  // Loaded on demand so the extra code only downloads when someone uses a gasless claim.
  const { toCircleSmartAccount, walletClientToLocalAccount } = await import('@circle-fin/modular-wallets-core')
  const account = await toCircleSmartAccount({ client, owner: walletClientToLocalAccount(owner) })
  return { account, client }
}

/** The address a gasless transfer should mint to. It is computed from your wallet, so it needs no transaction and is the same each time. */
export function useGaslessAddress(chainId: number | undefined) {
  const config = useConfig()
  const { address } = useAccount()
  const enabled = !!address && chainId !== undefined && isGaslessChain(chainId)
  const query = useQuery({
    queryKey: ['aa-address', address, chainId],
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: async (): Promise<Address> => (await buildAccount(config, chainId!)).account.address,
  })
  return { address: query.data, isLoading: enabled && query.isLoading, error: query.error ? 'Could not prepare your gasless account.' : undefined }
}

/**
 * Sends the calls from your smart account with the gas paid by the configured paymaster. Returns the transaction hash
 * that included the operation. Throws a readable message when the sponsor declines.
 */
export async function sendSponsored(config: Config, chainId: number, calls: readonly ContractCall[], expectedAccount?: Address): Promise<Hex> {
  if (!isGaslessChain(chainId)) throw new Error('Gasless claims are not set up for this network.')
  const { account, client } = await buildAccount(config, chainId)
  if (expectedAccount && account.address.toLowerCase() !== expectedAccount.toLowerCase()) {
    throw new Error('This transfer was minted to a different gasless account. Connect the wallet you bridged with.')
  }
  const paymaster = createPaymasterClient({ transport: http(aaUrl(AA_PAYMASTER_URL, chainId)) })
  const bundler = createBundlerClient({
    account,
    client,
    transport: http(aaUrl(AA_BUNDLER_URL, chainId)),
    paymaster,
    paymasterContext: AA_POLICY_ID ? { sponsorshipPolicyId: AA_POLICY_ID } : undefined,
    userOperation: {
      // A small cushion keeps the operation from being priced below the network's current fee.
      estimateFeesPerGas: async () => {
        const fees = await client.estimateFeesPerGas()
        return { maxFeePerGas: (fees.maxFeePerGas * 13n) / 10n, maxPriorityFeePerGas: (fees.maxPriorityFeePerGas * 13n) / 10n }
      },
    },
  })
  try {
    const hash = await bundler.sendUserOperation({ calls: calls as never })
    const receipt = await bundler.waitForUserOperationReceipt({ hash, timeout: 120_000 })
    if (!receipt.success) throw new Error('The sponsored transaction failed onchain, so nothing was claimed.')
    return receipt.receipt.transactionHash
  } catch (error) {
    const text = error instanceof Error ? `${error.message} ${(error as { details?: string }).details ?? ''}` : ''
    if (/rejected|denied|user rejected/i.test(text)) throw error
    if (/sponsor|paymaster|policy|not eligible|quota|limit/i.test(text)) {
      throw new Error('The gas sponsor declined this claim (it may be out of budget or the request is outside its policy). Try again later.')
    }
    throw error instanceof Error ? error : new Error('The sponsored claim failed.')
  }
}
