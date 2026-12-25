// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {InheritanceTestBase} from "./InheritanceFactory.Base.t.sol";
import {InheritanceWallet} from "../InheritanceFactory.sol";
import {ArcVault} from "../ArcVault.sol";

contract InheritanceSweepTest is InheritanceTestBase {
    uint256 internal id;
    uint256 internal unlock;
    uint256 internal reward;

    function setUp() public override {
        super.setUp();
        _fund(1_000e6);
        id = _wDeposit(1000e6, 30, heir);
        unlock = START + 30 days;
        reward = _model(1000e6, 500, 30); // 4_109_589
    }

    // ---------------------------------------------------------------- the 60-day boundary
    function test_Sweep_OneSecondBeforeBoundaryReverts() public {
        vm.warp(unlock + GRACE - 1);
        vm.prank(heir);
        vm.expectRevert(abi.encodeWithSelector(InheritanceWallet.GracePeriodActive.selector, unlock + GRACE));
        wallet.sweep(id);
        assertFalse(wallet.collected(id));
        assertEq(wallet.nomineeOf(id), heir);
    }

    function test_Sweep_ExactBoundarySecondSucceeds() public {
        vm.warp(unlock + GRACE);
        uint256 b = usdc.balanceOf(heir);
        vm.expectEmit(true, true, false, true, address(wallet));
        emit InheritanceWallet.Collected(id, heir, 1000e6 + reward, true);
        vm.prank(heir);
        wallet.sweep(id);
        assertEq(usdc.balanceOf(heir) - b, 1000e6 + reward);
    }

    function test_Sweep_RightAfterMaturityRevertsWithEligibleAt() public {
        vm.warp(unlock);
        vm.prank(heir);
        vm.expectRevert(abi.encodeWithSelector(InheritanceWallet.GracePeriodActive.selector, unlock + GRACE));
        wallet.sweep(id);
    }

    function test_Sweep_RightAfterDepositReverts() public {
        vm.prank(heir);
        vm.expectRevert(abi.encodeWithSelector(InheritanceWallet.GracePeriodActive.selector, unlock + GRACE));
        wallet.sweep(id);
    }

    function test_Sweep_LongAfterBoundarySucceeds() public {
        vm.warp(unlock + GRACE + 365 days);
        vm.prank(heir);
        wallet.sweep(id);
        assertTrue(wallet.collected(id));
    }

    function test_Sweep_GraceIsMeasuredFromMaturityNotEarlyUnlock() public {
        vm.prank(alice);
        wallet.requestEarlyUnlock(id);
        vm.warp(START + 3 days); // early window open, but nominee still locked out
        vm.prank(heir);
        vm.expectRevert(abi.encodeWithSelector(InheritanceWallet.GracePeriodActive.selector, unlock + GRACE));
        wallet.sweep(id);
        vm.warp(unlock + 5 days);
        vm.prank(heir);
        vm.expectRevert(abi.encodeWithSelector(InheritanceWallet.GracePeriodActive.selector, unlock + GRACE));
        wallet.sweep(id);
    }

    // ---------------------------------------------------------------- only the nominee
    function test_Sweep_OnlyNominee() public {
        vm.warp(unlock + GRACE);
        address[4] memory bad = [alice, bob, address(wallet), address(vault)];
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(InheritanceWallet.NotNominee.selector);
            wallet.sweep(id);
        }
        assertFalse(wallet.collected(id));
    }

    function test_Sweep_ZeroAddressCallerCannotSweepUnnominatedPosition() public {
        uint256 noNominee = _wDeposit(10e6, 7, address(0));
        vm.warp(START + 7 days + GRACE);
        vm.prank(address(0));
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(noNominee);
        vm.prank(bob);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(noNominee);
    }

    function test_Sweep_UnknownIdRevertsNotNominee() public {
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(12345);
    }

    function test_Sweep_NomineeOfOnePositionCannotSweepAnother() public {
        uint256 other = _wDeposit(100e6, 7, heir2);
        vm.warp(START + 7 days + GRACE);
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(other);
    }

    function test_Sweep_RevokedNomineeCannotSweep() public {
        vm.prank(alice);
        wallet.setNominee(id, address(0));
        vm.warp(unlock + GRACE);
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(id);
    }

    // ---------------------------------------------------------------- state after collection
    function test_Sweep_ClearsNomineeMarksCollectedAndLeavesWalletEmpty() public {
        vm.warp(unlock + GRACE);
        vm.prank(heir);
        wallet.sweep(id);
        assertEq(wallet.nomineeOf(id), address(0));
        assertTrue(wallet.collected(id));
        assertEq(usdc.balanceOf(address(wallet)), 0);
        (,,,,,,,, bool w) = _pos(id);
        assertTrue(w);
        assertEq(vault.totalPrincipal(), 0);
        assertEq(wallet.getPositionIds().length, 1, "history is append-only");
    }

    function test_Sweep_CannotHappenTwice() public {
        vm.warp(unlock + GRACE);
        vm.startPrank(heir);
        wallet.sweep(id);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(id);
        vm.stopPrank();
    }

    function test_Sweep_CannotBeRepeatedEvenIfOwnerReNominates() public {
        vm.warp(unlock + GRACE);
        vm.prank(heir);
        wallet.sweep(id);
        vm.prank(alice);
        vm.expectRevert(InheritanceWallet.AlreadyCollected.selector);
        wallet.setNominee(id, heir);
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(id);
    }

    function test_Sweep_OwnerCannotWithdrawAfterSweep() public {
        vm.warp(unlock + GRACE);
        vm.prank(heir);
        wallet.sweep(id);
        vm.prank(alice);
        vm.expectRevert(InheritanceWallet.AlreadyCollected.selector);
        wallet.withdraw(id);
    }

    function test_Sweep_UnderfundedPoolPaysPrincipalPlusAvailableOnly() public {
        // fresh isolated vault state: drain pool by letting an unrelated depositor take rewards first
        uint256 other = _deposit(bob, 100_000e6, 90);
        skip(90 days);
        vm.prank(bob);
        vault.withdraw(other); // takes up to its promised reward from the shared pool
        uint256 pool = vault.rewardPool();
        vm.warp(unlock + GRACE);
        uint256 expectReward = pool < reward ? pool : reward;
        uint256 b = usdc.balanceOf(heir);
        vm.prank(heir);
        wallet.sweep(id);
        assertEq(usdc.balanceOf(heir) - b, 1000e6 + expectReward);
        assertGe(usdc.balanceOf(heir) - b, 1000e6, "principal always paid");
    }

    // ---------------------------------------------------------------- owner can always withdraw
    function test_OwnerWithdrawAtMaturity_NomineeStaysSetThenCleared() public {
        vm.warp(unlock);
        vm.expectEmit(true, true, false, true, address(wallet));
        emit InheritanceWallet.Collected(id, alice, 1000e6 + reward, false);
        vm.prank(alice);
        wallet.withdraw(id);
        assertEq(usdc.balanceOf(alice), BALANCE + reward);
        assertEq(wallet.nomineeOf(id), address(0), "nominee cleared after collection");
        assertTrue(wallet.collected(id));
        assertEq(usdc.balanceOf(address(wallet)), 0);
    }

    function test_OwnerWithdrawStillWorksAfterGraceEvenWithNominee() public {
        vm.warp(unlock + GRACE + 30 days);
        vm.prank(alice);
        wallet.withdraw(id);
        assertEq(usdc.balanceOf(alice), BALANCE + reward);
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(id);
    }

    function test_OwnerWithdrawRaceWinsOverNomineeOneSecondBeforeGrace() public {
        vm.warp(unlock + GRACE - 1);
        vm.prank(alice);
        wallet.withdraw(id);
        vm.warp(unlock + GRACE);
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(id);
    }

    function test_OwnerWithdraw_BeforeMaturityRevertsStillLockedAndStateUnchanged() public {
        vm.warp(unlock - 1);
        vm.prank(alice);
        vm.expectRevert(ArcVault.StillLocked.selector);
        wallet.withdraw(id);
        assertFalse(wallet.collected(id));
        assertEq(wallet.nomineeOf(id), heir);
    }

    function test_Withdraw_OnlyOwner() public {
        vm.warp(unlock + GRACE);
        vm.prank(heir);
        vm.expectRevert(InheritanceWallet.NotOwner.selector);
        wallet.withdraw(id);
        vm.prank(bob);
        vm.expectRevert(InheritanceWallet.NotOwner.selector);
        wallet.withdraw(id);
    }

    function test_Withdraw_UnknownPositionAndDoubleWithdraw() public {
        uint256 foreign = _deposit(bob, 10e6, 7);
        skip(60 days);
        vm.startPrank(alice);
        vm.expectRevert(InheritanceWallet.UnknownPosition.selector);
        wallet.withdraw(foreign);
        wallet.withdraw(id);
        vm.expectRevert(InheritanceWallet.AlreadyCollected.selector);
        wallet.withdraw(id);
        vm.stopPrank();
    }

    function test_OwnerWithdrawIsIndependentPerPosition() public {
        uint256 id2 = _wDeposit(500e6, 7, heir2);
        skip(7 days);
        vm.prank(alice);
        wallet.withdraw(id2);
        assertTrue(wallet.collected(id2));
        assertFalse(wallet.collected(id));
        assertEq(wallet.nomineeOf(id), heir, "other position nominee untouched");
    }

    function test_WalletHoldsNoFundsAfterAnyPayout() public {
        vm.warp(unlock + GRACE);
        vm.prank(heir);
        wallet.sweep(id);
        assertEq(usdc.balanceOf(address(wallet)), 0);
        assertEq(usdc.allowance(address(wallet), address(vault)), 0);
    }
}
