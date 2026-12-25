// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title BatchPayment
/// @notice Permissionless, non-custodial ERC-20 payments to multiple recipients.
/// @dev Intended for plain six-decimal USDC (0x3600000000000000000000000000000000000000)
///      and EURC on Arc Testnet. Tokens are not allowlisted; amounts use token base units.
///      Payments move directly from the caller to recipients, never through this contract.
///      Unsolicited token transfers cannot be prevented and have no recovery mechanism.
contract BatchPayment is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The batch contains no recipients.
    error EmptyBatch();

    /// @notice Recipient and amount array lengths differ.
    error LengthMismatch();

    /// @notice The batch exceeds MAX_RECIPIENTS.
    error TooManyRecipients();

    /// @notice A recipient is the zero address or this contract.
    error ZeroAddressRecipient();

    /// @notice A payment amount is zero.
    error ZeroAmount();

    /// @notice The token is the zero address.
    error ZeroAddressToken();

    /// @notice Maximum number of recipients permitted in one batch.
    uint256 public constant MAX_RECIPIENTS = 100;

    /// @notice Emitted once after a batch completes, including when all transfers are skipped.
    /// @param payer Caller whose tokens funded the batch.
    /// @param token ERC-20 token transferred.
    /// @param recipientCount Number of payment entries submitted.
    /// @param paid Number of successful transfers.
    /// @param total Sum of successfully transferred payment amounts in token base units.
    event BatchSent(address indexed payer, address indexed token, uint256 recipientCount, uint256 paid, uint256 total);

    /// @notice Emitted when a transfer attempt fails and skipFailed is enabled.
    /// @param payer Caller whose tokens were to fund the payment.
    /// @param recipient Intended payment destination.
    /// @param amount Attempted payment amount in token base units.
    event TransferSkipped(address indexed payer, address indexed recipient, uint256 amount);

    /// @notice Transfer approved tokens directly from the caller to each recipient.
    /// @dev The caller must first approve this contract for at least the total amount to be paid.
    ///      Any validation failure reverts the entire batch, including prior transfers.
    ///      Transfer failures revert the entire batch unless skipFailed is true; then they are
    ///      emitted as TransferSkipped and processing continues, even if no transfers succeed.
    ///      Total accumulation uses checked arithmetic; overflow reverts with Solidity's panic error.
    ///      Token revert data is propagated by SafeERC20 when skipFailed is false.
    ///      No token-decimal conversion is performed.
    /// @param token ERC-20 token to transfer, treated as a plain ERC-20 interface.
    /// @param recipients Payment destinations; neither zero nor this contract is permitted.
    /// @param amounts Positive payment amounts in token base units, corresponding to recipients.
    /// @param skipFailed Whether to skip failed transfer attempts instead of reverting the batch.
    /// @return total Sum of all successfully transferred payment amounts.
    /// @return paid Number of successful transfers.
    function batchTransfer(IERC20 token, address[] calldata recipients, uint256[] calldata amounts, bool skipFailed)
        external
        nonReentrant
        returns (uint256 total, uint256 paid)
    {
        uint256 count = recipients.length;
        if (count == 0) revert EmptyBatch();
        if (count != amounts.length) revert LengthMismatch();
        if (count > MAX_RECIPIENTS) revert TooManyRecipients();
        if (address(token) == address(0)) revert ZeroAddressToken();

        for (uint256 i = 0; i < count; ++i) {
            address recipient = recipients[i];
            uint256 amount = amounts[i];
            if (recipient == address(0) || recipient == address(this)) revert ZeroAddressRecipient();
            if (amount == 0) revert ZeroAmount();
            if (skipFailed) {
                if (!token.trySafeTransferFrom(msg.sender, recipient, amount)) {
                    emit TransferSkipped(msg.sender, recipient, amount);
                    continue;
                }
                total += amount;
            } else {
                total += amount;
                token.safeTransferFrom(msg.sender, recipient, amount);
            }
            ++paid;
        }

        emit BatchSent(msg.sender, address(token), count, paid, total);
    }
}
