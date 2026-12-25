'use client'

import { useId, useRef, useState } from 'react'
import { ArrowRight, Bot, Check, History, Loader2, RefreshCw, Send, ShieldCheck, Sparkles, X } from 'lucide-react'
import { formatUnits } from 'viem'
import { useAccount } from 'wagmi'
import { ConnectKitButton } from 'connectkit'
import { AgentOrb, type OrbState } from './AgentOrb'
import { AgentChecklist, type CheckItem } from './AgentChecklist'
import { RiskScanner } from './RiskScanner'
import { ChainIcon, TokenIcon, TxLink } from './ui'
import { planFromIntent, useAgentExecute } from '@/hooks/useAgentExecute'
import { useRiskScan } from '@/hooks/useRiskScan'
import { PORTFOLIO_CHAINS, usePortfolioAssets, type AssetRow } from '@/hooks/usePortfolioAssets'
import { useUniversalQuote } from '@/hooks/useUniversalRoute'
import { GEMINI_KEY, GEMINI_MODEL, parsePrompt, type AgentIntent } from '@/lib/agent'
import { clearPrompts, pushPrompt, usePromptHistory } from '@/lib/agentHistory'
import { fmtAssetBalance, shortAddress, tryParseUsdc } from '@/lib/format'
import { ARC, VAULT_ADDRESS, tokenAddress } from '@/lib/networks'
import { usePins } from '@/lib/pins'

const EXAMPLES = ['Send 50 USDC to 0x…', 'Stake 100 USDC in the vault', 'Swap 10 USDC to EURC', 'Bridge 25 USDC to Base', 'Bridge all my USDC to Base', 'Show my balance']
/** Arc's gas token is USDC, so "all" keeps a little back for the fee. */
const ARC_GAS_RESERVE = 100_000n
const ACTION_LABEL = { send: 'Send', stake: 'Stake in the Arc Vault', bridge: 'Bridge', swap: 'Swap' } as const

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <dt className="shrink-0 text-slate-400">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-white">{children}</dd>
    </div>
  )
}

function BalanceAnswer({ chainId, token, rows, loading, refreshing, connected, onRefresh }: { chainId?: number; token?: string; rows: readonly AssetRow[] | undefined; loading: boolean; refreshing: boolean; connected: boolean; onRefresh: () => void }) {
  const scope = chainId === undefined ? 'all supported test networks' : (PORTFOLIO_CHAINS.find((c) => c.chainId === chainId)?.name ?? 'that chain')
  const found = (rows ?? []).filter((r) => (chainId === undefined || r.chainId === chainId) && (!token || r.symbol === token) && r.balance !== undefined && r.balance > 0n)
  return (
    <div className="space-y-2" aria-live="polite">
      <header className="flex items-center justify-between gap-2">
        <h2 className="display text-lg font-bold text-white">Your testnet balances</h2>
        <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-200">Testnet only</span>
      </header>
      <p className="text-xs text-slate-400">Showing {token ?? 'all tokens'} on {scope}. Nothing is signed for a balance check.</p>
      {!connected ? (
        <p className="text-sm text-slate-300">Connect your wallet to read your balances.</p>
      ) : loading ? (
        <p className="text-sm text-slate-300">Reading balances...</p>
      ) : found.length === 0 ? (
        <p className="text-sm text-slate-300">No assets found{chainId === undefined ? '' : ` on ${scope}`}.</p>
      ) : (
        <ul className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.04] px-3">
          {found.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="flex items-center gap-2 font-mono font-semibold text-white">
                <ChainIcon chainId={r.chainId} size={16} /> {r.symbol}
                <span className="text-xs font-normal text-slate-400">{r.chainName}</span>
              </span>
              <span className="font-mono tabular-nums text-slate-200">{fmtAssetBalance(r.balance, r.decimals)}</span>
            </li>
          ))}
        </ul>
      )}
      {connected && (
        <button type="button" onClick={onRefresh} disabled={refreshing} className="btn-ghost !w-auto px-3 text-xs">
          <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden /> Refresh
        </button>
      )}
    </div>
  )
}

