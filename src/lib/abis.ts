import { parseAbi } from 'viem'

/** Circle CCTP V2 TokenMessenger (source chain). */
export const tokenMessengerAbi = parseAbi([
  'function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)',
])

/** TokenMessengerV2 burn with a hook; the Forwarding Service hook makes Circle mint on the destination for you. */
export const tokenMessengerHookAbi = parseAbi([
  'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)',
])

/** Circle CCTP V2 MessageTransmitter (destination chain). */
export const messageTransmitterAbi = parseAbi([
  'function receiveMessage(bytes message, bytes attestation) returns (bool success)',
  'function usedNonces(bytes32 eventNonce) view returns (uint256)',
])

/** ArcVault (deployed on Arc Testnet). */
export const vaultAbi = parseAbi([
  'function deposit(uint256 amount, uint32 lockDays) returns (uint256 id)',
  'function claimAndDeposit(bytes message, bytes attestation, uint32 lockDays) returns (uint256 id)',
  'function claimToWallet(bytes message, bytes attestation) returns (uint256 netAmount)',
  'function requestEarlyUnlock(uint256 id)',
  'function withdraw(uint256 id)',
  'function fundRewards(uint256 amount)',
  'function apyBps(uint32 lockDays, bool viaBridge) pure returns (uint16)',
  'function totalPrincipal() view returns (uint256)',
  'function rewardPool() view returns (uint256)',
  'function getPositionIds(address user) view returns (uint256[])',
  'function positions(uint256 id) view returns (address owner, uint128 principal, uint128 reward, uint64 startTime, uint64 unlockTime, uint64 earlyUnlockAt, uint32 lockDays, bool viaBridge, bool withdrawn)',
  'function EARLY_UNLOCK_DELAY() view returns (uint256)',
  'function EARLY_UNLOCK_PENALTY_BPS() view returns (uint16)',
])

/** BatchPayment (deployed on Arc Testnet): non-custodial multi-recipient ERC-20 payments. */
export const batchPaymentAbi = parseAbi([
  'function batchTransfer(address token, address[] recipients, uint256[] amounts, bool skipFailed) returns (uint256 total, uint256 paid)',
  'function MAX_RECIPIENTS() view returns (uint256)',
  'event BatchSent(address indexed payer, address indexed token, uint256 recipientCount, uint256 paid, uint256 total)',
  'event TransferSkipped(address indexed payer, address indexed recipient, uint256 amount)',
])
