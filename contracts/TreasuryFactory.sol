// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {TreasuryMultisig} from "./TreasuryMultisig.sol";

/// @title TreasuryFactory
/// @notice Permissionlessly deploy fixed-owner treasuries and index them for every owner.
/// @dev No owner, administrator, proxy, or payable entry point. The creator need not
///      be an owner. Unsolicited forced native transfers cannot be prevented by the EVM.
contract TreasuryFactory {
    /// @dev Append-only list of factory-created treasuries for each constructor-defined owner.
    mapping(address => address[]) private _treasuries;

    /// @notice A treasury was deployed and indexed for all its owners.
    /// @param treasury Address of the newly deployed treasury.
    /// @param creator Caller who requested deployment, not necessarily a treasury owner.
    /// @param threshold Required owner confirmations.
    /// @param owners Fixed owner list in constructor order.
    event TreasuryCreated(
        address indexed treasury, address indexed creator, uint256 threshold, address[] owners
    );

    /// @notice Deploy and index a treasury using constructor-validated owners and threshold.
    /// @dev Constructor validation failures revert deployment and all registry changes.
    /// @param owners One to ten unique, nonzero treasury owners.
    /// @param threshold Required confirmations, from one to owners.length.
    /// @return treasury Address of the newly deployed TreasuryMultisig.
    function createTreasury(address[] calldata owners, uint256 threshold) external returns (address treasury) {
        treasury = address(new TreasuryMultisig(owners, threshold));
        for (uint256 i = 0; i < owners.length; ++i) {
            _treasuries[owners[i]].push(treasury);
        }
        emit TreasuryCreated(treasury, msg.sender, threshold, owners);
    }

    /// @notice Return every treasury created through this factory for an owner.
    /// @dev Anyone may name an address as owner; this index does not imply owner endorsement.
    /// @param owner Address whose treasury deployment history to read.
    /// @return treasuries Factory-created treasuries containing owner, in creation order.
    function getTreasuries(address owner) external view returns (address[] memory treasuries) {
        return _treasuries[owner];
    }
}
