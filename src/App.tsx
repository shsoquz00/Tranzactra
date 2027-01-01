'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { MotionConfig, motion } from 'framer-motion'
import { ArrowLeft } from 'lucide-react'
import { useAccount } from 'wagmi'
import { BridgeHub, type BridgeTool } from '@/components/BridgeHub'
import { ClaimModal } from '@/components/ClaimModal'
import { Hero, type ToolView } from '@/components/Hero'
import { HeroScene } from '@/components/HeroScene'
import { PaymentBackdrop } from '@/components/PaymentBackdrop'
import { PaymentsPage } from '@/components/PaymentsPage'
import { PositionsDrawer } from '@/components/PositionsDrawer'
import { NetworkBackdrop } from '@/components/NetworkBackdrop'
import { VaultBackdrop } from '@/components/VaultBackdrop'
import { HistoryDrawer } from '@/components/HistoryDrawer'
import { AgentPage } from '@/components/AgentPage'
import { PortfolioPage } from '@/components/PortfolioPage'
import { ActivityDrawer } from '@/components/ActivityDrawer'
import { UniversalHistoryDrawer } from '@/components/UniversalHistoryDrawer'
import { PositionsButton } from '@/components/PositionsButton'
import { PredictPage } from '@/predict/PredictPage'
import { LaunchpadPage } from '@/launchpad/LaunchpadPage'
import { TopBar } from '@/components/TopBar'
import { VaultCard } from '@/components/VaultCard'
import { useBridgeFlow } from '@/hooks/useBridgeFlow'
import { useNow } from '@/hooks/useNow'
import { buildActivity, sampleActivity } from '@/lib/activity'
import { useUniversalHistory } from '@/lib/universal'
import { ARC, BRIDGE_CHAINS, getBridgeChain, type BridgeChain, type TokenSymbol } from '@/lib/networks'

type View = 'home' | ToolView

const PAGE_COPY: Record<ToolView, { title: string }> = {
  bridge: { title: 'Bridge & Swap' },
  vault: { title: 'Arc Staking Vault' },
  payments: { title: 'Multi-Wallet Payment' },
  agent: { title: 'AI Execution Agent' },
  portfolio: { title: 'Portfolio' },
  predict: { title: 'Predict.live' },
  launchpad: { title: 'Memecoin Launchpad' },
}

/** The view lives in `?view=` and the bridge tool in `?tool=`, so reloads, deep links and the browser Back button all work. Old `?view=universal` and `?view=uniswap` links open the matching tab. */
function readLocation(): { view: View; tool: BridgeTool } {
  const params = new URLSearchParams(window.location.search)
  const value = params.get('view')
  if (value === 'universal' || value === 'uniswap') return { view: 'bridge', tool: value }
  const tool = params.get('tool')
  const view: View = value === 'bridge' || value === 'vault' || value === 'payments' || value === 'agent' || value === 'portfolio' || value === 'predict' || value === 'launchpad' ? value : 'home'
  return { view, tool: tool === 'universal' || tool === 'uniswap' ? tool : 'cctp' }
}

const locationUrl = (view: View, tool: BridgeTool): string => {
  if (view === 'home') return window.location.pathname
  return `${window.location.pathname}?view=${view}${view === 'bridge' && tool !== 'cctp' ? `&tool=${tool}` : ''}`
}

