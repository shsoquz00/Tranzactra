// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ArcVaultTestBase} from "./ArcVault.Base.t.sol";
import {ArcVault} from "../ArcVault.sol";

contract ArcVaultUnitTest is ArcVaultTestBase {
    // ---------------------------------------------------------------- deployment
    function test_Constructor_StoresDependencies() public view {
        assertEq(address(vault.usdc()), address(usdc));
        assertEq(address(vault.messageTransmitter()), address(transmitter));
        assertEq(vault.tokenMessenger(), tokenMessenger);
        assertEq(vault.nextPositionId(), 0);
        assertEq(vault.totalPrincipal(), 0);
        assertEq(vault.rewardPool(), 0);
    }

    function test_Constructor_RevertsOnZeroUsdc() public {
        vm.expectRevert(ArcVault.ZeroAddress.selector);
        new ArcVault(address(0), address(transmitter), tokenMessenger);
    }

    function test_Constructor_RevertsOnZeroTransmitter() public {
        vm.expectRevert(ArcVault.ZeroAddress.selector);
        new ArcVault(address(usdc), address(0), tokenMessenger);
    }

    function test_Constructor_RevertsOnZeroTokenMessenger() public {
        vm.expectRevert(ArcVault.ZeroAddress.selector);
        new ArcVault(address(usdc), address(transmitter), address(0));
    }

    function test_Constants() public view {
        assertEq(vault.APY_7_DAYS_BPS(), 200);
        assertEq(vault.APY_30_DAYS_BPS(), 500);
        assertEq(vault.APY_90_DAYS_BPS(), 800);
        assertEq(vault.BRIDGE_BONUS_BPS(), 100);
        assertEq(vault.EARLY_UNLOCK_DELAY(), 3 days);
        assertEq(vault.EARLY_UNLOCK_PENALTY_BPS(), 500);
        assertEq(vault.MIN_DEPOSIT(), 1e6);
    }

    // ---------------------------------------------------------------- apyBps
    function test_ApyBps_Tiers() public view {
        assertEq(vault.apyBps(7, false), 200);
        assertEq(vault.apyBps(30, false), 500);
        assertEq(vault.apyBps(90, false), 800);
        assertEq(vault.apyBps(7, true), 300);
        assertEq(vault.apyBps(30, true), 600);
        assertEq(vault.apyBps(90, true), 900);
    }

    function test_ApyBps_RevertsOnUnsupportedDuration() public {
        uint32[7] memory bad = [uint32(0), 1, 6, 8, 29, 31, 91];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(ArcVault.InvalidLockDuration.selector);
            vault.apyBps(bad[i], false);
        }
    }

    // ---------------------------------------------------------------- deposit
    function test_Deposit_CreatesPositionAndPullsFunds() public {
        uint256 id = _deposit(alice, 1000e6, 7);
        assertEq(id, 0);
        (address o, uint128 p, uint128 r, uint64 st, uint64 ut, uint64 eu, uint32 ld, bool vb, bool w) = _pos(id);
        assertEq(o, alice);
        assertEq(p, 1000e6);
        assertEq(r, 383_561); // 1000e6 * 2% * 7/365 floored
        assertEq(st, START);
        assertEq(ut, START + 7 days);
        assertEq(eu, 0);
        assertEq(ld, 7);
        assertFalse(vb);
        assertFalse(w);
        assertEq(vault.totalPrincipal(), 1000e6);
        assertEq(vault.nextPositionId(), 1);
        assertEq(usdc.balanceOf(address(vault)), 1000e6);
        assertEq(usdc.balanceOf(alice), BALANCE - 1000e6);
    }

    function test_Deposit_RewardKnownVectorsPerTier() public {
        assertEq(_rewardOf(_deposit(alice, 1000e6, 7)), 383_561);
        assertEq(_rewardOf(_deposit(alice, 1000e6, 30)), 4_109_589);
        assertEq(_rewardOf(_deposit(alice, 1000e6, 90)), 19_726_027);
    }

    function test_Deposit_EmitsDeposited() public {
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Deposited(0, alice, 50e6, 30, 500, false, uint64(START + 30 days));
        _deposit(alice, 50e6, 30);
    }

    function test_Deposit_MinimumSucceedsAndBelowReverts() public {
        _deposit(alice, ONE, 7);
        vm.prank(alice);
        vm.expectRevert(ArcVault.DepositTooSmall.selector);
        vault.deposit(ONE - 1, 7);
        vm.prank(alice);
        vm.expectRevert(ArcVault.DepositTooSmall.selector);
        vault.deposit(0, 7);
    }

    function test_Deposit_RevertsOnInvalidLock() public {
        vm.prank(alice);
        vm.expectRevert(ArcVault.InvalidLockDuration.selector);
        vault.deposit(10e6, 14);
    }

    function test_Deposit_RevertsWithoutAllowanceOrBalance() public {
        address dave = makeAddr("dave");
        vm.prank(dave);
        vm.expectRevert();
        vault.deposit(10e6, 7); // no allowance, no balance
        usdc.mint(dave, 10e6);
        vm.prank(dave);
        vm.expectRevert();
        vault.deposit(10e6, 7); // balance but no allowance
    }

    function test_Deposit_RevertsAmountTooLarge() public {
        uint256 huge = uint256(type(uint128).max) + 1;
        usdc.mint(alice, huge);
        vm.prank(alice);
        vm.expectRevert(ArcVault.AmountTooLarge.selector);
        vault.deposit(huge, 7);
    }

    function test_Deposit_Uint128MaxBoundaryAccepted() public {
        uint256 maxAmt = type(uint128).max;
        usdc.mint(alice, maxAmt);
        uint256 id = _deposit(alice, maxAmt, 90);
        assertEq(_principalOf(id), maxAmt);
        assertEq(_rewardOf(id), _fullModel(maxAmt, 800, 90));
    }

    function _fullModel(uint256 a, uint256 bps, uint256 d) internal pure returns (uint256) {
        return a * bps * (d * 1 days) / (10_000 * 365 days);
    }

    function test_Deposit_RevertsTimestampOverflow() public {
        vm.warp(uint256(type(uint64).max) - 1 days);
        vm.prank(alice);
        vm.expectRevert(ArcVault.TimestampOverflow.selector);
        vault.deposit(10e6, 7);
    }

    function test_Deposit_TracksPositionHistoryPerUser() public {
        _deposit(alice, 10e6, 7);
        _deposit(bob, 10e6, 7);
        _deposit(alice, 10e6, 30);
        uint256[] memory a = vault.getPositionIds(alice);
        assertEq(a.length, 2);
        assertEq(a[0], 0);
        assertEq(a[1], 2);
        assertEq(vault.getPositionIds(bob).length, 1);
        assertEq(vault.getPositionIds(carol).length, 0);
    }

    // ---------------------------------------------------------------- fundRewards / rewardPool
    function test_FundRewards_IncreasesPoolAndEmits() public {
        usdc.mint(funder, 500e6);
        vm.startPrank(funder);
        usdc.approve(address(vault), 500e6);
        vm.expectEmit(true, false, false, true, address(vault));
        emit ArcVault.RewardsFunded(funder, 500e6);
        vault.fundRewards(500e6);
        vm.stopPrank();
        assertEq(vault.rewardPool(), 500e6);
        assertEq(vault.totalPrincipal(), 0);
        assertEq(vault.nextPositionId(), 0);
    }

    function test_FundRewards_RevertsWithoutApproval() public {
        vm.prank(funder);
        vm.expectRevert();
        vault.fundRewards(1e6);
    }

    function test_RewardPool_ExcludesPrincipal() public {
        _deposit(alice, 1000e6, 30);
        assertEq(vault.rewardPool(), 0);
        _fund(25e6);
        assertEq(vault.rewardPool(), 25e6);
        assertEq(usdc.balanceOf(address(vault)), 1025e6);
    }

    // ---------------------------------------------------------------- requestEarlyUnlock
    function test_RequestEarlyUnlock_SetsThreeDayDeadlineAndEmits() public {
        uint256 id = _deposit(alice, 100e6, 30);
        vm.expectEmit(true, false, false, true, address(vault));
        emit ArcVault.EarlyUnlockRequested(id, uint64(START + 3 days));
        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        (,,,,, uint64 eu,,,) = _pos(id);
        assertEq(eu, START + 3 days);
    }

    function test_RequestEarlyUnlock_DeadlineCappedAtMaturity() public {
        uint256 id = _deposit(alice, 100e6, 7);
        skip(5 days); // 2 days left < 3 days delay
        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        (,,,,, uint64 eu,,,) = _pos(id);
        assertEq(eu, START + 7 days);
    }

    function test_RequestEarlyUnlock_Reverts() public {
        uint256 id = _deposit(alice, 100e6, 7);
        vm.prank(bob);
        vm.expectPartialRevert(ArcVault.NotPositionOwner.selector);
        vault.requestEarlyUnlock(id);
        vm.prank(alice);
        vm.expectPartialRevert(ArcVault.InvalidPosition.selector);
        vault.requestEarlyUnlock(99);

        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        vm.prank(alice);
        vm.expectRevert(ArcVault.EarlyUnlockAlreadyRequested.selector);
        vault.requestEarlyUnlock(id);
    }

    function test_RequestEarlyUnlock_RevertsAtOrAfterMaturity() public {
        uint256 id = _deposit(alice, 100e6, 7);
        uint256 id2 = _deposit(alice, 100e6, 7);
        // one second before maturity is still allowed (deadline capped at maturity)
        vm.warp(START + 7 days - 1);
        vm.prank(alice);
        vault.requestEarlyUnlock(id2);
        (,,,,, uint64 eu,,,) = _pos(id2);
        assertEq(eu, START + 7 days);
        vm.warp(START + 7 days);
        vm.prank(alice);
        vm.expectRevert(ArcVault.AlreadyUnlocked.selector);
        vault.requestEarlyUnlock(id);
    }

    function test_RequestEarlyUnlock_RevertsAfterWithdrawn() public {
        uint256 id = _deposit(alice, 100e6, 7);
        skip(7 days);
        vm.prank(alice);
        vault.withdraw(id);
        vm.prank(alice);
        vm.expectPartialRevert(ArcVault.AlreadyWithdrawn.selector);
        vault.requestEarlyUnlock(id);
    }

    // ---------------------------------------------------------------- withdraw (mature)
    function test_Withdraw_AtMaturityPaysPrincipalAndFullReward() public {
        uint256 id = _deposit(alice, 1000e6, 7);
        _fund(10e6);
        skip(7 days);
        uint256 before_ = usdc.balanceOf(alice);
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Withdrawn(id, alice, 1000e6, 383_561, false);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice) - before_, 1000e6 + 383_561);
        assertEq(vault.totalPrincipal(), 0);
        assertEq(vault.rewardPool(), 10e6 - 383_561);
        (,,,,,,,, bool w) = _pos(id);
        assertTrue(w);
    }

    function test_Withdraw_OneSecondBeforeMaturityReverts() public {
        uint256 id = _deposit(alice, 1000e6, 7);
        vm.warp(START + 7 days - 1);
        vm.prank(alice);
        vm.expectRevert(ArcVault.StillLocked.selector);
        vault.withdraw(id);
        vm.warp(START + 7 days);
        vm.prank(alice);
        vault.withdraw(id); // exact second succeeds
    }

    function test_Withdraw_UnfundedPoolPaysPrincipalOnly() public {
        uint256 id = _deposit(alice, 1000e6, 90);
        skip(90 days);
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Withdrawn(id, alice, 1000e6, 0, false);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice), BALANCE);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_Withdraw_PartialPoolPaysPartialReward() public {
        uint256 id = _deposit(alice, 1000e6, 30);
        _fund(1_000_000); // < 4_109_589 reward
        skip(30 days);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice), BALANCE + 1_000_000);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_Withdraw_OtherUsersPrincipalNeverUsedForReward() public {
        uint256 a = _deposit(alice, 1000e6, 7);
        _deposit(bob, 5000e6, 90); // bob's principal sits in the vault
        skip(7 days);
        vm.prank(alice);
        vault.withdraw(a); // pool is zero -> only principal
        assertEq(usdc.balanceOf(alice), BALANCE);
        assertEq(usdc.balanceOf(address(vault)), 5000e6);
        assertEq(vault.totalPrincipal(), 5000e6);
    }

    function test_Withdraw_Reverts() public {
        uint256 id = _deposit(alice, 100e6, 7);
        skip(7 days);
        vm.prank(bob);
        vm.expectPartialRevert(ArcVault.NotPositionOwner.selector);
        vault.withdraw(id);
        vm.prank(alice);
        vm.expectPartialRevert(ArcVault.InvalidPosition.selector);
        vault.withdraw(1);
        vm.prank(alice);
        vault.withdraw(id);
        vm.prank(alice);
        vm.expectPartialRevert(ArcVault.AlreadyWithdrawn.selector);
        vault.withdraw(id);
    }

    // ---------------------------------------------------------------- withdraw (early)
    function test_Withdraw_EarlyWithoutRequestReverts() public {
        uint256 id = _deposit(alice, 100e6, 30);
        skip(10 days);
        vm.prank(alice);
        vm.expectRevert(ArcVault.StillLocked.selector);
        vault.withdraw(id);
    }

    function test_Withdraw_EarlyBoundaryOneSecondBeforeReverts() public {
        uint256 id = _deposit(alice, 100e6, 30);
        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        vm.warp(START + 3 days - 1);
        vm.prank(alice);
        vm.expectRevert(ArcVault.StillLocked.selector);
        vault.withdraw(id);
    }

    function test_Withdraw_EarlyAtDeadlineForfeitsRewardAndFivePercent() public {
        uint256 id = _deposit(alice, 1000e6, 30);
        _fund(100e6);
        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        vm.warp(START + 3 days);
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Withdrawn(id, alice, 950e6, 0, true);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice), BALANCE - 50e6);
        // 5% penalty remains in the vault and joins the reward pool
        assertEq(vault.rewardPool(), 150e6);
        assertEq(vault.totalPrincipal(), 0);
    }

    function test_Withdraw_EarlyPenaltyFloorRounds() public {
        uint256 id = _deposit(alice, 1_000_001, 30); // 5% = 50000.05 -> 50000
        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        skip(3 days);
        uint256 b = usdc.balanceOf(alice);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice) - b, 1_000_001 - 50_000);
    }

    function test_Withdraw_RequestedButMaturedIsTreatedAsMature() public {
        uint256 id = _deposit(alice, 1000e6, 7);
        _fund(10e6);
        skip(5 days);
        vm.prank(alice);
        vault.requestEarlyUnlock(id); // deadline == maturity
        vm.warp(START + 7 days - 1);
        vm.prank(alice);
        vm.expectRevert(ArcVault.StillLocked.selector);
        vault.withdraw(id);
        vm.warp(START + 7 days);
        uint256 b = usdc.balanceOf(alice);
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Withdrawn(id, alice, 1000e6, 383_561, false);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice) - b, 1000e6 + 383_561);
    }

    function test_Withdraw_AfterMaturityWithStaleEarlyRequestPaysReward() public {
        uint256 id = _deposit(alice, 1000e6, 30);
        _fund(10e6);
        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        skip(40 days);
        uint256 b = usdc.balanceOf(alice);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice) - b, 1000e6 + 4_109_589);
    }
}
