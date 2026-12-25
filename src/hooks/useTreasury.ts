'use client'

import { useCallback, useState } from 'react'
import { erc20Abi, parseEventLogs, type Address, type Hash } from 'viem'
import { useAccount, useConfig, useReadContract, useReadContracts } from 'wagmi'
import { getPublicClient, writeContract } from 'wagmi/actions'
import { vaultAbi } from '@/lib/abis'
import { ARC, ARC_CHAIN_ID, VAULT_ADDRESS, tokenAddress } from '@/lib/networks'
import { TREASURY_FACTORY_ADDRESS, treasuryAbi, treasuryFactoryAbi, type TreasuryCall } from '@/lib/treasury'
import { describeError, isUserRejection, runTx } from '@/lib/tx'

const PROPOSAL_WINDOW = 20

export interface TreasuryProposal {
  id: bigint
  proposer: Address
  executed: boolean
  cancelled: boolean
  createdAt: number
  confirmations: number
  description: string
  calls: TreasuryCall[]
  /** Whether the connected wallet has confirmed it. */
  confirmedByMe: boolean
}

export interface TreasuryVaultPosition {
  id: bigint
  principal: bigint
  unlockTime: number
  earlyUnlockAt: number
  lockDays: number
  withdrawn: boolean
}

type ProposalTuple = readonly [Address, boolean, boolean, bigint, number, string, readonly { target: Address; value: bigint; data: `0x${string}` }[]]
type PositionTuple = readonly [Address, bigint, bigint, bigint, bigint, bigint, number, boolean, boolean]

/** Treasuries the connected wallet owns, discovered through the factory. */
export function useMyTreasuries() {
  const { address } = useAccount()
  const query = useReadContract({
    address: TREASURY_FACTORY_ADDRESS,
    abi: treasuryFactoryAbi,
    functionName: 'getTreasuries',
    args: address ? [address] : undefined,
    chainId: ARC_CHAIN_ID,
    query: { enabled: !!address && !!TREASURY_FACTORY_ADDRESS, refetchInterval: 20_000 },
  })
  return { treasuries: (query.data ?? []), isLoading: query.isLoading, refetch: query.refetch }
}

/** Owners, threshold, balances, vault positions and the latest proposals of one treasury. */
export function useTreasuryData(treasury: Address | undefined) {
  const { address } = useAccount()
  const eurc = tokenAddress(ARC, 'EURC')
  const base = { address: treasury, abi: treasuryAbi, chainId: ARC_CHAIN_ID } as const
  const enabled = !!treasury

  const head = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...base, functionName: 'getOwners' },
      { ...base, functionName: 'threshold' },
      { ...base, functionName: 'proposalCount' },
      { address: ARC.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [treasury ?? '0x0000000000000000000000000000000000000000'], chainId: ARC_CHAIN_ID },
      { address: eurc ?? ARC.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [treasury ?? '0x0000000000000000000000000000000000000000'], chainId: ARC_CHAIN_ID },
    ],
    query: { enabled, refetchInterval: 15_000 },
  })
  const owners = head.data?.[0]
  const threshold = head.data ? Number(head.data[1]) : undefined
  const count = head.data ? Number(head.data[2]) : 0
  const usdcBalance = head.data?.[3]
  const eurcBalance = eurc ? (head.data?.[4]) : undefined

  const ids = Array.from({ length: Math.min(count, PROPOSAL_WINDOW) }, (_, i) => BigInt(count - 1 - i))
  const proposalsQuery = useReadContracts({
    allowFailure: false,
    contracts: ids.flatMap((id) => [
      { ...base, functionName: 'getProposal', args: [id] },
      { ...base, functionName: 'hasConfirmed', args: [id, address ?? '0x0000000000000000000000000000000000000000'] },
    ]),
    query: { enabled: enabled && ids.length > 0, refetchInterval: 15_000 },
  })
  const proposals: TreasuryProposal[] = ids.map((id, i) => {
    const raw = proposalsQuery.data?.[i * 2] as ProposalTuple | undefined
    if (!raw) return null
    return {
      id,
      proposer: raw[0],
      executed: raw[1],
      cancelled: raw[2],
      createdAt: Number(raw[3]),
      confirmations: Number(raw[4]),
      description: raw[5],
      calls: raw[6].map((c) => ({ target: c.target, value: c.value, data: c.data })),
      confirmedByMe: Boolean(proposalsQuery.data?.[i * 2 + 1]),
    }
  }).filter((p): p is TreasuryProposal => p !== null)

  // Vault positions the treasury itself owns (created by treasury proposals).
  const positionIds = useReadContract({
    address: VAULT_ADDRESS,
    abi: vaultAbi,
    functionName: 'getPositionIds',
    args: treasury ? [treasury] : undefined,
    chainId: ARC_CHAIN_ID,
    query: { enabled: enabled && !!VAULT_ADDRESS, refetchInterval: 20_000 },
  })
  const pids = (positionIds.data ?? [])
  const positionsQuery = useReadContracts({
    allowFailure: false,
    contracts: pids.map((id) => ({ address: VAULT_ADDRESS, abi: vaultAbi, functionName: 'positions', args: [id], chainId: ARC_CHAIN_ID }) as const),
    query: { enabled: pids.length > 0, refetchInterval: 20_000 },
  })
  const positions: TreasuryVaultPosition[] = pids
    .map((id, i) => {
      const p = positionsQuery.data?.[i] as PositionTuple | undefined
      return p ? { id, principal: p[1], unlockTime: Number(p[4]), earlyUnlockAt: Number(p[5]), lockDays: p[6], withdrawn: p[8] } : null
    })
    .filter((p): p is TreasuryVaultPosition => p !== null)

  const refetchAll = useCallback(() => {
    void head.refetch()
    void proposalsQuery.refetch()
    void positionIds.refetch()
    void positionsQuery.refetch()
  }, [head, proposalsQuery, positionIds, positionsQuery])

  return {
    owners,
    threshold,
    proposalCount: count,
    usdcBalance,
    eurcBalance,
    proposals,
    positions,
    isLoading: head.isLoading,
    isOwner: !!address && !!owners?.some((o) => o.toLowerCase() === address.toLowerCase()),
    refetchAll,
  }
}

