'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { erc20Abi, pad, type Address, type Hex } from 'viem'
import { useAccount, useConfig } from 'wagmi'
import { getPublicClient, readContract, writeContract } from 'wagmi/actions'
import { messageTransmitterAbi, tokenMessengerAbi, tokenMessengerHookAbi, vaultAbi } from '@/lib/abis'
import { FORWARDING_HOOK_DATA, quoteForward } from '@/lib/forward'
import { destOf, patchRecord, tokenOf, upsertRecord, useBridgeHistory, type BridgeRecord } from '@/lib/history'
import { FAST_FINALITY, STANDARD_FINALITY, callerToAddress, fetchAttestation, fetchForwardStatus, fetchForwardTiers, isOpenDestinationCaller, parseBurnMessage } from '@/lib/iris'
import {
  ARC,
  ARC_CHAIN_ID,
  MESSAGE_TRANSMITTER,
  TOKEN_MESSENGER,
  VAULT_ADDRESS,
  getBridgeChain,
  isArc,
  type BridgeChain,
  type LockDays,
} from '@/lib/networks'
import { bufferedGas } from '@/lib/fees'
import { sendSponsored } from '@/hooks/useGaslessClaim'
import { describeError, ensureChain, isUserRejection, runTx } from '@/lib/tx'

export type BurnStep = 'idle' | 'approve' | 'burn' | 'done' | 'error'
export type ClaimStep = 'idle' | 'approve' | 'claim' | 'done' | 'error'
export type ClaimMode = 'wallet' | 'vault'

export interface BurnState {
  step: BurnStep
  detail?: string
  error?: string
}
export interface ClaimState {
  step: ClaimStep
  mode?: ClaimMode
  detail?: string
  error?: string
}

export interface BridgeRequest {
  from: BridgeChain
  to: BridgeChain
  amount: bigint
  speed: 'fast' | 'standard'
  /** Max fee in USDC base units (0 for standard). */
  maxFee: bigint
  /** Mint to this gasless smart account instead of your wallet; the claim is then sponsored. */
  gasless?: { account: Address }
  /** Send the USDC to this address instead of your own wallet (USDC only; cannot be combined with `gasless`). */
  recipient?: Address
  /** Circle's Forwarding Service mints on the destination for you: no claim step. The fee comes out of the amount. */
  autoClaim?: boolean
  /** Share of the amount (basis points) to swap into destination gas after arrival. */
  refuelBps?: number
}

const POLL_MS = 4000
const ZERO_ADDRESS: Address = '0x0000000000000000000000000000000000000000'
const toBytes32 = (address: Address): Hex => pad(address, { size: 32 })

