'use client'

import { useMemo } from 'react'
import type { Address } from 'viem'
import { useAccount, useReadContract, useReadContracts } from 'wagmi'
import { vaultAbi } from '@/lib/abis'
import { ARC_CHAIN_ID, LOCK_TIERS, VAULT_ADDRESS, type LockDays } from '@/lib/networks'

export interface VaultPosition {
  id: bigint
  principal: bigint
  reward: bigint
  startTime: number
  unlockTime: number
  earlyUnlockAt: number
  lockDays: number
  viaBridge: boolean
  withdrawn: boolean
}

export interface ApyTable {
  base: Record<LockDays, number>
  bridge: Record<LockDays, number>
}

type GlobalsTuple = readonly [bigint, bigint, number, bigint, ...number[]]
type PositionTuple = readonly [Address, bigint, bigint, bigint, bigint, bigint, number, boolean, boolean]

const vault = VAULT_ADDRESS
const common = { address: vault, abi: vaultAbi, chainId: ARC_CHAIN_ID } as const

/** Live vault state read from the ArcVault contract on Arc Testnet. */
export function useVaultData() {
  const { address } = useAccount()
  const enabled = !!vault

  const globalsQuery = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...common, functionName: 'totalPrincipal' },
      { ...common, functionName: 'rewardPool' },
      { ...common, functionName: 'EARLY_UNLOCK_PENALTY_BPS' },
      { ...common, functionName: 'EARLY_UNLOCK_DELAY' },
      ...LOCK_TIERS.flatMap((d) => [
        { ...common, functionName: 'apyBps', args: [d, false] } as const,
        { ...common, functionName: 'apyBps', args: [d, true] } as const,
      ]),
    ],
    query: { enabled, refetchInterval: 15_000 },
  })
  const globalsData = globalsQuery.data as unknown as GlobalsTuple | undefined

  const apy: ApyTable | undefined = useMemo(() => {
    const data = globalsData
    if (!data) return undefined
    const base = {} as Record<LockDays, number>
    const bridge = {} as Record<LockDays, number>
    LOCK_TIERS.forEach((d, i) => {
      base[d] = Number(data[4 + i * 2])
      bridge[d] = Number(data[5 + i * 2])
    })
    return { base, bridge }
  }, [globalsData])

  const ids = useReadContract({
    ...common,
    functionName: 'getPositionIds',
    args: address ? [address] : undefined,
    query: { enabled: enabled && !!address, refetchInterval: 15_000 },
  })

  const positionsQuery = useReadContracts({
    allowFailure: false,
    contracts: (ids.data ?? []).map((id) => ({ ...common, functionName: 'positions', args: [id] }) as const),
    query: { enabled: enabled && !!ids.data?.length, refetchInterval: 15_000 },
  })

  const positions: VaultPosition[] = useMemo(() => {
    const idList = ids.data ?? []
    return ((positionsQuery.data ?? []) as unknown as readonly PositionTuple[])
      .map((p, i) => ({
        id: idList[i],
        principal: p[1],
        reward: p[2],
        startTime: Number(p[3]),
        unlockTime: Number(p[4]),
        earlyUnlockAt: Number(p[5]),
        lockDays: Number(p[6]),
        viaBridge: p[7],
        withdrawn: p[8],
      }))
      .reverse()
  }, [ids.data, positionsQuery.data])

  const myLocked = positions.filter((p) => !p.withdrawn).reduce((sum, p) => sum + p.principal, 0n)

  const refetchAll = () => {
    void globalsQuery.refetch()
    void ids.refetch()
    void positionsQuery.refetch()
  }

  return {
    deployed: enabled,
    totalLocked: globalsData?.[0],
    rewardPool: globalsData?.[1],
    penaltyBps: globalsData ? Number(globalsData[2]) : undefined,
    earlyDelaySeconds: globalsData ? Number(globalsData[3]) : undefined,
    apy,
    positions,
    myLocked,
    isLoading: globalsQuery.isLoading,
    refetchAll,
  }
}