/**
 * AI Execution Agent: describe a payment in plain words, review a transaction preview, then confirm to sign.
 * Used full-size on the AI Agent page (with the 3D core) and compact on the landing page, with the same parsing,
 * safety checks and confirmation step in both.
 */
export function AgentConsole({ variant = 'page' }: { variant?: 'page' | 'hero' }) {
  const compact = variant === 'hero'
  const promptId = useId()
  const { address, isConnected, chainId } = useAccount()
  const [prompt, setPrompt] = useState('')
  const [phase, setPhase] = useState<'idle' | 'parsing' | 'preview'>('idle')
  const [intent, setIntent] = useState<AgentIntent | undefined>()
  const [ackSig, setAckSig] = useState<string>()
  const abortRef = useRef<AbortController | null>(null)
  const tiltRef = useRef<HTMLDivElement>(null)
  const exec = useAgentExecute(() => undefined)
  const pins = usePins(address)
  // On the landing page, wait for the first request before reading balances across chains.
  const assets = usePortfolioAssets(pins, !compact || phase !== 'idle')
  const history = usePromptHistory()
  const [histIdx, setHistIdx] = useState(-1)
  const draftRef = useRef('')
  const inputRef = useRef<HTMLInputElement>(null)

  const parsedIntent = intent && intent.action !== 'unknown' && intent.action !== 'balance' ? intent : undefined
  const balanceIntent = intent?.action === 'balance' ? intent : undefined
  // "all" and "half" commands take the amount from your testnet balance on the source chain.
  const probe = parsedIntent?.amountMode ? planFromIntent({ ...parsedIntent, amount: '1' }, chainId) : undefined
  const modeChainId = typeof probe === 'object' ? probe.from.chainId : undefined
  const modeRow = parsedIntent?.amountMode && modeChainId !== undefined ? assets.rows?.find((r) => r.chainId === modeChainId && !r.pin && r.symbol === parsedIntent.token) : undefined
  let resolvedAmount: string | undefined
  if (parsedIntent?.amountMode && modeRow?.balance !== undefined) {
    const reserve = modeChainId === ARC.chainId && parsedIntent.token === 'USDC' ? ARC_GAS_RESERVE : 0n
    const usable = modeRow.balance > reserve ? modeRow.balance - reserve : 0n
    const raw = parsedIntent.amountMode === 'half' ? usable / 2n : usable
    resolvedAmount = raw > 0n ? formatUnits(raw, 6) : undefined
  }
  const valid: AgentIntent | undefined = parsedIntent ? (parsedIntent.amountMode ? (resolvedAmount ? { ...parsedIntent, amount: resolvedAmount } : undefined) : parsedIntent) : undefined
  let unresolvedNote: string | undefined
  if (parsedIntent?.amountMode && !valid) {
    if (!isConnected) unresolvedNote = 'Connect your wallet so I can read your testnet balance.'
    else if (assets.isLoading) unresolvedNote = 'Reading your balance...'
    else unresolvedNote = `No ${parsedIntent.token} found on ${modeRow?.chainName ?? 'the source chain'} to ${parsedIntent.action === 'swap' ? 'swap' : 'bridge'}.`
  }
  const planResult = valid ? planFromIntent(valid, chainId) : undefined
  const plan = typeof planResult === 'object' ? planResult : undefined
  const planError = typeof planResult === 'string' && (valid?.action === 'bridge' || valid?.action === 'swap') ? planResult : undefined

  const quoteState = useUniversalQuote(plan, phase === 'preview' && isConnected && chainId === plan?.from.chainId && exec.state.step === 'idle')

  const sendToken = valid?.action === 'send' && valid.token ? tokenAddress(ARC, valid.token) : undefined
  const sendAmount = valid?.action === 'send' && valid.amount ? tryParseUsdc(valid.amount) : null
  const risk = useRiskScan(
    valid?.action === 'send' && valid.toAddress && sendToken && sendAmount
      ? { payer: address, token: sendToken, symbol: valid.token ?? 'USDC', rows: [{ address: valid.toAddress, amount: sendAmount }] }
      : undefined,
  )
  const blockedByRisk = !!risk.scan?.hasCritical && ackSig !== risk.signature

  const working = exec.state.step === 'working'
  const done = exec.state.step === 'done'
  const orb: OrbState = phase === 'parsing' || working ? 'thinking' : exec.state.step === 'error' || (phase === 'preview' && !valid && !balanceIntent) ? 'error' : done || (phase === 'preview' && (valid || balanceIntent)) ? 'ready' : 'idle'

  const submit = async () => {
    const text = prompt.trim()
    if (!text || phase === 'parsing' || working) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    exec.reset()
    setIntent(undefined)
    setAckSig(undefined)
    pushPrompt(text)
    setHistIdx(-1)
    setPhase('parsing')
    try {
      const [parsed] = await Promise.all([parsePrompt(text, controller.signal), new Promise((r) => setTimeout(r, 450))])
      if (controller.signal.aborted) return
      setIntent(parsed)
      setPhase('preview')
    } catch {
      if (!controller.signal.aborted) {
        setIntent({ action: 'unknown', note: 'Something went wrong while reading that. Try again.', source: 'local', warnings: [] })
        setPhase('preview')
      }
    }
  }

  const cancel = () => {
    abortRef.current?.abort()
    exec.reset()
    setIntent(undefined)
    setPhase('idle')
  }

  const confirm = () => {
    if (!valid || blockedByRisk || working) return
    void exec.run(valid, plan, quoteState.quote?.claimMode)
  }

  const onTilt = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = tiltRef.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const rect = el.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width - 0.5
    const y = (e.clientY - rect.top) / rect.height - 0.5
    el.style.transform = `perspective(1000px) rotateY(${x * 9}deg) rotateX(${-y * 7}deg) translateZ(0)`
  }
  const resetTilt = () => {
    if (tiltRef.current) tiltRef.current.style.transform = 'perspective(1000px) rotateY(0deg) rotateX(0deg)'
  }

  const sourceChainId = valid?.action === 'bridge' || valid?.action === 'swap' ? plan?.from.chainId : ARC.chainId
  const needed = valid?.amount ? tryParseUsdc(valid.amount) : null
  const balanceRow = valid && sourceChainId !== undefined ? assets.rows?.find((r) => r.chainId === sourceChainId && !r.pin && r.symbol === valid.token) : undefined
  const checks: CheckItem[] = []
  if (valid) {
    checks.push({ label: 'Wallet connected', state: isConnected ? 'ok' : 'fail', detail: isConnected ? undefined : 'Connect a wallet to sign.' })
    checks.push({
      label: 'Source is a supported testnet',
      state: sourceChainId !== undefined && !planError ? 'ok' : 'fail',
      detail: sourceChainId !== undefined && !planError ? (valid.action === 'bridge' || valid.action === 'swap' ? plan?.from.name : 'Arc Testnet') : planError,
    })
    const destOk = valid.action === 'send' ? !!valid.toAddress : valid.action === 'stake' ? !!VAULT_ADDRESS : !!plan
    checks.push({
      label: 'Destination is valid',
      state: destOk ? 'ok' : 'fail',
      detail: valid.action === 'send' && valid.toAddress ? shortAddress(valid.toAddress) : valid.action === 'stake' ? 'Arc Vault, ' + valid.lockDays + ' days' : plan ? plan.to.name : undefined,
    })
    if (!isConnected) checks.push({ label: 'Balance is enough', state: 'pending', detail: 'Connect your wallet to check.' })
    else if (assets.isLoading) checks.push({ label: 'Balance is enough', state: 'pending', detail: 'Reading your balance...' })
    else if (balanceRow?.balance === undefined || needed === null) checks.push({ label: 'Balance is enough', state: 'pending', detail: 'Could not read your balance. Your wallet will check again when you sign.' })
    else if (balanceRow.balance >= needed) checks.push({ label: 'Balance is enough', state: 'ok', detail: `You have ${fmtAssetBalance(balanceRow.balance, 6)} ${valid.token} on ${balanceRow.chainName}.` })
    else checks.push({ label: 'Balance is enough', state: 'fail', detail: `You have ${fmtAssetBalance(balanceRow.balance, 6)} ${valid.token} on ${balanceRow.chainName}, need ${valid.amount}.` })
    checks.push({ label: 'Testnet only', state: 'info', detail: 'Test tokens only. No real funds are involved.' })
  }
  const balanceFails = checks.some((c) => c.label === 'Balance is enough' && c.state === 'fail')
  const canConfirm = !!valid && !blockedByRisk && !planError && !balanceFails && !working && !done

  const recall = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    if (history.length === 0) return
    e.preventDefault()
    if (histIdx === -1) draftRef.current = prompt
    const next = e.key === 'ArrowUp' ? Math.min(histIdx + 1, history.length - 1) : Math.max(histIdx - 1, -1)
    setHistIdx(next)
    setPrompt(next === -1 ? draftRef.current : history[next])
  }

  return (
    <div className={compact ? 'w-full max-w-2xl space-y-3' : 'mx-auto max-w-3xl space-y-3'}>
      <section className="glass-card vault-glass relative overflow-hidden p-3 sm:p-4" aria-label="AI Execution Agent">
        {!compact && (
          <>
            <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-white/60 px-2.5 py-1 font-mono text-[11px] font-semibold text-sky-300 backdrop-blur-sm">
              <Sparkles className="size-3.5" aria-hidden />
              {GEMINI_KEY ? `Gemini · ${GEMINI_MODEL}` : 'Local parser'}
            </div>
            <AgentOrb state={orb} />
          </>
        )}

        <form
          className="relative z-10 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <label className="sr-only" htmlFor={promptId}>Describe what you want to do</label>
          <input
            id={promptId}
            value={prompt}
            maxLength={300}
            ref={inputRef}
            onChange={(e) => {
              setPrompt(e.target.value)
              setHistIdx(-1)
            }}
            onKeyDown={recall}
            disabled={phase === 'parsing' || working}
            placeholder="Try: Bridge 25 USDC to Base"
            autoComplete="off"
            className="min-h-11 flex-1 rounded-2xl border border-white/10 bg-white/[0.04] px-3 font-mono text-sm text-white sm:min-h-12 sm:px-4 lg:text-base outline-none transition placeholder:text-slate-500 focus:border-sky-300/60 focus:ring-2 focus:ring-sky-300/30"
          />
          <button type="submit" className="btn-primary !w-auto px-5" disabled={!prompt.trim() || phase === 'parsing' || working} aria-label="Read my request">
            {phase === 'parsing' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
          </button>
        </form>
        <div className="relative z-10 mt-2 flex flex-wrap gap-1.5">
          {(compact ? EXAMPLES.slice(0, 3) : EXAMPLES).map((ex) => (
            <button key={ex} type="button" onClick={() => setPrompt(ex.endsWith('…') ? ex.replace('…', '') : ex)} disabled={phase === 'parsing' || working} className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-[11px] text-slate-300 transition hover:border-sky-400/40 disabled:opacity-50">
              {ex}
            </button>
          ))}
        </div>
        {history.length > 0 && (
          <div className="relative z-10 mt-2 flex items-center gap-1.5" aria-label="Recent commands">
            <History className="size-3.5 shrink-0 text-slate-500" aria-hidden />
            <ul className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-1">
              {history.slice(0, 6).map((h) => (
                <li key={h} className="shrink-0">
                  <button
                    type="button"
                    title={h}
                    disabled={phase === 'parsing' || working}
                    onClick={() => {
                      setPrompt(h)
                      setHistIdx(-1)
                      inputRef.current?.focus()
                    }}
                    className="max-w-[14rem] truncate rounded-full border border-sky-400/25 bg-sky-400/[0.06] px-2.5 py-1 font-mono text-[11px] text-sky-300 transition hover:border-sky-400/50 disabled:opacity-50"
                  >
                    {h}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={clearPrompts} className="shrink-0 text-[11px] text-slate-500 underline hover:text-slate-300">
              Clear
            </button>
          </div>
        )}
        {!compact && (
          <p className="relative z-10 mt-2 text-[11px] text-slate-500">
            {GEMINI_KEY
              ? 'Gemini reads your words into a form. It never signs anything: you review the preview and confirm in your wallet. Press the up arrow to recall a recent command.'
              : 'No Gemini key is set, so a built-in parser reads simple commands. Add NEXT_PUBLIC_GEMINI_API_KEY to .env for natural language.'}
          </p>
        )}
      </section>

      {phase === 'preview' && intent && (
        <div style={{ perspective: 1000 }} onPointerMove={onTilt} onPointerLeave={resetTilt}>
          <div ref={tiltRef} className="glass-card vault-glass space-y-3 p-4 transition-transform duration-150 ease-out sm:p-5" style={{ transformStyle: 'preserve-3d' }}>
            {balanceIntent ? (
              <BalanceAnswer chainId={balanceIntent.balanceChainId} token={balanceIntent.balanceToken} rows={assets.rows} loading={assets.isLoading} refreshing={assets.isRefreshing} connected={isConnected} onRefresh={assets.refetch} />
            ) : !valid ? (
              <div role="alert" className="flex items-start gap-2 text-sm text-amber-200">
                <Bot className="mt-0.5 size-4 shrink-0" aria-hidden />
                <div>
                  <p className="font-semibold">I could not turn that into a transaction.</p>
                  <p className="mt-0.5 text-xs">{unresolvedNote ?? intent.note}</p>
                </div>
              </div>
            ) : (
              <>
                <header className="flex items-center justify-between gap-2">
                  <h2 className="display text-lg font-bold text-white">Transaction preview</h2>
                  <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300">{intent.source === 'gemini' ? 'Read by Gemini' : 'Read locally'}</span>
                </header>
                <dl className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.04] px-3">
                  <Row label="Action">{ACTION_LABEL[valid.action as keyof typeof ACTION_LABEL]}</Row>
                  <Row label="Amount">
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      {valid.token && <TokenIcon token={valid.token} size={16} />} {valid.amount} {valid.token}
                    </span>
                  </Row>
                  {valid.action === 'send' && valid.toAddress && (
                    <Row label="Recipient">
                      <span className="font-mono text-xs" title={valid.toAddress}>{shortAddress(valid.toAddress)}</span>
                    </Row>
                  )}
                  {valid.action === 'stake' && <Row label="Lock">{valid.lockDays} days</Row>}
                  {valid.action === 'swap' && <Row label="Receive">{valid.tokenOut} on Arc Testnet</Row>}
                  {plan && valid.action === 'bridge' && (
                    <Row label="Route">
                      <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <ChainIcon chainId={plan.from.chainId} size={14} /> {plan.from.name} <ArrowRight className="size-3.5" aria-hidden /> <ChainIcon chainId={plan.to.chainId} size={14} /> {plan.to.name}
                      </span>
                    </Row>
                  )}
                  {(valid.action === 'send' || valid.action === 'stake') && <Row label="Network">Arc Testnet</Row>}
                  {plan && quoteState.quote && (
                    <>
                      <Row label="Estimated receive">{Number(quoteState.quote.output).toLocaleString(undefined, { maximumFractionDigits: 6 })} {quoteState.quote.outputToken}</Row>
                      {quoteState.quote.minOutput && <Row label="Minimum received">{quoteState.quote.minOutput} {plan.tokenOut}</Row>}
                      {quoteState.quote.fees.some((f) => f.amount) && <Row label="Fees">{quoteState.quote.fees.filter((f) => f.amount).map((f) => `${f.amount} ${f.token}`).join(' + ')}</Row>}
                    </>
                  )}
                  <Row label="You will sign">{valid.action === 'send' ? '1 transaction' : valid.action === 'stake' ? 'Up to 2 transactions (allowance, then deposit)' : 'The steps your wallet shows'}</Row>
                </dl>
{plan && !quoteState.quote && !quoteState.isLoading && chainId !== plan.from.chainId && isConnected && (
                  <p className="text-xs text-slate-400">The live quote appears once your wallet is on {plan.from.name}. Confirming switches your wallet there first.</p>
                )}
                {valid.action === 'bridge' && <p className="text-xs text-slate-400">Testnet routes only: names like Base or Arbitrum mean their Sepolia test networks.</p>}
                {planError && <p role="alert" className="text-xs text-amber-200">{planError}</p>}
                {quoteState.unsupported && <p role="alert" className="text-xs text-amber-200">Circle does not list a route for this request on testnet.</p>}
                {quoteState.error && <p role="alert" className="text-xs text-amber-200">{quoteState.error}</p>}
                {intent.warnings.map((w) => <p key={w} className="text-xs text-amber-200">{w}</p>)}

                <AgentChecklist items={checks} />

                {valid.action === 'send' ? (
                  <RiskScanner scan={risk.scan} isLoading={risk.isLoading} signature={risk.signature} acknowledgedFor={ackSig} onAcknowledge={setAckSig} subject="recipient" />
                ) : (
                  <p className="flex items-center gap-1.5 rounded-xl border border-green-400/30 bg-green-400/10 p-2.5 text-xs font-semibold text-green-200">
                    <ShieldCheck className="size-4" aria-hidden /> No outside recipient: the funds stay with your own wallet or the vault.
                  </p>
                )}

                {exec.state.step === 'working' && <p className="flex items-center gap-2 text-xs text-slate-300" aria-live="polite"><Loader2 className="size-4 animate-spin" aria-hidden /> {exec.state.detail}</p>}
                {exec.state.step === 'error' && (
                  <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-200">
                    <X className="mt-0.5 size-4 shrink-0" aria-hidden /> {exec.state.error}
                  </p>
                )}
                {done && (
                  <div className="space-y-1 rounded-xl border border-green-400/30 bg-green-400/10 p-3 text-xs text-green-200" role="status">
                    <p className="flex items-center gap-1.5 font-semibold"><Check className="size-4" aria-hidden /> Done</p>
                    {exec.state.explorerUrl ? <a href={exec.state.explorerUrl} target="_blank" rel="noopener noreferrer" className="underline">View transaction</a> : exec.state.tx && exec.state.chainId && <TxLink chainId={exec.state.chainId} hash={exec.state.tx} label="View transaction" />}
                  </div>
                )}
              </>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {valid && !done && (
                isConnected ? (
                  <button type="button" className="btn-primary flex-1" disabled={!canConfirm} onClick={confirm}>
                    {working ? 'Waiting for your wallet' : blockedByRisk ? 'Review the warnings first' : 'Confirm & Sign'}
                  </button>
                ) : (
                  <ConnectKitButton.Custom>{({ show }) => <button type="button" className="btn-primary flex-1" onClick={show}>Connect Wallet to continue</button>}</ConnectKitButton.Custom>
                )
              )}
              <button type="button" className="btn-ghost" onClick={cancel} disabled={working}>
                {done ? 'New request' : 'Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

