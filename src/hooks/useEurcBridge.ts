'use client'

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { BridgeParams } from '@circle-fin/app-kit'
import type { Hex } from 'viem'
import { useAccount } from 'wagmi'
import { patchRecord, upsertRecord } from '@/lib/history'
import { createKitAdapter, getAppKit } from '@/lib/kit'
import { STABLE_DECIMALS, type BridgeChain } from '@/lib/networks'
import { describeError, isUserRejection } from '@/lib/tx'
import { parseUnitsExact } from '@/onchain-money'

export type EurcStep = 'idle' | 'approve' | 'transfer' | 'attestation' | 'forward' | 'done' | 'error'

export interface EurcState {
  step: EurcStep
  error?: string
  transferTx?: Hex
  forwardTx?: Hex
  from?: number
  to?: number
}

export interface EurcRequest {
  from: BridgeChain
  to: BridgeChain
  /** Human-readable amount, for example "12.5". */
  amount: string
  speed: 'fast' | 'standard'
}

type Chain = BridgeParams['from']['chain']

const speedOf = (speed: 'fast' | 'standard') => (speed === 'fast' ? 'FAST' : 'SLOW')

/** Fee quote for an EURC route. `unsupported` is set when Circle's registry lacks the route. */
export function useEurcQuote(from: BridgeChain, to: BridgeChain, amountText: string, speed: 'fast' | 'standard', enabled: boolean) {
  const { connector } = useAccount()
  const query = useQuery({
    queryKey: ['eurc-quote', from.chainId, to.chainId, amountText, speed],
    enabled: enabled && !!connector && Number(amountText) > 0,
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const adapter = await createKitAdapter(connector!)
      const { kit } = await getAppKit()
      const estimate = await kit.estimateBridge({
        from: { adapter, chain: from.kitChain as Chain },
        to: { adapter, chain: to.kitChain as Chain },
        amount: amountText,
        token: 'EURC',
        config: { transferSpeed: speedOf(speed) },
      })
      return estimate.fees
    },
  })
  const name = (query.error as { name?: string } | null)?.name
  return {
    fees: query.data,
    isLoading: query.isFetching,
    unsupported: name === 'INPUT_UNSUPPORTED_ROUTE',
    error: query.error && name !== 'INPUT_UNSUPPORTED_ROUTE' ? describeError(query.error) : undefined,
  }
}

/** EURC moves through Circle's CCTPx route: Circle's relayer mints on the destination, so there is no claim step. */
export function useEurcBridge() {
  const { address, connector } = useAccount()
  const [state, setState] = useState<EurcState>({ step: 'idle' })

  const reset = useCallback(() => setState({ step: 'idle' }), [])

  const bridge = useCallback(
    async ({ from, to, amount, speed }: EurcRequest): Promise<boolean> => {
      if (!address || !connector) return false
      const raw = parseUnitsExact(amount, STABLE_DECIMALS)
      const track: { transferTx?: Hex } = {}
      setState({ step: 'approve', from: from.chainId, to: to.chainId })

      const { kit } = await getAppKit()
      const onEvent = (payload: unknown) => {
        const p = payload as { method?: string; values?: { txHash?: string; transactionHash?: string } }
        const hash = (p.values?.txHash ?? p.values?.transactionHash) as Hex | undefined
        if (p.method === 'bridge.approve') setState((s) => ({ ...s, step: 'approve' }))
        if (p.method === 'bridge.transfer') {
          if (hash && !track.transferTx) {
            track.transferTx = hash
            upsertRecord({
              id: hash,
              account: address,
              srcChainId: from.chainId,
              destChainId: to.chainId,
              token: 'EURC',
              amount: raw.toString(),
              speed,
              status: 'initiated',
              burnTx: hash,
              createdAt: Date.now(),
            })
          }
          setState((s) => ({ ...s, step: 'attestation', transferTx: hash ?? s.transferTx }))
        }
        if (p.method === 'bridge.fetchAttestation') setState((s) => ({ ...s, step: 'forward' }))
      }
      kit.on('*', onEvent)

      try {
        const adapter = await createKitAdapter(connector)
        const { TransferSpeed } = await getAppKit()
        const result = await kit.bridge({
          from: { adapter, chain: from.kitChain as Chain },
          to: { adapter, chain: to.kitChain as Chain },
          amount,
          token: 'EURC',
          config: { transferSpeed: TransferSpeed[speedOf(speed)] },
        })
        const hashOf = (name: string) => result.steps.find((s) => s.name === name)?.txHash as Hex | undefined
        track.transferTx ??= hashOf('transfer')
        if (result.state !== 'success') throw new Error(result.steps.find((s) => s.state === 'error')?.errorMessage ?? 'The transfer did not complete.')
        if (track.transferTx) {
          const id = track.transferTx
          upsertRecord({
            id,
            account: address,
            srcChainId: from.chainId,
            destChainId: to.chainId,
            token: 'EURC',
            amount: raw.toString(),
            speed,
            status: 'minted',
            burnTx: id,
            createdAt: Date.now(),
          })
          patchRecord(address, id, { status: 'minted', claimTx: hashOf('forward'), net: raw.toString() })
        }
        setState({ step: 'done', transferTx: track.transferTx, forwardTx: hashOf('forward'), from: from.chainId, to: to.chainId })
        return true
      } catch (error) {
        setState(isUserRejection(error) ? { step: 'idle' } : { step: 'error', error: describeError(error), transferTx: track.transferTx })
        return false
      } finally {
        kit.off('*', onEvent)
      }
    },
    [address, connector],
  )

  return { state, bridge, reset }
}
