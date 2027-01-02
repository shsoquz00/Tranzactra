'use client'

import { useEffect, useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import { CircleAlert, Coins, Loader2, Lock, TrendingUp } from 'lucide-react'
import { useAccount } from 'wagmi'
import { MetricBadge, Skeleton, TxLink, UsdcIcon } from './ui'
import { NomineeField } from './NomineeField'
import { projectedReward } from './ClaimModal'
import { isAddress } from 'viem'
import { useInheritanceActions } from '@/hooks/useInheritance'
import { useRiskScan } from '@/hooks/useRiskScan'
import { useUsdcBalance } from '@/hooks/useUsdcBalance'
import { useVaultActions } from '@/hooks/useVaultActions'
import { useVaultData } from '@/hooks/useVaultData'
import { fmtBps, fmtUsdc, sanitizeAmountInput, tryParseUsdc } from '@/lib/format'
import { INHERITANCE_FACTORY_ADDRESS } from '@/lib/inheritance'
import { ARC, ARC_CHAIN_ID, DEFAULT_LOCK_DAYS, LOCK_TIERS, VAULT_ADDRESS, type LockDays } from '@/lib/networks'
import { formatUsdc } from '@/onchain-money'

export function VaultCard() {
  const { isConnected } = useAccount()
  const vault = useVaultData()
  const { balance, refetch: refetchBalance } = useUsdcBalance(ARC.chainId, ARC.usdc)
  const [lockIndex, setLockIndex] = useState(LOCK_TIERS.indexOf(DEFAULT_LOCK_DAYS))
  const [amountText, setAmountText] = useState('')
  const [fundText, setFundText] = useState('')
  const [nomineeText, setNomineeText] = useState('')
  const [nomineeAck, setNomineeAck] = useState<string>()
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  const actions = useVaultActions(() => {
    vault.refetchAll()
    void refetchBalance()
  })

  // An optional nominee routes the lock through the personal inheritance wallet; without one the normal vault path is used.
  const inheritance = useInheritanceActions(() => {
    vault.refetchAll()
    void refetchBalance()
  })
  const nomineeTrim = nomineeText.trim()
  const nomineeValid = nomineeTrim !== '' && isAddress(nomineeTrim, { strict: false })
  const nomineeScan = useRiskScan(nomineeValid ? { payer: undefined, token: ARC.usdc, symbol: 'USDC', rows: [{ address: nomineeTrim, amount: 1n }] } : undefined)
  const nomineeBlocked = !!nomineeScan.scan?.hasCritical && nomineeAck !== nomineeScan.signature
  const useNominee = nomineeTrim !== ''

  const lockDays: LockDays = LOCK_TIERS[lockIndex]
  const apyBps = vault.apy?.base[lockDays]
  const bridgeApyBps = vault.apy?.bridge[lockDays]
  const amount = tryParseUsdc(amountText)
  const reward = amount !== null && apyBps !== undefined ? projectedReward(amount, apyBps, lockDays) : undefined
  const maturity = new Date(nowMs + lockDays * 86_400_000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  const depositError =
    amount === null || amount === 0n
      ? 'Enter an amount'
      : amount < 1_000_000n
        ? 'Minimum deposit is 1 USDC'
        : balance !== undefined && amount > balance
          ? 'Insufficient USDC balance'
          : useNominee && !nomineeValid
            ? 'Enter a valid nominee address'
            : useNominee && !INHERITANCE_FACTORY_ADDRESS
              ? 'Nominee locks are not configured'
              : useNominee && nomineeBlocked
                ? 'Review the nominee findings'
                : null

  const busy = !!actions.pending || !!inheritance.pending
  const fundAmount = tryParseUsdc(fundText)

  if (!vault.deployed) {
    return (
      <div className="glass-inner flex items-start gap-3 p-4 text-sm text-amber-200">
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        The vault contract address is not configured for this app.
      </div>
    )
  }

  return (
    <div className="space-y-2.5 sm:space-y-5">
      {/* Hero */}
      <section className="glass-inner p-3 sm:p-5" aria-label="Vault totals">
        <div className="flex items-center justify-between">
          <span className="eyebrow">Total locked</span>
          <MetricBadge>
            <TrendingUp className="size-3" aria-hidden />
            {apyBps !== undefined ? `${fmtBps(apyBps)} APY` : '-- APY'}
          </MetricBadge>
        </div>
        <div className="mt-1 flex items-baseline gap-2 sm:mt-2">
          <span className="display text-3xl font-bold tabular-nums text-white sm:text-5xl">
            {vault.isLoading ? <Skeleton className="h-10 w-40" /> : fmtUsdc(vault.totalLocked)}
          </span>
          <span className="text-base text-slate-400 sm:text-lg">USDC</span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-sm sm:mt-4 sm:gap-3">
          <div className="rounded-xl bg-white/[0.04] p-2 sm:p-3">
            <div className="text-xs text-slate-500">Your locked USDC</div>
            <div className="font-semibold tabular-nums text-white">{isConnected ? fmtUsdc(vault.myLocked) : '--'}</div>
          </div>
          <div className="rounded-xl bg-white/[0.04] p-2 sm:p-3">
            <div className="text-xs text-slate-500">Reward pool</div>
            <div className="font-semibold tabular-nums text-white">{fmtUsdc(vault.rewardPool)}</div>
          </div>
        </div>
      </section>

      {/* Calculator */}
      <section className="glass-inner space-y-2.5 p-3 sm:space-y-5 sm:p-5" aria-label="Lock USDC">
        <div>
          <div className="mb-2 flex items-center justify-between sm:mb-3">
            <label htmlFor="lock-slider" className="eyebrow">
              Lock duration
            </label>
            <span className="display text-base font-bold tabular-nums text-sky-300 sm:text-lg">{lockDays} days</span>
          </div>
          <input
            id="lock-slider"
            type="range"
            className="tier-slider w-full"
            min={0}
            max={LOCK_TIERS.length - 1}
            step={1}
            value={lockIndex}
            aria-valuetext={`${lockDays} days`}
            onChange={(e) => setLockIndex(Number(e.target.value))}
          />
          <div className="mt-1 flex justify-between text-xs tabular-nums text-slate-500 sm:mt-2">
            {LOCK_TIERS.map((d, i) => (
              <button
                key={d}
                type="button"
                onClick={() => setLockIndex(i)}
                className={`min-h-8 rounded-md px-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${i === lockIndex ? 'font-semibold text-sky-300' : 'hover:text-slate-300'}`}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-end justify-between gap-3">
            <input name="usdc-amount-to-lock"
              inputMode="decimal"
              aria-label="USDC amount to lock"
              autoComplete="off"
              value={amountText}
              disabled={busy}
              onChange={(e) => {
                const next = sanitizeAmountInput(e.target.value)
                if (next !== null) setAmountText(next)
              }}
              placeholder="0.00"
              className="display min-w-0 flex-1 bg-transparent text-3xl font-bold tabular-nums text-white outline-none placeholder:text-slate-600 sm:text-4xl"
            />
            <div className="flex shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-sm font-semibold sm:py-2">
              <UsdcIcon size={20} /> USDC
            </div>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs sm:mt-3">
            <span className="text-slate-400">
              Balance on Arc: <span className="tabular-nums text-slate-200">{isConnected ? fmtUsdc(balance) : '--'}</span>
            </span>
            <button
              type="button"
              disabled={balance === undefined || balance === 0n || busy}
              onClick={() => balance !== undefined && setAmountText(formatUsdc(balance))}
              className="rounded-full border border-sky-300/40 bg-sky-400/10 px-3 py-1 font-semibold text-sky-300 transition hover:bg-sky-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-40"
            >
              Max
            </button>
          </div>
        </div>

        <NomineeField
          value={nomineeText}
          onChange={setNomineeText}
          disabled={busy}
          scan={nomineeScan.scan}
          isScanning={nomineeScan.isLoading}
          signature={nomineeScan.signature}
          acknowledgedFor={nomineeAck}
          onAcknowledge={setNomineeAck}
        />

        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl bg-white/[0.04] p-2.5 text-xs sm:block sm:space-y-2 sm:p-4 sm:text-sm">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-slate-400">Projected APY</dt>
            <dd className="font-semibold tabular-nums text-sky-300">{apyBps !== undefined ? fmtBps(apyBps) : '--'}</dd>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-slate-400">Projected reward</dt>
            <dd className="tabular-nums text-slate-100">{reward !== undefined && amount ? `+${fmtUsdc(reward, 4)} USDC` : '--'}</dd>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-slate-400">Unlocks on</dt>
            <dd className="tabular-nums text-slate-100">{maturity}</dd>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-slate-400">With bridge bonus</dt>
            <dd className="tabular-nums text-slate-100">{bridgeApyBps !== undefined ? fmtBps(bridgeApyBps) : '--'}</dd>
          </div>
        </dl>

        {!isConnected ? (
          <ConnectKitButton.Custom>
            {({ show }) => (
              <button type="button" className="btn-primary" onClick={show}>
                Connect Wallet
              </button>
            )}
          </ConnectKitButton.Custom>
        ) : (
          <button
            type="button"
            className="btn-primary"
            disabled={!!depositError || busy}
            onClick={() => {
              if (amount === null) return
              if (useNominee && nomineeValid) {
                void inheritance.deposit(amount, lockDays, nomineeTrim).then((ok) => {
                  if (ok) {
                    setAmountText('')
                    setNomineeText('')
                  }
                })
                return
              }
              void actions.deposit(amount, lockDays).then((ok) => ok && setAmountText(''))
            }}
          >
            {actions.pending?.key === 'deposit' || inheritance.pending?.key === 'deposit' ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden /> {(actions.pending ?? inheritance.pending)?.detail}
              </>
            ) : (
              <>
                <Lock className="size-4" aria-hidden /> {depositError ?? `Lock for ${lockDays} days`}
              </>
            )}
          </button>
        )}

        {(actions.error ?? inheritance.error) && (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {actions.error ?? inheritance.error}
          </p>
        )}
        {(actions.lastTx ?? inheritance.lastTx) && !actions.error && !inheritance.error && (
          <p className="text-xs text-slate-400">
            Confirmed. <TxLink chainId={ARC_CHAIN_ID} hash={(actions.lastTx ?? inheritance.lastTx)!} />
          </p>
        )}
      </section>

      {/* Reward pool top-up. Your positions live in the header popup. */}
      {isConnected && VAULT_ADDRESS && (
        <details className="glass-inner group p-3 sm:p-4">
          <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded text-sm font-medium text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
            <Coins className="size-4 text-sky-300" aria-hidden /> Fund the reward pool
          </summary>
          <div className="mt-2 flex gap-2 sm:mt-3">
            <input name="usdc-to-add-to-the-reward-pool" autoComplete="off"
              inputMode="decimal"
              aria-label="USDC to add to the reward pool"
              value={fundText}
              disabled={busy}
              onChange={(e) => {
                const next = sanitizeAmountInput(e.target.value)
                if (next !== null) setFundText(next)
              }}
              placeholder="0.00"
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm tabular-nums text-white outline-none focus:border-sky-300/60"
            />
            <button
              type="button"
              className="btn-ghost"
              disabled={busy || !fundAmount || (balance !== undefined && fundAmount > balance)}
              onClick={() => fundAmount && void actions.fundRewards(fundAmount).then((ok) => ok && setFundText(''))}
            >
              {actions.pending?.key === 'fund' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Add
            </button>
          </div>
        </details>
      )}
    </div>
  )
}
