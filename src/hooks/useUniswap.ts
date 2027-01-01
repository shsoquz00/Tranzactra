'use client'

import { useCallback, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { encodeFunctionData, erc20Abi, zeroAddress, type Hex, type PublicClient } from 'viem'
import { useAccount, useConfig } from 'wagmi'
import { getPublicClient, readContract, writeContract } from 'wagmi/actions'
import { FEE_TIERS, factoryAbi, getDeployment, poolAbi, quoterAbi, routerAbi, verifyDeployment, type DeploymentCheck, type UniToken } from '@/lib/uniswap'
import { bufferedGas } from '@/lib/fees'
import { reportActivity } from '@/lib/report'
import { describeError, isUserRejection, runTx } from '@/lib/tx'
import { withTimeout } from '@/lib/withTimeout'

/** One address check per chain per page load: a passing result is reused, a failing one is tried again next time. */
const deploymentChecks = new Map<number, Promise<DeploymentCheck>>()

function checkedDeployment(chainId: number, client: PublicClient | undefined): Promise<DeploymentCheck> {
  const dep = getDeployment(chainId)
  if (!dep || !client) return Promise.resolve({ ok: false, reason: 'Uniswap is not set up for this network.' })
  const cached = deploymentChecks.get(chainId)
  if (cached) return cached
  const pending = verifyDeployment(client, dep).then((check) => {
    if (!check.ok) deploymentChecks.delete(chainId)
    return check
  })
  deploymentChecks.set(chainId, pending)
  return pending
}

/** Whether the configured Uniswap addresses on this chain belong together (router, quoter, factory and WETH agree). */
export function useDeploymentCheck(chainId: number) {
  const config = useConfig()
  return useQuery({
    queryKey: ['uniswap-deployment-check', chainId],
    enabled: !!getDeployment(chainId),
    staleTime: 60_000,
    retry: 0,
    queryFn: () => checkedDeployment(chainId, getPublicClient(config, { chainId }) as PublicClient | undefined),
  })
}

export interface LegInput {
  tokenIn: UniToken
  tokenOut: UniToken
  amountIn: bigint
}

export interface LegQuote {
  /** Pool fee tier with the best price. */
  fee: number
  amountOut: bigint
  /** Every pool that answered, best first. */
  pools: ReadonlyArray<{ fee: number; amountOut: bigint }>
}

/** Live price for each leg: asks every fee tier's pool through Uniswap's QuoterV2 and keeps the best. `null` means no pool with liquidity. */
export function useLegQuotes(chainId: number, legs: ReadonlyArray<LegInput | undefined>) {
  const config = useConfig()
  return useQueries({
    queries: legs.map((leg) => ({
      queryKey: ['uniswap-quote', chainId, leg?.tokenIn.address, leg?.tokenOut.address, leg?.amountIn.toString()],
      enabled: !!leg && leg.amountIn > 0n && leg.tokenIn.address !== leg.tokenOut.address,
      refetchInterval: 15_000,
      staleTime: 5_000,
      retry: 0,
      queryFn: async (): Promise<LegQuote | null> => {
        const dep = getDeployment(chainId)
        const client = getPublicClient(config, { chainId: chainId })
        if (!dep || !client || !leg) return null
        const check = await checkedDeployment(chainId, client)
        if (!check.ok) throw new Error(check.reason)
        const answers = await Promise.all(
          FEE_TIERS.map(async (fee) => {
            try {
              const pool = await withTimeout(client.readContract({ address: dep.factory, abi: factoryAbi, functionName: 'getPool', args: [leg.tokenIn.address, leg.tokenOut.address, fee] }), 12_000)
              if (pool === zeroAddress) return undefined
              const liquidity = await withTimeout(client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' }), 12_000)
              if (liquidity === 0n) return undefined
              const { result } = await withTimeout(
                client.simulateContract({
                  address: dep.quoter,
                  abi: quoterAbi,
                  functionName: 'quoteExactInputSingle',
                  args: [{ tokenIn: leg.tokenIn.address, tokenOut: leg.tokenOut.address, amountIn: leg.amountIn, fee, sqrtPriceLimitX96: 0n }],
                }),
                12_000,
              )
              return { fee, amountOut: result[0] }
            } catch {
              return undefined
            }
          }),
        )
        const pools: Array<{ fee: number; amountOut: bigint }> = []
        for (const answer of answers) if (answer && answer.amountOut > 0n) pools.push(answer)
        pools.sort((x, y) => (y.amountOut > x.amountOut ? 1 : y.amountOut < x.amountOut ? -1 : 0))
        return pools.length > 0 ? { fee: pools[0].fee, amountOut: pools[0].amountOut, pools } : null
      },
    })),
  })
}

export interface SwapLeg extends LegInput {
  fee: number
  /** Lowest output the swap may give; below this the whole transaction reverts. */
  minOut: bigint
}

export interface SwapState {
  step: 'idle' | 'working' | 'done' | 'error'
  detail?: string
  error?: string
  tx?: Hex
  chainId?: number
}

/** Approves exactly what the swaps need, then runs every leg through SwapRouter02 in one multicall with a deadline. */
export function useUniswapSwap(onSettled?: () => void) {
  const config = useConfig()
  const { address } = useAccount()
  const [state, setState] = useState<SwapState>({ step: 'idle' })

  const run = useCallback(
    async (chainId: number, legs: readonly SwapLeg[], deadline: bigint): Promise<boolean> => {
      const dep = getDeployment(chainId)
      if (!address || !dep) return false
      try {
        // 0. The configured addresses must belong together before anything is approved or signed.
        setState({ step: 'working', detail: 'Checking the Uniswap contracts' })
        const check = await checkedDeployment(chainId, getPublicClient(config, { chainId }))
        if (!check.ok) throw new Error(check.reason)

        // 1. Allowances: one exact-amount approval per input token, never unlimited.
        const needs = new Map<string, { token: UniToken; total: bigint }>()
        for (const leg of legs) {
          const key = leg.tokenIn.address.toLowerCase()
          const entry = needs.get(key)
          needs.set(key, { token: leg.tokenIn, total: (entry?.total ?? 0n) + leg.amountIn })
        }
        for (const { token, total } of needs.values()) {
          setState({ step: 'working', detail: `Checking your ${token.symbol} balance` })
          const [balance, allowance] = await Promise.all([
            readContract(config, { address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: [address], chainId: chainId }),
            readContract(config, { address: token.address, abi: erc20Abi, functionName: 'allowance', args: [address, dep.router], chainId: chainId }),
          ])
          if (balance < total) throw new Error(`You do not have enough ${token.symbol} for this swap.`)
          if (allowance < total) {
            setState({ step: 'working', detail: `Approve ${token.symbol} for the router in your wallet` })
            await runTx(config, chainId, (fx) => writeContract(config, { ...fx, address: token.address, abi: erc20Abi, functionName: 'approve', args: [dep.router, total], chainId: chainId }))
          }
        }

        // 2. Swaps: the recipient is always your own wallet.
        const data = legs.map((leg) =>
          encodeFunctionData({
            abi: routerAbi,
            functionName: 'exactInputSingle',
            args: [{ tokenIn: leg.tokenIn.address, tokenOut: leg.tokenOut.address, fee: leg.fee, recipient: address, amountIn: leg.amountIn, amountOutMinimum: leg.minOut, sqrtPriceLimitX96: 0n }],
          }),
        )
        const call = { address: dep.router, abi: routerAbi, functionName: 'multicall', args: [deadline, data] } as const
        const client = getPublicClient(config, { chainId: chainId })
        setState({ step: 'working', detail: 'Checking the swap before you sign' })
        // Dry run first: a swap that would revert (price moved, pool drained) is caught here without costing gas.
        await client?.simulateContract({ ...call, account: address })
        setState({ step: 'working', detail: legs.length > 1 ? `Confirm the ${legs.length} swaps in your wallet` : 'Confirm the swap in your wallet' })
        const tx = await runTx(config, chainId, async (fx) => {
          const gas = await bufferedGas(() => client!.estimateContractGas({ ...call, account: address }))
          return writeContract(config, { ...fx, ...call, gas, chainId: chainId })
        })
        setState({ step: 'done', tx, chainId })
        reportActivity('swap', chainId, tx, address)
        onSettled?.()
        return true
      } catch (error) {
        setState(isUserRejection(error) ? { step: 'idle' } : { step: 'error', error: describeError(error) })
        return false
      }
    },
    [address, config, onSettled],
  )

  const reset = useCallback(() => setState({ step: 'idle' }), [])
  return { state, run, reset }
}
