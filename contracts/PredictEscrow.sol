// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title PredictEscrow
/// @notice Parimutuel BTC/ETH UP/DOWN escrow for plain, six-decimal USDC on Arc Testnet.
/// @dev The operator posts prices on chain and is trusted to report the prices at locksAt
///      and endsAt faithfully, even when submitting later. No oracle verification is performed.
///      The constructor's token must be genuine plain, non-rebasing, six-decimal USDC;
///      its identity and decimals are not verified. Amounts use token base units.
///      Rounding dust (at most one base unit per winner) stays in the contract and is
///      not withdrawable as fees. Pausing affects only new predictions.
///      All round stakes share custody at the escrow address; an issuer blocklist of
///      that address would freeze both payouts and refunds. refundStale only changes
///      accounting and is not protection against a token-level freeze. If this happens,
///      the owner should pause new predictions and involve the issuer.
contract PredictEscrow is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Round lifecycle; untouched rounds default to Open without registration.
    enum Status {
        /// @notice Predictions may be submitted during the entry window.
        Open,
        /// @notice The entry price is recorded and both sides are funded.
        Locked,
        /// @notice Winners may claim principal plus their share of net losing stakes.
        Settled,
        /// @notice All participants may reclaim their original stakes.
        Refunded
    }

    /// @notice Winning direction, numerically matching prediction sides.
    enum Outcome {
        /// @notice No winning direction has been assigned.
        None,
        /// @notice Exit price exceeds entry price; side 1 wins.
        Up,
        /// @notice Exit price is below entry price; side 2 wins.
        Down
    }

    /// @notice Reason all original stakes became refundable.
    enum RefundReason {
        /// @notice No refund has been assigned.
        None,
        /// @notice At least one side had no stake when locked.
        NoOpposition,
        /// @notice Entry and exit prices were equal.
        Tie,
        /// @notice A funded unresolved round exceeded its stale timeout.
        Stale
    }

    /// @notice Independently accounted round, keyed by lane and prediction epoch.
    struct Round {
        /// @notice Current lifecycle state.
        Status status;
        /// @notice Winning direction, or None before directional settlement.
        Outcome outcome;
        /// @notice Refund explanation, or None.
        RefundReason refundReason;
        /// @notice Total side-1 principal in token base units.
        uint128 poolUp;
        /// @notice Total side-2 principal in token base units.
        uint128 poolDown;
        /// @notice Operator-reported price at locksAt, in a consistent price scale.
        uint128 entryPrice;
        /// @notice Operator-reported price at endsAt, in the entry price's scale.
        uint128 exitPrice;
        /// @notice Losing principal after fees, distributed to winners pro rata.
        uint128 payoutPool;
    }

    /// @notice One non-additive prediction per account per round.
    struct Position {
        /// @notice Original stake in token base units; zero means no position.
        uint128 amount;
        /// @notice Chosen side: 1 for UP, 2 for DOWN.
        uint8 side;
        /// @notice Whether the refund or winning payout was transferred.
        bool claimed;
    }

    /// @notice Plain six-decimal staking token, supplied at construction.
    IERC20 public immutable usdc;
    /// @notice Fee on losing principal in basis points, capped at 1000.
    uint16 public immutable feeBps;
    /// @notice Minimum individual stake in token base units.
    uint256 public immutable minStake;
    /// @notice Maximum individual stake in token base units, also subject to uint128 pool capacity.
    uint256 public immutable maxStake;
    /// @notice Seconds before locksAt during which new predictions are forbidden.
    uint32 public immutable lockBuffer;
    /// @notice Seconds after endsAt before permissionless stale refunds become available.
    uint32 public immutable staleTimeout;
    /// @notice Account authorized to post entry/exit prices and pause predictions.
    address public operator;
    /// @notice Whether new predictions are disabled.
    bool public paused;
    /// @notice Settled fees not yet withdrawn, excluding rounding dust.
    uint256 public accruedFees;

    /// @dev Round storage; no registration transaction is needed.
    mapping(uint8 => mapping(uint64 => Round)) private _rounds;
    /// @dev Positions keyed by lane, prediction epoch, and account.
    mapping(uint8 => mapping(uint64 => mapping(address => Position))) private _positions;

    /// @notice A required token, owner, operator, or recipient address was zero.
    error ZeroAddress();
    /// @notice Ownership renunciation is disabled.
    error RenounceDisabled();
    /// @notice Fee exceeds 1000 basis points.
    error InvalidFee();
    /// @notice Stake limits do not satisfy 0 < minimum <= maximum.
    error InvalidStakeLimits();
    /// @notice Lane must be in the inclusive range 0 through 5.
    error InvalidLane();
    /// @notice Prediction side must be 1 or 2.
    error InvalidSide();
    /// @notice Stake is outside the configured inclusive bounds.
    error InvalidAmount();
    /// @notice Predictions are paused.
    error PredictionsPaused();
    /// @notice The caller is not the operator.
    error NotOperator();
    /// @notice The caller is neither operator nor owner.
    error NotOperatorOrOwner();
    /// @notice Current round state does not allow the requested transition.
    error InvalidStatus();
    /// @notice Current time is outside the prediction window.
    error PredictionWindowClosed();
    /// @notice The round has not yet reached the required timestamp.
    error TooEarly();
    /// @notice The caller already has a position in this round.
    error AlreadyPredicted();
    /// @notice Operator prices must be nonzero.
    error InvalidPrice();
    /// @notice A stake or accumulated side pool cannot fit in uint128.
    error AmountOverflow();
    /// @notice A derived round timestamp cannot fit in uint64.
    error TimestampOverflow();
    /// @notice The contract did not receive exactly the requested stake.
    error UnsupportedTokenTransfer();
    /// @notice There is no unclaimed payable position, or no funded pool for stale refund.
    error NothingToClaim();
    /// @notice The round is neither Settled nor Refunded.
    error NotClaimable();
    /// @notice Requested withdrawal exceeds accounted accrued fees.
    error InsufficientFees();

    /// @notice An account staked amount base units on side in the specified lane/epoch.
    event Predicted(uint8 indexed lane, uint64 indexed idx, address indexed user, uint8 side, uint256 amount);
    /// @notice Both pools were funded and the operator recorded entryPrice.
    event RoundLocked(uint8 indexed lane, uint64 indexed idx, uint128 entryPrice);
    /// @notice The operator recorded exitPrice and outcome; fee is in token base units.
    event RoundSettled(uint8 indexed lane, uint64 indexed idx, uint128 exitPrice, Outcome outcome, uint256 fee);
    /// @notice The specified round now refunds original stakes for reason.
    event RoundRefunded(uint8 indexed lane, uint64 indexed idx, RefundReason reason);
    /// @notice A user's refund or winning payout was transferred in token base units.
    event Claimed(uint8 indexed lane, uint64 indexed idx, address indexed user, uint256 amount);
    /// @notice Operator authority changed from previousOperator to newOperator.
    event OperatorUpdated(address indexed previousOperator, address indexed newOperator);
    /// @notice Prediction pause state was set by account.
    event PauseUpdated(address indexed account, bool paused);
    /// @notice Accrued fees were transferred to the specified recipient.
    event FeesWithdrawn(address indexed to, uint256 amount);

    /// @notice Initialize immutable staking rules and two-step ownership.
    /// @param usdc_ Plain six-decimal USDC token; nonzero.
    /// @param owner_ Initial owner, installed immediately; nonzero.
    /// @param operator_ Initial price publisher and emergency pauser; nonzero.
    /// @param feeBps_ Fee on losing principal, from 0 to 1000 inclusive.
    /// @param minStake_ Positive minimum stake in base units.
    /// @param maxStake_ Maximum stake in base units, at least minStake_.
    /// @param lockBuffer_ Seconds excluded immediately before each prediction lock.
    /// @param staleTimeout_ Seconds after endsAt before stale refund eligibility.
    constructor(
        IERC20 usdc_, address owner_, address operator_, uint16 feeBps_,
        uint256 minStake_, uint256 maxStake_, uint32 lockBuffer_, uint32 staleTimeout_
    ) Ownable(owner_) {
        if (address(usdc_) == address(0) || owner_ == address(0) || operator_ == address(0)) revert ZeroAddress();
        if (feeBps_ > 1000) revert InvalidFee();
        if (minStake_ == 0 || minStake_ > maxStake_ || maxStake_ > type(uint128).max) revert InvalidStakeLimits();
        usdc = usdc_;
        operator = operator_;
        feeBps = feeBps_;
        minStake = minStake_;
        maxStake = maxStake_;
        lockBuffer = lockBuffer_;
        staleTimeout = staleTimeout_;
    }

    /// @dev Restrict price publication to the current operator, not implicitly the owner.
    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    /// @notice Stake once on side (1 = UP, 2 = DOWN) for lane's currently open epoch idx.
    /// @dev Records effects before token interaction; an inexact receipt reverts everything.
    ///      A buffer at least as long as a lane's duration disables predictions in that lane.
    function predict(uint8 lane, uint64 idx, uint8 side, uint256 amount) external nonReentrant {
        if (paused) revert PredictionsPaused();
        (uint64 opensAt, uint64 locksAt,) = roundTimes(lane, idx);
        if (side != 1 && side != 2) revert InvalidSide();
        if (amount < minStake || amount > maxStake) revert InvalidAmount();
        if (block.timestamp < opensAt || block.timestamp + lockBuffer >= locksAt) revert PredictionWindowClosed();
        Round storage r = _rounds[lane][idx];
        if (r.status != Status.Open) revert InvalidStatus();
        Position storage p = _positions[lane][idx][msg.sender];
        if (p.amount != 0) revert AlreadyPredicted();
        uint128 stake = _toUint128(amount);
        if (side == 1) r.poolUp = _toUint128(uint256(r.poolUp) + amount);
        else r.poolDown = _toUint128(uint256(r.poolDown) + amount);
        p.amount = stake;
        p.side = side;
        uint256 beforeBalance = usdc.balanceOf(address(this));
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        uint256 afterBalance = usdc.balanceOf(address(this));
        if (afterBalance < beforeBalance || afterBalance - beforeBalance != amount) revert UnsupportedTokenTransfer();
        emit Predicted(lane, idx, msg.sender, side, amount);
    }

    /// @notice Publish entryPrice for lane/idx after locksAt, or refund a one-sided round.
    /// @dev May be called late; the operator is trusted to use the actual locksAt price.
    function lockRound(uint8 lane, uint64 idx, uint128 entryPrice) external onlyOperator {
        (, uint64 locksAt,) = roundTimes(lane, idx);
        Round storage r = _rounds[lane][idx];
        if (r.status != Status.Open) revert InvalidStatus();
        if (block.timestamp < locksAt) revert TooEarly();
        if (entryPrice == 0) revert InvalidPrice();
        if (r.poolUp == 0 || r.poolDown == 0) {
            _refund(r, lane, idx, RefundReason.NoOpposition);
            return;
        }
        r.status = Status.Locked;
        r.entryPrice = entryPrice;
        emit RoundLocked(lane, idx, entryPrice);
    }

    /// @notice Publish exitPrice for lane/idx after endsAt and account fees or refund a tie.
    /// @dev Fee is floor(losingPool * feeBps / 10000); winners' principal is never charged.
    function settleRound(uint8 lane, uint64 idx, uint128 exitPrice) external onlyOperator {
        (,, uint64 endsAt) = roundTimes(lane, idx);
        Round storage r = _rounds[lane][idx];
        if (r.status != Status.Locked) revert InvalidStatus();
        if (block.timestamp < endsAt) revert TooEarly();
        if (exitPrice == 0) revert InvalidPrice();
        r.exitPrice = exitPrice;
        if (exitPrice == r.entryPrice) {
            _refund(r, lane, idx, RefundReason.Tie);
            return;
        }
        Outcome outcome = exitPrice > r.entryPrice ? Outcome.Up : Outcome.Down;
        uint256 losePool = outcome == Outcome.Up ? r.poolDown : r.poolUp;
        uint256 fee = losePool * feeBps / 10000;
        accruedFees += fee;
        r.payoutPool = uint128(losePool - fee);
        r.outcome = outcome;
        r.status = Status.Settled;
        emit RoundSettled(lane, idx, exitPrice, outcome, fee);
    }

    /// @notice Anyone may refund funded unresolved lane/idx strictly after endsAt + staleTimeout.
    /// @dev Timeout enables a refund; it does not automatically disable operator transitions.
    function refundStale(uint8 lane, uint64 idx) external {
        (,, uint64 endsAt) = roundTimes(lane, idx);
        Round storage r = _rounds[lane][idx];
        if (r.status != Status.Open && r.status != Status.Locked) revert InvalidStatus();
        if (block.timestamp <= uint256(endsAt) + staleTimeout) revert TooEarly();
        if (uint256(r.poolUp) + r.poolDown == 0) revert NothingToClaim();
        _refund(r, lane, idx, RefundReason.Stale);
    }

    /// @notice Claim the caller's winning payout or full-stake refund for lane/idx.
    /// @dev Marks the position claimed before transfer. Losing positions cannot claim.
    function claim(uint8 lane, uint64 idx) external nonReentrant {
        _validateLane(lane);
        Position storage p = _positions[lane][idx][msg.sender];
        if (p.amount == 0 || p.claimed) revert NothingToClaim();
        Round storage r = _rounds[lane][idx];
        if (r.status != Status.Refunded && r.status != Status.Settled) revert NotClaimable();
        uint256 amount = _claimable(r, p);
        if (amount == 0) revert NothingToClaim();
        p.claimed = true;
        usdc.safeTransfer(msg.sender, amount);
        emit Claimed(lane, idx, msg.sender, amount);
    }

    /// @notice Return lane's duration: BTC lanes 0/1/2 and ETH lanes 3/4/5 use 300/600/900 seconds.
    function laneDuration(uint8 lane) public pure returns (uint32) {
        _validateLane(lane);
        return uint32(300) * (uint32(lane % 3) + 1);
    }

    /// @notice Return opensAt = idx*D, locksAt = (idx+1)*D, endsAt = (idx+2)*D.
    /// @dev Reverts with TimestampOverflow if any returned timestamp would truncate.
    function roundTimes(uint8 lane, uint64 idx)
        public pure returns (uint64 opensAt, uint64 locksAt, uint64 endsAt)
    {
        uint256 duration = laneDuration(lane);
        uint256 opening = uint256(idx) * duration;
        uint256 ending = opening + 2 * duration;
        if (ending > type(uint64).max) revert TimestampOverflow();
        return (uint64(opening), uint64(opening + duration), uint64(ending));
    }

    /// @notice Return round state for lane/idx; untouched rounds have zero-valued fields.
    function getRound(uint8 lane, uint64 idx) external view returns (Round memory) {
        _validateLane(lane);
        return _rounds[lane][idx];
    }

    /// @notice Return user's position in lane/idx; amount zero denotes no position.
    function getPosition(uint8 lane, uint64 idx, address user) external view returns (Position memory) {
        _validateLane(lane);
        return _positions[lane][idx][user];
    }

    /// @notice Return user's currently payable base units in lane/idx, or zero if none.
    /// @dev Invalid lanes revert; missing, claimed, losing, and unresolved positions return zero.
    function claimable(uint8 lane, uint64 idx, address user) external view returns (uint256) {
        _validateLane(lane);
        return _claimable(_rounds[lane][idx], _positions[lane][idx][user]);
    }

    /// @notice Ownership renunciation is disabled; use two-step ownership transfer instead.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /// @notice Set the nonzero price publisher and emergency pauser.
    function setOperator(address newOperator) external onlyOwner {
        if (newOperator == address(0)) revert ZeroAddress();
        address previous = operator;
        operator = newOperator;
        emit OperatorUpdated(previous, newOperator);
    }

    /// @notice Owner or operator may disable new predictions; all resolution/claim paths remain open.
    function pause() external {
        if (msg.sender != operator && msg.sender != owner()) revert NotOperatorOrOwner();
        paused = true;
        emit PauseUpdated(msg.sender, true);
    }

    /// @notice Only the owner may re-enable new predictions.
    function unpause() external onlyOwner {
        paused = false;
        emit PauseUpdated(msg.sender, false);
    }

    /// @notice Withdraw amount base units of accrued fees to nonzero to; never withdraw stakes or dust.
    function withdrawFees(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount > accruedFees) revert InsufficientFees();
        accruedFees -= amount;
        usdc.safeTransfer(to, amount);
        emit FeesWithdrawn(to, amount);
    }

    /// @dev Calculate a position's payable amount without modifying its state.
    ///      Each uint128 multiplication is widened to uint256 before multiplication.
    /// @param r Round containing pools and final state.
    /// @param p Position containing original principal and claim flag.
    /// @return amount Refund or winning payout, or zero when not payable.
    function _claimable(Round storage r, Position storage p) private view returns (uint256 amount) {
        if (p.amount == 0 || p.claimed) return 0;
        if (r.status == Status.Refunded) return p.amount;
        if (r.status != Status.Settled || p.side != uint8(r.outcome)) return 0;
        uint256 winningPool = r.outcome == Outcome.Up ? r.poolUp : r.poolDown;
        return uint256(p.amount) + uint256(p.amount) * r.payoutPool / winningPool;
    }

    /// @dev Set a caller-validated unresolved round to terminal refund state and emit its reason.
    /// @param r Round to mark refundable.
    /// @param lane Asset/duration lane.
    /// @param idx Prediction epoch index.
    /// @param reason Explanation for the refund.
    function _refund(Round storage r, uint8 lane, uint64 idx, RefundReason reason) private {
        r.status = Status.Refunded;
        r.refundReason = reason;
        emit RoundRefunded(lane, idx, reason);
    }

    /// @dev Reject lanes other than the six supported asset/duration combinations.
    /// @param lane Lane to validate.
    function _validateLane(uint8 lane) private pure {
        if (lane >= 6) revert InvalidLane();
    }

    /// @dev Check a stake or side-pool sum before narrowing it to uint128.
    /// @param amount Value to narrow.
    /// @return value Losslessly narrowed amount.
    function _toUint128(uint256 amount) private pure returns (uint128 value) {
        if (amount > type(uint128).max) revert AmountOverflow();
        return uint128(amount);
    }
}
