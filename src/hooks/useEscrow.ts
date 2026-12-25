'use client'

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { erc20Abi, type Address, type Hash, type Hex } from 'viem'
import { useAccount, useConfig, useReadContract, useReadContracts } from 'wagmi'
import { readContract, writeContract } from 'wagmi/actions'
import { fetchLogs } from '@/lib/explorer'
import {
  ESCROW_ADDRESS,
  ESCROW_CREATED_TOPIC,
  ESCROW_DEPLOY_BLOCK,
  STATUS_NAMES,
  createdId,
  escrowAbi,
  parseCreatedArbiter,
  type EscrowView,
} from '@/lib/escrow'
import { ARC_CHAIN_ID } from '@/lib/networks'
import { describeError, isUserRejection, runTx } from '@/lib/tx'

type RawMilestone = { amount: bigint; status: number; submittedAt: bigint; resubmitUntil: bigint; title: string; proof: string }
type RawEscrow = readonly [Address, Address, Address, bigint, readonly RawMilestone[], Address]

/** Escrows where the connected wallet is payer, contributor or arbiter, read from the chain. */
export function useEscrows() {
  const { address } = useAccount()
  const me = address?.toLowerCase()

  const created = useQuery({
    queryKey: ['escrow-created', me],
    enabled: !!address && !!ESCROW_ADDRESS,
    staleTime: 20_000,
    refetchInterval: 30_000,
    queryFn: async () => {
      const logs = await fetchLogs({ address: ESCROW_ADDRESS!, topic0: ESCROW_CREATED_TOPIC, fromBlock: ESCROW_DEPLOY_BLOCK })
      return logs
        .filter((l) => {
          const payer = l.topics[2]?.slice(26).toLowerCase()
          const contributor = l.topics[3]?.slice(26).toLowerCase()
          const arbiter = parseCreatedArbiter(l.data).toLowerCase()
          return [payer, contributor, arbiter].some((a) => a && `0x${a.replace(/^0x/, '')}` === me)
        })
        .map((l) => createdId(l.topics[1] as Hex))
        .sort((a, b) => (a < b ? 1 : -1))
    },
  })

  const ids = created.data ?? []
  const details = useReadContracts({
    allowFailure: false,
    contracts: ids.map((id) => ({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'getEscrow', args: [id], chainId: ARC_CHAIN_ID }) as const),
    query: { enabled: ids.length > 0 && !!ESCROW_ADDRESS, refetchInterval: 20_000 },
  })

  const periods = useReadContracts({
    allowFailure: false,
    contracts: [
      { address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'REVIEW_PERIOD', chainId: ARC_CHAIN_ID },
      { address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'CLAIM_WINDOW', chainId: ARC_CHAIN_ID },
    ],
    query: { enabled: !!ESCROW_ADDRESS, staleTime: Infinity },
  })

  const escrows: EscrowView[] = ids
    .map((id, i) => {
      const raw = details.data?.[i] as RawEscrow | undefined
      if (!raw) return null
      return {
        id,
        payer: raw[0],
        contributor: raw[1],
        token: raw[2],
        deadline: Number(raw[3]),
        milestones: raw[4].map((m) => ({ amount: m.amount, status: STATUS_NAMES[m.status] ?? 'Pending', submittedAt: Number(m.submittedAt), resubmitUntil: Number(m.resubmitUntil), title: m.title, proof: m.proof })),
        arbiter: raw[5],
      }
    })
    .filter((e): e is EscrowView => e !== null)

  return {
    escrows,
    reviewPeriod: periods.data ? Number(periods.data[0]) : undefined,
    claimWindow: periods.data ? Number(periods.data[1]) : undefined,
    isLoading: created.isLoading || (ids.length > 0 && details.isLoading),
    error: created.error ? 'Could not load escrows from the Arc Testnet explorer. Try again in a moment.' : undefined,
    refetch: () => {
      void created.refetch()
      void details.refetch()
    },
  }
}

export type EscrowActionKey = 'create' | `${'submit' | 'approve' | 'reject' | 'claim' | 'resolve' | 'reclaim' | 'waive' | 'expire'}-${string}`

