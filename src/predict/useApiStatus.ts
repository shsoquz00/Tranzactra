'use client'

import { useSyncExternalStore } from 'react'
import { getApiStatus, subscribeApiStatus, type ApiStatus } from './api'

/** Which Predict.live server is answering, and what failed on the way. Updates after every request. */
export function useApiStatus(): ApiStatus {
  return useSyncExternalStore(subscribeApiStatus, getApiStatus, getApiStatus)
}
