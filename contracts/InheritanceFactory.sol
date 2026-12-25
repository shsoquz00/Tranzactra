// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ArcVault} from "./ArcVault.sol";

/// @title InheritanceWallet
/// @notice Immutable personal ArcVault position owner with revocable, per-position nominees.
/// @dev No ownership transfer, arbitrary execution, ETH handling, or recovery of unsolicited tokens.
contract InheritanceWallet is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice A required constructor address is zero.
    error ZeroAddress();
    /// @notice The caller is not the immutable owner.
    error NotOwner();
    /// @notice The nominee cannot be the owner.
    error NomineeIsOwner();
    /// @notice The nominee cannot be this wallet.
    error NomineeIsWallet();
    /// @notice The nominee cannot be the vault.
    error NomineeIsVault();
    /// @notice The position was not created through this wallet.
    error UnknownPosition();
    /// @notice This wallet has already collected the position.
    error AlreadyCollected();
    /// @notice The caller is not the current, nonzero nominee.
    error NotNominee();
    /// @notice Normal maturity plus the grace period has not passed.
    /// @param eligibleAt First timestamp at which the nominee may sweep.
    error GracePeriodActive(uint256 eligibleAt);
    /// @notice Withdrawal unexpectedly reduced this wallet's token balance.
    error UnexpectedBalanceDecrease();

    /// @notice Permanent wallet owner.
    address public immutable owner;
    /// @notice Unchanged vault that owns the underlying position accounting.
    ArcVault public immutable vault;
    /// @notice Factory receiving nominee announcements.
    address public immutable factory;
    /// @notice Token obtained from the vault at construction.
    IERC20 public immutable usdc;
    /// @notice Nominee waiting period after normal maturity, not early-unlock eligibility.
    uint64 public constant GRACE_PERIOD = 60 days;
    /// @notice Current nominee, or zero when unset or collected.
    mapping(uint256 => address) public nomineeOf;
    /// @notice Whether a position was deposited through this wallet.
    mapping(uint256 => bool) public isMine;
    /// @notice Whether a position has already been collected by owner or nominee.
    mapping(uint256 => bool) public collected;
    /// @dev Append-only list of positions created by this wallet.
    uint256[] private _ids;

    /// @notice A wallet-owned vault position was created.
    /// @param id Vault position identifier.
    /// @param amount Requested USDC amount in base units.
    /// @param lockDays Vault lock tier in days.
    /// @param nominee Initial nominee, possibly zero.
    event Deposited(uint256 indexed id, uint256 amount, uint32 lockDays, address indexed nominee);
    /// @notice The owner replaced or removed a nominee.
    /// @param id Vault position identifier.
    /// @param nominee New nominee, possibly zero.
    event NomineeChanged(uint256 indexed id, address indexed nominee);
    /// @notice All USDC received for a position was forwarded to its beneficiary.
    /// @param id Vault position identifier.
    /// @param to Recipient of the actual payout.
    /// @param amount Actual USDC received from the vault.
    /// @param bySweep Whether the nominee collected after the grace period.
    event Collected(uint256 indexed id, address indexed to, uint256 amount, bool bySweep);

    /// @notice Restrict calls to the permanent wallet owner.
    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @notice Bind the wallet permanently to its owner, vault, factory, and vault token.
    /// @param owner_ Permanent wallet owner.
    /// @param vault_ Existing ArcVault address.
    /// @param factory_ Announcing factory address.
    constructor(address owner_, address vault_, address factory_) {
        if (owner_ == address(0) || vault_ == address(0) || factory_ == address(0)) revert ZeroAddress();
        owner = owner_;
        vault = ArcVault(vault_);
        factory = factory_;
        IERC20 token = ArcVault(vault_).usdc();
        if (address(token) == address(0)) revert ZeroAddress();
        usdc = token;
    }

    /// @notice Deposit the owner's approved USDC into a new wallet-owned vault position.
    /// @dev The owner approves this wallet, which grants the vault only a temporary exact allowance.
    /// @param amount USDC amount in base units; vault minimum and tier rules apply.
    /// @param lockDays Lock tier accepted by the vault.
    /// @param nominee Optional nominee, excluding owner, wallet, and vault.
    /// @return id Newly created vault position identifier.
    function deposit(uint256 amount, uint32 lockDays, address nominee)
        external onlyOwner nonReentrant returns (uint256 id)
    {
        _validateNominee(nominee);
        usdc.safeTransferFrom(owner, address(this), amount);
        usdc.forceApprove(address(vault), amount);
        id = vault.deposit(amount, lockDays);
        isMine[id] = true;
        _ids.push(id);
        nomineeOf[id] = nominee;
        emit Deposited(id, amount, lockDays, nominee);
        if (usdc.allowance(address(this), address(vault)) != 0) {
            usdc.forceApprove(address(vault), 0);
        }
        if (nominee != address(0)) InheritanceFactory(factory).announceNominee(nominee, id);
    }

    /// @notice Replace or remove the nominee of an uncollected position.
    /// @param id Position created through this wallet.
    /// @param nominee Replacement nominee, or zero to remove inheritance eligibility.
    function setNominee(uint256 id, address nominee) external onlyOwner nonReentrant {
        _requireUncollected(id);
        _validateNominee(nominee);
        nomineeOf[id] = nominee;
        emit NomineeChanged(id, nominee);
        if (nominee != address(0)) InheritanceFactory(factory).announceNominee(nominee, id);
    }

    /// @notice Request the vault's normal early-unlock process for an owned position.
    /// @dev The vault determines the waiting period and any early-withdrawal penalty.
    /// @param id Position created through this wallet.
    function requestEarlyUnlock(uint256 id) external onlyOwner nonReentrant {
        _requireUncollected(id);
        vault.requestEarlyUnlock(id);
    }

    /// @notice Withdraw an eligible position and forward the actual payout to the owner.
    /// @param id Position created through this wallet.
    function withdraw(uint256 id) external onlyOwner nonReentrant {
        _collect(id, owner, false);
    }

    /// @notice Collect as the current nominee after normal maturity plus sixty days.
    /// @dev Nomination is revocable; the owner can still withdraw after the grace period.
    /// @param id Position nominated to the caller.
    function sweep(uint256 id) external nonReentrant {
        address nominee = nomineeOf[id];
        if (nominee == address(0) || msg.sender != nominee) revert NotNominee();
        uint256 eligibleAt = sweepEligibleAt(id);
        if (block.timestamp < eligibleAt) revert GracePeriodActive(eligibleAt);
        _collect(id, msg.sender, true);
    }

    /// @notice Read normal maturity plus the nominee grace period for a wallet position.
    /// @param id Position created through this wallet, including already collected positions.
    /// @return eligibleAt Earliest timestamp for a nominee sweep; does not imply an active nomination.
    function sweepEligibleAt(uint256 id) public view returns (uint256 eligibleAt) {
        if (!isMine[id]) revert UnknownPosition();
        (,,,, uint64 unlockTime,,,,) = vault.positions(id);
        return uint256(unlockTime) + uint256(GRACE_PERIOD);
    }

    /// @notice Return all positions ever created through this wallet.
    /// @return ids Append-only vault position identifiers, including collected positions.
    function getPositionIds() external view returns (uint256[] memory ids) {
        return _ids;
    }

    /// @dev Mark collection before calling the vault; forward only this withdrawal's balance delta.
    /// @param id Position created through this wallet.
    /// @param to Beneficiary receiving the actual vault payout.
    /// @param bySweep Whether the nominee initiated collection.
    function _collect(uint256 id, address to, bool bySweep) private {
        _requireUncollected(id);
        collected[id] = true;
        delete nomineeOf[id];
        uint256 beforeBalance = usdc.balanceOf(address(this));
        vault.withdraw(id);
        uint256 afterBalance = usdc.balanceOf(address(this));
        if (afterBalance < beforeBalance) revert UnexpectedBalanceDecrease();
        uint256 received = afterBalance - beforeBalance;
        usdc.safeTransfer(to, received);
        emit Collected(id, to, received, bySweep);
    }

    /// @dev Check that an identifier belongs to this wallet and has not been collected.
    /// @param id Vault position identifier.
    function _requireUncollected(uint256 id) private view {
        if (!isMine[id]) revert UnknownPosition();
        if (collected[id]) revert AlreadyCollected();
    }

    /// @dev Permit no nominee, otherwise exclude unusable/self-referential beneficiaries.
    /// @param nominee Proposed beneficiary.
    function _validateNominee(address nominee) private view {
        if (nominee == address(0)) return;
        if (nominee == owner) revert NomineeIsOwner();
        if (nominee == address(this)) revert NomineeIsWallet();
        if (nominee == address(vault)) revert NomineeIsVault();
    }
}

