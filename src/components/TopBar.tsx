'use client'

import { ConnectKitButton } from 'connectkit'
import { Wallet } from 'lucide-react'
import { useAccount } from 'wagmi'
import { Logo } from './Logo'
import { NavMenu } from './NavMenu'
import { NetworkSwitcher } from './NetworkSwitcher'
import { PositionsButton } from './PositionsButton'
import { UsdcIcon } from './ui'
import { useUsdcBalance } from '@/hooks/useUsdcBalance'
import { useActivityBackfill } from '@/hooks/useActivityBackfill'
import { fmtUsdc, shortAddress } from '@/lib/format'
import { getBridgeChain, type BridgeChain } from '@/lib/networks'

/** USDC balance on the wallet's current network, shown inside the connect button. */
function HeaderBalance({ chain }: { chain: BridgeChain }) {
  const { balance } = useUsdcBalance(chain.chainId, chain.usdc)
  return (
    <span className="hidden items-center gap-1.5 border-r border-sky-300/30 pr-2.5 tabular-nums text-slate-100 sm:inline-flex">
      <UsdcIcon size={14} />
      {fmtUsdc(balance, 2)}
    </span>
  )
}

function WalletButton() {
  const { chainId } = useAccount()
  useActivityBackfill()
  const chain = chainId !== undefined ? getBridgeChain(chainId) : undefined
  return (
    <ConnectKitButton.Custom>
      {({ isConnected, show, address }) => (
        <button
          type="button"
          onClick={show}
          className="inline-flex min-h-10 items-center gap-2 rounded-full border border-sky-300/40 bg-sky-400/10 px-3 text-xs font-semibold text-sky-300 sm:gap-2.5 sm:px-4 sm:text-sm transition hover:bg-sky-400/20 hover:shadow-[0_0_20px_rgba(56,189,248,0.3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
        >
          {isConnected && chain && <HeaderBalance chain={chain} />}
          <Wallet className="hidden size-4 sm:block" aria-hidden />
          <span className="tabular-nums">{isConnected && address ? shortAddress(address) : 'Connect'}</span>
        </button>
      )}
    </ConnectKitButton.Custom>
  )
}

export function TopBar({
  onHome,
  onHistory,
  onActivity,
  pendingClaims,
  onPositions,
}: {
  onHome: () => void
  onHistory: () => void
  onActivity: () => void
  pendingClaims: number
  /** Shown on the vault page only, outside the menu. On phones the vault page shows it next to its title instead. */
  onPositions?: () => void
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-canvas/70 backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl flex-nowrap items-center gap-1.5 px-3 py-2 sm:gap-2 sm:px-4 sm:py-3 lg:px-6 xl:max-w-6xl">
        <NavMenu onHistory={onHistory} onActivity={onActivity} pendingClaims={pendingClaims} />
        <h1 className="shrink-0">
          <button
            type="button"
            onClick={onHome}
            aria-label="Tranzactra, go to home"
            className="flex items-center gap-1.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 sm:gap-3"
          >
            <Logo className="size-8 shrink-0 sm:size-10 lg:size-11" />
            <span className="display whitespace-nowrap text-base font-bold tracking-tight text-white sm:text-xl lg:text-2xl">Tranzactra</span>
          </button>
        </h1>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          {onPositions && (
            <div className="hidden sm:block">
              <PositionsButton onClick={onPositions} />
            </div>
          )}
          <NetworkSwitcher />
          <WalletButton />
        </div>
      </div>
    </header>
  )
}
