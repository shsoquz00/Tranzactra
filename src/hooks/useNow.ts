'use client'

import { useEffect, useState } from 'react'

/** Current time in milliseconds, refreshed on an interval so "due" states appear while the page stays open. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}
