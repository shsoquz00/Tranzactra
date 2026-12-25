// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Circle CCTP V2 message receiver.
interface IMessageTransmitterV2 {
    /// @notice Authenticate and execute a CCTP message.
    /// @param message Encoded CCTP message.
    /// @param attestation Circle attestation for the message.
    /// @return success Whether execution succeeded.
    function receiveMessage(bytes calldata message, bytes calldata attestation) external returns (bool success);
}

/// @title Arc CCTP Bridge & Vault
/// @notice Permissionless time-locked USDC vault with optional CCTP V2 claims.
/// @dev Intended for six-decimal USDC on Arc Testnet (0x3600000000000000000000000000000000000000).
///      Rewards are fixed simple-interest promises, but payouts depend on available funding.
///      There are no administrator, rescue, upgrade, or privileged withdrawal functions.
///      All positions share this contract's USDC balance, so an issuer-level blocklist of this address would freeze
///      every withdrawal; no on-chain mechanism can bypass that, so it is an accepted and disclosed issuer-trust risk.
contract ArcVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice A constructor dependency was the zero address.
    error ZeroAddress();
    /// @notice Only 7-, 30-, and 90-day locks are supported.
    error InvalidLockDuration();
    /// @notice The credited deposit is below one USDC.
    error DepositTooSmall();
    /// @notice A credited amount cannot fit in the position's uint128 principal.
    error AmountTooLarge();
    /// @notice A timestamp cannot fit in the position's uint64 fields.
    error TimestampOverflow();
    /// @notice A CCTP message lacks the complete fixed header and body.
    error MalformedMessage();
    /// @notice The message header recipient is not the configured CCTP V2 TokenMessenger.
    /// @param recipient Header recipient found in the message.
    error NotTokenMessenger(bytes32 recipient);
    /// @notice The caller's USDC balance increased by less than the parsed net mint amount.
    /// @param beforeBalance Caller USDC balance before the claim.
    /// @param afterBalance Caller USDC balance after the claim.
    /// @param expectedIncrease Net mint amount parsed from the message.
    error MintedAmountMismatch(uint256 beforeBalance, uint256 afterBalance, uint256 expectedIncrease);
    /// @notice A claimAndDeposit message does not restrict destinationCaller to this vault.
    /// @param destinationCaller Header destinationCaller found in the message.
    error WrongDestinationCaller(bytes32 destinationCaller);
    /// @notice The mint recipient is not the caller or is not a canonical EVM address.
    error NotMintRecipient();
    /// @notice The executed bridge fee exceeds the gross mint amount.
    error InvalidBridgeFee();
    /// @notice The transmitter returned false.
    error ReceiveFailed();
    /// @notice The position does not exist.
    /// @param id Position identifier that does not exist.
    error InvalidPosition(uint256 id);
    /// @notice Only the position owner may perform this action.
    /// @param id Position identifier.
    /// @param caller Account that attempted the action.
    /// @param positionOwner Account that owns the position.
    error NotPositionOwner(uint256 id, address caller, address positionOwner);
    /// @notice The position was already withdrawn.
    /// @param id Position identifier that was already withdrawn.
    error AlreadyWithdrawn(uint256 id);
    /// @notice An early unlock has already been requested.
    error EarlyUnlockAlreadyRequested();
    /// @notice A mature position does not need an early unlock request.
    error AlreadyUnlocked();
    /// @notice Neither normal maturity nor the early unlock deadline has passed.
    error StillLocked();
    /// @notice A token transfer unexpectedly reduced the vault balance.
    error UnexpectedBalanceDecrease();

    /// @notice Base annual rate for seven-day locks, in basis points.
    uint16 public constant APY_7_DAYS_BPS = 200;
    /// @notice Base annual rate for thirty-day locks, in basis points.
    uint16 public constant APY_30_DAYS_BPS = 500;
    /// @notice Base annual rate for ninety-day locks, in basis points.
    uint16 public constant APY_90_DAYS_BPS = 800;
    /// @notice Additional annual rate for deposits made through claimAndDeposit.
    uint16 public constant BRIDGE_BONUS_BPS = 100;
    /// @notice Waiting period after requesting early unlock, capped at maturity.
    uint256 public constant EARLY_UNLOCK_DELAY = 3 days;
    /// @notice Principal forfeited on an early withdrawal, in basis points.
    uint16 public constant EARLY_UNLOCK_PENALTY_BPS = 500;
    /// @notice Minimum credited principal in six-decimal USDC units.
    uint256 public constant MIN_DEPOSIT = 1e6;

    /// @notice ERC-20 USDC used for principal and rewards.
    IERC20 public immutable usdc;
    /// @notice CCTP V2 transmitter that validates and executes claims.
    IMessageTransmitterV2 public immutable messageTransmitter;
    /// @notice Canonical CCTP V2 TokenMessenger required as the message header recipient.
    address public immutable tokenMessenger;

    /// @notice A single position, packed into three storage slots.
    struct Position {
        /// @notice Account that alone can request unlock and withdraw.
        address owner;
        /// @notice Actual USDC credited at deposit, in smallest units.
        uint128 principal;
        /// @notice Fixed promised reward, rounded down at deposit.
        uint128 reward;
        /// @notice Deposit timestamp.
        uint64 startTime;
        /// @notice Normal maturity timestamp.
        uint64 unlockTime;
        /// @notice Early withdrawal deadline, or zero if not requested.
        uint64 earlyUnlockAt;
        /// @notice Selected lock tier in days.
        uint32 lockDays;
        /// @notice Whether this position was funded through a CCTP claim.
        bool viaBridge;
        /// @notice Whether principal has already been withdrawn.
        bool withdrawn;
    }

    /// @notice Positions indexed by their sequential identifier, starting at zero.
    mapping(uint256 => Position) public positions;
    /// @notice Identifier to assign to the next position.
    uint256 public nextPositionId;
    /// @notice Sum of principal for all positions not yet withdrawn.
    uint256 public totalPrincipal;
    /// @dev Append-only position history for each depositor.
    mapping(address => uint256[]) private _positionIds;

    /// @notice Emitted when actual received funds create a position.
    event Deposited(
        uint256 indexed id,
        address indexed owner,
        uint256 amount,
        uint32 lockDays,
        uint16 apyBps,
        bool viaBridge,
        uint64 unlockTime
    );
    /// @notice Emitted when the owner schedules an early withdrawal.
    event EarlyUnlockRequested(uint256 indexed id, uint64 earlyUnlockAt);
    /// @notice Emitted after withdrawal; principalPaid excludes any early penalty.
    event Withdrawn(
        uint256 indexed id, address indexed owner, uint256 principalPaid, uint256 rewardPaid, bool early
    );
    /// @notice Emitted with the actual received amount of a reward contribution.
    event RewardsFunded(address indexed from, uint256 amount);
    /// @notice Emitted when a CCTP claim mints net USDC directly to the recipient's wallet.
    event ClaimedToWallet(address indexed recipient, uint256 netAmount);

    /// @notice Set immutable token, transmitter, and messenger dependencies; creates no admin role.
    /// @param usdc_ Six-decimal USDC ERC-20 address.
    /// @param messageTransmitter_ Circle CCTP V2 MessageTransmitter address.
    /// @param tokenMessenger_ Canonical Circle CCTP V2 TokenMessenger address.
    constructor(address usdc_, address messageTransmitter_, address tokenMessenger_) {
        if (usdc_ == address(0) || messageTransmitter_ == address(0) || tokenMessenger_ == address(0)) revert ZeroAddress();
        usdc = IERC20(usdc_);
        messageTransmitter = IMessageTransmitterV2(messageTransmitter_);
        tokenMessenger = tokenMessenger_;
    }

    /// @notice Read the annual simple-interest rate for a supported lock tier.
    /// @param lockDays Lock duration: 7, 30, or 90 days.
    /// @param viaBridge Whether the CCTP deposit bonus applies.
    /// @return rate Annual rate in basis points.
    function apyBps(uint32 lockDays, bool viaBridge) public pure returns (uint16 rate) {
        if (lockDays == 7) rate = APY_7_DAYS_BPS;
        else if (lockDays == 30) rate = APY_30_DAYS_BPS;
        else if (lockDays == 90) rate = APY_90_DAYS_BPS;
        else revert InvalidLockDuration();
        if (viaBridge) rate += BRIDGE_BONUS_BPS;
    }

    /// @notice Return the complete position history for an account, including withdrawals.
    /// @param user Account whose history to read.
    /// @return ids Position identifiers belonging to user.
    function getPositionIds(address user) external view returns (uint256[] memory ids) {
        return _positionIds[user];
    }

    /// @notice Return token balance in excess of outstanding principal, saturating at zero.
    /// @return available Unreserved USDC available for reward payments.
    function rewardPool() public view returns (uint256 available) {
        uint256 balance = usdc.balanceOf(address(this));
        return balance > totalPrincipal ? balance - totalPrincipal : 0;
    }

    /// @notice Pull approved USDC from the caller and lock the actual received amount.
    /// @param amount Requested transfer amount in smallest USDC units.
    /// @param lockDays Supported lock duration in days.
    /// @return id Identifier of the newly created position.
    function deposit(uint256 amount, uint32 lockDays) external nonReentrant returns (uint256 id) {
        uint16 rate = apyBps(lockDays, false);
        return _createPosition(_pull(amount), lockDays, rate, false);
    }

    /// @notice Claim a CCTP mint directly to the caller's wallet without a vault deposit.
    /// @dev The transmitter mints USDC straight to the caller; the vault never custodies it.
    ///      The vault must be the burn message's destinationCaller for front-run protection.
    ///      Unrestricted destinationCaller messages are accepted but can be claimed directly by anyone.
    /// @param message CCTP V2 message with a 148-byte header and at least a 228-byte body.
    /// @param attestation Circle attestation authorizing the message.
    /// @return netAmount Mint amount after the executed bridge fee.
    function claimToWallet(bytes calldata message, bytes calldata attestation)
        external
        nonReentrant
        returns (uint256 netAmount)
    {
        netAmount = _parseClaim(message, msg.sender);
        if (!messageTransmitter.receiveMessage(message, attestation)) revert ReceiveFailed();
        emit ClaimedToWallet(msg.sender, netAmount);
        return netAmount;
    }

    /// @notice Claim a CCTP mint to the caller, then pull the net USDC into a position.
    /// @dev The caller must preapprove this vault. A failed pull rolls back the entire claim.
    ///      The transmitter authenticates the message; this function checks the TokenMessenger,
    ///      mint recipient, and that the caller receives at least the net amount in USDC.
    ///      The message must restrict destinationCaller to this vault for front-run protection.
    /// @param message CCTP V2 message with a 148-byte header and at least a 228-byte body.
    /// @param attestation Circle attestation authorizing the message.
    /// @param lockDays Supported lock duration in days.
    /// @return id Identifier of the newly created bridge-bonus position.
    function claimAndDeposit(bytes calldata message, bytes calldata attestation, uint32 lockDays)
        external
        nonReentrant
        returns (uint256 id)
    {
        uint16 rate = apyBps(lockDays, true);
        uint256 netAmount = _parseClaim(message, msg.sender);
        bytes32 destinationCaller = bytes32(message[108:140]);
        if (destinationCaller != bytes32(uint256(uint160(address(this))))) revert WrongDestinationCaller(destinationCaller);
        uint256 beforeBalance = usdc.balanceOf(msg.sender);
        if (!messageTransmitter.receiveMessage(message, attestation)) revert ReceiveFailed();
        uint256 afterBalance = usdc.balanceOf(msg.sender);
        if (afterBalance < beforeBalance || afterBalance - beforeBalance < netAmount) {
            revert MintedAmountMismatch(beforeBalance, afterBalance, netAmount);
        }
        return _createPosition(_pull(netAmount), lockDays, rate, true);
    }

    /// @notice Schedule withdrawal after three days, or normal maturity if sooner.
    /// @param id Position owned by the caller.
    function requestEarlyUnlock(uint256 id) external nonReentrant {
        Position storage position = _ownedPosition(id);
        if (position.earlyUnlockAt != 0) revert EarlyUnlockAlreadyRequested();
        if (block.timestamp >= position.unlockTime) revert AlreadyUnlocked();
        uint256 deadline = block.timestamp + EARLY_UNLOCK_DELAY;
        if (deadline > position.unlockTime) deadline = position.unlockTime;
        position.earlyUnlockAt = uint64(deadline);
        emit EarlyUnlockRequested(id, uint64(deadline));
    }

    /// @notice Withdraw to the owner at maturity, or after a requested early unlock deadline.
    /// @dev Mature withdrawals reserve all outstanding principal before computing available rewards.
    ///      Early withdrawals forfeit all rewards and leave a floor-rounded 5% principal penalty.
    /// @param id Position owned by the caller.
    function withdraw(uint256 id) external nonReentrant {
        Position storage position = _ownedPosition(id);
        uint256 principal = position.principal;
        uint256 principalPaid = principal;
        uint256 rewardPaid = 0;
        bool early = block.timestamp < position.unlockTime;
        if (early) {
            if (position.earlyUnlockAt == 0 || block.timestamp < position.earlyUnlockAt) revert StillLocked();
            principalPaid -= principal * EARLY_UNLOCK_PENALTY_BPS / 10_000;
        } else {
            // Read the pool BEFORE releasing this position's principal reservation.
            uint256 available = rewardPool();
            rewardPaid = position.reward < available ? position.reward : available;
        }
        position.withdrawn = true;
        totalPrincipal -= principal;
        emit Withdrawn(id, msg.sender, principalPaid, rewardPaid, early);
        usdc.safeTransfer(msg.sender, principalPaid + rewardPaid);
    }

    /// @notice Anyone may add USDC to the reward pool without creating a position.
    /// @param amount Requested transfer amount; the event reports actual receipt.
    function fundRewards(uint256 amount) external nonReentrant {
        emit RewardsFunded(msg.sender, _pull(amount));
    }

    /// @dev Validate the CCTP V2 TokenMessenger and parse the mint recipient and net amount using fixed header/body offsets.
    /// @param message Encoded CCTP V2 message.
    /// @param caller Expected mint recipient, supplied as msg.sender by the claim entry points.
    /// @return net Mint amount after the executed bridge fee.
    function _parseClaim(bytes calldata message, address caller) private view returns (uint256 net) {
        if (message.length < 148 + 228) revert MalformedMessage();
        bytes32 headerRecipient = bytes32(message[76:108]);
        if (headerRecipient != bytes32(uint256(uint160(tokenMessenger)))) revert NotTokenMessenger(headerRecipient);
        // Body offsets: recipient 36, amount 68, executed fee 164.
        uint256 recipient = uint256(bytes32(message[184:216]));
        if (recipient >> 160 != 0 || address(uint160(recipient)) != caller) revert NotMintRecipient();
        uint256 amount = uint256(bytes32(message[216:248]));
        uint256 feeExecuted = uint256(bytes32(message[312:344]));
        if (feeExecuted > amount) revert InvalidBridgeFee();
        return amount - feeExecuted;
    }

    /// @dev Pull funds only from msg.sender and measure actual vault receipt.
    /// @param amount Requested transfer amount.
    /// @return credited Increase in vault token balance.
    function _pull(uint256 amount) private returns (uint256 credited) {
        uint256 beforeBalance = usdc.balanceOf(address(this));
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        uint256 afterBalance = usdc.balanceOf(address(this));
        if (afterBalance < beforeBalance) revert UnexpectedBalanceDecrease();
        return afterBalance - beforeBalance;
    }

    /// @dev Create a position with a bounded principal and a fixed, floor-rounded reward.
    /// @param credited Actual amount received by the vault.
    /// @param lockDays Validated lock tier in days.
    /// @param rate Validated annual rate in basis points.
    /// @param viaBridge Whether the position came from a CCTP claim.
    /// @return id Newly assigned position identifier.
    function _createPosition(uint256 credited, uint32 lockDays, uint16 rate, bool viaBridge)
        private
        returns (uint256 id)
    {
        if (credited < MIN_DEPOSIT) revert DepositTooSmall();
        if (credited > type(uint128).max) revert AmountTooLarge();
        uint256 lockSeconds = uint256(lockDays) * 1 days;
        uint256 unlockTime = block.timestamp + lockSeconds;
        if (unlockTime > type(uint64).max) revert TimestampOverflow();
        // The uint128 principal bound and supported rates/durations bound this product safely.
        uint256 reward = credited * rate * lockSeconds / (10_000 * 365 days);
        id = nextPositionId++;
        positions[id] = Position({
            owner: msg.sender,
            principal: uint128(credited),
            reward: uint128(reward),
            startTime: uint64(block.timestamp),
            unlockTime: uint64(unlockTime),
            earlyUnlockAt: 0,
            lockDays: lockDays,
            viaBridge: viaBridge,
            withdrawn: false
        });
        totalPrincipal += credited;
        _positionIds[msg.sender].push(id);
        emit Deposited(id, msg.sender, credited, lockDays, rate, viaBridge, uint64(unlockTime));
    }

    /// @dev Resolve an existing, unwithdrawn position and enforce caller ownership.
    /// @param id Position identifier.
    /// @return position Storage reference to the caller's active position.
    function _ownedPosition(uint256 id) private view returns (Position storage position) {
        if (id >= nextPositionId) revert InvalidPosition(id);
        position = positions[id];
        if (position.owner != msg.sender) revert NotPositionOwner(id, msg.sender, position.owner);
        if (position.withdrawn) revert AlreadyWithdrawn(id);
    }
}