export default function App() {
  const { isConnected, address } = useAccount()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [universalHistoryOpen, setUniversalHistoryOpen] = useState(false)
  const universalRecords = useUniversalHistory(address)
  const [positionsOpen, setPositionsOpen] = useState(false)
  const [activityOpen, setActivityOpen] = useState(false)
  const nowMs = useNow(60_000)
  const [view, setView] = useState<View>(() => readLocation().view)
  const [tool, setTool] = useState<BridgeTool>(() => readLocation().tool)
  const [route, setRoute] = useState<{ from: BridgeChain; to: BridgeChain }>({ from: BRIDGE_CHAINS[0], to: ARC })
  // Portfolio shortcuts: a counter remounts the target card so it starts from the chosen chain and token.
  const [bridgePrefill, setBridgePrefill] = useState<{ token: TokenSymbol; n: number }>()
  const [swapPrefill, setSwapPrefill] = useState<{ chainId: number; token: TokenSymbol; n: number }>()
  // The flow hook stays mounted across views, so a transfer keeps progressing while you are on another page.
  const flow = useBridgeFlow()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const firstRender = useRef(true)

  useEffect(() => {
    const onPop = () => {
      const next = readLocation()
      setView(next.view)
      setTool(next.tool)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Move keyboard and screen-reader focus to the new page's heading after a switch (not on first load).
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    window.scrollTo(0, 0)
    headingRef.current?.focus({ preventScroll: true })
  }, [view])

  const closeHistory = useCallback(() => setHistoryOpen(false), [])
  const closeUniversalHistory = useCallback(() => setUniversalHistoryOpen(false), [])
  const closePositions = useCallback(() => setPositionsOpen(false), [])
  const closeActivity = useCallback(() => setActivityOpen(false), [])
  const realActivity = buildActivity(flow.records, universalRecords)
  const simulatedActivity = !isConnected || realActivity.length === 0
  const pendingClaims = flow.records.filter((r) => r.status === 'attested').length

  // History opens the Swap & Bridge log on that tab and in the agent; everywhere else it is the CCTP transfer log.
  const swapContext = view === 'agent' || (view === 'bridge' && tool === 'universal')

  const go = useCallback((next: View, nextTool?: BridgeTool) => {
    const chosen = nextTool ?? tool
    const url = locationUrl(next, chosen)
    if (url !== window.location.pathname + window.location.search) window.history.pushState(null, '', url)
    setView(next)
    if (next === 'bridge') setTool(chosen)
    setPositionsOpen(false)
    setUniversalHistoryOpen(false)
  }, [tool])

  // Switching tabs inside the section replaces the entry, so the Back button still leaves the section in one step.
  const selectTool = useCallback((next: BridgeTool) => {
    setTool(next)
    window.history.replaceState(null, '', locationUrl('bridge', next))
    setUniversalHistoryOpen(false)
  }, [])

  const bridgeFromPortfolio = useCallback(
    (chainId: number, token: TokenSymbol) => {
      const chain = getBridgeChain(chainId)
      if (!chain) return
      setRoute({ from: chain, to: chain.chainId === ARC.chainId ? BRIDGE_CHAINS[0] : ARC })
      setBridgePrefill((prev) => ({ token, n: (prev?.n ?? 0) + 1 }))
      go('bridge', 'cctp')
    },
    [go],
  )
  const swapFromPortfolio = useCallback(
    (chainId: number, token: TokenSymbol) => {
      setSwapPrefill((prev) => ({ chainId, token, n: (prev?.n ?? 0) + 1 }))
      go('bridge', 'universal')
    },
    [go],
  )

  return (
    <MotionConfig reducedMotion="user">
      <div className="theme-light min-h-dvh pb-3 md:pb-16">
        {/* Landing: light 3D cube. Bridge: light theme with floating network nodes. Vault: a rotating crystal vault core. */}
        {view === 'bridge' || view === 'agent' || view === 'portfolio' ? (
          <NetworkBackdrop />
        ) : view === 'vault' ? (
          <VaultBackdrop />
        ) : view === 'payments' ? (
          <PaymentBackdrop />
        ) : view === 'predict' || view === 'launchpad' ? null : (
          <HeroScene light />
        )}

        <TopBar onHome={() => go('home')} onActivity={() => setActivityOpen(true)} onHistory={() => (swapContext ? setUniversalHistoryOpen(true) : setHistoryOpen(true))} pendingClaims={swapContext ? 0 : pendingClaims}
          onPositions={view === 'vault' ? () => setPositionsOpen(true) : undefined}
        />

        <main className="relative z-10 mx-auto max-w-5xl px-3 pt-3 sm:px-4 sm:pt-5 lg:px-6 lg:pt-8 xl:max-w-6xl">
          <motion.div key={view} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
            {view === 'home' ? (
              <Hero onSelect={go} />
            ) : (
              <div className={`mx-auto space-y-3 ${view === 'predict' ? 'max-w-3xl lg:max-w-5xl' : view === 'launchpad' ? 'max-w-4xl lg:max-w-6xl' : view === 'payments' ? 'max-w-4xl xl:max-w-5xl' : view === 'vault' ? 'max-w-2xl lg:max-w-3xl' : view === 'agent' || view === 'portfolio' ? 'max-w-3xl lg:max-w-4xl' : 'max-w-xl sm:max-w-2xl'}`}>
                <div className={`flex items-center gap-3 ${view === 'predict' || view === 'launchpad' ? 'relative z-20 isolate rounded-xl bg-white/85 p-1' : ''}`}>
                  <button type="button" onClick={() => go('home')} className="btn-ghost shrink-0 font-mono !min-h-10 !px-3">
                    <ArrowLeft className="size-4" aria-hidden /> <span className="hidden sm:inline">Back to Home</span>
                    <span className="sm:hidden">Back</span>
                  </button>
                  <h2 ref={headingRef} tabIndex={-1} className="display scroll-mt-24 truncate text-lg font-bold text-white outline-none sm:text-2xl lg:text-3xl">
                    {PAGE_COPY[view].title}
                  </h2>
                  {view === 'vault' && (
                    <div className="ml-auto sm:hidden">
                      <PositionsButton onClick={() => setPositionsOpen(true)} labelAlways />
                    </div>
                  )}
                </div>

                {view === 'predict' ? (
                  <PredictPage />
                ) : view === 'launchpad' ? (
                  <LaunchpadPage />
                ) : view === 'agent' ? (
                  <AgentPage />
                ) : (
                <section
                  className={`glass-card ${view === 'vault' || view === 'payments' ? 'vault-glass p-3 sm:p-5 lg:p-6' : 'p-3 sm:p-4 lg:p-5'} ${view === 'payments' ? 'max-sm:flex max-sm:max-h-[calc(100dvh-9rem)] max-sm:flex-col max-sm:overflow-hidden' : ''}`} aria-label={PAGE_COPY[view].title}>
                  {view === 'portfolio' ? (
                    <PortfolioPage onBridge={bridgeFromPortfolio} onSwap={swapFromPortfolio} />
                  ) : view === 'bridge' ? (
                    <BridgeHub tool={tool} onToolChange={selectTool} flow={flow} route={route} onRouteChange={(from, to) => setRoute({ from, to })} bridgePrefill={bridgePrefill} swapPrefill={swapPrefill} onOpenSwap={swapFromPortfolio} />
                  ) : view === 'payments' ? (
                    <PaymentsPage />

                  ) : (
                    <VaultCard />
                  )}
                </section>
                )}
              </div>
            )}
          </motion.div>
        </main>

        <PositionsDrawer open={positionsOpen && view === 'vault'} onClose={closePositions} />

        <UniversalHistoryDrawer open={universalHistoryOpen && swapContext} records={universalRecords} connected={isConnected} onClose={closeUniversalHistory} />

        <ActivityDrawer open={activityOpen} items={simulatedActivity ? sampleActivity(nowMs) : realActivity} simulated={simulatedActivity} onClose={closeActivity} />

        <HistoryDrawer
          open={historyOpen}
          records={flow.records}
          connected={isConnected}
          onClaim={(id) => {
            setHistoryOpen(false)
            flow.openClaim(id)
          }}
          onClose={closeHistory}
        />

        {/* Always mounted: an attestation that lands while you are elsewhere still opens the claim options. */}
        <ClaimModal flow={flow} />
      </div>
    </MotionConfig>
  )
}
