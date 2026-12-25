'use client'

import dynamic from 'next/dynamic'

// Wallets, localStorage, canvas and live market sockets only exist in the browser, so the app is never rendered on the server.
const Providers = dynamic(() => import('./providers').then((m) => m.Providers), {
  ssr: false,
  loading: () => (
    <div role="status" aria-live="polite" style={{ padding: 24, fontFamily: 'ui-monospace, monospace', fontSize: 13, color: '#475569' }}>
      Loading Tranzactra…
    </div>
  ),
})

export function ClientRoot() {
  return <Providers />
}
