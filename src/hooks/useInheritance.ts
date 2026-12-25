'use client'

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { erc20Abi, pad, type Address, type Hash } from 'viem'
import { useAccount, useConfig, useReadContract, useReadContracts } from 'wagmi'
import { readContract, writeContract } from 'wagmi/actions'
import { vaultAbi } from '@/lib/abis'
import { fetchLogs } from '@/lib/explorer'
import {
  INHERITANCE_DEPLOY_BLOCK,
  INHERITANCE_FACTORY_ADDRESS,
  NOMINEE_ANNOUNCED_TOPIC,
  ZERO_ADDRESS,
  inheritanceFactoryAbi,
  inheritanceWalletAbi,
} from '@/lib/inheritance'
import { ARC, ARC_CHAIN_ID, VAULT_ADDRESS } from '@/lib/networks'
import { describeError, isUserRejection, runTx } from '@/lib/tx'

type PositionTuple = readonly [Address, bigint, bigint, bigint, bigint, bigint, number, boolean, boolean]

export interface ProtectedPosition {
  wallet: Address
  id: bigint
  principal: bigint
  lockDays: number
  unlockTime: number
  /** unlockTime plus the grace period, in seconds. */
  eligibleAt: number
  nominee: Address | undefined
  collected: boolean
}

/** The connected wallet's personal inheritance wallet, if it has created one. */
export function useInheritanceWallet() {
  const { address } = useAccount()
  const query = useReadContract({
    address: INHERITANCE_FACTORY_ADDRESS,
    abi: inheritanceFactoryAbi,
    functionName: 'walletOf',
    args: address ? [address] : undefined,
    chainId: ARC_CHAIN_ID,
    query: { enabled: !!address && !!INHERITANCE_FACTORY_ADDRESS, refetchInterval: 30_000 },
  })
  const wallet = query.data && query.data !== ZERO_ADDRESS ? (query.data) : undefined
  return { wallet, isLoading: query.isLoading, refetch: query.refetch }
}

/** Positions held through an inheritance wallet, with their nominee and sweep eligibility. */
function usePositionsOf(entries: ReadonlyArray<{ wallet: Address; id: bigint }>) {
  const contracts = entries.flatMap(({ wallet, id }) => [
    { address: VAULT_ADDRESS, abi: vaultAbi, functionName: 'positions', args: [id], chainId: ARC_CHAIN_ID } as const,
    { address: wallet, abi: inheritanceWalletAbi, functionName: 'nomineeOf', args: [id], chainId: ARC_CHAIN_ID } as const,
    { address: wallet, abi: inheritanceWalletAbi, functionName: 'collected', args: [id], chainId: ARC_CHAIN_ID } as const,
    { address: wallet, abi: inheritanceWalletAbi, functionName: 'GRACE_PERIOD', chainId: ARC_CHAIN_ID } as const,
  ])
  const query = useReadContracts({ allowFailure: false, contracts, query: { enabled: entries.length > 0 && !!VAULT_ADDRESS, refetchInterval: 20_000 } })
  const positions: ProtectedPosition[] = entries
    .map(({ wallet, id }, i) => {
      const p = query.data?.[i * 4] as PositionTuple | undefined
      if (!p) return null
      const nominee = query.data?.[i * 4 + 1] as Address
      const grace = Number(query.data?.[i * 4 + 3])
      return {
        wallet,
        id,
        principal: p[1],
        lockDays: p[6],
        unlockTime: Number(p[4]),
        eligibleAt: Number(p[4]) + grace,
        nominee: nominee === ZERO_ADDRESS ? undefined : nominee,
        collected: Boolean(query.data?.[i * 4 + 2]),
      }
    })
    .filter((p): p is ProtectedPosition => p !== null)
  return { positions, isLoading: query.isLoading, refetch: query.refetch }
}

/** Your own protected positions: ones you deposited through your inheritance wallet. */
export function useProtectedPositions(wallet: Address | undefined) {
  const ids = useReadContract({
    address: wallet,
    abi: inheritanceWalletAbi,
    functionName: 'getPositionIds',
    chainId: ARC_CHAIN_ID,
    query: { enabled: !!wallet, refetchInterval: 20_000 },
  })
  const entries = wallet ? ((ids.data ?? [])).map((id) => ({ wallet, id })) : []
  const data = usePositionsOf(entries)
  return {
    positions: data.positions,
    isLoading: ids.isLoading || data.isLoading,
    refetch: () => {
      void ids.refetch()
      void data.refetch()
    },
  }
}

