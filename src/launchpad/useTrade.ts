'use client'

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BaseError, ContractFunctionRevertedError, erc20Abi, type Address, type Hex } from 'viem'
import { useAccount, useConfig } from 'wagmi'
import { getPublicClient, readContract, writeContract } from 'wagmi/actions'
import { bufferedGas } from '@/lib/fees'
import { describeError, isUserRejection, runTx } from '@/lib/tx'
import { ERROR_TEXT, LAUNCHPAD, LAUNCHPAD_CHAIN_ID, USDC_ADDRESS, launchpadAbi } from './chain'

export const DEADLINE_SECONDS = 20 * 60

/** A launchpad revert becomes a plain sentence; anything else falls back to the general wallet and network messages. */
export function describeLaunchpadError(error: unknown): string {
  if (error instanceof BaseError) {
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError)
    const name = revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined
    if (name && ERROR_TEXT[name]) return ERROR_TEXT[name]
  }
  return describeError(error)
}

export type Side = 'buy' | 'sell'
export interface Quote {
  /** What the user pays: USDC for a buy, tokens for a sell (raw units). */
  pay: bigint
  /** What the user receives: tokens for a buy, USDC for a sell (raw units). */
  receive: bigint
  fee: bigint
  /** This buy empties the curve and moves the coin to its pool. */
  graduates: boolean
}

/** Live price from the contract's own quote functions, so the number shown is the number that executes. */
export function useQuote(token: string, side: Side, amount: bigint | null, graduated: boolean) {
  const config = useConfig()
  return useQuery({
    queryKey: ['lp-quote', token, side, amount?.toString(), graduated],
    enabled: !!LAUNCHPAD && amount !== null && amount > 0n,
    staleTime: 2_000,
    refetchInterval: 4_000,
    retry: 0,
    queryFn: async (): Promise<Quote> => {
      const args = { address: LAUNCHPAD as Address, abi: launchpadAbi, chainId: LAUNCHPAD_CHAIN_ID } as const
      const amt = amount as bigint
      if (side === 'buy' && !graduated) {
        const [used, out, fee, graduates] = await readContract(config, { ...args, functionName: 'quoteBuy', args: [token as Address, amt] })
        return { pay: used, receive: out, fee, graduates }
      }
      if (side === 'buy') return { pay: amt, receive: await readContract(config, { ...args, functionName: 'poolQuoteBuy', args: [token as Address, amt] }), fee: 0n, graduates: false }
      if (!graduated) {
        const [out, fee] = await readContract(config, { ...args, functionName: 'quoteSell', args: [token as Address, amt] })
        return { pay: amt, receive: out, fee, graduates: false }
      }
      return { pay: amt, receive: await readContract(config, { ...args, functionName: 'poolQuoteSell', args: [token as Address, amt] }), fee: 0n, graduates: false }
    },
  })
}

export interface TradeState {
  step: 'idle' | 'working' | 'done' | 'error'
  detail?: string
  error?: string
  tx?: Hex
}

/** Approves the exact amount, dry-runs the trade, then signs it. The minimum received comes from the user's slippage setting. */
export function useTrade(onSettled?: () => void) {
  const config = useConfig()
  const { address } = useAccount()
  const [state, setState] = useState<TradeState>({ step: 'idle' })

  const run = useCallback(
    async (p: { token: string; side: Side; graduated: boolean; amount: bigint; minOut: bigint }): Promise<boolean> => {
      if (!address || !LAUNCHPAD) return false
      const lp: Address = LAUNCHPAD
      try {
        const spendToken = (p.side === 'buy' ? USDC_ADDRESS : p.token) as Address
        setState({ step: 'working', detail: 'Checking your balance' })
        const [balance, allowance] = await Promise.all([
          readContract(config, { address: spendToken, abi: erc20Abi, functionName: 'balanceOf', args: [address], chainId: LAUNCHPAD_CHAIN_ID }),
          readContract(config, { address: spendToken, abi: erc20Abi, functionName: 'allowance', args: [address, lp], chainId: LAUNCHPAD_CHAIN_ID }),
        ])
        if (balance < p.amount) throw new Error(p.side === 'buy' ? 'You do not have enough USDC for this buy.' : 'You do not hold that many tokens.')
        if (allowance < p.amount) {
          setState({ step: 'working', detail: `Approve ${p.side === 'buy' ? 'USDC' : 'the token'} in your wallet (exactly this amount)` })
          await runTx(config, LAUNCHPAD_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: spendToken, abi: erc20Abi, functionName: 'approve', args: [lp, p.amount], chainId: LAUNCHPAD_CHAIN_ID }))
        }
        const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS)
        const functionName = p.side === 'buy' ? (p.graduated ? 'poolBuy' : 'buy') : p.graduated ? 'poolSell' : 'sell'
        const call = { address: lp, abi: launchpadAbi, functionName, args: [p.token as Address, p.amount, p.minOut, deadline] } as const
        const client = getPublicClient(config, { chainId: LAUNCHPAD_CHAIN_ID })
        setState({ step: 'working', detail: 'Checking the trade before you sign' })
        // A trade that would revert (price moved, early buy limit) is caught here without costing gas.
        await client?.simulateContract({ ...call, account: address })
        setState({ step: 'working', detail: 'Confirm the trade in your wallet' })
        const tx = await runTx(config, LAUNCHPAD_CHAIN_ID, async (fx) => {
          const gas = await bufferedGas(() => client!.estimateContractGas({ ...call, account: address }))
          return writeContract(config, { ...fx, ...call, gas, chainId: LAUNCHPAD_CHAIN_ID })
        })
        setState({ step: 'done', tx })
        onSettled?.()
        return true
      } catch (error) {
        setState(isUserRejection(error) ? { step: 'idle' } : { step: 'error', error: error instanceof Error && !(error instanceof BaseError) ? error.message : describeLaunchpadError(error) })
        return false
      }
    },
    [address, config, onSettled],
  )

  const reset = useCallback(() => setState({ step: 'idle' }), [])
  return { state, run, reset }
}
