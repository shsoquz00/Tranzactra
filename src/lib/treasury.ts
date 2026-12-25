import { decodeFunctionData, erc20Abi, encodeFunctionData, isAddressEqual, parseAbi, type Address, type Hex } from 'viem'
import { batchPaymentAbi, vaultAbi } from '@/lib/abis'
import { fmtUsdc, shortAddress } from '@/lib/format'
import { ARC, ARC_CHAIN_ID, BATCH_PAYMENT_ADDRESS, VAULT_ADDRESS, tokenAddress } from '@/lib/networks'
import { Amount, gasTokenToUsdc } from '@/onchain-money'

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/
const rawFactory = process.env.NEXT_PUBLIC_TREASURY_FACTORY_ADDRESS
/** TreasuryFactory on Arc Testnet (public value from .env). */
export const TREASURY_FACTORY_ADDRESS: Address | undefined = rawFactory && ADDRESS_PATTERN.test(rawFactory) ? (rawFactory as Address) : undefined

export const MAX_TREASURY_OWNERS = 10
export const MAX_PROPOSAL_CALLS = 5

const callTuple = '(address target, uint256 value, bytes data)'

export const treasuryFactoryAbi = parseAbi([
  'function createTreasury(address[] owners, uint256 threshold) returns (address treasury)',
  'function getTreasuries(address owner) view returns (address[])',
  'event TreasuryCreated(address indexed treasury, address indexed creator, uint256 threshold, address[] owners)',
])

export const treasuryAbi = parseAbi([
  'function threshold() view returns (uint256)',
  'function getOwners() view returns (address[])',
  'function isOwner(address owner) view returns (bool)',
  'function proposalCount() view returns (uint256)',
  `function getProposal(uint256 id) view returns (address proposer, bool executed, bool cancelled, uint64 createdAt, uint32 confirmations, string description, ${callTuple}[] calls)`,
  'function hasConfirmed(uint256 id, address owner) view returns (bool)',
  `function propose(${callTuple}[] calls, string description) returns (uint256 id)`,
  'function confirm(uint256 id)',
  'function revoke(uint256 id)',
  'function cancel(uint256 id)',
  'function execute(uint256 id)',
])

export interface TreasuryCall {
  target: Address
  value: bigint
  data: Hex
}

// Call builders: each proposal is a list of plain calls the treasury runs once enough owners approve.

const approveCall = (token: Address, spender: Address, amount: bigint): TreasuryCall => ({
  target: token,
  value: 0n,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] }),
})

/** Approve the batch contract for the total, then pay every recipient from the treasury. */
export function buildBatchCalls(token: Address, recipients: Address[], amounts: bigint[], skipFailed: boolean): TreasuryCall[] {
  if (!BATCH_PAYMENT_ADDRESS) throw new Error('The batch payment contract is not configured.')
  const total = amounts.reduce((sum, a) => sum + a, 0n)
  return [
    approveCall(token, BATCH_PAYMENT_ADDRESS, total),
    {
      target: BATCH_PAYMENT_ADDRESS,
      value: 0n,
      data: encodeFunctionData({ abi: batchPaymentAbi, functionName: 'batchTransfer', args: [token, recipients, amounts, skipFailed] }),
    },
  ]
}

/** Approve USDC for the vault, then lock it from the treasury. */
export function buildVaultDeposit(amount: bigint, lockDays: number): TreasuryCall[] {
  if (!VAULT_ADDRESS) throw new Error('The vault is not configured.')
  return [
    approveCall(ARC.usdc, VAULT_ADDRESS, amount),
    { target: VAULT_ADDRESS, value: 0n, data: encodeFunctionData({ abi: vaultAbi, functionName: 'deposit', args: [amount, lockDays] }) },
  ]
}

export function buildVaultAction(kind: 'withdraw' | 'requestEarlyUnlock', positionId: bigint): TreasuryCall[] {
  if (!VAULT_ADDRESS) throw new Error('The vault is not configured.')
  return [{ target: VAULT_ADDRESS, value: 0n, data: encodeFunctionData({ abi: vaultAbi, functionName: kind, args: [positionId] }) }]
}

export function buildTransfer(token: Address, to: Address, amount: bigint): TreasuryCall[] {
  return [{ target: token, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }) }]
}

// Decoding: owners must see what a proposal does from its calldata, never from the proposer's description.

function symbolOf(token: Address): string {
  if (isAddressEqual(token, ARC.usdc)) return 'USDC'
  const eurc = tokenAddress(ARC, 'EURC')
  if (eurc && isAddressEqual(token, eurc)) return 'EURC'
  return shortAddress(token)
}

const decodeAbi = [...erc20Abi, ...vaultAbi, ...batchPaymentAbi]

/** One plain-language line for a call, or a clear "unrecognized" line. */
export function describeCall(call: TreasuryCall): string {
  const nativeNote = call.value > 0n ? ` (also sends ${fmtUsdc(gasTokenToUsdc(ARC_CHAIN_ID, Amount.fromRaw(call.value, ARC.nativeDecimals)).raw, 4)} USDC of gas funds)` : ''
  try {
    const { functionName, args } = decodeFunctionData({ abi: decodeAbi, data: call.data })
    const known = (what: string) => `${what}${nativeNote}`
    switch (functionName) {
      case 'approve': {
        const [spender, amount] = args
        const who = BATCH_PAYMENT_ADDRESS && isAddressEqual(spender, BATCH_PAYMENT_ADDRESS) ? 'the batch payment contract' : VAULT_ADDRESS && isAddressEqual(spender, VAULT_ADDRESS) ? 'the vault' : shortAddress(spender)
        return known(`Allow ${who} to spend ${fmtUsdc(amount)} ${symbolOf(call.target)}`)
      }
      case 'transfer': {
        const [to, amount] = args
        return known(`Send ${fmtUsdc(amount)} ${symbolOf(call.target)} to ${shortAddress(to)}`)
      }
      case 'batchTransfer': {
        const [token, recipients, amounts, skip] = args as readonly [Address, readonly Address[], readonly bigint[], boolean]
        const total = amounts.reduce((s, a) => s + a, 0n)
        return known(`Pay ${recipients.length} recipient${recipients.length === 1 ? '' : 's'}, ${fmtUsdc(total)} ${symbolOf(token)} in total${skip ? ' (skips blocked recipients)' : ''}`)
      }
      case 'deposit': {
        const [amount, days] = args
        return known(`Lock ${fmtUsdc(amount)} USDC in the vault for ${days} days`)
      }
      case 'withdraw':
        return known(`Withdraw vault position #${String((args)[0])}`)
      case 'requestEarlyUnlock':
        return known(`Request early unlock for vault position #${String((args)[0])}`)
      default:
        break
    }
  } catch {
    // fall through to the generic line
  }
  return `Unrecognized call to ${shortAddress(call.target)} (${call.data.slice(0, 10)})${nativeNote}`
}
