import { keccak256, parseAbi, toHex, type Address, type Hex } from 'viem'

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/
const asAddress = (raw: string | undefined): Address | undefined => (raw && ADDRESS_PATTERN.test(raw) ? (raw as Address) : undefined)

/** InheritanceFactory on Arc Testnet (public value from .env). */
export const INHERITANCE_FACTORY_ADDRESS = asAddress(process.env.NEXT_PUBLIC_INHERITANCE_FACTORY_ADDRESS)
export const INHERITANCE_DEPLOY_BLOCK = Number(process.env.NEXT_PUBLIC_INHERITANCE_DEPLOY_BLOCK ?? 0)

export const inheritanceFactoryAbi = parseAbi([
  'function createWallet() returns (address wallet)',
  'function walletOf(address owner) view returns (address)',
  'event WalletCreated(address indexed owner, address indexed wallet)',
  'event NomineeAnnounced(address indexed nominee, address indexed wallet, uint256 indexed id)',
])

export const inheritanceWalletAbi = parseAbi([
  'function GRACE_PERIOD() view returns (uint64)',
  'function deposit(uint256 amount, uint32 lockDays, address nominee) returns (uint256 id)',
  'function setNominee(uint256 id, address nominee)',
  'function requestEarlyUnlock(uint256 id)',
  'function withdraw(uint256 id)',
  'function sweep(uint256 id)',
  'function getPositionIds() view returns (uint256[])',
  'function nomineeOf(uint256 id) view returns (address)',
  'function collected(uint256 id) view returns (bool)',
  'function sweepEligibleAt(uint256 id) view returns (uint256)',
])

export const NOMINEE_ANNOUNCED_TOPIC: Hex = keccak256(toHex('NomineeAnnounced(address,address,uint256)'))

export const ZERO_ADDRESS: Address = '0x0000000000000000000000000000000000000000'

/** Human countdown such as "41d 6h". */
export function formatCountdown(seconds: number): string {
  if (seconds <= 0) return 'now'
  const d = Math.floor(seconds / 86_400)
  const h = Math.floor((seconds % 86_400) / 3_600)
  const m = Math.floor((seconds % 3_600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${Math.max(m, 1)}m`
}
