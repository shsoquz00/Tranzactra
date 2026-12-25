// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ArcVault} from "../ArcVault.sol";
import {EvilToken, ReentrancyAttacker, CctpTransmitterMock} from "../test-helpers/ArcMocks.sol";

contract ArcVaultReentrancyTest is Test {
    EvilToken internal token;
    ReentrancyAttacker internal attacker;
    CctpTransmitterMock internal transmitter;
    ArcVault internal vault;

    address internal alice = makeAddr("alice");
    address internal constant TOKEN_MESSENGER = address(0x70CE);
    bytes4 internal immutable REENTRANT = ReentrancyGuard.ReentrancyGuardReentrantCall.selector;

    function setUp() public {
        vm.warp(1_700_000_000);
        token = new EvilToken();
        attacker = new ReentrancyAttacker();
        transmitter = new CctpTransmitterMock(address(token));
        vault = new ArcVault(address(token), address(transmitter), TOKEN_MESSENGER);
        token.mint(address(attacker), 1_000_000e6);
        token.mint(alice, 1_000_000e6);
        attacker.approveToken(address(token), address(vault), type(uint256).max);
        vm.prank(alice);
        token.approve(address(vault), type(uint256).max);
        token.setHook(true);
    }

    function _attackerDeposit(uint256 amt, uint32 d) internal returns (uint256 id) {
        bytes memory ret = attacker.exec(address(vault), abi.encodeCall(ArcVault.deposit, (amt, d)));
        id = abi.decode(ret, (uint256));
    }

    function _assertBlocked() internal view {
        assertTrue(attacker.attempted(), "hook never fired");
        assertFalse(attacker.success(), "reentrant call succeeded");
        assertEq(attacker.lastSelector(), REENTRANT);
    }

    function test_DepositReentry_Deposit_Blocked() public {
        attacker.arm(address(vault), abi.encodeCall(ArcVault.deposit, (10e6, 7)));
        uint256 id = _attackerDeposit(100e6, 7);
        _assertBlocked();
        assertEq(vault.nextPositionId(), 1);
        assertEq(vault.totalPrincipal(), 100e6);
        assertEq(id, 0);
    }

    function test_DepositReentry_FundRewards_Blocked() public {
        attacker.arm(address(vault), abi.encodeCall(ArcVault.fundRewards, (5e6)));
        _attackerDeposit(100e6, 7);
        _assertBlocked();
        assertEq(token.balanceOf(address(vault)), 100e6);
    }

    function test_DepositReentry_Withdraw_Blocked() public {
        attacker.arm(address(vault), abi.encodeCall(ArcVault.withdraw, (0)));
        _attackerDeposit(100e6, 7);
        _assertBlocked();
    }

    function test_WithdrawReentry_DoubleWithdraw_Blocked() public {
        uint256 id = _attackerDeposit(100e6, 7);
        // fund rewards from alice so a double-withdraw would be profitable
        vm.prank(alice);
        vault.fundRewards(50e6);
        skip(7 days);
        attacker.arm(address(vault), abi.encodeCall(ArcVault.withdraw, (id)));
        uint256 before_ = token.balanceOf(address(attacker));
        attacker.exec(address(vault), abi.encodeCall(ArcVault.withdraw, (id)));
        _assertBlocked();
        uint256 principal = 100e6;
        uint256 reward = principal * 200 * 7 / (10_000 * 365);
        assertEq(token.balanceOf(address(attacker)) - before_, 100e6 + reward);
        assertEq(token.balanceOf(address(vault)), 50e6 - reward);
        assertEq(vault.totalPrincipal(), 0);
    }

    function test_WithdrawReentry_RequestEarlyUnlockAndDeposit_Blocked() public {
        uint256 id = _attackerDeposit(100e6, 7);
        skip(7 days);
        attacker.arm(address(vault), abi.encodeCall(ArcVault.deposit, (10e6, 7)));
        attacker.exec(address(vault), abi.encodeCall(ArcVault.withdraw, (id)));
        _assertBlocked();
        assertEq(vault.nextPositionId(), 1);
    }

    function test_EarlyWithdrawReentry_Blocked() public {
        uint256 id = _attackerDeposit(100e6, 30);
        attacker.exec(address(vault), abi.encodeCall(ArcVault.requestEarlyUnlock, (id)));
        skip(3 days);
        attacker.arm(address(vault), abi.encodeCall(ArcVault.withdraw, (id)));
        uint256 before_ = token.balanceOf(address(attacker));
        attacker.exec(address(vault), abi.encodeCall(ArcVault.withdraw, (id)));
        _assertBlocked();
        assertEq(token.balanceOf(address(attacker)) - before_, 95e6);
        assertEq(token.balanceOf(address(vault)), 5e6);
    }

    function test_FundRewardsReentry_Blocked() public {
        attacker.arm(address(vault), abi.encodeCall(ArcVault.deposit, (10e6, 7)));
        attacker.exec(address(vault), abi.encodeCall(ArcVault.fundRewards, (10e6)));
        _assertBlocked();
        assertEq(vault.nextPositionId(), 0);
    }

    // ---- malicious CCTP transmitter reenters while the vault is mid-claim
    function _vaultWithAttackerTransmitter() internal returns (ArcVault v) {
        v = new ArcVault(address(token), address(attacker), TOKEN_MESSENGER);
        vm.prank(alice);
        token.approve(address(v), type(uint256).max);
    }

    /// @dev Valid message: header recipient = TOKEN_MESSENGER, destinationCaller = `v`.
    function _msg(address r, ArcVault v) internal pure returns (bytes memory) {
        return abi.encodePacked(
            new bytes(76),
            bytes32(uint256(uint160(TOKEN_MESSENGER))),
            bytes32(uint256(uint160(address(v)))),
            new bytes(44),
            bytes32(uint256(uint160(r))),
            bytes32(uint256(10e6)),
            new bytes(64),
            bytes32(0),
            new bytes(32)
        );
    }

    function test_TransmitterReentry_ClaimToWallet_Blocked() public {
        ArcVault v = _vaultWithAttackerTransmitter();
        bytes memory m = _msg(alice, v);
        attacker.arm(address(v), abi.encodeCall(ArcVault.deposit, (10e6, 7)));
        vm.prank(alice);
        v.claimToWallet(m, "");
        _assertBlocked();
        assertEq(v.nextPositionId(), 0);
    }

    function test_TransmitterReentry_ClaimAndDeposit_Blocked() public {
        ArcVault v = _vaultWithAttackerTransmitter();
        bytes memory m = _msg(alice, v);
        // attacker-as-transmitter mints the net amount so the vault's balance-increase check passes
        attacker.setMintToken(address(token));
        attacker.arm(address(v), abi.encodeCall(ArcVault.claimToWallet, (m, "")));
        vm.prank(alice);
        v.claimAndDeposit(m, "", 7);
        _assertBlocked();
        assertEq(v.nextPositionId(), 1);
        assertEq(v.totalPrincipal(), 10e6);
    }

    // ---- hostile token that shrinks the vault's balance during a pull
    function test_Pull_RevertsIfBalanceDecreases() public {
        vm.prank(alice);
        vault.fundRewards(10e6); // vault has a balance to drain
        token.setHook(false);
        token.setDrain(true);
        vm.prank(alice);
        vm.expectRevert(ArcVault.UnexpectedBalanceDecrease.selector);
        vault.deposit(5e6, 7);
        vm.prank(alice);
        vm.expectRevert(ArcVault.UnexpectedBalanceDecrease.selector);
        vault.fundRewards(5e6);
    }
}
