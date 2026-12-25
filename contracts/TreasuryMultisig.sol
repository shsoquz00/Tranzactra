// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title TreasuryMultisig
/// @notice Fixed-owner M-of-N treasury for ERC-20 assets and native Arc gas funds.
/// @dev Uses ordinary CALL, never delegatecall. Ownership and threshold cannot change.
///      Token transfers and approvals are encoded as arbitrary calls; there is no token allowlist.
contract TreasuryMultisig is ReentrancyGuard {
    /// @notice Owner count is outside the supported range.
    error InvalidOwnerCount();
    /// @notice An owner is the zero address.
    error ZeroOwner();
    /// @notice An owner appears more than once.
    error DuplicateOwner(address owner);
    /// @notice Threshold is zero or exceeds the owner count.
    error InvalidThreshold();
    /// @notice The caller is not an owner.
    error NotOwner();
    /// @notice The proposal identifier does not exist.
    error InvalidProposal(uint256 id);
    /// @notice The proposal has already executed.
    error ProposalExecuted(uint256 id);
    /// @notice The proposal has been cancelled.
    error ProposalCancelled(uint256 id);
    /// @notice The caller has already confirmed this proposal.
    error AlreadyConfirmed(uint256 id);
    /// @notice The caller has not confirmed this proposal.
    error NotConfirmed(uint256 id);
    /// @notice Only the original proposer can cancel.
    error NotProposer();
    /// @notice Too few owners have confirmed this proposal.
    error InsufficientConfirmations();
    /// @notice The call count is zero or exceeds MAX_CALLS.
    error InvalidCallCount();
    /// @notice The description exceeds 200 bytes.
    error DescriptionTooLong();
    /// @notice The timestamp cannot fit in uint64.
    error TimestampOverflow();
    /// @notice A low-level call failed; all earlier calls and state changes are reverted.
    /// @param index Zero-based position of the failed call.
    /// @param returnData Raw revert data returned by the target.
    error CallFailed(uint256 index, bytes returnData);

    /// @notice Maximum number of fixed owners.
    uint256 public constant MAX_OWNERS = 10;
    /// @notice Maximum calls in a single proposal.
    uint256 public constant MAX_CALLS = 5;
    /// @notice Number of owner confirmations required for execution.
    uint256 public immutable threshold;

    /// @notice One arbitrary call to execute from the treasury.
    struct Call {
        /// @notice Call destination; may be a contract or a native-fund recipient.
        address target;
        /// @notice Native amount forwarded from the treasury balance.
        uint256 value;
        /// @notice Encoded calldata supplied to the target.
        bytes data;
    }

    /// @notice Immutable proposal payload with mutable approval and lifecycle state.
    struct Proposal {
        /// @notice Owner who created the proposal and may cancel it.
        address proposer;
        /// @notice Whether execution has started successfully; rolled back on failure.
        bool executed;
        /// @notice Whether the proposer has permanently cancelled the proposal.
        bool cancelled;
        /// @notice Creation timestamp in seconds.
        uint64 createdAt;
        /// @notice Current number of distinct confirming owners.
        uint32 confirmations;
        /// @notice Informational text, limited to 200 bytes and never interpreted.
        string description;
        /// @notice Fixed ordered call payload, containing one to five entries.
        Call[] calls;
    }

    /// @dev Fixed owner list in constructor order.
    address[] private _owners;
    /// @dev Fixed membership lookup populated only during construction.
    mapping(address => bool) private _isOwner;
    /// @dev Append-only proposal history; identifiers start at zero.
    Proposal[] private _proposals;
    /// @dev Per-proposal confirmations, retained after execution or cancellation.
    mapping(uint256 => mapping(address => bool)) private _confirmations;

    /// @notice A proposal was created; its payload is available through getProposal.
    /// @param id Proposal identifier.
    /// @param proposer Creating owner, whose confirmation is counted automatically.
    /// @param description Informational proposal description.
    event Proposed(uint256 indexed id, address indexed proposer, string description);
    /// @notice An owner confirmed, including the automatic proposer confirmation.
    /// @param id Proposal identifier.
    /// @param owner Confirming owner.
    event Confirmed(uint256 indexed id, address indexed owner);
    /// @notice An owner revoked their confirmation.
    /// @param id Proposal identifier.
    /// @param owner Revoking owner.
    event Revoked(uint256 indexed id, address indexed owner);
    /// @notice The proposer permanently cancelled a proposal.
    /// @param id Proposal identifier.
    /// @param proposer Cancelling proposer.
    event Cancelled(uint256 indexed id, address indexed proposer);
    /// @notice All calls in a proposal completed without a low-level revert.
    /// @param id Proposal identifier.
    /// @param executor Owner who triggered execution.
    event Executed(uint256 indexed id, address indexed executor);
    /// @notice Native funds arrived through receive.
    /// @param from Sending address.
    /// @param amount Native amount received.
    event Received(address indexed from, uint256 amount);

    /// @notice Restrict an operation to a constructor-defined owner.
    modifier onlyOwner() {
        if (!_isOwner[msg.sender]) revert NotOwner();
        _;
    }

    /// @notice Set the permanent owner set and confirmation threshold.
    /// @param owners_ One to ten unique, nonzero owner addresses.
    /// @param threshold_ Required confirmations, from one to owners_.length.
    constructor(address[] memory owners_, uint256 threshold_) {
        uint256 count = owners_.length;
        if (count == 0 || count > MAX_OWNERS) revert InvalidOwnerCount();
        if (threshold_ == 0 || threshold_ > count) revert InvalidThreshold();
        for (uint256 i = 0; i < count; ++i) {
            address owner = owners_[i];
            if (owner == address(0)) revert ZeroOwner();
            if (_isOwner[owner]) revert DuplicateOwner(owner);
            _isOwner[owner] = true;
            _owners.push(owner);
        }
        threshold = threshold_;
    }

    /// @notice Accept native Arc gas funds without creating a proposal.
    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    /// @notice Return the fixed owner list in constructor order.
    /// @return owners All treasury owners.
    function getOwners() external view returns (address[] memory owners) {
        return _owners;
    }

    /// @notice Check membership in the fixed owner set.
    /// @param owner Address to check.
    /// @return True if the address is an owner.
    function isOwner(address owner) external view returns (bool) {
        return _isOwner[owner];
    }

    /// @notice Create a fixed-payload proposal and automatically confirm as proposer.
    /// @dev Creation never executes calls, even when threshold is one.
    /// @param calls Ordered calls; length must be between one and MAX_CALLS.
    /// @param description Informational text of at most 200 bytes.
    /// @return id Zero-based identifier of the new proposal.
    function propose(Call[] calldata calls, string calldata description) external onlyOwner returns (uint256 id) {
        uint256 count = calls.length;
        if (count == 0 || count > MAX_CALLS) revert InvalidCallCount();
        if (bytes(description).length > 200) revert DescriptionTooLong();
        if (block.timestamp > type(uint64).max) revert TimestampOverflow();

        id = _proposals.length;
        Proposal storage proposal = _proposals.push();
        proposal.proposer = msg.sender;
        proposal.createdAt = uint64(block.timestamp);
        proposal.confirmations = 1;
        proposal.description = description;
        for (uint256 i = 0; i < count; ++i) {
            proposal.calls.push(Call({target: calls[i].target, value: calls[i].value, data: calls[i].data}));
        }
        _confirmations[id][msg.sender] = true;
        emit Proposed(id, msg.sender, description);
        emit Confirmed(id, msg.sender);
    }

    /// @notice Add the caller's confirmation to an active proposal.
    /// @param id Existing proposal identifier.
    function confirm(uint256 id) external onlyOwner {
        Proposal storage proposal = _activeProposal(id);
        if (_confirmations[id][msg.sender]) revert AlreadyConfirmed(id);
        _confirmations[id][msg.sender] = true;
        ++proposal.confirmations;
        emit Confirmed(id, msg.sender);
    }

    /// @notice Remove the caller's confirmation from an active proposal.
    /// @param id Existing proposal identifier.
    function revoke(uint256 id) external onlyOwner {
        Proposal storage proposal = _activeProposal(id);
        if (!_confirmations[id][msg.sender]) revert NotConfirmed(id);
        _confirmations[id][msg.sender] = false;
        --proposal.confirmations;
        emit Revoked(id, msg.sender);
    }

    /// @notice Permanently cancel the caller's unexecuted, active proposal.
    /// @param id Existing proposal identifier.
    function cancel(uint256 id) external {
        Proposal storage proposal = _activeProposal(id);
        if (proposal.proposer != msg.sender) revert NotProposer();
        proposal.cancelled = true;
        emit Cancelled(id, msg.sender);
    }

    /// @notice Execute all approved calls atomically, forwarding their native values.
    /// @dev Marks executed before external interactions. A failed CALL reverts the entire
    ///      transaction. Successful calls returning false are NOT treated as failures;
    ///      owners must verify target semantics, calldata, approvals, and return conventions.
    /// @param id Existing active proposal with at least threshold confirmations.
    function execute(uint256 id) external onlyOwner nonReentrant {
        Proposal storage proposal = _activeProposal(id);
        if (proposal.confirmations < threshold) revert InsufficientConfirmations();
        proposal.executed = true;
        uint256 count = proposal.calls.length;
        for (uint256 i = 0; i < count; ++i) {
            Call storage instruction = proposal.calls[i];
            (bool success, bytes memory returnData) = instruction.target.call{value: instruction.value}(instruction.data);
            if (!success) revert CallFailed(i, returnData);
        }
        emit Executed(id, msg.sender);
    }

    /// @notice Return the number of proposals ever created, including closed proposals.
    /// @return count Total proposal count.
    function proposalCount() external view returns (uint256 count) {
        return _proposals.length;
    }

    /// @notice Return complete proposal state and its ordered call payload.
    /// @param id Existing proposal identifier.
    /// @return proposer Creating owner.
    /// @return executed Whether the proposal has executed.
    /// @return cancelled Whether the proposal has been cancelled.
    /// @return createdAt Creation timestamp in seconds.
    /// @return confirmations Current confirmation count.
    /// @return description Informational description.
    /// @return calls Ordered calls approved by the owners.
    function getProposal(uint256 id)
        external
        view
        returns (
            address proposer,
            bool executed,
            bool cancelled,
            uint64 createdAt,
            uint32 confirmations,
            string memory description,
            Call[] memory calls
        )
    {
        Proposal storage proposal = _proposal(id);
        return (
            proposal.proposer,
            proposal.executed,
            proposal.cancelled,
            proposal.createdAt,
            proposal.confirmations,
            proposal.description,
            proposal.calls
        );
    }

    /// @notice Check an owner's current or retained confirmation on an existing proposal.
    /// @param id Existing proposal identifier.
    /// @param owner Address whose confirmation to read.
    /// @return confirmed Whether the owner has confirmed without revoking.
    function hasConfirmed(uint256 id, address owner) external view returns (bool confirmed) {
        _proposal(id);
        return _confirmations[id][owner];
    }

    /// @dev Resolve an existing proposal without lifecycle restrictions.
    /// @param id Proposal identifier.
    /// @return proposal Storage reference to the existing proposal.
    function _proposal(uint256 id) private view returns (Proposal storage proposal) {
        if (id >= _proposals.length) revert InvalidProposal(id);
        return _proposals[id];
    }

    /// @dev Resolve a proposal that is neither executed nor cancelled.
    /// @param id Proposal identifier.
    /// @return proposal Storage reference to the active proposal.
    function _activeProposal(uint256 id) private view returns (Proposal storage proposal) {
        proposal = _proposal(id);
        if (proposal.executed) revert ProposalExecuted(id);
        if (proposal.cancelled) revert ProposalCancelled(id);
    }
}
