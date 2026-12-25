// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title MilestoneEscrow
/// @notice Fully funded ERC-20 milestone escrow with payer review and optional arbitration.
/// @dev Only plain, non-rebasing ERC-20 tokens are supported. Transfer-tax tokens are unsupported.
///      Proof submission is bounded by each milestone's resubmitUntil, initially the deadline.
///      Choosing no arbiter accepts the risk that unreviewed proofs earn timeout payment.
///      Unsettled Submitted work becomes refundable by the payer after REVIEW_PERIOD + CLAIM_WINDOW.
///      No administrator, early cancellation of Submitted work by the payer, or arbitrary fund recovery.
contract MilestoneEscrow is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Lifecycle of an independently settled milestone.
    enum Status {
        /// @notice Awaiting a proof, including after rejection.
        Pending,
        /// @notice Awaiting payer review, arbitration, or an available contributor timeout claim.
        Submitted,
        /// @notice Paid to the contributor; terminal state.
        Released,
        /// @notice Returned to the payer; terminal state.
        Refunded
    }

    /// @notice One funded unit of work and its current review state.
    struct Milestone {
        /// @notice Token amount in base units.
        uint128 amount;
        /// @notice Current lifecycle state.
        Status status;
        /// @notice Timestamp of the current submission, zero when Pending.
        uint64 submittedAt;
        /// @notice Inclusive proof-submission deadline, extended upon rejection.
        uint64 resubmitUntil;
        /// @notice Immutable human-readable work title.
        string title;
        /// @notice Most recent proof text or reference, empty when Pending.
        string proof;
    }

    /// @notice Parties, asset, refund deadline, and independently funded milestones.
    struct Escrow {
        /// @notice Account funding and reviewing the work.
        address payer;
        /// @notice Account submitting work and receiving releases.
        address contributor;
        /// @notice Optional independent arbiter; zero enables contributor timeout claims.
        address arbiter;
        /// @notice Plain ERC-20 asset used for every milestone.
        IERC20 token;
        /// @notice Initial submission deadline and minimum resubmission deadline after rejection.
        uint64 deadline;
        /// @notice Ordered list of funded milestones.
        Milestone[] milestones;
    }

    /// @notice Maximum number of milestones in one escrow.
    uint256 public constant MAX_MILESTONES = 10;
    /// @notice Review window before a contributor timeout claim or arbiter resolution is available.
    uint256 public constant REVIEW_PERIOD = 14 days;
    /// @notice Settlement window after review, before the payer may expire Submitted work.
    uint256 public constant CLAIM_WINDOW = 60 days;
    /// @notice Minimum time allowed for resubmission after rejection.
    uint256 public constant MIN_RESUBMIT_WINDOW = 7 days;
    /// @notice Maximum UTF-8 byte length of a title.
    uint256 public constant MAX_TITLE_BYTES = 120;
    /// @notice Maximum UTF-8 byte length of a proof.
    uint256 public constant MAX_PROOF_BYTES = 300;
    /// @notice Maximum UTF-8 byte length of a rejection reason.
    uint256 public constant MAX_REASON_BYTES = 200;

    /// @notice The token or contributor address was zero.
    error ZeroAddress();
    /// @notice The contributor cannot also be the payer.
    error InvalidContributor();
    /// @notice A nonzero arbiter cannot be the payer or contributor.
    error InvalidArbiter();
    /// @notice Milestone arrays differ in length, are empty, or exceed the maximum.
    error InvalidMilestoneCount();
    /// @notice The deadline must be strictly in the future.
    error InvalidDeadline();
    /// @notice Milestone amounts must be nonzero.
    error InvalidAmount();
    /// @notice Title must contain between one and MAX_TITLE_BYTES bytes.
    error InvalidTitleLength();
    /// @notice Proof must contain between one and MAX_PROOF_BYTES bytes.
    error InvalidProofLength();
    /// @notice Rejection reason exceeds MAX_REASON_BYTES bytes.
    error InvalidReasonLength();
    /// @notice The token did not credit precisely the requested escrow funding.
    error UnsupportedTokenTransfer();
    /// @notice The escrow identifier does not exist.
    error InvalidEscrow();
    /// @notice The milestone index is outside the escrow's list.
    error InvalidMilestone();
    /// @notice Only the escrow payer may perform this action.
    error NotPayer();
    /// @notice Only the escrow contributor may perform this action.
    error NotContributor();
    /// @notice Only the escrow's nonzero arbiter may resolve a submission.
    error NotArbiter();
    /// @notice An arbiter is configured, so contributor timeout claims are disabled.
    error ArbiterRequired();
    /// @notice The milestone's current state does not allow this action.
    error InvalidStatus();
    /// @notice The review timeout for a claim or arbiter resolution has not yet elapsed.
    /// @param eligibleAt Earliest timestamp of a timeout claim or arbiter resolution.
    error ReviewPeriodActive(uint256 eligibleAt);
    /// @notice The payer's review window has elapsed, so rejection is no longer permitted.
    error ReviewPeriodOver();
    /// @notice The claim window has ended; contributor timeout claims and arbitration are closed.
    error ClaimWindowOver();
    /// @notice The claim window has not ended, so payer expiry is not yet permitted.
    /// @param expiresAt Earliest timestamp of payer expiry.
    error ClaimWindowActive(uint256 expiresAt);
    /// @notice The milestone's proof-submission deadline has passed.
    error SubmissionWindowClosed();
    /// @notice The milestone's refund deadline has not strictly passed.
    error DeadlineNotPassed();
    /// @notice A submission or resubmission timestamp cannot fit in its uint64 field.
    error TimestampOverflow();

    /// @dev Number of escrows created; also the next zero-based identifier.
    uint256 private _escrowCount;
    /// @dev Escrows indexed by their zero-based identifier.
    mapping(uint256 => Escrow) private _escrows;

    /// @notice An escrow was created and fully funded.
    /// @param id Escrow identifier.
    /// @param payer Funding and reviewing account.
    /// @param contributor Work provider and release recipient.
    /// @param token Escrow asset address.
    /// @param total Total tokens funded in base units.
    /// @param deadline Initial proof-submission and Pending-work refund deadline.
    /// @param arbiter Optional independent arbiter; zero enables timeout claims.
    event EscrowCreated(
        uint256 indexed id,
        address indexed payer,
        address indexed contributor,
        address token,
        uint256 total,
        uint64 deadline,
        address arbiter
    );
    /// @notice The contributor submitted a milestone for review.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    /// @param proof Submitted proof text or reference.
    event ProofSubmitted(uint256 indexed id, uint256 indexed index, string proof);
    /// @notice A milestone was paid to the contributor.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    /// @param amount Tokens released in base units.
    /// @param byTimeout True for a contributor timeout claim; false for payer approval or arbitration.
    event Released(uint256 indexed id, uint256 indexed index, uint256 amount, bool byTimeout);
    /// @notice The payer returned a submission to Pending.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    /// @param reason Optional explanation, bounded in bytes.
    event Rejected(uint256 indexed id, uint256 indexed index, string reason);
    /// @notice A milestone was refunded to the payer by reclaim, expiry, contributor waiver, or arbitration.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    /// @param amount Tokens returned in base units.
    event Refunded(uint256 indexed id, uint256 indexed index, uint256 amount);

    /// @notice Create and fully fund between one and ten milestones.
    /// @dev The caller must approve the total first. A funding mismatch reverts all state changes.
    ///      An arbiter disables contributor timeout claims and decides unresolved Submitted work
    ///      after REVIEW_PERIOD and strictly before REVIEW_PERIOD + CLAIM_WINDOW from submission.
    ///      Choosing address(0) accepts that silence enables contributor claims during that window
    ///      even if the submitted proof is inadequate; proof is not validated.
    ///      Once that window ends, the payer may expire unsettled Submitted work for a refund.
    /// @param token Plain ERC-20 asset, without rebasing or transfer fees.
    /// @param contributor Nonzero work provider distinct from the caller.
    /// @param deadline Future initial submission deadline; rejection can extend resubmission time.
    /// @param amounts Nonzero milestone amounts in token base units.
    /// @param titles Nonempty work titles of at most MAX_TITLE_BYTES bytes each.
    /// @param arbiter Optional independent arbiter, distinct from both parties when nonzero.
    /// @return id Newly created zero-based escrow identifier.
    function createEscrow(
        IERC20 token,
        address contributor,
        uint64 deadline,
        uint128[] calldata amounts,
        string[] calldata titles,
        address arbiter
    ) external nonReentrant returns (uint256 id) {
        if (address(token) == address(0) || contributor == address(0)) revert ZeroAddress();
        if (contributor == msg.sender) revert InvalidContributor();
        if (arbiter != address(0) && (arbiter == msg.sender || arbiter == contributor)) revert InvalidArbiter();
        if (deadline <= block.timestamp) revert InvalidDeadline();

        id = _escrowCount++;
        Escrow storage escrow = _escrows[id];
        escrow.payer = msg.sender;
        escrow.contributor = contributor;
        escrow.arbiter = arbiter;
        escrow.token = token;
        escrow.deadline = deadline;
        uint256 total = _initializeMilestones(escrow, amounts, titles);
        _fundEscrow(escrow, id, total);
    }

    /// @notice Submit proof for Pending work and start a fresh review window.
    /// @dev Submission is allowed only through the milestone's inclusive resubmitUntil timestamp.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    /// @param proof Nonempty proof text or reference, bounded by MAX_PROOF_BYTES.
    function submitProof(uint256 id, uint256 index, string calldata proof) external nonReentrant {
        Escrow storage escrow = _getEscrow(id);
        if (msg.sender != escrow.contributor) revert NotContributor();
        Milestone storage milestone = _getMilestone(escrow, index);
        if (milestone.status != Status.Pending) revert InvalidStatus();
        if (block.timestamp > milestone.resubmitUntil) revert SubmissionWindowClosed();
        uint256 length = bytes(proof).length;
        if (length == 0 || length > MAX_PROOF_BYTES) revert InvalidProofLength();
        if (block.timestamp > type(uint64).max) revert TimestampOverflow();
        milestone.status = Status.Submitted;
        milestone.submittedAt = uint64(block.timestamp);
        milestone.proof = proof;
        emit ProofSubmitted(id, index, proof);
    }

    /// @notice Approve Submitted work and pay its contributor immediately.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    function approve(uint256 id, uint256 index) external nonReentrant {
        Escrow storage escrow = _getEscrow(id);
        if (msg.sender != escrow.payer) revert NotPayer();
        Milestone storage milestone = _getMilestone(escrow, index);
        if (milestone.status != Status.Submitted) revert InvalidStatus();
        milestone.status = Status.Released;
        escrow.token.safeTransfer(escrow.contributor, milestone.amount);
        emit Released(id, index, milestone.amount, false);
    }

    /// @notice Reject Submitted work, clearing proof and review clock for resubmission.
    /// @dev Rejection is permitted only strictly before the review window elapses and sets
    ///      resubmitUntil to the later of the escrow deadline or MIN_RESUBMIT_WINDOW from now.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    /// @param reason Optional reason of at most MAX_REASON_BYTES bytes.
    function reject(uint256 id, uint256 index, string calldata reason) external nonReentrant {
        Escrow storage escrow = _getEscrow(id);
        if (msg.sender != escrow.payer) revert NotPayer();
        Milestone storage milestone = _getMilestone(escrow, index);
        if (milestone.status != Status.Submitted) revert InvalidStatus();
        if (block.timestamp >= uint256(milestone.submittedAt) + REVIEW_PERIOD) revert ReviewPeriodOver();
        if (bytes(reason).length > MAX_REASON_BYTES) revert InvalidReasonLength();
        uint256 resubmitUntil = block.timestamp + MIN_RESUBMIT_WINDOW;
        if (resubmitUntil < escrow.deadline) resubmitUntil = escrow.deadline;
        if (resubmitUntil > type(uint64).max) revert TimestampOverflow();
        milestone.resubmitUntil = uint64(resubmitUntil);
        milestone.status = Status.Pending;
        milestone.submittedAt = 0;
        delete milestone.proof;
        emit Rejected(id, index, reason);
    }

    /// @notice Claim Submitted work once the payer's review window has elapsed, only without an arbiter.
    /// @dev Available from submittedAt + REVIEW_PERIOD (inclusive) until
    ///      submittedAt + REVIEW_PERIOD + CLAIM_WINDOW (exclusive); later calls revert ClaimWindowOver.
    ///      Choosing no arbiter accepts timeout payment for any nonempty proof, even a dummy proof.
    ///      With an arbiter configured, only approval or arbiter resolution can release Submitted work.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    function claimAfterTimeout(uint256 id, uint256 index) external nonReentrant {
        Escrow storage escrow = _getEscrow(id);
        if (msg.sender != escrow.contributor) revert NotContributor();
        if (escrow.arbiter != address(0)) revert ArbiterRequired();
        Milestone storage milestone = _getMilestone(escrow, index);
        if (milestone.status != Status.Submitted) revert InvalidStatus();
        uint256 eligibleAt = uint256(milestone.submittedAt) + REVIEW_PERIOD;
        if (block.timestamp < eligibleAt) revert ReviewPeriodActive(eligibleAt);
        if (block.timestamp >= eligibleAt + CLAIM_WINDOW) revert ClaimWindowOver();
        milestone.status = Status.Released;
        escrow.token.safeTransfer(escrow.contributor, milestone.amount);
        emit Released(id, index, milestone.amount, true);
    }

    /// @notice Resolve Submitted work after its review period, only as the configured arbiter.
    /// @dev Available from submittedAt + REVIEW_PERIOD (inclusive) until
    ///      submittedAt + REVIEW_PERIOD + CLAIM_WINDOW (exclusive); later calls revert ClaimWindowOver.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    /// @param releaseToContributor True releases payment; false refunds the payer.
    function resolve(uint256 id, uint256 index, bool releaseToContributor) external nonReentrant {
        Escrow storage escrow = _getEscrow(id);
        if (escrow.arbiter == address(0) || msg.sender != escrow.arbiter) revert NotArbiter();
        Milestone storage milestone = _getMilestone(escrow, index);
        if (milestone.status != Status.Submitted) revert InvalidStatus();
        uint256 eligibleAt = uint256(milestone.submittedAt) + REVIEW_PERIOD;
        if (block.timestamp < eligibleAt) revert ReviewPeriodActive(eligibleAt);
        if (block.timestamp >= eligibleAt + CLAIM_WINDOW) revert ClaimWindowOver();
        if (releaseToContributor) {
            milestone.status = Status.Released;
            escrow.token.safeTransfer(escrow.contributor, milestone.amount);
            emit Released(id, index, milestone.amount, false);
        } else {
            _refund(escrow, milestone, id, index);
        }
    }

    /// @notice Expire unsettled Submitted work and refund the payer after its claim window ends.
    /// @dev Only the payer may call, at or after submittedAt + REVIEW_PERIOD + CLAIM_WINDOW.
    ///      At that exact timestamp, contributor timeout claims and arbiter resolution are closed.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    function expire(uint256 id, uint256 index) external nonReentrant {
        Escrow storage escrow = _getEscrow(id);
        if (msg.sender != escrow.payer) revert NotPayer();
        Milestone storage milestone = _getMilestone(escrow, index);
        if (milestone.status != Status.Submitted) revert InvalidStatus();
        uint256 expiresAt = uint256(milestone.submittedAt) + REVIEW_PERIOD + CLAIM_WINDOW;
        if (block.timestamp < expiresAt) revert ClaimWindowActive(expiresAt);
        _refund(escrow, milestone, id, index);
    }

    /// @notice Reclaim Pending work strictly after the milestone's resubmitUntil timestamp.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    function reclaim(uint256 id, uint256 index) external nonReentrant {
        Escrow storage escrow = _getEscrow(id);
        if (msg.sender != escrow.payer) revert NotPayer();
        Milestone storage milestone = _getMilestone(escrow, index);
        if (milestone.status != Status.Pending) revert InvalidStatus();
        if (block.timestamp <= milestone.resubmitUntil) revert DeadlineNotPassed();
        _refund(escrow, milestone, id, index);
    }

    /// @notice Waive Pending or Submitted work and refund the payer at any time.
    /// @param id Escrow identifier.
    /// @param index Milestone index.
    function waive(uint256 id, uint256 index) external nonReentrant {
        Escrow storage escrow = _getEscrow(id);
        if (msg.sender != escrow.contributor) revert NotContributor();
        Milestone storage milestone = _getMilestone(escrow, index);
        if (milestone.status != Status.Pending && milestone.status != Status.Submitted) revert InvalidStatus();
        _refund(escrow, milestone, id, index);
    }

    /// @notice Return the number of escrows created.
    /// @return count Number of escrows; valid identifiers are strictly below this value.
    function escrowCount() external view returns (uint256 count) {
        return _escrowCount;
    }

    /// @notice Return parties, asset, deadline, arbiter, and the complete bounded milestone list.
    /// @param id Existing escrow identifier.
    /// @return payer Funding and reviewing account.
    /// @return contributor Work provider and release recipient.
    /// @return token ERC-20 asset address.
    /// @return deadline Initial submission and Pending-work refund deadline.
    /// @return milestones Complete milestones including proof, review state, and resubmitUntil.
    /// @return arbiter Optional independent arbiter; zero enables contributor timeout claims.
    function getEscrow(uint256 id) external view returns (
        address payer,
        address contributor,
        address token,
        uint64 deadline,
        Milestone[] memory milestones,
        address arbiter
    ) {
        Escrow storage escrow = _getEscrow(id);
        return (escrow.payer, escrow.contributor, address(escrow.token), escrow.deadline, escrow.milestones, escrow.arbiter);
    }

    /// @dev Validate and initialize the bounded milestone list separately from funding.
    /// @param escrow New escrow storage reference.
    /// @param amounts Nonzero milestone amounts in token base units.
    /// @param titles Bounded, nonempty milestone titles.
    /// @return total Total funding required in token base units.
    function _initializeMilestones(Escrow storage escrow, uint128[] calldata amounts, string[] calldata titles)
        private returns (uint256 total)
    {
        uint256 length = amounts.length;
        if (length == 0 || length > MAX_MILESTONES || length != titles.length) {
            revert InvalidMilestoneCount();
        }
        for (uint256 i; i < length; ++i) {
            if (amounts[i] == 0) revert InvalidAmount();
            uint256 titleLength = bytes(titles[i]).length;
            if (titleLength == 0 || titleLength > MAX_TITLE_BYTES) revert InvalidTitleLength();
            total += uint256(amounts[i]);
            escrow.milestones.push(Milestone({
                amount: amounts[i],
                status: Status.Pending,
                submittedAt: 0,
                resubmitUntil: escrow.deadline,
                title: titles[i],
                proof: ""
            }));
        }
    }

    /// @dev Fund an initialized escrow, enforcing an exact token balance increase.
    /// @param escrow New escrow storage reference.
    /// @param id Escrow identifier for the event.
    /// @param total Required funding in token base units.
    function _fundEscrow(Escrow storage escrow, uint256 id, uint256 total) private {
        IERC20 token = escrow.token;
        uint256 beforeBalance = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), total);
        uint256 afterBalance = token.balanceOf(address(this));
        if (afterBalance < beforeBalance || afterBalance - beforeBalance != total) {
            revert UnsupportedTokenTransfer();
        }
        emit EscrowCreated(id, escrow.payer, escrow.contributor, address(token), total, escrow.deadline, escrow.arbiter);
    }

    /// @dev Resolve an existing escrow, avoiding accidental use of default mapping entries.
    /// @param id Escrow identifier.
    /// @return escrow Storage reference to the existing escrow.
    function _getEscrow(uint256 id) private view returns (Escrow storage escrow) {
        if (id >= _escrowCount) revert InvalidEscrow();
        return _escrows[id];
    }

    /// @dev Resolve a milestone with a custom error instead of an array-bounds panic.
    /// @param escrow Existing escrow storage reference.
    /// @param index Milestone index.
    /// @return milestone Storage reference to the milestone.
    function _getMilestone(Escrow storage escrow, uint256 index)
        private view returns (Milestone storage milestone)
    {
        if (index >= escrow.milestones.length) revert InvalidMilestone();
        return escrow.milestones[index];
    }

    /// @dev Mark a caller-validated milestone terminal before transferring its funds.
    /// @param escrow Existing escrow storage reference.
    /// @param milestone Pending or Submitted milestone validated by the caller.
    /// @param id Escrow identifier for the event.
    /// @param index Milestone index for the event.
    function _refund(Escrow storage escrow, Milestone storage milestone, uint256 id, uint256 index) private {
        milestone.status = Status.Refunded;
        escrow.token.safeTransfer(escrow.payer, milestone.amount);
        emit Refunded(id, index, milestone.amount);
    }
}
