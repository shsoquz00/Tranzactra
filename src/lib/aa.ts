/**
 * Account abstraction settings, read from the environment. Nothing here is a secret by design, but a provider URL usually
 * carries an API key: because NEXT_PUBLIC_ values are bundled into the browser app, restrict that key to this site's address and
 * attach a sponsorship policy with a spending cap at your provider.
 *
 * Any ERC-4337 provider that speaks the ERC-7677 paymaster API works (Pimlico, Alchemy, ZeroDev, Biconomy and others).
 * `{chainId}` in a URL is replaced with the chain id, for example https://api.pimlico.io/v2/{chainId}/rpc?apikey=...
 */
const clean = (v: string | undefined) => (v ?? '').trim()

export const AA_PAYMASTER_URL = clean(process.env.NEXT_PUBLIC_PAYMASTER_RPC_URL)
/** Bundler endpoint. Many providers serve bundler and paymaster from one URL, so it defaults to the paymaster URL. */
export const AA_BUNDLER_URL = clean(process.env.NEXT_PUBLIC_BUNDLER_RPC_URL) || AA_PAYMASTER_URL
export const AA_POLICY_ID = clean(process.env.NEXT_PUBLIC_PAYMASTER_POLICY_ID)

/** Chains where gasless claims are offered. Arc is left out unless you list it: the sponsor must support it and, for the vault route, only your smart account can claim. */
const chainList = clean(process.env.NEXT_PUBLIC_AA_CHAIN_IDS) || '84532,421614,11155111'
export const AA_CHAIN_IDS: readonly number[] = chainList
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0)

export const AA_ENABLED = AA_PAYMASTER_URL.startsWith('https://') && AA_BUNDLER_URL.startsWith('https://')

export const isGaslessChain = (chainId: number): boolean => AA_ENABLED && AA_CHAIN_IDS.includes(chainId)

export const aaUrl = (template: string, chainId: number): string => template.split('{chainId}').join(String(chainId))
