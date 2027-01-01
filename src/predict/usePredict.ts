'use client'

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAccount, useSignMessage } from 'wagmi'
import { api, ApiError } from './api'
import type { AdminActivityFilter, AdminActivityPage, AdminOverview, AdminPredictionFilter, AdminPredictionsPage, Me, PredictAsset, PredictState, Prediction } from './types'

/** Server state, refreshed every second. Prices, rounds and the clock offset all come from the server. */
export function usePredictState() {
  return useQuery<PredictState, ApiError>({
    queryKey: ['predict', 'state'],
    queryFn: async ({ signal }) => {
      const sent = Date.now()
      const state = await api<Omit<PredictState, 'clockOffsetMs'>>('/state', { signal })
      const received = Date.now()
      return { ...state, clockOffsetMs: state.serverNow - (sent + received) / 2 }
    },
    refetchInterval: 1_000,
    retry: false,
    staleTime: 500,
  })
}

/** Server time, ticking four times a second, for countdown displays. The server enforces every deadline itself. */
export function useServerNow(offsetMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [])
  return now + offsetMs
}

export function useTicks(asset: PredictAsset, seconds = 1_200) {
  return useQuery({
    queryKey: ['predict', 'ticks', asset, seconds],
    queryFn: ({ signal }) => api<{ ticks: Array<{ t: number; p: number }> }>(`/ticks?asset=${asset}&seconds=${seconds}`, { signal }),
    refetchInterval: 2_000,
    retry: false,
  })
}

// ---- session token, kept per wallet in this browser
const KEY = 'predict:sessions:v1'
const listeners = new Set<() => void>()
const readAll = (): Record<string, string> => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return typeof v === 'object' && v !== null ? (v as Record<string, string>) : {}
  } catch {
    return {}
  }
}
const writeToken = (address: string, token: string | null) => {
  const all = readAll()
  if (token) all[address.toLowerCase()] = token
  else delete all[address.toLowerCase()]
  localStorage.setItem(KEY, JSON.stringify(all))
  listeners.forEach((l) => l())
}
let snapshot = ''
const getSnapshot = () => {
  const next = localStorage.getItem(KEY) ?? '{}'
  if (next !== snapshot) snapshot = next
  return snapshot
}
const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** Sign in with the connected wallet: the server issues a nonce, the wallet signs it, the server returns a session. */
export function usePredictSession() {
  const { address, isConnected } = useAccount()
  const { signMessageAsync } = useSignMessage()
  const queryClient = useQueryClient()
  const raw = useSyncExternalStore(subscribe, getSnapshot)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  let token: string | null = null
  try {
    token = address ? ((JSON.parse(raw) as Record<string, string>)[address.toLowerCase()] ?? null) : null
  } catch {
    token = null
  }

  const signIn = useCallback(async () => {
    if (!address) return
    setBusy(true)
    setError(null)
    try {
      const { nonce, message } = await api<{ nonce: string; message: string }>('/auth/nonce', { method: 'POST', body: { address } })
      const signature = await signMessageAsync({ message })
      const result = await api<{ token: string }>('/auth/verify', { method: 'POST', body: { address, nonce, signature } })
      writeToken(address, result.token)
      await queryClient.invalidateQueries({ queryKey: ['predict', 'me'] })
    } catch (e) {
      const text = e instanceof Error ? e.message : 'Sign-in failed.'
      setError(/user rejected|denied/i.test(text) ? 'Sign-in was cancelled.' : text)
    } finally {
      setBusy(false)
    }
  }, [address, signMessageAsync, queryClient])

  const signOut = useCallback(() => {
    if (address) writeToken(address, null)
  }, [address])

  return { address, isConnected, token, signIn, signOut, busy, error }
}

export function useMe(token: string | null, onExpired: () => void) {
  return useQuery<Me, ApiError>({
    queryKey: ['predict', 'me', token],
    enabled: !!token,
    queryFn: async ({ signal }) => {
      try {
        return await api<Me>('/me', { token, signal })
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) onExpired()
        throw e
      }
    },
    refetchInterval: 4_000,
    retry: false,
  })
}

export function usePredictions(token: string | null, limit = 50) {
  return useQuery<{ predictions: Prediction[] }, ApiError>({
    queryKey: ['predict', 'predictions', token, limit],
    enabled: !!token,
    queryFn: ({ signal }) => api(`/predictions?limit=${limit}`, { token, signal }),
    refetchInterval: 4_000,
    retry: false,
  })
}

export function useAdminOverview(token: string | null, enabled: boolean) {
  return useQuery<AdminOverview, ApiError>({
    queryKey: ['predict', 'admin', token],
    enabled: !!token && enabled,
    queryFn: ({ signal }) => api('/admin/overview', { token, signal }),
    refetchInterval: 2_000,
    retry: false,
  })
}

export function useAdminPredictions(token: string | null, filter: AdminPredictionFilter, address: string, page: number, pageSize: number) {
  const params = new URLSearchParams({ state: filter, limit: String(pageSize), offset: String(page * pageSize) })
  if (address) params.set('address', address)
  return useQuery<AdminPredictionsPage, ApiError>({
    queryKey: ['predict', 'admin', 'predictions', token, filter, address, page, pageSize],
    enabled: !!token,
    queryFn: ({ signal }) => api(`/admin/predictions?${params.toString()}`, { token, signal }),
    refetchInterval: 5_000,
    placeholderData: keepPreviousData,
    retry: false,
  })
}

export function useAdminActivity(token: string | null, kind: AdminActivityFilter, address: string, page: number, pageSize: number) {
  const params = new URLSearchParams({ kind, limit: String(pageSize), offset: String(page * pageSize) })
  if (address) params.set('address', address)
  return useQuery<AdminActivityPage, ApiError>({
    queryKey: ['predict', 'admin', 'activity', token, kind, address, page, pageSize],
    enabled: !!token,
    queryFn: ({ signal }) => api(`/admin/activity?${params.toString()}`, { token, signal }),
    refetchInterval: 8_000,
    placeholderData: keepPreviousData,
    retry: false,
  })
}
