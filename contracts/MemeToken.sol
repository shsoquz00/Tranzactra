// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MemeToken
/// @notice Plain, fixed-supply, 18-decimal launchpad token using OpenZeppelin Contracts 5.6.1.
/// @dev Compiled by the project's Solidity 0.8.28 configuration. No owner, additional mint,
/// burn entry point, permit, pause, transfer fee, or custom transfer hook exists.
contract MemeToken is ERC20 {
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;

    /// @notice Content hash supplied at creation; it cannot subsequently be changed.
    bytes32 public immutable metadataHash;
    /// @notice Metadata location supplied at creation; no setter exists.
    string public metadataURI;

    error InvalidLaunchpad(address launchpad, address caller);
    error InvalidMetadata(uint256 nameLength, uint256 symbolLength, uint256 uriLength, bytes32 hash);

    /// @notice Creates the entire supply for the calling launchpad in one mint.
    /// @dev Only the specified launchpad may deploy this instance. The canonical factory's
    /// registry distinguishes its tokens from copies deployed by other callers.
    /// @param name_ Token name, 1–32 bytes.
    /// @param symbol_ Token symbol, 1–10 bytes.
    /// @param metadataURI_ Metadata URI, at most 200 bytes.
    /// @param metadataHash_ Nonzero content hash; the contract does not fetch or verify the URI.
    /// @param launchpad_ Caller and sole initial recipient of the fixed supply.
    constructor(
        string memory name_,
        string memory symbol_,
        string memory metadataURI_,
        bytes32 metadataHash_,
        address launchpad_
    ) ERC20(name_, symbol_) {
        if (launchpad_ == address(0) || msg.sender != launchpad_) {
            revert InvalidLaunchpad(launchpad_, msg.sender);
        }
        uint256 n = bytes(name_).length;
        uint256 s = bytes(symbol_).length;
        uint256 u = bytes(metadataURI_).length;
        if (n == 0 || n > 32 || s == 0 || s > 10 || u > 200 || metadataHash_ == bytes32(0)) {
            revert InvalidMetadata(n, s, u, metadataHash_);
        }
        metadataURI = metadataURI_;
        metadataHash = metadataHash_;
        _mint(launchpad_, TOTAL_SUPPLY);
    }
}