/** Positions where the connected wallet is the nominee: found through the factory's announcements, then confirmed on each wallet. */
export function useInheritedClaims() {
  const { address } = useAccount()
  const found = useQuery({
    queryKey: ['inherited-announcements', address],
    enabled: !!address && !!INHERITANCE_FACTORY_ADDRESS,
    staleTime: 30_000,
    queryFn: async () => {
      const logs = await fetchLogs({ address: INHERITANCE_FACTORY_ADDRESS!, topic0: NOMINEE_ANNOUNCED_TOPIC, topic1: pad(address!, { size: 32 }), fromBlock: INHERITANCE_DEPLOY_BLOCK })
      const unique = new Map<string, { wallet: Address; id: bigint }>()
      for (const l of logs) {
        const wallet: Address = `0x${(l.topics[2] ?? '').slice(26)}` as const
        const id = BigInt(l.topics[3] ?? '0x0')
        unique.set(`${wallet}:${id}`, { wallet, id })
      }
      return [...unique.values()]
    },
  })
  const data = usePositionsOf(found.data ?? [])
  // An announcement is only history: keep positions this wallet still holds the nominee right to.
  const claims = data.positions.filter((p) => !p.collected && !!address && p.nominee?.toLowerCase() === address.toLowerCase())
  return {
    claims,
    isLoading: found.isLoading || data.isLoading,
    refetch: () => {
      void found.refetch()
      void data.refetch()
    },
  }
}

export type InheritanceActionKey = 'deposit' | `${'nominee' | 'unlock' | 'withdraw' | 'sweep'}-${string}`

/** Write actions for the inheritance wallet and its factory, with one pending key and inline result state. */
export function useInheritanceActions(onSettled: () => void) {
  const config = useConfig()
  const { address } = useAccount()
  const [pending, setPending] = useState<{ key: InheritanceActionKey; detail: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastTx, setLastTx] = useState<Hash | null>(null)

  const run = useCallback(
    async (key: InheritanceActionKey, task: (setDetail: (d: string) => void) => Promise<Hash>) => {
      setError(null)
      setLastTx(null)
      setPending({ key, detail: 'Preparing...' })
      try {
        const hash = await task((detail) => setPending({ key, detail }))
        setLastTx(hash)
        onSettled()
        return true
      } catch (e) {
        if (!isUserRejection(e)) setError(describeError(e))
        return false
      } finally {
        setPending(null)
      }
    },
    [onSettled],
  )

  /** Lock USDC in the vault through your inheritance wallet, with an optional nominee. Creates the wallet the first time. */
  const deposit = useCallback(
    (amount: bigint, lockDays: number, nominee: Address) =>
      run('deposit', async (setDetail) => {
        if (!INHERITANCE_FACTORY_ADDRESS || !address) throw new Error('Connect your wallet first.')
        const factory = INHERITANCE_FACTORY_ADDRESS
        let wallet = (await readContract(config, { address: factory, abi: inheritanceFactoryAbi, functionName: 'walletOf', args: [address], chainId: ARC_CHAIN_ID }))
        if (wallet === ZERO_ADDRESS) {
          setDetail('Create your inheritance wallet')
          await runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: factory, abi: inheritanceFactoryAbi, functionName: 'createWallet', chainId: ARC_CHAIN_ID }))
          wallet = (await readContract(config, { address: factory, abi: inheritanceFactoryAbi, functionName: 'walletOf', args: [address], chainId: ARC_CHAIN_ID }))
          if (wallet === ZERO_ADDRESS) throw new Error('The inheritance wallet was not created. Please try again.')
        }
        const allowance = await readContract(config, { address: ARC.usdc, abi: erc20Abi, functionName: 'allowance', args: [address, wallet], chainId: ARC_CHAIN_ID })
        if (allowance < amount) {
          setDetail('Allow your inheritance wallet to lock the USDC')
          await runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: ARC.usdc, abi: erc20Abi, functionName: 'approve', args: [wallet, amount], chainId: ARC_CHAIN_ID }))
        }
        setDetail('Confirm the deposit in your wallet')
        return runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: wallet, abi: inheritanceWalletAbi, functionName: 'deposit', args: [amount, lockDays, nominee], chainId: ARC_CHAIN_ID }))
      }),
    [address, config, run],
  )

  const walletCall = useCallback(
    (key: InheritanceActionKey, wallet: Address, functionName: 'withdraw' | 'requestEarlyUnlock' | 'sweep', id: bigint) =>
      run(key, async () => runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: wallet, abi: inheritanceWalletAbi, functionName, args: [id], chainId: ARC_CHAIN_ID }))),
    [config, run],
  )

  const setNominee = useCallback(
    (wallet: Address, id: bigint, nominee: Address) =>
      run(`nominee-${id}`, async () => runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: wallet, abi: inheritanceWalletAbi, functionName: 'setNominee', args: [id, nominee], chainId: ARC_CHAIN_ID }))),
    [config, run],
  )

  return {
    pending,
    error,
    lastTx,
    dismiss: () => setError(null),
    deposit,
    setNominee,
    withdraw: (wallet: Address, id: bigint) => walletCall(`withdraw-${id}`, wallet, 'withdraw', id),
    requestEarlyUnlock: (wallet: Address, id: bigint) => walletCall(`unlock-${id}`, wallet, 'requestEarlyUnlock', id),
    sweep: (wallet: Address, id: bigint) => walletCall(`sweep-${id}`, wallet, 'sweep', id),
  }
}
