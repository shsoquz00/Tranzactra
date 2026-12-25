'use client'

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { erc20Abi, parseEventLogs, type Address, type Hex } from 'viem'
import { useAccount, useConfig, usePublicClient } from 'wagmi'
import { getPublicClient, readContract, writeContract } from 'wagmi/actions'
import { batchPaymentAbi } from '@/lib/abis'
import { bufferedGas, planFees, type FeeClient } from '@/lib/fees'
import { ARC, ARC_CHAIN_ID, BATCH_PAYMENT_ADDRESS } from '@/lib/networks'
import { describeError, isUserRejection, runTx } from '@/lib/tx'
import { Amount, gasTokenToUsdc } from '@/onchain-money'

export type BatchStep = 'idle' | 'approve' | 'send' | 'done' | 'error'

export interface BatchResult {
  tx: Hex
  paid: number
  total: bigint
  skipped: Array<{ recipient: Address; amount: bigint }>
}

export interface BatchState {
  step: BatchStep
  detail?: string
  error?: string
  result?: BatchResult
}

export interface BatchRequest {
  token: Address
  recipients: Address[]
  amounts: bigint[]
  /** false: all-or-nothing. true: skip recipients that cannot receive and report them. */
  skipFailed: boolean
}

// Planning figures for the gas estimate shown before sending; the real limit comes from the node at send time.
const BASE_GAS = 60_000n
const PER_RECIPIENT_GAS = 65_000n
const APPROVE_GAS = 60_000n

/** Estimated network fee for a batch, in USDC (the gas token on Arc), at the current base fee plus tip. */
export function useBatchGas(count: number) {
  const client = usePublicClient({ chainId: ARC_CHAIN_ID })
  const query = useQuery({
    queryKey: ['batch-gas', count],
    enabled: !!client && count > 0,
    refetchInterval: 30_000,
    queryFn: async () => {
      const plan = await planFees(client as unknown as FeeClient)
      if (plan.expectedPerGas === undefined) return undefined
      const units = BASE_GAS + APPROVE_GAS + PER_RECIPIENT_GAS * BigInt(count)
      return gasTokenToUsdc(ARC_CHAIN_ID, Amount.fromRaw(plan.expectedPerGas * units, ARC.nativeDecimals)).raw
    },
  })
  return { usdc: query.data, isLoading: query.isLoading }
}

/** Approve the batch contract for the total, then pay every recipient in one transaction on Arc Testnet. */
export function useBatchPayment() {
  const config = useConfig()
  const { address } = useAccount()
  const [state, setState] = useState<BatchState>({ step: 'idle' })
  const reset = useCallback(() => setState({ step: 'idle' }), [])

  const execute = useCallback(
    async ({ token, recipients, amounts, skipFailed }: BatchRequest): Promise<BatchResult | null> => {
      if (!address || !BATCH_PAYMENT_ADDRESS) return null
      const batch = BATCH_PAYMENT_ADDRESS
      const total = amounts.reduce((sum, a) => sum + a, 0n)
      try {
        setState({ step: 'approve', detail: 'Checking allowance' })
        const allowance = await readContract(config, {
          address: token,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [address, batch],
          chainId: ARC_CHAIN_ID,
        })
        if (allowance < total) {
          setState({ step: 'approve', detail: 'Approve the total in your wallet' })
          await runTx(config, ARC_CHAIN_ID, (fx) =>
            writeContract(config, { ...fx, address: token, abi: erc20Abi, functionName: 'approve', args: [batch, total], chainId: ARC_CHAIN_ID }),
          )
        }

        setState({ step: 'send', detail: 'Confirm the batch in your wallet' })
        const call = { address: batch, abi: batchPaymentAbi, functionName: 'batchTransfer', args: [token, recipients, amounts, skipFailed] } as const
        const tx = await runTx(config, ARC_CHAIN_ID, async (fx) => {
          const client = getPublicClient(config, { chainId: ARC_CHAIN_ID })
          const gas = await bufferedGas(() => client!.estimateContractGas({ ...call, account: address }))
          return writeContract(config, { ...fx, ...call, gas, chainId: ARC_CHAIN_ID })
        })

        const receipt = await getPublicClient(config, { chainId: ARC_CHAIN_ID })!.getTransactionReceipt({ hash: tx })
        const events = parseEventLogs({ abi: batchPaymentAbi, logs: receipt.logs, eventName: ['BatchSent', 'TransferSkipped'] })
        const sent = events.find((e) => e.eventName === 'BatchSent')
        const skipped = events.flatMap((e) => (e.eventName === 'TransferSkipped' ? [{ recipient: e.args.recipient, amount: e.args.amount }] : []))
        const result: BatchResult = {
          tx,
          paid: sent?.eventName === 'BatchSent' ? Number(sent.args.paid) : recipients.length - skipped.length,
          total: sent?.eventName === 'BatchSent' ? sent.args.total : total,
          skipped,
        }
        setState({ step: 'done', result })
        return result
      } catch (error) {
        setState(isUserRejection(error) ? { step: 'idle' } : { step: 'error', error: describeError(error) })
        return null
      }
    },
    [address, config],
  )

  return { state, execute, reset }
}
