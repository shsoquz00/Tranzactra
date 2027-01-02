'use client'

import { GaslessClaimToggle } from './GaslessClaimToggle'
import { useGaslessAddress } from '@/hooks/useGaslessClaim'
import { isGaslessChain } from '@/lib/aa'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ConnectKitButton } from 'connectkit'
import { ArrowDownUp, Loader2, Lock, Zap } from 'lucide-react'
import { getAddress, isAddress, type Address } from 'viem'
import { useAccount } from 'wagmi'
import { ChainSelect } from './ChainSelect'
import { RecipientSelector, type RecipientMode } from './RecipientSelector'
import { GasEstimator } from './GasEstimator'
import { RefuelOption } from './RefuelOption'
import { RouteComparison } from './RouteComparison'
import { SwitchRow } from './SwitchRow'
import { TwoStepRoute } from './TwoStepRoute'
import { TokenSelect } from './TokenSelect'
import { Skeleton } from './ui'
import type { BridgeFlow } from '@/hooks/useBridgeFlow'
import { useEurcQuote, type useEurcBridge } from '@/hooks/useEurcBridge'
import { useGasEstimate } from '@/hooks/useGasEstimate'
import { useRiskScan } from '@/hooks/useRiskScan'
import { useRefuelQuote } from '@/hooks/useRefuel'
import { useRouteOptions } from '@/hooks/useRouteOptions'
import { useUsdcBalance } from '@/hooks/useUsdcBalance'
import { fmtUsdc, sanitizeAmountInput, tryParseUsdc } from '@/lib/format'
import { quoteForward } from '@/lib/forward'
import { MAX_REFUEL_BPS, refuelAmount } from '@/lib/refuel'
import { REFUEL_LOCKED, getRefuelDeployment, hasDeployment } from '@/lib/uniswap'
import { FAST_FINALITY, fetchFeeTiers, fetchForwardTiers, maxFeeFor, quotedFee } from '@/lib/iris'
import { VAULT_ADDRESS, isArc, tokenAddress, type BridgeChain, type TokenSymbol } from '@/lib/networks'
import { formatUsdc } from '@/onchain-money'

interface Props {
  flow: BridgeFlow
  /** Shared with the Transfers drawer, which shows its progress. */
  eurc: ReturnType<typeof useEurcBridge>
  /** Called when a transfer starts, so the Transfers drawer can open. */
  onStarted?: () => void
  /** Opens the swap tool on a chain, for the swap step of a mixed-token route. */
  onOpenSwap?: (chainId: number, token: TokenSymbol) => void
  from: BridgeChain
  to: BridgeChain
  onRouteChange: (from: BridgeChain, to: BridgeChain) => void
  /** Token to start with, used by the Portfolio shortcuts. */
  initialToken?: TokenSymbol
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-slate-500">{label}</dt>
      <dd className="truncate text-xs tabular-nums text-slate-200">{children}</dd>
    </div>
  )
}