/** Write actions for MilestoneEscrow with one pending key and inline result state. */
export function useEscrowActions(onSettled: () => void) {
  const config = useConfig()
  const { address } = useAccount()
  const [pending, setPending] = useState<{ key: EscrowActionKey; detail: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastTx, setLastTx] = useState<Hash | null>(null)

  const run = useCallback(
    async (key: EscrowActionKey, task: (setDetail: (d: string) => void) => Promise<Hash>) => {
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

  const call = useCallback(
    (key: EscrowActionKey, functionName: 'approve' | 'claimAfterTimeout' | 'reclaim' | 'waive' | 'expire', id: bigint, index: number) =>
      run(key, async () => {
        if (!ESCROW_ADDRESS) throw new Error('The escrow contract is not configured.')
        return runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: ESCROW_ADDRESS!, abi: escrowAbi, functionName, args: [id, BigInt(index)], chainId: ARC_CHAIN_ID }))
      }),
    [config, run],
  )

  const create = useCallback(
    (input: { token: Address; contributor: Address; arbiter: Address; deadline: number; titles: string[]; amounts: bigint[] }) =>
      run('create', async (setDetail) => {
        if (!ESCROW_ADDRESS || !address) throw new Error('Connect your wallet first.')
        const total = input.amounts.reduce((s, a) => s + a, 0n)
        const allowance = await readContract(config, { address: input.token, abi: erc20Abi, functionName: 'allowance', args: [address, ESCROW_ADDRESS], chainId: ARC_CHAIN_ID })
        if (allowance < total) {
          setDetail('Allow the escrow to hold the total')
          await runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: input.token, abi: erc20Abi, functionName: 'approve', args: [ESCROW_ADDRESS!, total], chainId: ARC_CHAIN_ID }))
        }
        setDetail('Confirm the escrow in your wallet')
        return runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, {
            ...fx,
            address: ESCROW_ADDRESS!,
            abi: escrowAbi,
            functionName: 'createEscrow',
            args: [input.token, input.contributor, BigInt(input.deadline), input.amounts, input.titles, input.arbiter],
            chainId: ARC_CHAIN_ID,
          }),
        )
      }),
    [address, config, run],
  )

  const submitProof = useCallback(
    (id: bigint, index: number, proof: string) =>
      run(`submit-${id}-${index}`, async () =>
        runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: ESCROW_ADDRESS!, abi: escrowAbi, functionName: 'submitProof', args: [id, BigInt(index), proof], chainId: ARC_CHAIN_ID })),
      ),
    [config, run],
  )
  const reject = useCallback(
    (id: bigint, index: number, reason: string) =>
      run(`reject-${id}-${index}`, async () =>
        runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: ESCROW_ADDRESS!, abi: escrowAbi, functionName: 'reject', args: [id, BigInt(index), reason], chainId: ARC_CHAIN_ID })),
      ),
    [config, run],
  )
  const resolve = useCallback(
    (id: bigint, index: number, release: boolean) =>
      run(`resolve-${id}-${index}`, async () =>
        runTx(config, ARC_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: ESCROW_ADDRESS!, abi: escrowAbi, functionName: 'resolve', args: [id, BigInt(index), release], chainId: ARC_CHAIN_ID })),
      ),
    [config, run],
  )

  return {
    pending,
    error,
    lastTx,
    dismiss: () => setError(null),
    create,
    submitProof,
    reject,
    resolve,
    approve: (id: bigint, i: number) => call(`approve-${id}-${i}`, 'approve', id, i),
    claim: (id: bigint, i: number) => call(`claim-${id}-${i}`, 'claimAfterTimeout', id, i),
    reclaim: (id: bigint, i: number) => call(`reclaim-${id}-${i}`, 'reclaim', id, i),
    waive: (id: bigint, i: number) => call(`waive-${id}-${i}`, 'waive', id, i),
    expire: (id: bigint, i: number) => call(`expire-${id}-${i}`, 'expire', id, i),
  }
}

/** Number of escrows ever created, for a quick sanity read. */
export function useEscrowCount() {
  return useReadContract({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'escrowCount', chainId: ARC_CHAIN_ID, query: { enabled: !!ESCROW_ADDRESS } })
}
