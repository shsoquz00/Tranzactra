'use client'

import { useSyncExternalStore } from 'react'

const KEY = 'tranzactra:agent-history:v1'
const MAX = 8
const EMPTY: readonly string[] = []
let cache: readonly string[] | undefined
const listeners = new Set<() => void>()

function read(): readonly string[] {
  if (cache) return cache
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    cache = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 300).slice(0, MAX) : EMPTY
  } catch {
    cache = EMPTY
  }
  return cache
}

function write(next: readonly string[]) {
  cache = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* storage blocked: history lasts for this session */
  }
  listeners.forEach((l) => l())
}

/** Remember a command, newest first, without duplicates. */
export function pushPrompt(text: string): void {
  const t = text.trim()
  if (!t) return
  write([t, ...read().filter((p) => p !== t)].slice(0, MAX))
}

export const clearPrompts = (): void => write(EMPTY)

export function usePromptHistory(): readonly string[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    read,
    () => EMPTY,
  )
}
