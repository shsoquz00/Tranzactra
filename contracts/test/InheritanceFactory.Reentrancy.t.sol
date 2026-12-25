// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ArcVault} from "../ArcVault.sol";
import {InheritanceFactory, InheritanceWallet} from "../InheritanceFactory.sol";
import {EvilToken, ReentrancyAttacker, CctpTransmitterMock} from "../test-helpers/ArcMocks.sol";

/// @dev Wallet + vault wired to a hook-bearing token; the wallet owner / nominee is a malicious contract.
contract InheritanceReentrancyTest is Test {
    EvilToken internal token;
    ReentrancyAttacker internal attacker;
    ArcVault internal vault;
    InheritanceFactory internal factory;
    InheritanceWallet internal wallet; // owned by the attacker

    uint256 internal constant START = 1_700_000_000;
    bytes4 internal immutable REENTRANT = ReentrancyGuard.ReentrancyGuardReentrantCall.selector;
    address internal alice = makeAddr("alice");

    function setUp() public {
        vm.warp(START);
        token = new EvilToken();
        attacker = new ReentrancyAttacker();
        CctpTransmitterMock tx_ = new CctpTransmitterMock(address(token));
        vault = new ArcVault(address(token), address(tx_), address(0x70CE));
        factory = new InheritanceFactory(address(vault));
        token.mint(address(attacker), 1_000_000e6);
        token.mint(alice, 1_000_000e6);
        // attacker deploys its own wallet and approves it
        bytes memory r = attacker.exec(address(factory), abi.encodeCall(InheritanceFactory.createWallet, ()));
        wallet = InheritanceWallet(abi.decode(r, (address)));
        attacker.approveToken(address(token), address(wallet), type(uint256).max);
        // alice (honest owner) will deposit into her own wallet with the attacker as nominee
        vm.prank(alice);
        token.approve(address(vault), type(uint256).max);
    }

    function _assertBlocked() internal view {
        assertTrue(attacker.attempted(), "hook never fired");
        assertFalse(attacker.success(), "reentrant call succeeded");
        assertEq(attacker.lastSelector(), REENTRANT);
    }

    function test_OwnerWithdraw_ReentrantWithdrawBlocked() public {
        bytes memory r = attacker.exec(address(wallet), abi.encodeCall(InheritanceWallet.deposit, (100e6, 7, alice)));
        uint256 id = abi.decode(r, (uint256));
        skip(7 days);
        token.setHook(true);
        attacker.arm(address(wallet), abi.encodeCall(InheritanceWallet.withdraw, (id)));
        uint256 b = token.balanceOf(address(attacker));
        attacker.exec(address(wallet), abi.encodeCall(InheritanceWallet.withdraw, (id)));
        _assertBlocked();
        assertEq(token.balanceOf(address(attacker)) - b, 100e6);
        assertEq(token.balanceOf(address(wallet)), 0);
        assertTrue(wallet.collected(id));
    }

    function test_OwnerWithdraw_ReentrantSetNomineeBlocked() public {
        bytes memory r = attacker.exec(address(wallet), abi.encodeCall(InheritanceWallet.deposit, (100e6, 7, alice)));
        uint256 id = abi.decode(r, (uint256));
        skip(7 days);
        token.setHook(true);
        attacker.arm(address(wallet), abi.encodeCall(InheritanceWallet.setNominee, (id, address(0xBEEF))));
        attacker.exec(address(wallet), abi.encodeCall(InheritanceWallet.withdraw, (id)));
        _assertBlocked();
        assertEq(wallet.nomineeOf(id), address(0));
    }

    function test_Deposit_ReentrantDepositBlocked() public {
        token.setHook(true);
        attacker.arm(address(wallet), abi.encodeCall(InheritanceWallet.deposit, (10e6, 7, address(0))));
        attacker.exec(address(wallet), abi.encodeCall(InheritanceWallet.deposit, (100e6, 7, alice)));
        _assertBlocked();
        assertEq(wallet.getPositionIds().length, 1);
        assertEq(vault.totalPrincipal(), 100e6);
    }

    function test_Sweep_ReentrantSweepBlockedWhenAttackerIsNominee() public {
        // alice owns a second wallet and nominates the attacker
        vm.prank(alice);
        InheritanceWallet aw = InheritanceWallet(factory.createWallet());
        vm.startPrank(alice);
        token.approve(address(aw), type(uint256).max);
        uint256 id = aw.deposit(100e6, 7, address(attacker));
        vm.stopPrank();
        vm.warp(START + 7 days + 60 days);
        token.setHook(true);
        attacker.arm(address(aw), abi.encodeCall(InheritanceWallet.sweep, (id)));
        uint256 b = token.balanceOf(address(attacker));
        attacker.exec(address(aw), abi.encodeCall(InheritanceWallet.sweep, (id)));
        _assertBlocked();
        assertEq(token.balanceOf(address(attacker)) - b, 100e6, "paid exactly once");
        assertEq(aw.nomineeOf(id), address(0));
        assertTrue(aw.collected(id));
    }

    function test_Collect_RevertsIfWalletBalanceDecreasesDuringWithdraw() public {
        bytes memory r = attacker.exec(address(wallet), abi.encodeCall(InheritanceWallet.deposit, (100e6, 7, alice)));
        uint256 id = abi.decode(r, (uint256));
        skip(7 days);
        token.mint(address(wallet), 10e6); // unsolicited balance the hostile token can wipe
        token.setDrain(true);
        vm.expectRevert(InheritanceWallet.UnexpectedBalanceDecrease.selector);
        attacker.exec(address(wallet), abi.encodeCall(InheritanceWallet.withdraw, (id)));
        assertFalse(wallet.collected(id), "state rolled back");
    }
}
