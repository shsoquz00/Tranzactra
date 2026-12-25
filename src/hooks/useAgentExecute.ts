'use client'

import { useCallback, useState } from 'react'
import { erc20Abi, type Address, type Hex } from 'viem'
import { useAccount, useConfig } from 'wagmi'
import { readContract, writeContract } from 'wagmi/actions'
import { useUniversalExecute, type UPlan } from '@/hooks/useUniversalRoute'
import { vaultAbi } from '@/lib/abis'
import type { AgentIntent } from '@/lib/agent'
import { ARC, ARC_CHAIN_ID, VAULT_ADDRESS, tokenAddress } from '@/lib/networks'
import { describeError, isUserRejection, runTx } from '@/lib/tx'
import { U_CHAINS, getUChain } from '@/lib/universal'
import { parseUnitsExact } from '@/onchain-money'

export interface AgentRunState {
  step: 'idle' | 'working' | 'done' | 'error'
  detail?: string
  error?: string
  tx?: Hex
  chainId?: number
  explorerUrl?: string
}

/** Turns a validated bridge or swap intent into a plan for the Universal route runner, or says why it cannot. */
export function planFromIntent(intent: AgentIntent, walletChainId: number | undefined): UPlan | string {
  if (!intent.amount || !intent.token) return 'The request is missing an amount or token.'
  if (intent.action === 'swap') {
    const arc = getUChain(ARC_CHAIN_ID)
    if (!arc || !intent.tokenOut) return 'Arc Testnet is not available.'
    return { mode: 'swap', from: arc, to: arc, tokenIn: intent.token, tokenOut: intent.tokenOut, amount: intent.amount, slippageBps: 100, speed: 'fast', source: 'agent' }
  }
  if (intent.action === 'bridge') {
    const to = getUChain(intent.toChainId ?? -1)
    if (!to) return 'That destination chain is not supported.'
    // Default source: the chain the wallet is on when it is supported and different, else Arc, else the first other chain.
    const candidates = [intent.fromChainId, walletChainId, ARC_CHAIN_ID, ...U_CHAINS.map((c) => c.chainId)]
    const fromId = candidates.find((id) => id !== undefined && id !== to.chainId && getUChain(id))
    const from = fromId === undefined ? undefined : getUChain(fromId)
    if (!from) return 'Pick a source chain that differs from the destination.'
    if (from.chainId === to.chainId) return 'The source and destination chain are the same.'
    return { mode: 'bridge', from, to, tokenIn: intent.token, tokenOut: intent.token, amount: intent.amount, slippageBps: 100, speed: 'fast', source: 'agent' }
  }
  return 'This action does not use a route.'
}

/** Runs one confirmed intent. It never starts on its own: the page calls `run` only from the Confirm & Sign button. */
export function useAgentExecute(onSettled: () => void) {
  const config = useConfig()
  const { address } = useAccount()
  const universal = useUniversalExecute()
  const [state, setState] = useState<AgentRunState>({ step: 'idle' })

  const reset = useCallback(() => {
    setState({ step: 'idle' })
    universal.reset()
  }, [universal])

  const run = useCallback(
    async (intent: AgentIntent, plan: UPlan | undefined, claimMode: 'forwarder' | 'wallet' | undefined): Promise<boolean> => {
      if (!address || !intent.amount || !intent.token) return false
      try {
        if (intent.action === 'bridge' || intent.action === 'swap') {
          if (!plan) throw new Error('This request could not be turned into a route.')
          setState({ step: 'working', detail: 'Preparing the route' })
          const ok = await universal.run(plan, claimMode)
          setState(ok ? { step: 'done', chainId: plan.from.chainId } : { step: 'idle' })
          if (ok) onSettled()
          return ok
        }

        const amount = parseUnitsExact(intent.amount, 6)
        if (intent.action === 'send') {
          const token = tokenAddress(ARC, intent.token)
          if (!token || !intent.toAddress) throw new Error('The token or recipient is not available on Arc Testnet.')
          setState({ step: 'working', detail: 'Confirm the transfer in your wallet' })
          const tx = await runTx(config, ARC_CHAIN_ID, (fx) =>
            writeContract(config, { ...fx, address: token, abi: erc20Abi, functionName: 'transfer', args: [intent.toAddress as Address, amount], chainId: ARC_CHAIN_ID }),
          )
          setState({ step: 'done', tx, chainId: ARC_CHAIN_ID })
          onSettled()
          return true
        }

        if (intent.action === 'stake') {
          if (!VAULT_ADDRESS || !intent.lockDays) throw new Error('The vault is not configured.')
          const allowance = await readContract(config, { address: ARC.usdc, abi: erc20Abi, functionName: 'allowance', args: [address, VAULT_ADDRESS], chainId: ARC_CHAIN_ID })
          if (allowance < amount) {
            setState({ step: 'working', detail: 'Allow the vault to use exactly this USDC' })
            await runTx(config, ARC_CHAIN_ID, (fx) =>
              writeContract(config, { ...fx, address: ARC.usdc, abi: erc20Abi, functionName: 'approve', args: [VAULT_ADDRESS!, amount], chainId: ARC_CHAIN_ID }),
            )
          }
          setState({ step: 'working', detail: 'Confirm the deposit in your wallet' })
          const tx = await runTx(config, ARC_CHAIN_ID, (fx) =>
            writeContract(config, { ...fx, address: VAULT_ADDRESS!, abi: vaultAbi, functionName: 'deposit', args: [amount, intent.lockDays!], chainId: ARC_CHAIN_ID }),
          )
          setState({ step: 'done', tx, chainId: ARC_CHAIN_ID })
          onSettled()
          return true
        }
        throw new Error('That action is not supported.')
      } catch (error) {
        setState(isUserRejection(error) ? { step: 'idle' } : { step: 'error', error: describeError(error) })
        return false
      }
    },
    [address, config, onSettled, universal],
  )

  // Bridge and swap progress and results come from the route runner; the rest are tracked here.
  const merged: AgentRunState =
    universal.state.step === 'working'
      ? { step: 'working', detail: universal.state.detail }
      : universal.state.step === 'error'
        ? { step: 'error', error: universal.state.error }
        : universal.state.step === 'done'
          ? { step: 'done', tx: universal.state.tx, explorerUrl: universal.state.explorerUrl, chainId: state.chainId }
          : state

  return { state: merged, run, reset }
}
