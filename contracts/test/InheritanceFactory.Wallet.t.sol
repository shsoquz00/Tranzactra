// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Vm} from "forge-std/Vm.sol";
import {InheritanceTestBase} from "./InheritanceFactory.Base.t.sol";
import {InheritanceFactory, InheritanceWallet} from "../InheritanceFactory.sol";
import {ArcVault} from "../ArcVault.sol";

contract InheritanceFactoryWalletTest is InheritanceTestBase {
    // ---------------------------------------------------------------- factory
    function test_Factory_StoresVault() public view {
        assertEq(factory.vault(), address(vault));
    }

    function test_Factory_RevertsOnZeroVault() public {
        vm.expectRevert(InheritanceFactory.ZeroAddress.selector);
        new InheritanceFactory(address(0));
    }

    function test_CreateWallet_RegistersAndEmits() public {
        address predicted = vm.computeCreateAddress(address(factory), vm.getNonce(address(factory)));
        vm.expectEmit(true, true, false, false, address(factory));
        emit InheritanceFactory.WalletCreated(bob, predicted);
        vm.prank(bob);
        address w = factory.createWallet();
        assertEq(w, predicted);
        assertEq(factory.walletOf(bob), w);
        assertTrue(factory.isWallet(w));
        InheritanceWallet iw = InheritanceWallet(w);
        assertEq(iw.owner(), bob);
        assertEq(address(iw.vault()), address(vault));
        assertEq(iw.factory(), address(factory));
        assertEq(address(iw.usdc()), address(usdc));
        assertEq(iw.GRACE_PERIOD(), 60 days);
    }

    function test_CreateWallet_OnePerOwner() public {
        vm.prank(alice);
        vm.expectRevert(InheritanceFactory.WalletExists.selector);
        factory.createWallet();
        // distinct owners get distinct wallets
        vm.prank(bob);
        address wb = factory.createWallet();
        assertTrue(wb != address(wallet));
    }

    function test_AnnounceNominee_OnlyFactoryWallets() public {
        vm.prank(alice);
        vm.expectRevert(InheritanceFactory.NotWallet.selector);
        factory.announceNominee(heir, 0);
        vm.expectRevert(InheritanceFactory.NotWallet.selector);
        factory.announceNominee(heir, 0);
    }

    function test_AnnounceNominee_RejectsWalletFromOtherFactory() public {
        InheritanceFactory other = new InheritanceFactory(address(vault));
        vm.prank(bob);
        address foreign = other.createWallet();
        assertFalse(factory.isWallet(foreign));
        vm.prank(foreign);
        vm.expectRevert(InheritanceFactory.NotWallet.selector);
        factory.announceNominee(heir, 0);
    }

    // ---------------------------------------------------------------- wallet constructor
    function test_WalletConstructor_RevertsOnZeroArgs() public {
        vm.expectRevert(InheritanceWallet.ZeroAddress.selector);
        new InheritanceWallet(address(0), address(vault), address(factory));
        vm.expectRevert(InheritanceWallet.ZeroAddress.selector);
        new InheritanceWallet(alice, address(0), address(factory));
        vm.expectRevert(InheritanceWallet.ZeroAddress.selector);
        new InheritanceWallet(alice, address(vault), address(0));
    }

    // ---------------------------------------------------------------- deposit
    function test_Deposit_CreatesWalletOwnedPosition() public {
        uint256 id = _wDeposit(1000e6, 30, heir);
        (address o, uint128 p, uint128 r,,,, uint32 ld, bool vb,) = _pos(id);
        assertEq(o, address(wallet), "wallet owns the vault position");
        assertEq(p, 1000e6);
        assertEq(r, _model(1000e6, 500, 30));
        assertEq(ld, 30);
        assertFalse(vb);
        assertTrue(wallet.isMine(id));
        assertFalse(wallet.collected(id));
        assertEq(wallet.nomineeOf(id), heir);
        assertEq(wallet.getPositionIds().length, 1);
        assertEq(wallet.getPositionIds()[0], id);
        assertEq(usdc.balanceOf(alice), BALANCE - 1000e6);
        assertEq(usdc.balanceOf(address(wallet)), 0);
        assertEq(usdc.allowance(address(wallet), address(vault)), 0, "temporary allowance cleared");
        assertEq(usdc.balanceOf(address(vault)), 1000e6);
    }

    function test_Deposit_EmitsDepositedAndNomineeAnnounced() public {
        vm.expectEmit(true, true, false, true, address(wallet));
        emit InheritanceWallet.Deposited(0, 100e6, 7, heir);
        vm.expectEmit(true, true, true, false, address(factory));
        emit InheritanceFactory.NomineeAnnounced(heir, address(wallet), 0);
        _wDeposit(100e6, 7, heir);
    }

    function test_Deposit_WithoutNomineeSkipsAnnouncement() public {
        vm.recordLogs();
        uint256 id = _wDeposit(100e6, 7, address(0));
        assertEq(wallet.nomineeOf(id), address(0));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(factory)) revert("factory event emitted unexpectedly");
        }
    }

    function test_Deposit_MultiplePositionsAreIndependent() public {
        uint256 a = _wDeposit(100e6, 7, heir);
        uint256 b = _wDeposit(200e6, 90, heir2);
        assertEq(b, a + 1);
        assertEq(wallet.nomineeOf(a), heir);
        assertEq(wallet.nomineeOf(b), heir2);
        assertEq(wallet.getPositionIds().length, 2);
    }

    function test_Deposit_RevertsForNonOwner() public {
        vm.prank(bob);
        vm.expectRevert(InheritanceWallet.NotOwner.selector);
        wallet.deposit(10e6, 7, heir);
    }

    function test_Deposit_RevertsOnInvalidNominees() public {
        vm.startPrank(alice);
        vm.expectRevert(InheritanceWallet.NomineeIsOwner.selector);
        wallet.deposit(10e6, 7, alice);
        vm.expectRevert(InheritanceWallet.NomineeIsWallet.selector);
        wallet.deposit(10e6, 7, address(wallet));
        vm.expectRevert(InheritanceWallet.NomineeIsVault.selector);
        wallet.deposit(10e6, 7, address(vault));
        vm.stopPrank();
        assertEq(usdc.balanceOf(alice), BALANCE);
    }

    function test_Deposit_BubblesVaultReverts() public {
        vm.startPrank(alice);
        vm.expectRevert(ArcVault.DepositTooSmall.selector);
        wallet.deposit(ONE - 1, 7, heir);
        vm.expectRevert(ArcVault.InvalidLockDuration.selector);
        wallet.deposit(10e6, 8, heir);
        vm.stopPrank();
    }

    function test_Deposit_RevertsWithoutOwnerAllowanceToWallet() public {
        vm.prank(alice);
        usdc.approve(address(wallet), 0);
        vm.prank(alice);
        vm.expectRevert();
        wallet.deposit(10e6, 7, heir);
    }

    // ---------------------------------------------------------------- setNominee
    function test_SetNominee_ReplacesAndAnnouncesAndEmits() public {
        uint256 id = _wDeposit(100e6, 7, heir);
        vm.expectEmit(true, true, false, false, address(wallet));
        emit InheritanceWallet.NomineeChanged(id, heir2);
        vm.expectEmit(true, true, true, false, address(factory));
        emit InheritanceFactory.NomineeAnnounced(heir2, address(wallet), id);
        vm.prank(alice);
        wallet.setNominee(id, heir2);
        assertEq(wallet.nomineeOf(id), heir2);
    }

    function test_SetNominee_ZeroRemovesWithoutAnnouncing() public {
        uint256 id = _wDeposit(100e6, 7, heir);
        vm.expectEmit(true, true, false, false, address(wallet));
        emit InheritanceWallet.NomineeChanged(id, address(0));
        vm.recordLogs();
        vm.prank(alice);
        wallet.setNominee(id, address(0));
        assertEq(wallet.nomineeOf(id), address(0));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            assertTrue(logs[i].emitter != address(factory), "no announcement for zero nominee");
        }
    }

    function test_SetNominee_CanAddNomineeToPositionCreatedWithout() public {
        uint256 id = _wDeposit(100e6, 7, address(0));
        vm.prank(alice);
        wallet.setNominee(id, heir);
        assertEq(wallet.nomineeOf(id), heir);
    }

    function test_SetNominee_OnlyOwner() public {
        uint256 id = _wDeposit(100e6, 7, heir);
        address[3] memory callers = [heir, bob, address(wallet)];
        for (uint256 i; i < callers.length; ++i) {
            vm.prank(callers[i]);
            vm.expectRevert(InheritanceWallet.NotOwner.selector);
            wallet.setNominee(id, callers[i]);
        }
        assertEq(wallet.nomineeOf(id), heir);
    }

    function test_SetNominee_RejectsOwnerWalletVault() public {
        uint256 id = _wDeposit(100e6, 7, heir);
        vm.startPrank(alice);
        vm.expectRevert(InheritanceWallet.NomineeIsOwner.selector);
        wallet.setNominee(id, alice);
        vm.expectRevert(InheritanceWallet.NomineeIsWallet.selector);
        wallet.setNominee(id, address(wallet));
        vm.expectRevert(InheritanceWallet.NomineeIsVault.selector);
        wallet.setNominee(id, address(vault));
        vm.stopPrank();
        assertEq(wallet.nomineeOf(id), heir);
    }

    function test_SetNominee_RejectsUnknownPosition() public {
        _wDeposit(100e6, 7, heir);
        // a position id that exists in the vault but was NOT created through this wallet
        uint256 foreign = _deposit(bob, 10e6, 7);
        vm.startPrank(alice);
        vm.expectRevert(InheritanceWallet.UnknownPosition.selector);
        wallet.setNominee(foreign, heir);
        vm.expectRevert(InheritanceWallet.UnknownPosition.selector);
        wallet.setNominee(999, heir);
        vm.stopPrank();
    }

    function test_SetNominee_RejectsCollectedPosition() public {
        uint256 id = _wDeposit(100e6, 7, heir);
        skip(7 days);
        vm.startPrank(alice);
        wallet.withdraw(id);
        vm.expectRevert(InheritanceWallet.AlreadyCollected.selector);
        wallet.setNominee(id, heir2);
        vm.stopPrank();
        assertEq(wallet.nomineeOf(id), address(0));
    }

    function test_SetNominee_ReplacedNomineeLosesSweepRight() public {
        uint256 id = _wDeposit(100e6, 7, heir);
        vm.prank(alice);
        wallet.setNominee(id, heir2);
        skip(7 days + GRACE);
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(id);
        vm.prank(heir2);
        wallet.sweep(id);
    }

    // ---------------------------------------------------------------- requestEarlyUnlock + owner early exit
    function test_RequestEarlyUnlock_OnlyOwnerAndOnlyOwnPositions() public {
        uint256 id = _wDeposit(100e6, 30, heir);
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotOwner.selector);
        wallet.requestEarlyUnlock(id);
        uint256 foreign = _deposit(bob, 10e6, 30);
        vm.prank(alice);
        vm.expectRevert(InheritanceWallet.UnknownPosition.selector);
        wallet.requestEarlyUnlock(foreign);
        vm.prank(alice);
        wallet.requestEarlyUnlock(id);
        (,,,,, uint64 eu,,,) = _pos(id);
        assertEq(eu, START + 3 days);
    }

    function test_OwnerEarlyWithdrawForwardsNinetyFivePercentToOwner() public {
        uint256 id = _wDeposit(1000e6, 30, heir);
        vm.startPrank(alice);
        wallet.requestEarlyUnlock(id);
        skip(3 days);
        vm.expectEmit(true, true, false, true, address(wallet));
        emit InheritanceWallet.Collected(id, alice, 950e6, false);
        wallet.withdraw(id);
        vm.stopPrank();
        assertEq(usdc.balanceOf(alice), BALANCE - 50e6);
        assertEq(usdc.balanceOf(address(wallet)), 0);
        assertEq(wallet.nomineeOf(id), address(0));
        assertTrue(wallet.collected(id));
    }

    function test_RequestEarlyUnlock_RevertsOnCollected() public {
        uint256 id = _wDeposit(100e6, 7, heir);
        skip(7 days);
        vm.startPrank(alice);
        wallet.withdraw(id);
        vm.expectRevert(InheritanceWallet.AlreadyCollected.selector);
        wallet.requestEarlyUnlock(id);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- views
    function test_SweepEligibleAt_IsUnlockPlusGrace() public {
        uint256 id = _wDeposit(100e6, 30, heir);
        assertEq(wallet.sweepEligibleAt(id), START + 30 days + 60 days);
        vm.expectRevert(InheritanceWallet.UnknownPosition.selector);
        wallet.sweepEligibleAt(42);
        uint256 foreign = _deposit(bob, 10e6, 7);
        vm.expectRevert(InheritanceWallet.UnknownPosition.selector);
        wallet.sweepEligibleAt(foreign);
    }

    function test_SweepEligibleAt_StillReadableAfterCollection() public {
        uint256 id = _wDeposit(100e6, 7, heir);
        skip(7 days);
        vm.prank(alice);
        wallet.withdraw(id);
        assertEq(wallet.sweepEligibleAt(id), START + 7 days + 60 days);
    }
}