export type TreasuryActionKey = 'create' | 'fund' | 'propose' | `confirm-${string}` | `revoke-${string}` | `cancel-${string}` | `execute-${string}`

/** Write actions for the factory and a treasury, with one pending key and inline result state. */
export function useTreasuryActions(treasury: Address | undefined, onSettled: () => void) {
  const config = useConfig()
  const [pending, setPending] = useState<TreasuryActionKey | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastTx, setLastTx] = useState<Hash | null>(null)

  const run = useCallback(
    async <T,>(key: TreasuryActionKey, task: () => Promise<{ hash: Hash; value?: T }>): Promise<T | true | null> => {
      setError(null)
      setLastTx(null)
      setPending(key)
      try {
        const { hash, value } = await task()
        setLastTx(hash)
        onSettled()
        return value ?? true
      } catch (e) {
        if (!isUserRejection(e)) setError(describeError(e))
        return null
      } finally {
        setPending(null)
      }
    },
    [onSettled],
  )

  const createTreasury = useCallback(
    (owners: Address[], threshold: number) =>
      run<Address>('create', async () => {
        if (!TREASURY_FACTORY_ADDRESS) throw new Error('The treasury factory is not configured.')
        const hash = await runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, { ...fx, address: TREASURY_FACTORY_ADDRESS!, abi: treasuryFactoryAbi, functionName: 'createTreasury', args: [owners, BigInt(threshold)], chainId: ARC_CHAIN_ID }),
        )
        const receipt = await getPublicClient(config, { chainId: ARC_CHAIN_ID })!.getTransactionReceipt({ hash })
        const created = parseEventLogs({ abi: treasuryFactoryAbi, logs: receipt.logs, eventName: 'TreasuryCreated' })[0]
        return { hash, value: created?.args.treasury }
      }),
    [config, run],
  )

  const fund = useCallback(
    (token: Address, amount: bigint) =>
      run('fund', async () => {
        if (!treasury) throw new Error('Choose a treasury first.')
        const hash = await runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, { ...fx, address: token, abi: erc20Abi, functionName: 'transfer', args: [treasury, amount], chainId: ARC_CHAIN_ID }),
        )
        return { hash }
      }),
    [config, run, treasury],
  )

  const treasuryCall = useCallback(
    (key: TreasuryActionKey, functionName: 'confirm' | 'revoke' | 'cancel' | 'execute', id: bigint) =>
      run(key, async () => {
        if (!treasury) throw new Error('Choose a treasury first.')
        const hash = await runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, { ...fx, address: treasury, abi: treasuryAbi, functionName, args: [id], chainId: ARC_CHAIN_ID }),
        )
        return { hash }
      }),
    [config, run, treasury],
  )

  const propose = useCallback(
    (calls: TreasuryCall[], description: string) =>
      run('propose', async () => {
        if (!treasury) throw new Error('Choose a treasury first.')
        const hash = await runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, { ...fx, address: treasury, abi: treasuryAbi, functionName: 'propose', args: [calls, description.slice(0, 200)], chainId: ARC_CHAIN_ID }),
        )
        return { hash }
      }),
    [config, run, treasury],
  )

  return {
    pending,
    error,
    lastTx,
    dismiss: () => setError(null),
    createTreasury,
    fund,
    propose,
    confirm: (id: bigint) => treasuryCall(`confirm-${id}`, 'confirm', id),
    revoke: (id: bigint) => treasuryCall(`revoke-${id}`, 'revoke', id),
    cancel: (id: bigint) => treasuryCall(`cancel-${id}`, 'cancel', id),
    execute: (id: bigint) => treasuryCall(`execute-${id}`, 'execute', id),
  }
}