export function useBridgeFlow() {
  const config = useConfig()
  const { address } = useAccount()
  const records = useBridgeHistory(address)

  const [burn, setBurn] = useState<BurnState>({ step: 'idle' })
  const [claimState, setClaimState] = useState<ClaimState>({ step: 'idle' })
  // undefined: follow the newest unfinished transfer; null: the user dismissed the tracker
  const [activeId, setActiveId] = useState<Hex | null | undefined>(undefined)
  const [modalId, setModalId] = useState<Hex | null>(null)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId

  const activeRecord = useMemo(() => {
    if (activeId === null) return undefined
    if (activeId) return records.find((r) => r.id === activeId)
    return records.find((r) => tokenOf(r) === 'USDC' && (r.status === 'initiated' || r.status === 'attested'))
  }, [records, activeId])

  const modalRecord = useMemo(() => records.find((r) => r.id === modalId), [records, modalId])

  // Poll Circle for every unfinished burn of the connected account (also resumes after a reload).
  const pendingKey = records
    .filter((r) => tokenOf(r) === 'USDC' && r.status === 'initiated' && !r.autoClaim)
    .map((r) => r.id)
    .join(',')
  // Auto-claim transfers are minted by Circle, so there is no attestation to fetch: watch for the mint instead.
  const autoKey = records
    .filter((r) => r.autoClaim && r.status === 'initiated')
    .map((r) => r.id)
    .join(',')
  useEffect(() => {
    if (!address || !pendingKey) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      for (const id of pendingKey.split(',') as Hex[]) {
        const record = records.find((r) => r.id === id)
        const source = record && getBridgeChain(record.srcChainId)
        if (!record || !source) continue
        try {
          const found = await fetchAttestation(source.domain, record.burnTx, controller.signal)
          if (!found) continue
          const parsed = parseBurnMessage(found.message)
          patchRecord(address, id, {
            status: 'attested',
            message: found.message,
            attestation: found.attestation,
            eventNonce: found.eventNonce,
            net: parsed.net.toString(),
          })
          if (activeIdRef.current === undefined || activeIdRef.current === id) setModalId(id)
        } catch {
          // transient network or service error: try again on the next tick
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), POLL_MS)
    }
    void tick()
    return () => {
      controller.abort()
      if (timer) clearTimeout(timer)
    }
    // `records` is read inside the loop but the poll is keyed on the set of pending ids
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, pendingKey])

  useEffect(() => {
    if (!address || !autoKey) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      for (const id of autoKey.split(',') as Hex[]) {
        const record = records.find((r) => r.id === id)
        const source = record && getBridgeChain(record.srcChainId)
        if (!record || !source) continue
        try {
          const status = await fetchForwardStatus(source.domain, record.burnTx, controller.signal)
          if (status?.forwardTxHash) patchRecord(address, id, { status: 'minted', claimTx: status.forwardTxHash })
          // If Circle could not forward it, fall back to the normal attestation and manual claim.
          else if (status?.state === 'FAILED') patchRecord(address, id, { autoClaim: false })
        } catch {
          // transient error: try again on the next tick
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), POLL_MS)
    }
    void tick()
    return () => {
      controller.abort()
      if (timer) clearTimeout(timer)
    }
    // keyed on the set of pending ids, like the attestation poll above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, autoKey])

  const bridge = useCallback(
    async ({ from: chain, to, amount, speed, maxFee, gasless, recipient, autoClaim, refuelBps }: BridgeRequest): Promise<boolean> => {
      if (!address || chain.chainId === to.chainId) return false
      setActiveId(undefined)
      try {
        setBurn({ step: 'approve', detail: `Switching to ${chain.name}` })
        await ensureChain(config, chain.chainId)

        if (gasless && (recipient || autoClaim)) throw new Error('Gasless claims cannot be combined with Auto-claim or a custom recipient.')

        // Auto-claim: the fee is deducted from the burned amount, so the cap must cover Circle's protocol and forwarding fees.
        // Quote it again right now, because the forwarding fee follows destination gas prices.
        let capFee = maxFee
        if (autoClaim) {
          const quote = quoteForward(amount, await fetchForwardTiers(chain.domain, to.domain), speed)
          if (!quote) throw new Error('Auto-claim is not available for this route or amount. Try a larger amount or claim manually.')
          capFee = quote.maxFee
        }

        const burnArgs = [
          amount,
          to.domain,
          toBytes32(gasless?.account ?? recipient ?? address),
          chain.usdc,
          // Into Arc only the vault may relay a message to your own wallet, so nobody can front-run the vault bonus.
          // Other cases are open: a relayer can only deliver to the named recipient, never redirect funds.
          toBytes32(!recipient && !autoClaim && isArc(to.chainId) && VAULT_ADDRESS ? VAULT_ADDRESS : ZERO_ADDRESS),
          capFee,
          speed === 'fast' ? FAST_FINALITY : STANDARD_FINALITY,
        ] as const

        const allowance = await readContract(config, {
          address: chain.usdc,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [address, TOKEN_MESSENGER],
          chainId: chain.chainId,
        })
        if (allowance < amount) {
          setBurn({ step: 'approve', detail: 'Approve USDC in your wallet' })
          const approveCall = {
            address: chain.usdc,
            abi: erc20Abi,
            functionName: 'approve',
            args: [TOKEN_MESSENGER, amount],
          } as const
          await runTx(config, chain.chainId, async (fx) => {
            const client = getPublicClient(config, { chainId: chain.chainId })
            const gas = await bufferedGas(() => client!.estimateContractGas({ ...approveCall, account: address }))
            return writeContract(config, { ...fx, ...approveCall, gas, chainId: chain.chainId })
          })
        }

        setBurn({ step: 'burn', detail: 'Confirm the burn in your wallet' })
        const burnCall = { address: TOKEN_MESSENGER, abi: tokenMessengerAbi, functionName: 'depositForBurn', args: burnArgs } as const
        const hookCall = { address: TOKEN_MESSENGER, abi: tokenMessengerHookAbi, functionName: 'depositForBurnWithHook', args: [...burnArgs, FORWARDING_HOOK_DATA] } as const
        const burnTx = await runTx(config, chain.chainId, async (fx) => {
          // The approval is confirmed by now, so the node can simulate the burn and size the gas limit.
          const client = getPublicClient(config, { chainId: chain.chainId })
          if (autoClaim) {
            const gas = await bufferedGas(() => client!.estimateContractGas({ ...hookCall, account: address }))
            return writeContract(config, { ...fx, ...hookCall, gas, chainId: chain.chainId })
          }
          const gas = await bufferedGas(() => client!.estimateContractGas({ ...burnCall, account: address }))
          return writeContract(config, { ...fx, ...burnCall, gas, chainId: chain.chainId })
        })

        upsertRecord({
          id: burnTx,
          account: address,
          srcChainId: chain.chainId,
          destChainId: to.chainId,
          amount: amount.toString(),
          speed,
          status: 'initiated',
          burnTx,
          gasless,
          recipient,
          autoClaim,
          refuel: refuelBps ? { bps: refuelBps } : undefined,
          createdAt: Date.now(),
        })
        setActiveId(burnTx)
        setBurn({ step: 'done' })
        return true
      } catch (error) {
        setBurn(isUserRejection(error) ? { step: 'idle' } : { step: 'error', error: describeError(error) })
        return false
      }
    },
    [address, config],
  )

  const claim = useCallback(
    async (record: BridgeRecord, mode: ClaimMode, lockDays: LockDays) => {
      if (!address || !record.message || !record.attestation) return
      const { message, attestation } = record
      const dest = getBridgeChain(destOf(record))
      if (!dest) return
      try {
        const parsed = parseBurnMessage(message)
        const open = isOpenDestinationCaller(parsed.destinationCaller)
        // Never trust the attestation service for who to call or how much to approve: the relayer named in the message
        // must be this app's own vault, and the minted amount can never exceed what you burned.
        if (!open && (!VAULT_ADDRESS || callerToAddress(parsed.destinationCaller).toLowerCase() !== VAULT_ADDRESS.toLowerCase())) {
          throw new Error('This transfer is locked to a contract that is not this app\'s vault, so it was not claimed.')
        }
        if (parsed.net > BigInt(record.amount)) throw new Error('The attestation reports more than you burned, so it was not claimed.')
        const vault = VAULT_ADDRESS
        const viaVault = isArc(dest.chainId)
        if (mode === 'vault' && !(viaVault && vault)) throw new Error('The vault is only available on Arc Testnet.')
        if (viaVault && !open && !vault) throw new Error('The vault address is not configured.')

        if (record.gasless) {
          // Minted to the gasless smart account: claim and sweep to your wallet in one sponsored operation, no destination gas needed.
          if (mode === 'vault') throw new Error('Gasless claims go straight to your wallet. The vault is not available for them.')
          setClaimState({ step: 'claim', mode, detail: 'Sign the sponsored claim in your wallet (no gas needed)' })
          const claimCall =
            open || !vault
              ? { to: MESSAGE_TRANSMITTER, abi: messageTransmitterAbi, functionName: 'receiveMessage', args: [message, attestation] }
              : { to: vault, abi: vaultAbi, functionName: 'claimToWallet', args: [message, attestation] }
          const sweepCall = { to: dest.usdc, abi: erc20Abi, functionName: 'transfer', args: [address, parsed.net] }
          const sponsoredTx = await sendSponsored(config, dest.chainId, [claimCall, sweepCall], record.gasless.account)
          patchRecord(address, record.id, { status: 'minted', claimTx: sponsoredTx })
          setClaimState({ step: 'done', mode })
          return
        }

        setClaimState({ step: 'claim', mode, detail: `Switching to ${dest.name}` })
        await ensureChain(config, dest.chainId)

        let claimTx: Hex
        if (mode === 'vault' && vault) {
          const allowance = await readContract(config, {
            address: ARC.usdc,
            abi: erc20Abi,
            functionName: 'allowance',
            args: [address, vault],
            chainId: ARC_CHAIN_ID,
          })
          if (allowance < parsed.net) {
            setClaimState({ step: 'approve', mode, detail: 'Allow the vault to take the claimed USDC' })
            await runTx(config, ARC_CHAIN_ID, (fx) =>
              writeContract(config, {
 ...fx,
                address: ARC.usdc,
                abi: erc20Abi,
                functionName: 'approve',
                args: [vault, parsed.net],
                chainId: ARC_CHAIN_ID,
              }),
            )
          }
          setClaimState({ step: 'claim', mode, detail: 'Confirm the claim and deposit in your wallet' })
          claimTx = await runTx(config, ARC_CHAIN_ID, (fx) =>
            writeContract(config, {
 ...fx,
              address: vault,
              abi: vaultAbi,
              functionName: 'claimAndDeposit',
              args: [message, attestation, lockDays],
              chainId: ARC_CHAIN_ID,
            }),
          )
          patchRecord(address, record.id, { status: 'vaulted', claimTx, lockDays })
        } else {
          setClaimState({ step: 'claim', mode, detail: 'Confirm the claim in your wallet' })
          claimTx = await runTx(config, dest.chainId, (fx) =>
            open || !vault
              ? writeContract(config, {
 ...fx,
                  address: MESSAGE_TRANSMITTER,
                  abi: messageTransmitterAbi,
                  functionName: 'receiveMessage',
                  args: [message, attestation],
                  chainId: dest.chainId,
                })
              : writeContract(config, {
 ...fx,
                  address: vault,
                  abi: vaultAbi,
                  functionName: 'claimToWallet',
                  args: [message, attestation],
                  chainId: dest.chainId,
                }),
          )
          patchRecord(address, record.id, { status: 'minted', claimTx })
        }
        setClaimState({ step: 'done', mode })
      } catch (error) {
        setClaimState(isUserRejection(error) ? { step: 'idle' } : { step: 'error', mode, error: describeError(error) })
      }
    },
    [address, config],
  )

  const openClaim = useCallback((id: Hex) => {
    setClaimState({ step: 'idle' })
    setModalId(id)
  }, [])
  const closeModal = useCallback(() => {
    setModalId(null)
    setClaimState((s) => (s.step === 'done' || s.step === 'error' ? { step: 'idle' } : s))
  }, [])
  const dismissActive = useCallback(() => {
    setActiveId(null)
    setBurn({ step: 'idle' })
  }, [])
  const resetBurn = useCallback(() => setBurn({ step: 'idle' }), [])

  return {
    records,
    burn,
    claimState,
    activeRecord,
    modalRecord,
    bridge,
    claim,
    openClaim,
    closeModal,
    dismissActive,
    resetBurn,
  }
}

export type BridgeFlow = ReturnType<typeof useBridgeFlow>
