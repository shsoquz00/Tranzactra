'use client'

import { useCallback, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { erc20Abi, type Hash } from 'viem'
import { useAccount, useConfig, useReadContract } from 'wagmi'
import { readContract, waitForTransactionReceipt, writeContract } from 'wagmi/actions'
import { getFeePlan, isFeeTooLow, type FeeParams } from '@/lib/fees'
import { describeError, ensureChain, isUserRejection } from '@/lib/tx'
import { api } from './api'
import { predictChain } from './chainEnv'
import type { UsdcPrediction } from './types'
import { ESCROW_ERROR_TEXT, escrowAbi } from './usdcAbi'

/* --------------------------------- wallet --------------------------------- */

/** The connected wallet's real USDC balance on the configured chain. Never filled in when it cannot be read. */
export function useUsdcBalance() {
  const { address } = useAccount()
  const config = useConfig()
  const supported = config.chains.some((c) => c.id === predictChain.chainId)
  const query = useReadContract({
    address: predictChain.usdcAddress,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: predictChain.chainId,
    query: { enabled: Boolean(address) && supported, refetchInterval: 10_000 },
  })
  return { raw: query.data, isLoading: query.isLoading, isError: query.isError, refetch: query.refetch, supported }
}

export function useUsdcPredictions(address: string | undefined) {
  return useQuery({
    queryKey: ['predict', 'usdc', 'predictions', address?.toLowerCase()],
    queryFn: ({ signal }) => api<{ predictions: UsdcPrediction[] }>(`/usdc/predictions?address=${address}&limit=100`, { signal }),
    enabled: Boolean(address),
    refetchInterval: 4_000,
    retry: 1,
  })
}

/* -------------------------- transaction flow states ------------------------ */

export type StepStatus = 'idle' | 'wallet' | 'confirming' | 'done' | 'failed'

export interface TxStep {
  key: string
  label: string
  status: StepStatus
  hash?: Hash
  error?: string
}

interface PlannedStep {
  key: string
  label: string
  send: (fees: FeeParams) => Promise<Hash>
}

/** Turns a contract revert into a sentence a player can act on. */
export function friendlyEscrowError(error: unknown): string {
  const text = `${(error as { shortMessage?: string })?.shortMessage ?? ''} ${(error as { message?: string })?.message ?? ''} ${JSON.stringify((error as { cause?: { data?: unknown } })?.cause?.data ?? '')}`
  for (const [name, message] of Object.entries(ESCROW_ERROR_TEXT)) if (text.includes(name)) return message
  return describeError(error)
}

/**
 * Runs transactions one after another and reports each step: waiting for the wallet, confirming (with the
 * transaction hash as soon as the wallet returns it), done, or failed. Hashes come from the wallet, never made up.
 */
export function useTxFlow() {
  const config = useConfig()
  const queryClient = useQueryClient()
  const [steps, setSteps] = useState<TxStep[]>([])
  const [busy, setBusy] = useState(false)

  const patch = (key: string, update: Partial<TxStep>) => setSteps((prev) => prev.map((s) => (s.key === key ? { ...s, ...update } : s)))

  const run = useCallback(
    async (planned: PlannedStep[]): Promise<boolean> => {
      setBusy(true)
      setSteps(planned.map((p) => ({ key: p.key, label: p.label, status: 'idle' })))
      try {
        await ensureChain(config, predictChain.chainId)
        for (const step of planned) {
          patch(step.key, { status: 'wallet' })
          try {
            let hash: Hash
            try {
              hash = await step.send((await getFeePlan(config, predictChain.chainId)).params)
            } catch (error) {
              if (!isFeeTooLow(error)) throw error
              hash = await step.send((await getFeePlan(config, predictChain.chainId, 4n)).params)
            }
            patch(step.key, { status: 'confirming', hash })
            const receipt = await waitForTransactionReceipt(config, { hash, chainId: predictChain.chainId })
            if (receipt.status !== 'success') throw new Error('The transaction reverted onchain.')
            patch(step.key, { status: 'done' })
          } catch (error) {
            patch(step.key, { status: 'failed', error: isUserRejection(error) ? 'Request cancelled in your wallet.' : friendlyEscrowError(error) })
            return false
          }
        }
        return true
      } catch (error) {
        setSteps((prev) => prev.map((s, i) => (i === 0 ? { ...s, status: 'failed', error: isUserRejection(error) ? 'Network switch cancelled.' : describeError(error) } : s)))
        return false
      } finally {
        setBusy(false)
        void queryClient.invalidateQueries({ queryKey: ['predict'] })
        void queryClient.invalidateQueries({ queryKey: ['readContract'] })
      }
    },
    [config, queryClient],
  )

  return { steps, busy, run, reset: () => setSteps([]) }
}

/* --------------------------------- actions --------------------------------- */

export function useUsdcActions() {
  const config = useConfig()
  const { address } = useAccount()
  const flow = useTxFlow()
  const escrow = predictChain.escrowAddress

  /** Approve the exact stake if the allowance is short, then stake. */
  const place = useCallback(
    async (args: { lane: number; idx: number; side: 1 | 2; amount: bigint }) => {
      if (!escrow || !address) return false
      const allowance = await readContract(config, { address: predictChain.usdcAddress, abi: erc20Abi, functionName: 'allowance', args: [address, escrow], chainId: predictChain.chainId }).catch(() => 0n)
      const steps: PlannedStep[] = []
      if (allowance < args.amount) {
        steps.push({
          key: 'approve',
          label: 'Approve USDC',
          send: (fees) => writeContract(config, { ...fees, address: predictChain.usdcAddress, abi: erc20Abi, functionName: 'approve', args: [escrow, args.amount], chainId: predictChain.chainId }),
        })
      }
      steps.push({
        key: 'predict',
        label: args.side === 1 ? 'Stake on UP' : 'Stake on DOWN',
        send: (fees) => writeContract(config, { ...fees, address: escrow, abi: escrowAbi, functionName: 'predict', args: [args.lane, BigInt(args.idx), args.side, args.amount], chainId: predictChain.chainId }),
      })
      return flow.run(steps)
    },
    [address, config, escrow, flow],
  )

  /** Claim a win or a refund. A stale round is unlocked first, which anyone may do. */
  const claim = useCallback(
    async (args: { lane: number; idx: number; unlockStale?: boolean }) => {
      if (!escrow) return false
      const steps: PlannedStep[] = []
      if (args.unlockStale) {
        steps.push({
          key: 'unlock',
          label: 'Unlock refunds',
          send: (fees) => writeContract(config, { ...fees, address: escrow, abi: escrowAbi, functionName: 'refundStale', args: [args.lane, BigInt(args.idx)], chainId: predictChain.chainId }),
        })
      }
      steps.push({
        key: 'claim',
        label: 'Claim USDC',
        send: (fees) => writeContract(config, { ...fees, address: escrow, abi: escrowAbi, functionName: 'claim', args: [args.lane, BigInt(args.idx)], chainId: predictChain.chainId }),
      })
      return flow.run(steps)
    },
    [config, escrow, flow],
  )

  return { ...flow, place, claim }
}