/// @title InheritanceFactory
/// @notice Permissionless, administrator-free factory for one inheritance wallet per owner.
/// @dev Holds no funds and only indexes nominees through events, not nominee storage.
contract InheritanceFactory {
    /// @notice The configured vault is zero.
    error ZeroAddress();
    /// @notice The caller already has a wallet from this factory.
    error WalletExists();
    /// @notice Only wallets deployed by this factory may announce nominees.
    error NotWallet();

    /// @notice Existing, immutable ArcVault address used by every wallet.
    address public immutable vault;
    /// @notice Wallet deployed for each owner, or zero if none exists.
    mapping(address => address) public walletOf;
    /// @notice Whether this factory deployed a given wallet.
    mapping(address => bool) public isWallet;

    /// @notice A personal inheritance wallet was deployed.
    /// @param owner Permanent wallet owner.
    /// @param wallet Newly deployed wallet.
    event WalletCreated(address indexed owner, address indexed wallet);
    /// @notice A wallet nominated a beneficiary for an existing position.
    /// @dev Historical index only; consumers must recheck nomineeOf and collected on the wallet.
    /// @param nominee Announced beneficiary.
    /// @param wallet Calling factory-created wallet.
    /// @param id Vault position identifier.
    event NomineeAnnounced(address indexed nominee, address indexed wallet, uint256 indexed id);

    /// @notice Configure the unchanged vault, without creating an administrator.
    /// @param vault_ Nonzero ArcVault address.
    constructor(address vault_) {
        if (vault_ == address(0)) revert ZeroAddress();
        vault = vault_;
    }

    /// @notice Deploy the caller's sole wallet from this factory.
    /// @return wallet Newly created personal wallet address.
    function createWallet() external returns (address wallet) {
        if (walletOf[msg.sender] != address(0)) revert WalletExists();
        wallet = address(new InheritanceWallet(msg.sender, vault, address(this)));
        walletOf[msg.sender] = wallet;
        isWallet[wallet] = true;
        emit WalletCreated(msg.sender, wallet);
    }

    /// @notice Emit a searchable nominee index entry on behalf of a factory-created wallet.
    /// @param nominee Beneficiary selected by the calling wallet.
    /// @param id Vault position identifier.
    function announceNominee(address nominee, uint256 id) external {
        if (!isWallet[msg.sender]) revert NotWallet();
        emit NomineeAnnounced(nominee, msg.sender, id);
    }
}
