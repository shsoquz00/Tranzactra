import { hexToBigInt, keccak256, parseAbi, slice, toHex, type Address, type Hex } from 'viem'

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/
const asAddress = (raw: string | undefined): Address | undefined => (raw && ADDRESS_PATTERN.test(raw) ? (raw as Address) : undefined)

/** MilestoneEscrow on Arc Testnet (public value from .env). */
export const ESCROW_ADDRESS = asAddress(process.env.NEXT_PUBLIC_MILESTONE_ESCROW_ADDRESS)
export const ESCROW_DEPLOY_BLOCK = Number(process.env.NEXT_PUBLIC_ESCROW_DEPLOY_BLOCK ?? 0)
export const MAX_MILESTONES = 10

const milestone = '(uint128 amount, uint8 status, uint64 submittedAt, uint64 resubmitUntil, string title, string proof)'

export const escrowAbi = parseAbi([
  'function createEscrow(address token, address contributor, uint64 deadline, uint128[] amounts, string[] titles, address arbiter) returns (uint256 id)',
  `function getEscrow(uint256 id) view returns (address payer, address contributor, address token, uint64 deadline, ${milestone}[] milestones, address arbiter)`,
  'function escrowCount() view returns (uint256)',
  'function REVIEW_PERIOD() view returns (uint256)',
  'function CLAIM_WINDOW() view returns (uint256)',
  'function submitProof(uint256 id, uint256 index, string proof)',
  'function approve(uint256 id, uint256 index)',
  'function reject(uint256 id, uint256 index, string reason)',
  'function claimAfterTimeout(uint256 id, uint256 index)',
  'function resolve(uint256 id, uint256 index, bool releaseToContributor)',
  'function reclaim(uint256 id, uint256 index)',
  'function waive(uint256 id, uint256 index)',
  'function expire(uint256 id, uint256 index)',
  'event EscrowCreated(uint256 indexed id, address indexed payer, address indexed contributor, address token, uint256 total, uint64 deadline, address arbiter)',
])

export const ESCROW_CREATED_TOPIC: Hex = keccak256(toHex('EscrowCreated(uint256,address,address,address,uint256,uint64,address)'))

export type MilestoneStatus = 'Pending' | 'Submitted' | 'Released' | 'Refunded'
export const STATUS_NAMES: readonly MilestoneStatus[] = ['Pending', 'Submitted', 'Released', 'Refunded']

export interface EscrowMilestone {
  amount: bigint
  status: MilestoneStatus
  submittedAt: number
  resubmitUntil: number
  title: string
  proof: string
}

export interface EscrowView {
  id: bigint
  payer: Address
  contributor: Address
  token: Address
  deadline: number
  milestones: EscrowMilestone[]
  arbiter: Address
}

/** The arbiter lives in the non-indexed part of EscrowCreated: token, total, deadline, arbiter. */
export function parseCreatedArbiter(data: Hex): Address {
  return slice(data, 96, 128).replace(/^0x0{24}/, '0x') as Address
}

export const createdId = (topic: Hex) => hexToBigInt(topic)

/** Only http and https links become clickable; anything else is shown as plain text. */
export function safeProofUrl(proof: string): string | undefined {
  try {
    const url = new URL(proof)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}
