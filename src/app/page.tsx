import { ClientRoot } from './client-root'

/** The whole dApp is one client-side application (wallets, charts and live data need the browser), mounted by ClientRoot. */
export default function Page() {
  return <ClientRoot />
}
