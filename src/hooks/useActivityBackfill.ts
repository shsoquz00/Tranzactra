'use client'

import { useEffect } from 'react'
import { useAccount } from 'wagmi'
import { getRecords } from '@/lib/history'
import { reportActivity } from '@/lib/report'
import { getURecords } from '@/lib/universal'

/** Once per wallet per visit, reports the bridge and swap transactions already saved in this browser, so earlier activity reaches the admin list too. */
export function useActivityBackfill() {
  const { address } = useAccount()
  useEffect(() => {
    if (!address) return
    const jobs: Array<() => void> = []
    for (const r of getRecords(address)) jobs.push(() => reportActivity('bridge', r.srcChainId, r.burnTx, address))
    for (const r of getURecords(address)) jobs.push(() => reportActivity(r.kind, r.fromChainId, r.tx, address))
    // Spread the calls out instead of sending them all at once.
    const timers = jobs.map((job, i) => window.setTimeout(job, 1_500 + i * 400))
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [address])
}
