'use client'

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AppKit, BridgeParams } from '@circle-fin/app-kit'
import type { Hex } from 'viem'
import { useAccount, useConfig } from 'wagmi'
import { createKitAdapter, getAppKit } from '@/lib/kit'
import { U_DECIMALS, patchURecord, upsertURecord, type RouteMode, type UChain, type UToken } from '@/lib/universal'
import { describeError, ensureChain, isUserRejection } from '@/lib/tx'
import { parseUnitsExact } from '@/onchain-money'

type BridgeChainName = BridgeParams['from']['chain']
type SwapChainName = Parameters<InstanceType<typeof AppKit>['estimateSwap']>[0]['from']['chain']

export interface UPlan {
  mode: Extract<RouteMode, 'swap' | 'bridge'>
  from: UChain
  to: UChain
  tokenIn: UToken
  tokenOut: UToken
  /** Human-readable amount, for example "12.5". */
  amount: string
  slippageBps: number
  speed: 'fast' | 'standard'
  source: 'page' | 'agent'
}

export interface UFee {
  type: string
  amount: string | null
  token: string
}

export interface UQuote {
  output: string
  outputToken: string
  minOutput?: string
  fees: UFee[]
  provider?: string
  /** USDC bridges: Circle delivers on the destination (`forwarder`), or your wallet mints there (`wallet`). */
  claimMode?: 'forwarder' | 'wallet'
}

const speedOf = (speed: 'fast' | 'standard') => (speed === 'fast' ? 'FAST' : 'SLOW')

/** Whether the quote failure means Circle does not list this route, as opposed to a transient error. */
const isUnsupported = (error: unknown) => {
  const name = (error as { name?: string } | null)?.name
  return name === 'INPUT_UNSUPPORTED_ROUTE' || name === 'INPUT_VALIDATION_FAILED'
}

/** Read-only price and fee quote for a plan. The wallet must be on the source chain, as Circle's kit requires. */
export function useUniversalQuote(plan: UPlan | undefined, enabled: boolean) {
  const { connector, address } = useAccount()
  const query = useQuery({
    queryKey: ['universal-quote', address, plan?.mode, plan?.from.chainId, plan?.to.chainId, plan?.tokenIn, plan?.tokenOut, plan?.amount, plan?.slippageBps, plan?.speed],
    enabled: enabled && !!plan && !!connector && !!address && Number(plan.amount) > 0,
    retry: false,
    staleTime: 20_000,
    queryFn: async (): Promise<UQuote> => {
      if (!plan || !connector || !address) throw new Error('Connect your wallet first.')
      const adapter = await createKitAdapter(connector)
      const { kit, TransferSpeed } = await getAppKit()

      if (plan.mode === 'swap') {
        const estimate = await kit.estimateSwap({
          from: { adapter, chain: plan.from.kitChain as SwapChainName },
          tokenIn: plan.tokenIn,
          tokenOut: plan.tokenOut,
          amountIn: plan.amount,
          config: { slippageBps: plan.slippageBps },
        })
        const route = estimate.route as { provider?: string } | undefined
        return {
          output: estimate.estimatedOutput.amount,
          outputToken: estimate.estimatedOutput.token,
          minOutput: estimate.stopLimit.amount,
          fees: (estimate.fees ?? []).map((f) => ({ type: f.type, amount: f.amount, token: f.token })),
          provider: route?.provider,
        }
      }

      const config = { transferSpeed: TransferSpeed[speedOf(plan.speed)] }
      const base = { amount: plan.amount, token: plan.tokenIn, config } as const
      const from = { adapter, chain: plan.from.kitChain as BridgeChainName }
      // USDC: let Circle deliver on the destination when it can, so one signature is enough. EURC is relayed natively.
      if (plan.tokenIn === 'USDC') {
        try {
          const estimate = await kit.estimateBridge({ ...base, from, to: { chain: plan.to.kitChain as BridgeChainName, recipientAddress: address, useForwarder: true } })
          return { output: plan.amount, outputToken: plan.tokenOut, fees: estimate.fees.map((f) => ({ type: f.type, amount: f.amount, token: f.token })), claimMode: 'forwarder' }
        } catch (error) {
          if (!isUnsupported(error)) throw error
        }
      }
      const estimate = await kit.estimateBridge({ ...base, from, to: { adapter, chain: plan.to.kitChain as BridgeChainName } })
      return { output: plan.amount, outputToken: plan.tokenOut, fees: estimate.fees.map((f) => ({ type: f.type, amount: f.amount, token: f.token })), claimMode: plan.tokenIn === 'USDC' ? 'wallet' : undefined }
    },
  })
  const unsupported = isUnsupported(query.error)
  return {
    quote: query.data,
    isLoading: query.isFetching,
    unsupported,
    error: query.error && !unsupported ? describeError(query.error) : undefined,
  }
}

