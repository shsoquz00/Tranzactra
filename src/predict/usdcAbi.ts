import { parseAbi } from 'viem'

/** The PredictEscrow functions and events the app uses. Enums arrive as uint8: status 0 Open, 1 Locked, 2 Settled, 3 Refunded. */
export const escrowAbi = parseAbi([
  'function predict(uint8 lane, uint64 idx, uint8 side, uint256 amount)',
  'function claim(uint8 lane, uint64 idx)',
  'function lockRound(uint8 lane, uint64 idx, uint128 entryPrice)',
  'function settleRound(uint8 lane, uint64 idx, uint128 exitPrice)',
  'function refundStale(uint8 lane, uint64 idx)',
  'function pause()',
  'function unpause()',
  'function claimable(uint8 lane, uint64 idx, address user) view returns (uint256)',
  'function getRound(uint8 lane, uint64 idx) view returns ((uint8 status, uint8 outcome, uint8 refundReason, uint128 poolUp, uint128 poolDown, uint128 entryPrice, uint128 exitPrice, uint128 payoutPool))',
  'function getPosition(uint8 lane, uint64 idx, address user) view returns ((uint128 amount, uint8 side, bool claimed))',
  'function roundTimes(uint8 lane, uint64 idx) view returns (uint64 opensAt, uint64 locksAt, uint64 endsAt)',
  'function paused() view returns (bool)',
  'function operator() view returns (address)',
  'function owner() view returns (address)',
  'function feeBps() view returns (uint16)',
  'function minStake() view returns (uint256)',
  'function maxStake() view returns (uint256)',
  'function lockBuffer() view returns (uint32)',
  'function staleTimeout() view returns (uint32)',
  'function accruedFees() view returns (uint256)',
  'event Predicted(uint8 indexed lane, uint64 indexed idx, address indexed user, uint8 side, uint256 amount)',
  'event RoundLocked(uint8 indexed lane, uint64 indexed idx, uint128 entryPrice)',
  'event RoundSettled(uint8 indexed lane, uint64 indexed idx, uint128 exitPrice, uint8 outcome, uint256 fee)',
  'event RoundRefunded(uint8 indexed lane, uint64 indexed idx, uint8 reason)',
  'event Claimed(uint8 indexed lane, uint64 indexed idx, address indexed user, uint256 amount)',
  'error PredictionsPaused()',
  'error PredictionWindowClosed()',
  'error AlreadyPredicted()',
  'error InvalidAmount()',
  'error InvalidSide()',
  'error InvalidLane()',
  'error InvalidStatus()',
  'error TooEarly()',
  'error NothingToClaim()',
  'error NotClaimable()',
  'error UnsupportedTokenTransfer()',
  'error AmountOverflow()',
])

/** Plain-language text for the contract's errors, so a failed transaction explains itself. */
export const ESCROW_ERROR_TEXT: Record<string, string> = {
  PredictionsPaused: 'Predictions are paused right now.',
  PredictionWindowClosed: 'This round just closed for predictions. Try the next one.',
  AlreadyPredicted: 'You already made a prediction in this round.',
  InvalidAmount: 'That stake is outside the allowed range.',
  InvalidSide: 'Pick UP or DOWN.',
  InvalidLane: 'That market does not exist.',
  InvalidStatus: 'This round is not open for that action.',
  TooEarly: 'That action is not available yet.',
  NothingToClaim: 'There is nothing to claim for this round.',
  NotClaimable: 'This round has not been settled yet.',
  UnsupportedTokenTransfer: 'The USDC transfer did not arrive in full, so nothing was staked.',
  AmountOverflow: 'That amount is too large.',
}

export const ROUND_STATUS = ['open', 'locked', 'settled', 'refunded'] as const
export const REFUND_REASON = ['none', 'no_opposition', 'tie', 'stale'] as const
