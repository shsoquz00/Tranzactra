// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ArcVault} from "../ArcVault.sol";
import {InheritanceFactory, InheritanceWallet} from "../InheritanceFactory.sol";
import {Usdc6, CctpTransmitterMock} from "../test-helpers/ArcMocks.sol";

/// @dev Shared fixtures + helpers. No test functions here.
abstract contract ArcVaultTestBase is Test {
    Usdc6 internal usdc;
    CctpTransmitterMock internal transmitter;
    ArcVault internal vault;
    InheritanceFactory internal factory;

    address internal tokenMessenger = makeAddr("tokenMessenger");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal funder = makeAddr("funder");

    uint256 internal constant ONE = 1e6; // 1 USDC
    uint256 internal constant START = 1_700_000_000;
    uint256 internal constant BALANCE = 1_000_000e6;

    function setUp() public virtual {
        vm.warp(START);
        usdc = new Usdc6();
        transmitter = new CctpTransmitterMock(address(usdc));
        vault = new ArcVault(address(usdc), address(transmitter), tokenMessenger);
        factory = new InheritanceFactory(address(vault));
        _giveAndApprove(alice);
        _giveAndApprove(bob);
        _giveAndApprove(carol);
    }

    function _giveAndApprove(address user) internal {
        usdc.mint(user, BALANCE);
        vm.prank(user);
        usdc.approve(address(vault), type(uint256).max);
    }

    function _deposit(address user, uint256 amount, uint32 lockDays) internal returns (uint256 id) {
        vm.prank(user);
        id = vault.deposit(amount, lockDays);
    }

    function _fund(uint256 amount) internal {
        usdc.mint(funder, amount);
        vm.startPrank(funder);
        usdc.approve(address(vault), amount);
        vault.fundRewards(amount);
        vm.stopPrank();
    }

    function _b32(address a) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(a)));
    }

    /// @dev 376-byte CCTP V2 message: 148 header + 228 body.
    ///      Header: headerRecipient at byte 76, destinationCaller at 108. Body: mintRecipient at 184, amount at 216, feeExecuted at 312.
    function _messageFull(bytes32 headerRecipient, bytes32 destCaller, bytes32 recipient, uint256 amount, uint256 fee)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(
            new bytes(76), headerRecipient, destCaller, new bytes(44), recipient, bytes32(amount), new bytes(64), bytes32(fee), new bytes(32)
        );
    }

    /// @dev Valid message: header recipient = tokenMessenger, destinationCaller = vault.
    function _messageRaw(bytes32 recipient, uint256 amount, uint256 fee) internal view returns (bytes memory) {
        return _messageFull(_b32(tokenMessenger), _b32(address(vault)), recipient, amount, fee);
    }

    function _message(address recipient, uint256 amount, uint256 fee) internal view returns (bytes memory) {
        return _messageRaw(_b32(recipient), amount, fee);
    }

    /// @dev Valid message but with an open (zero) destinationCaller.
    function _messageOpen(address recipient, uint256 amount, uint256 fee) internal view returns (bytes memory) {
        return _messageFull(_b32(tokenMessenger), bytes32(0), _b32(recipient), amount, fee);
    }

    /// @dev Independent model of the vault's floor-rounded simple-interest reward.
    ///      amount * bps/10_000 * days/365 (the 86400 factors cancel exactly).
    function _model(uint256 amount, uint256 bps, uint256 lockDays) internal pure returns (uint256) {
        return (amount * bps * lockDays) / (10_000 * 365);
    }

    function _baseBps(uint32 lockDays) internal pure returns (uint256) {
        if (lockDays == 7) return 200;
        if (lockDays == 30) return 500;
        return 800;
    }

    function _tier(uint256 seed) internal pure returns (uint32) {
        uint256 s = seed % 3;
        return s == 0 ? 7 : (s == 1 ? 30 : 90);
    }

    function _pos(uint256 id)
        internal
        view
        returns (
            address owner_,
            uint128 principal,
            uint128 reward,
            uint64 startTime,
            uint64 unlockTime,
            uint64 earlyUnlockAt,
            uint32 lockDays,
            bool viaBridge,
            bool withdrawn
        )
    {
        return vault.positions(id);
    }

    function _unlockOf(uint256 id) internal view returns (uint256 u) {
        (,,,, uint64 unlockTime,,,,) = vault.positions(id);
        return unlockTime;
    }

    function _rewardOf(uint256 id) internal view returns (uint256 r) {
        (,, uint128 reward,,,,,,) = vault.positions(id);
        return reward;
    }

    function _principalOf(uint256 id) internal view returns (uint256 p) {
        (, uint128 principal,,,,,,,) = vault.positions(id);
        return principal;
    }
}