export interface UState {
  step: 'idle' | 'working' | 'done' | 'error'
  detail?: string
  error?: string
  tx?: Hex
  explorerUrl?: string
  amountOut?: string
}

/** Runs a swap or a bridge. It only ever starts from an explicit call, which the UI ties to a confirm click. */
export function useUniversalExecute() {
  const config = useConfig()
  const { address, connector } = useAccount()
  const [state, setState] = useState<UState>({ step: 'idle' })
  const reset = useCallback(() => setState({ step: 'idle' }), [])

  const run = useCallback(
    async (plan: UPlan, claimMode: 'forwarder' | 'wallet' = 'forwarder'): Promise<boolean> => {
      if (!address || !connector) return false
      const raw = parseUnitsExact(plan.amount, U_DECIMALS)
      const trace: { tx?: Hex } = {}
      const base = {
        account: address,
        kind: plan.mode,
        fromChainId: plan.from.chainId,
        toChainId: plan.to.chainId,
        tokenIn: plan.tokenIn,
        tokenOut: plan.tokenOut,
        amountIn: raw.toString(),
        source: plan.source,
      } as const
      setState({ step: 'working', detail: `Switching to ${plan.from.name}` })
      try {
        await ensureChain(config, plan.from.chainId)
        const adapter = await createKitAdapter(connector)
        const { kit, TransferSpeed } = await getAppKit()

        if (plan.mode === 'swap') {
          setState({ step: 'working', detail: 'Confirm the swap in your wallet' })
          const result = await kit.swap({
            from: { adapter, chain: plan.from.kitChain as SwapChainName },
            tokenIn: plan.tokenIn,
            tokenOut: plan.tokenOut,
            amountIn: plan.amount,
            config: { slippageBps: plan.slippageBps },
          })
          const tx = result.txHash as Hex
          const done = result.progress.status === 'DONE'
          upsertURecord({ ...base, id: tx, status: done ? 'completed' : 'pending', tx, explorerUrl: result.explorerUrl, amountOut: result.amountOut, createdAt: Date.now() })
          setState({ step: 'done', tx, explorerUrl: result.explorerUrl, amountOut: result.amountOut })
          return true
        }

        const onEvent = (payload: unknown) => {
          const p = payload as { method?: string; values?: { txHash?: string; transactionHash?: string } }
          const hash = (p.values?.txHash ?? p.values?.transactionHash) as Hex | undefined
          const method = p.method ?? ''
          if (method.includes('approve')) setState((s) => ({ ...s, step: 'working', detail: 'Approving USDC in your wallet' }))
          else if ((method.includes('burn') || method.includes('transfer')) && !method.includes('Attestation')) {
            if (hash && !trace.tx) {
              trace.tx = hash
              upsertURecord({ ...base, id: hash, status: 'pending', tx: hash, createdAt: Date.now() })
            }
            setState((s) => ({ ...s, step: 'working', detail: 'Sent. Waiting for Circle to attest the transfer', tx: hash ?? s.tx }))
          } else if (method.includes('fetchAttestation')) setState((s) => ({ ...s, step: 'working', detail: 'Circle is delivering on the destination chain' }))
        }
        kit.on('*', onEvent)
        try {
          setState({ step: 'working', detail: `Confirm the transfer in your wallet` })
          const toParams: BridgeParams['to'] =
            plan.tokenIn === 'USDC' && claimMode === 'forwarder'
              ? { chain: plan.to.kitChain as BridgeChainName, recipientAddress: address, useForwarder: true }
              : { adapter, chain: plan.to.kitChain as BridgeChainName }
          const result = await kit.bridge({
            from: { adapter, chain: plan.from.kitChain as BridgeChainName },
            to: toParams,
            amount: plan.amount,
            token: plan.tokenIn,
            config: { transferSpeed: TransferSpeed[speedOf(plan.speed)] },
          })
          const stepTx = (name: string) => result.steps.find((s) => s.name === name)?.txHash as Hex | undefined
          const tx = trace.tx ?? stepTx('burn') ?? stepTx('transfer')
          if (result.state !== 'success') throw new Error(result.steps.find((s) => s.state === 'error')?.errorMessage ?? 'The transfer did not complete.')
          if (tx) {
            upsertURecord({ ...base, id: tx, status: 'completed', tx, amountOut: raw.toString(), createdAt: Date.now() })
            patchURecord(address, tx, { status: 'completed' })
          }
          setState({ step: 'done', tx })
          return true
        } finally {
          kit.off('*', onEvent)
        }
      } catch (error) {
        if (trace.tx) patchURecord(address, trace.tx, { status: 'failed' })
        setState(isUserRejection(error) ? { step: 'idle' } : { step: 'error', error: describeError(error), tx: trace.tx })
        return false
      }
    },
    [address, connector, config],
  )

  return { state, run, reset }
}
