'use client'

import { useEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, CircleAlert, Loader2, PartyPopper, Wallet, X } from 'lucide-react'
import type { BridgeFlow } from '@/hooks/useBridgeFlow'
import { fmtUsdc } from '@/lib/format'
import { destOf } from '@/lib/history'
import { DEFAULT_LOCK_DAYS, getBridgeChain, isArc } from '@/lib/networks'
import { MetricBadge, TxLink, UsdcIcon } from './ui'

export function projectedReward(principal: bigint, apyBps: number, days: number): bigint {
  return (principal * BigInt(apyBps) * BigInt(days)) / (10_000n * 365n)
}

export function ClaimModal({ flow }: { flow: BridgeFlow }) {
  const { modalRecord: record, claimState, claim, closeModal } = flow

  const inFlight = claimState.step === 'approve' || claimState.step === 'claim'
  const open = !!record
  const net = record?.net ? BigInt(record.net) : 0n
  const finished = record?.status === 'minted' || record?.status === 'vaulted'
  const dest = record ? getBridgeChain(destOf(record)) : undefined
  // On Arc, vault deposits are a separate step on the Vault page, after the claim.
  const toArc = (!dest || isArc(dest.chainId)) && !record?.gasless

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !inFlight) closeModal()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, inFlight, closeModal])

  return (
    <AnimatePresence>
      {open && record && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => !inFlight && closeModal()} aria-hidden />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="claim-title"
            className="glass-card relative max-h-[92dvh] w-full max-w-lg overflow-y-auto !rounded-b-none bg-slate-900/90 p-5 sm:!rounded-3xl sm:p-6"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
          >
            <div className="mb-1 h-1 w-10 self-center rounded-full bg-white/15 sm:hidden mx-auto" aria-hidden />
            <button
              type="button"
              onClick={closeModal}
              disabled={inFlight}
              aria-label="Close"
              className="absolute right-4 top-4 flex size-10 items-center justify-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-30"
            >
              <X className="size-5" aria-hidden />
            </button>

            {finished ? (
              <div className="flex flex-col items-center gap-3 py-6 text-center">
                <span className="flex size-14 items-center justify-center rounded-full border border-green-400/40 bg-green-400/10 text-green-300">
                  <PartyPopper className="size-7" aria-hidden />
                </span>
                <h2 id="claim-title" className="display text-2xl font-bold text-white">
                  {record.status === 'vaulted' ? 'Locked in the Arc Vault' : record.recipient ? 'USDC sent to the recipient' : 'USDC is in your wallet'}
                </h2>
                <p className="flex items-center gap-1.5 text-slate-300">
                  <UsdcIcon size={18} />
                  <span className="tabular-nums">{fmtUsdc(net)}</span> USDC
                  {record.status === 'vaulted' && <span>for {record.lockDays} days</span>}
                </p>
                {record.claimTx && <TxLink chainId={destOf(record)} hash={record.claimTx} label="View claim transaction" />}
                <button type="button" className="btn-primary mt-3" onClick={closeModal}>
                  Done
                </button>
              </div>
            ) : (
              <>
                <div className="pr-10">
                  <MetricBadge>
                    <Check className="size-3" aria-hidden /> Attestation verified
                  </MetricBadge>
                  <h2 id="claim-title" className="display mt-3 text-2xl font-bold text-white">
                    Your USDC is ready on {dest?.name ?? 'Arc Testnet'}
                  </h2>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-300">
                    <UsdcIcon size={18} />
                    <span className="tabular-nums font-semibold text-white">{fmtUsdc(net)}</span> USDC after fees. {record.recipient ? 'Submit the claim to send it to the recipient. You pay the gas.' : 'Claim it to your wallet to finish.'}
                  </p>
                </div>

                <div className="mt-5 space-y-3">
                  {/* The one primary action */}
                  <section className="glass-inner p-4">
                    <div className="flex items-start gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-400/10 text-sky-300">
                        <Wallet className="size-5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-white">{record.recipient ? 'Claim to recipient' : 'Claim to Wallet'}</h3>
                        <p className="text-xs text-slate-400 text-pretty">USDC is minted straight to your connected wallet. No lockup.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-primary mt-3 w-full"
                      disabled={inFlight}
                      onClick={() => void claim(record, 'wallet', DEFAULT_LOCK_DAYS)}
                    >
                      {inFlight && claimState.mode === 'wallet' ? (
                        <>
                          <Loader2 className="size-4 animate-spin" aria-hidden /> {claimState.detail}
                        </>
                      ) : (
                        record?.gasless ? 'Claim to Wallet (gasless)' : record?.recipient ? 'Claim to recipient' : 'Claim to Wallet'
                      )}
                    </button>
                  </section>
                </div>

                {claimState.step === 'error' && (
                  <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
                    <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {claimState.error}
                  </p>
                )}
                {toArc && (
                  <p className="mt-4 text-center text-xs text-slate-500">
                    Want to earn yield? You can deposit into the Arc Vault whenever you like from the Vault page.
                  </p>
                )}
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