export function BridgeCard({ flow, eurc, onStarted, onOpenSwap, from, to, onRouteChange, initialToken }: Props) {
  const { isConnected, address } = useAccount()
  const [amountText, setAmountText] = useState('')
  const [speed, setSpeed] = useState<'fast' | 'standard'>('fast')
  const [token, setToken] = useState<TokenSymbol>(initialToken ?? 'USDC')
  // What you want on the other side. By default it is the same token; choose another and the route becomes two steps.
  const [tokenOutPick, setTokenOutPick] = useState<TokenSymbol | undefined>()
  // A pick the destination chain does not list (for example EURC on Arbitrum Sepolia) falls back to the source token.
  const tokenOut = tokenOutPick && tokenAddress(to, tokenOutPick) ? tokenOutPick : token
  const mixed = tokenOut !== token
  const isEurc = token === 'EURC'
  const pickSource = (next: TokenSymbol) => {
    setToken(next)
    if (tokenOutPick === next) setTokenOutPick(undefined)
  }
  const pickDest = (next: TokenSymbol) => setTokenOutPick(next === token ? undefined : next)
  const [gaslessOn, setGaslessOn] = useState(false)
  const [autoClaimOn, setAutoClaimOn] = useState(false)
  const [recipientMode, setRecipientMode] = useState<RecipientMode>('wallet')
  const [customText, setCustomText] = useState('')
  const [ackSig, setAckSig] = useState<string>()
  const [refuelOn, setRefuelOn] = useState(false)
  const [refuelBps, setRefuelBps] = useState(500)
  const gaslessAccount = useGaslessAddress(to.chainId)
  const customActive = !isEurc && recipientMode === 'custom' && !gaslessOn
  const useGasless = gaslessOn && !isEurc && !autoClaimOn && isGaslessChain(to.chainId) && !!gaslessAccount.address
  const customTrim = customText.trim()
  const customAddress: Address | undefined = customActive && isAddress(customTrim, { strict: false }) ? getAddress(customTrim) : undefined

  const setAutoClaim = (next: boolean) => {
    setAutoClaimOn(next)
    if (next) setGaslessOn(false)
  }
  const setGasless = (next: boolean) => {
    setGaslessOn(next)
    if (next) {
      setAutoClaimOn(false)
      setRecipientMode('wallet')
    }
  }

  // EURC needs an address on both ends of the route; USDC is available everywhere here.
  const fromToken = tokenAddress(from, token)
  const toToken = tokenAddress(to, token)
  const tokenMissing = !fromToken ? from.name : !toToken ? to.name : undefined

  const { balance, isLoading: balanceLoading, refetch } = useUsdcBalance(from.chainId, fromToken ?? from.usdc)
  const gas = useGasEstimate(from, true)

  const { burn } = flow
  const usdcBusy = burn.step === 'approve' || burn.step === 'burn'
  const eurcBusy = ['approve', 'transfer', 'attestation', 'forward'].includes(eurc.state.step)
  const busy = usdcBusy || eurcBusy

  // USDC (direct CCTP): fee tiers from Circle's Iris API.
  const fees = useQuery({
    queryKey: ['cctp-fees', from.domain, to.domain],
    queryFn: ({ signal }) => fetchFeeTiers(from.domain, to.domain, signal),
    staleTime: 60_000,
    enabled: !isEurc,
  })
  const fastBps = fees.data?.find((t) => t.finalityThreshold === FAST_FINALITY)?.minimumFeeBps
  const fastAvailable = isEurc ? true : fastBps !== undefined
  const effectiveSpeed = fastAvailable ? speed : 'standard'

  // Auto-claim: Circle's Forwarding Service mints for you. Its fee is deducted from the amount you send.
  const forwardTiers = useQuery({
    queryKey: ['cctp-forward-fees', from.domain, to.domain],
    queryFn: ({ signal }) => fetchForwardTiers(from.domain, to.domain, signal),
    staleTime: 30_000,
    enabled: !isEurc,
    retry: 1,
  })
  const forwardAvailable = !!forwardTiers.data && forwardTiers.data.length > 0
  const autoClaimActive = autoClaimOn && !isEurc && forwardAvailable

  // EURC (CCTPx via App Kit): quote comes from the kit.
  const quote = useEurcQuote(from, to, amountText, effectiveSpeed, isEurc && !tokenMissing && isConnected)

  // On Arc the gas token is USDC, so part of a USDC balance must stay behind for fees. EURC is not the gas token.
  const reserve = token === 'USDC' ? gas.usdcReserve : 0n
  const spendable = balance === undefined ? undefined : balance > reserve ? balance - reserve : 0n

  const amount = tryParseUsdc(amountText)
  const forwardQuote = autoClaimActive && amount ? quoteForward(amount, forwardTiers.data, effectiveSpeed) : null
  const fee = autoClaimActive
    ? (forwardQuote?.maxFee ?? 0n)
    : !isEurc && amount !== null && effectiveSpeed === 'fast' && fastBps !== undefined
      ? quotedFee(amount, fastBps)
      : 0n
  const feeCap = autoClaimActive
    ? (forwardQuote?.maxFee ?? 0n)
    : !isEurc && amount !== null && effectiveSpeed === 'fast' && fastBps !== undefined
      ? maxFeeFor(amount, fastBps)
      : 0n
  const receive = amount !== null && amount > fee ? amount - fee : 0n

  // A custom recipient is scanned on the destination chain before it can be used.
  // Gas top-up: only where Uniswap exists on the destination (not Arc, where USDC is the gas token), to your own wallet, with your own claim.
  const canRefuel = !isEurc && !!getRefuelDeployment(to.chainId) && !customActive && !useGasless && !gaslessOn
  // While the gas top-up is locked it stays visible but cannot be turned on.
  const refuelLocked = REFUEL_LOCKED && !isEurc && hasDeployment(to.chainId) && !customActive && !useGasless && !gaslessOn
  const refuelIn = canRefuel && refuelOn && amount ? refuelAmount(amount, Math.min(refuelBps, MAX_REFUEL_BPS)) : null
  const refuelQuote = useRefuelQuote(to.chainId, refuelIn)
  const refuelActive = canRefuel && refuelOn
  const routes = useRouteOptions({ from, to, amount: isEurc ? null : amount, fastBps, forwardTiers: forwardTiers.data })
  const showComparison = routes.options.length >= 2
  const risk = useRiskScan(
    customAddress ? { token: toToken ?? to.usdc, symbol: token, rows: [{ address: customAddress, amount: amount ?? 1n }] } : undefined,
    to.chainId,
  )
  const riskBlocked = !!risk.scan?.hasCritical && ackSig !== risk.signature

  const validation = ((): string | null => {
    if (mixed) return 'Two steps needed: see below'
    if (tokenMissing) return `${token} is not available on ${tokenMissing}`
    if (amount === null || amount === 0n) return 'Enter an amount'
    if (balance !== undefined && amount > balance) return `Insufficient ${token} balance`
    if (spendable !== undefined && amount > spendable) return 'Leave some USDC to pay Arc gas'
    if (isEurc && quote.unsupported) return `EURC is not available on this route`
    if (!isEurc && effectiveSpeed === 'fast' && amount <= fee) return 'Amount is below the fast-transfer fee'
    if (autoClaimActive && !forwardQuote) return 'Amount is below the Auto-claim fee'
    if (refuelActive && refuelIn !== null && refuelQuote.isLoading) return 'Checking the gas top-up price...'
    if (refuelActive && refuelIn !== null && refuelQuote.quote === null) return 'No pool for the gas top-up. Turn it off to continue.'
    if (customActive && !customAddress) return 'Enter a valid recipient address'
    if (customActive && riskBlocked) return 'Review the recipient warning first'
    return null
  })()

  const submit = () => {
    if (validation || amount === null) return
    onStarted?.()
    const done = (ok: boolean) => {
      if (ok) {
        setAmountText('')
        void refetch()
      }
    }
    if (isEurc) {
      void eurc.bridge({ from, to, amount: amountText, speed: effectiveSpeed }).then(done)
    } else {
      const recipient = customAddress && customAddress.toLowerCase() !== address?.toLowerCase() ? customAddress : undefined
      void flow
        .bridge({
          from,
          to,
          amount,
          speed: effectiveSpeed,
          maxFee: feeCap,
          gasless: useGasless && gaslessAccount.address ? { account: gaslessAccount.address } : undefined,
          recipient,
          autoClaim: autoClaimActive,
          refuelBps: refuelActive ? refuelBps : undefined,
        })
        .then(done)
    }
  }

  const toArc = isArc(to.chainId)
  const quoteFees = quote.fees?.filter((f) => f.amount) ?? []

  return (
    <div className="space-y-1.5 sm:space-y-3">
      {/* From */}
      <section className="glass-inner p-2.5 sm:p-3" aria-label="Source">
        <div className="mb-1.5 flex items-center justify-between gap-2 sm:mb-2">
          <span className="eyebrow">From</span>
          <span className="flex items-center gap-2 text-xs text-slate-400">
            Balance:{' '}
            {!isConnected ? (
              '--'
            ) : balanceLoading ? (
              <Skeleton className="h-3 w-12" />
            ) : (
              <span className="tabular-nums text-slate-200">{tokenMissing ? '--' : fmtUsdc(balance, 2)}</span>
            )}
            <button
              type="button"
              disabled={spendable === undefined || spendable === 0n || busy || !!tokenMissing}
              onClick={() => spendable !== undefined && setAmountText(formatUsdc(spendable))}
              className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2.5 py-0.5 font-mono font-semibold text-sky-300 transition hover:bg-sky-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-40"
            >
              Max
            </button>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-[46%] shrink-0 sm:w-56">
            <ChainSelect label="Source chain" value={from} otherId={to.chainId} disabled={busy} onPick={(c) => onRouteChange(c, to)} />
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <input name="bridgecard-input-1"
              inputMode="decimal"
              aria-label={`Amount of ${token} to bridge`}
              autoComplete="off"
              value={amountText}
              disabled={busy}
              onChange={(e) => {
                const next = sanitizeAmountInput(e.target.value)
                if (next !== null) setAmountText(next)
              }}
              placeholder="0.00"
              className="display min-w-0 flex-1 bg-transparent text-right text-2xl font-bold tabular-nums text-white outline-none placeholder:text-slate-600 sm:text-3xl"
            />
            <TokenSelect value={token} chain={from} disabled={busy} onPick={pickSource} />
          </div>
        </div>
        {isArc(from.chainId) && token === 'USDC' && (
          <p className="mt-1.5 text-[11px] text-slate-500">Max keeps a small USDC reserve because gas on Arc is paid in USDC.</p>
        )}
      </section>

      <div className="-my-3.5 flex justify-center sm:-my-4">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            onRouteChange(to, from)
            if (mixed) {
              setToken(tokenOut)
              setTokenOutPick(token)
            }
          }}
          aria-label="Swap source and destination"
          className="relative z-10 flex size-9 items-center justify-center rounded-full border border-white/10 bg-slate-900 text-slate-300 transition hover:border-sky-400/50 hover:text-sky-300 hover:shadow-[0_0_18px_rgba(56,189,248,0.3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-40"
        >
          <ArrowDownUp className="size-4" aria-hidden />
        </button>
      </div>

      {/* To */}
      <section className="glass-inner p-2.5 sm:p-3" aria-label="Destination">
        <div className="mb-1.5 flex items-center justify-between sm:mb-2">
          <span className="eyebrow">To</span>
          <span className="text-xs text-slate-500">You receive (est.)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-[46%] shrink-0 sm:w-56">
            <ChainSelect label="Destination chain" value={to} otherId={from.chainId} disabled={busy} onPick={(c) => onRouteChange(from, c)} />
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <span className="display truncate text-2xl font-bold tabular-nums text-white sm:text-3xl">{mixed ? '--' : amount ? fmtUsdc(receive, 2) : '0.00'}</span>
            <TokenSelect value={tokenOut} chain={to} disabled={busy} onPick={pickDest} />
          </div>
        </div>
        {!mixed && (
        <div className="mt-2">
          {isEurc ? (
            <p className="text-[11px] text-slate-500 text-pretty">Circle delivers EURC to your wallet on {to.name}. No claim step and no gas needed there.</p>
          ) : (
            <RecipientSelector
              mode={customActive ? 'custom' : 'wallet'}
              onModeChange={setRecipientMode}
              custom={customText}
              onCustomChange={setCustomText}
              destName={to.name}
              disabled={busy}
              lockedReason={gaslessOn ? 'Gasless claims go to your own wallet.' : undefined}
              scan={risk.scan}
              scanLoading={risk.isLoading}
              signature={risk.signature}
              acknowledgedFor={ackSig}
              onAcknowledge={setAckSig}
            />
          )}
        </div>
        )}
      </section>

      {mixed && (
        <TwoStepRoute
          from={from}
          to={to}
          token={token}
          tokenOut={tokenOut}
          onOpenSwap={(chainId, t) => onOpenSwap?.(chainId, t)}
          onBridgeToken={pickSource}
          onSameToken={() => setTokenOutPick(undefined)}
        />
      )}

      {!mixed && (
        <>
      {/* Best route: with an amount entered, compare speed and claim modes side by side; otherwise the plain speed switch. */}
      {!isEurc && showComparison && (
        <RouteComparison
          options={routes.options}
          selectedId={`${effectiveSpeed}-${autoClaimActive ? 'auto' : 'manual'}`}
          disabled={busy}
          onSelect={(o) => {
            setSpeed(o.speed)
            setAutoClaim(o.autoClaim)
          }}
        />
      )}
      {!(showComparison && !isEurc) && (
      <div role="radiogroup" aria-label="Transfer speed" className="glass-inner grid grid-cols-2 gap-1 p-1">
        {(['fast', 'standard'] as const).map((option) => {
          const disabled = busy || (option === 'fast' && !fastAvailable)
          const selected = effectiveSpeed === option
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => setSpeed(option)}
              className={`flex min-h-10 flex-col justify-center rounded-xl px-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:opacity-40 ${
                selected ? 'bg-sky-400/10 text-white ring-1 ring-sky-400/40' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="font-mono text-xs font-semibold">{option === 'fast' ? 'Fast' : 'Standard'}</span>
              <span className="text-[11px] tabular-nums text-slate-400">
                {isEurc
                  ? option === 'fast'
                    ? 'Pre-finality, small extra fee'
                    : 'Waits for finality'
                  : option === 'fast'
                    ? fees.isLoading
                      ? 'Loading fee...'
                      : fastAvailable
                        ? `${fastBps} bps fee, seconds`
                        : 'Unavailable on this route'
                    : 'No fee, ~15 min'}
              </span>
            </button>
          )
        })}
      </div>
      )}

      {/* Claim mode: manual by default; Auto-claim (Circle relayer) or a sponsored gasless claim are optional. */}
      {!isEurc && (
        <SwitchRow
          icon={<Zap className="size-5" aria-hidden />}
          title="Auto-claim (Circle relayer)"
          description={`Circle mints on ${to.name} for you: no claim signature and no ${to.nativeSymbol} gas needed there. Its fee comes out of the amount you send.`}
          on={autoClaimOn}
          onChange={setAutoClaim}
          disabled={busy || !forwardAvailable}
          disabledReason={forwardTiers.isLoading ? "Checking Circle's forwarding fee..." : 'Auto-claim is not available on this route.'}
        >
          <div className="space-y-1 rounded-xl border border-sky-400/25 bg-sky-400/[0.06] p-2.5 text-xs text-slate-300">
            {forwardQuote ? (
              <p className="tabular-nums">
                Fees: {fmtUsdc(forwardQuote.forwardFee, 4)} USDC Circle forwarding
                {forwardQuote.protocolFee > 0n ? ` + ${fmtUsdc(forwardQuote.protocolFee, 4)} USDC fast-transfer` : ''}. You receive about {fmtUsdc(forwardQuote.net, 2)} USDC.
              </p>
            ) : (
              <p>Enter an amount to see the fee. The forwarding fee follows destination gas prices and is quoted again right before you confirm.</p>
            )}
            <p className="text-slate-400">If Circle cannot deliver it, the transfer falls back to a normal claim and nothing is lost.</p>
          </div>
        </SwitchRow>
      )}
      {!isEurc && isGaslessChain(to.chainId) && (
        <>
          <GaslessClaimToggle on={gaslessOn} onChange={setGasless} destName={to.name} account={gaslessAccount.address} loading={gaslessAccount.isLoading} error={gaslessAccount.error} disabled={busy || !isConnected || autoClaimOn} />
          {autoClaimOn && <p className="px-1 text-[11px] text-slate-500">Turn off Auto-claim to use a gasless claim instead.</p>}
        </>
      )}

      {/* Preview */}
      <dl className="grid grid-cols-3 gap-x-2 gap-y-1 px-1 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-2">
        <Stat label="Bridge fee">
          {autoClaimActive
            ? `${fmtUsdc(fee, 4)} USDC (Circle)`
            : isEurc
            ? quote.isLoading
              ? <Skeleton className="h-3 w-16" />
              : quoteFees.length > 0
                ? quoteFees.map((f) => `${f.amount} ${f.token}`).join(' + ')
                : isConnected && amount
                  ? '--'
                  : 'Quoted on entry'
            : `${fmtUsdc(fee, 4)} USDC`}
        </Stat>
        <Stat label="Arrival">{isEurc ? 'Relayed by Circle' : autoClaimActive ? (effectiveSpeed === 'fast' ? 'Under ~2 min, no claim' : '~15 min, no claim') : effectiveSpeed === 'fast' ? 'Under a minute' : '~15 minutes'}</Stat>
        <Stat label="Slippage">{!isEurc && effectiveSpeed === 'fast' && amount ? `0% (cap ${fmtUsdc(feeCap, 4)})` : '0% (1:1)'}</Stat>
        {isEurc && <Stat label="Source gas (est.)">{gas.isLoading ? <Skeleton className="h-3 w-16" /> : (gas.label ?? 'Unavailable')}</Stat>}
      </dl>

      {!isEurc && (
        <GasEstimator
          sourceName={from.name}
          destName={to.name}
          source={routes.sourceGas}
          dest={routes.destGas}
          destGasNone={autoClaimActive ? 'None with Auto-claim' : useGasless ? 'None, sponsored' : undefined}
        >
          {refuelLocked && (
            <p className="flex items-start gap-2 border-t border-white/10 pt-2 text-[11px] text-amber-200" title="Not ready">
              <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                Gas top-up on {to.name} is locked. It is not ready yet.
              </span>
            </p>
          )}
          {canRefuel && (
            <RefuelOption
              on={refuelOn}
              onChange={setRefuelOn}
              bps={refuelBps}
              onBps={setRefuelBps}
              disabled={busy}
              destName={to.name}
              nativeSymbol={to.nativeSymbol}
              amountIn={refuelIn}
              quote={refuelQuote.quote}
              loading={refuelQuote.isLoading}
            />
          )}
        </GasEstimator>
      )}

      {isEurc && quote.error && <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200">Could not price this EURC transfer: {quote.error}</p>}
      {isEurc && quote.unsupported && !tokenMissing && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200">
          Circle does not list EURC for {from.name} to {to.name}. Pick another route or bridge USDC.
        </p>
      )}
      {!isEurc && toArc && !VAULT_ADDRESS && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200">
          Vault address is not configured, so USDC bridged to Arc can only be claimed straight to your wallet.
        </p>
      )}

        </>
      )}

      {!isConnected ? (
        <ConnectKitButton.Custom>
          {({ show }) => (
            <button type="button" className="btn-primary" onClick={show}>
              Connect Wallet
            </button>
          )}
        </ConnectKitButton.Custom>
      ) : (
        <button type="button" className="btn-primary" disabled={!!validation || busy} onClick={submit}>
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden /> {usdcBusy ? (burn.detail ?? 'Working...') : 'Sending EURC...'}
            </>
          ) : (
            (validation ?? `Bridge ${token} to ${to.name}`)
          )}
        </button>
      )}

      {!isEurc && burn.step === 'error' && (
        <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-2.5 text-xs text-red-300">
          {burn.error ?? 'The transfer failed.'}
        </p>
      )}
      {isEurc && eurc.state.step === 'error' && (
        <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-2.5 text-xs text-red-300">
          {eurc.state.error ?? 'The transfer failed.'}
        </p>
      )}
    </div>
  )
}
