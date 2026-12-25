'use client'

import { useCallback, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { erc20Abi, type Hex } from 'viem'
import { useAccount, useConfig, usePublicClient } from 'wagmi'
import { getBalance, getPublicClient, readContract, writeContract } from 'wagmi/actions'
import { bufferedGas } from '@/lib/fees'
import { patchRecord, destOf, type BridgeRecord } from '@/lib/history'
import { getBridgeChain } from '@/lib/networks'
import { REFUEL_SLIPPAGE_BPS, buildRefuelCalls, quoteRefuel, refuelAmount, type RefuelQuote } from '@/lib/refuel'
import { DEADLINE_SECONDS, UNISWAP_LOCKED, UNISWAP_NOT_READY, getDeployment, minReceived, routerAbi } from '@/lib/uniswap'
import { describeError, ensureChain, isUserRejection, runTx } from '@/lib/tx'

type QuoteClientArg = Parameters<typeof quoteRefuel>[0]

/** Live price for turning `amountIn` USDC into native gas on a chain. undefined: not asked; null: no Uniswap pool with liquidity. */
export function useRefuelQuote(chainId: number, amountIn: bigint | null) {
  const client = usePublicClient({ chainId })
  const dep = getDeployment(chainId)
  const chain = getBridgeChain(chainId)
  // Wait for the amount to settle so typing does not fire a quote per keystroke.
  const [settled, setSettled] = useState(amountIn)
  useEffect(() => {
    const t = setTimeout(() => setSettled(amountIn), 500)
    return () => clearTimeout(t)
  }, [amountIn])

  const query = useQuery({
    queryKey: ['refuel-quote', chainId, settled?.toString()],
    enabled: !!client && !!dep && !!chain && settled !== null && settled > 0n,
    staleTime: 15_000,
    retry: 0,
    queryFn: (): Promise<RefuelQuote | null> => quoteRefuel(client as unknown as QuoteClientArg, dep!, chain!.usdc, settled!),
  })
  return { quote: query.data, isLoading: !!dep && query.isLoading, available: !!dep && !!chain }
}

export interface RefuelState {
  step: 'idle' | 'working' | 'done' | 'error'
  detail?: string
  error?: string
  recordId?: Hex
  tx?: Hex
}

/** The post-arrival step: swap part of the arrived USDC into native gas and unwrap it to your wallet. */
export function useRefuel() {
  const config = useConfig()
  const { address } = useAccount()
  const [state, setState] = useState<RefuelState>({ step: 'idle' })

  const run = useCallback(
    async (record: BridgeRecord, nowMs: number): Promise<boolean> => {
      if (!address || !record.refuel || record.refuel.done) return false
      const dest = getBridgeChain(destOf(record))
      const dep = dest && getDeployment(dest.chainId)
      if (!dest || !dep) {
        setState({ step: 'error', recordId: record.id, error: UNISWAP_LOCKED ? `${UNISWAP_NOT_READY} The gas top-up uses it, so it is locked too.` : 'Refuel is not available on this chain.' })
        return false
      }
      try {
        setState({ step: 'working', recordId: record.id, detail: `Switching to ${dest.name}` })
        await ensureChain(config, dest.chainId)

        const native = await getBalance(config, { address, chainId: dest.chainId })
        if (native.value === 0n) throw new Error(`Your wallet has no ${dest.nativeSymbol} on ${dest.name} to pay for this step. Get a little ${dest.nativeSymbol} first, then try again.`)

        const amountIn = refuelAmount(BigInt(record.amount), record.refuel.bps)
        if (amountIn === 0n) throw new Error('The refuel amount is too small.')
        const usdcBalance = await readContract(config, { address: dest.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [address], chainId: dest.chainId })
        if (usdcBalance < amountIn) throw new Error(`You hold less than ${dest.name} needs for this step. Claim the transfer first.`)

        const client = getPublicClient(config, { chainId: dest.chainId })
        const quote = await quoteRefuel(client as unknown as QuoteClientArg, dep, dest.usdc, amountIn)
        if (!quote) throw new Error(`No Uniswap pool with liquidity for USDC and ${dest.nativeSymbol} on ${dest.name} right now.`)
        const minGasOut = minReceived(quote.gasOut, REFUEL_SLIPPAGE_BPS)

        const allowance = await readContract(config, { address: dest.usdc, abi: erc20Abi, functionName: 'allowance', args: [address, dep.router], chainId: dest.chainId })
        if (allowance < amountIn) {
          setState({ step: 'working', recordId: record.id, detail: 'Approve the USDC for the swap in your wallet' })
          await runTx(config, dest.chainId, (fx) =>
            writeContract(config, { ...fx, address: dest.usdc, abi: erc20Abi, functionName: 'approve', args: [dep.router, amountIn], chainId: dest.chainId }),
          )
        }

        setState({ step: 'working', recordId: record.id, detail: 'Confirm the swap in your wallet' })
        const data = buildRefuelCalls({ usdc: dest.usdc, weth: dep.weth, fee: quote.fee, amountIn, minGasOut, recipient: address })
        const deadline = BigInt(Math.floor(nowMs / 1000) + DEADLINE_SECONDS)
        const call = { address: dep.router, abi: routerAbi, functionName: 'multicall', args: [deadline, data] } as const
        // Dry-run first: a swap that cannot meet its minimum fails here, before anything is signed.
        await client!.simulateContract({ ...call, account: address })
        const tx = await runTx(config, dest.chainId, async (fx) => {
          const gas = await bufferedGas(() => client!.estimateContractGas({ ...call, account: address }))
          return writeContract(config, { ...fx, ...call, gas, chainId: dest.chainId })
        })
        patchRecord(address, record.id, { refuel: { ...record.refuel, done: true, tx } })
        setState({ step: 'done', recordId: record.id, tx })
        return true
      } catch (error) {
        setState(isUserRejection(error) ? { step: 'idle' } : { step: 'error', recordId: record.id, error: describeError(error) })
        return false
      }
    },
    [address, config],
  )

  return { state, run, reset: useCallback(() => setState({ step: 'idle' }), []) }
}
