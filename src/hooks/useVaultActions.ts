'use client'

import { useCallback, useState } from 'react'
import { erc20Abi, type Hash } from 'viem'
import { useAccount, useConfig } from 'wagmi'
import { readContract, writeContract } from 'wagmi/actions'
import { vaultAbi } from '@/lib/abis'
import { ARC, ARC_CHAIN_ID, VAULT_ADDRESS, type LockDays } from '@/lib/networks'
import { describeError, isUserRejection, runTx } from '@/lib/tx'

export type VaultActionKey = 'deposit' | 'fund' | `unlock-${string}` | `withdraw-${string}`

/** Write actions against ArcVault, with one pending key and inline result state. */
export function useVaultActions(onSettled: () => void) {
  const config = useConfig()
  const { address } = useAccount()
  const [pending, setPending] = useState<{ key: VaultActionKey; detail: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastTx, setLastTx] = useState<Hash | null>(null)

  const run = useCallback(
    async (key: VaultActionKey, task: (setDetail: (d: string) => void) => Promise<Hash>) => {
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

  /** Approve exactly `amount` for the vault when the allowance is short, then run `then`. */
  const withAllowance = useCallback(
    async (amount: bigint, setDetail: (d: string) => void) => {
      if (!address || !VAULT_ADDRESS) throw new Error('Connect your wallet first.')
      const allowance = await readContract(config, {
        address: ARC.usdc,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [address, VAULT_ADDRESS],
        chainId: ARC_CHAIN_ID,
      })
      if (allowance >= amount) return
      setDetail('Allow the vault to use your USDC')
      await runTx(config, ARC_CHAIN_ID, (fx) =>
        writeContract(config, {
 ...fx, address: ARC.usdc, abi: erc20Abi, functionName: 'approve', args: [VAULT_ADDRESS!, amount], chainId: ARC_CHAIN_ID }),
      )
    },
    [address, config],
  )

  const deposit = useCallback(
    (amount: bigint, lockDays: LockDays) =>
      run('deposit', async (setDetail) => {
        await withAllowance(amount, setDetail)
        setDetail('Confirm the deposit in your wallet')
        return runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, {
 ...fx, address: VAULT_ADDRESS!, abi: vaultAbi, functionName: 'deposit', args: [amount, lockDays], chainId: ARC_CHAIN_ID }),
        )
      }),
    [config, run, withAllowance],
  )

  const fundRewards = useCallback(
    (amount: bigint) =>
      run('fund', async (setDetail) => {
        await withAllowance(amount, setDetail)
        setDetail('Confirm in your wallet')
        return runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, {
 ...fx, address: VAULT_ADDRESS!, abi: vaultAbi, functionName: 'fundRewards', args: [amount], chainId: ARC_CHAIN_ID }),
        )
      }),
    [config, run, withAllowance],
  )

  const requestEarlyUnlock = useCallback(
    (id: bigint) =>
      run(`unlock-${id}`, (setDetail) => {
        setDetail('Confirm the request in your wallet')
        return runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, {
 ...fx, address: VAULT_ADDRESS!, abi: vaultAbi, functionName: 'requestEarlyUnlock', args: [id], chainId: ARC_CHAIN_ID }),
        )
      }),
    [config, run],
  )

  const withdraw = useCallback(
    (id: bigint) =>
      run(`withdraw-${id}`, (setDetail) => {
        setDetail('Confirm the withdrawal in your wallet')
        return runTx(config, ARC_CHAIN_ID, (fx) =>
          writeContract(config, {
 ...fx, address: VAULT_ADDRESS!, abi: vaultAbi, functionName: 'withdraw', args: [id], chainId: ARC_CHAIN_ID }),
        )
      }),
    [config, run],
  )

  return { pending, error, lastTx, deposit, fundRewards, requestEarlyUnlock, withdraw, clearError: () => setError(null) }
}
