// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {PredictEscrowTestBase} from "./PredictEscrow.Base.t.sol";
import {PredictEscrow} from "../PredictEscrow.sol";

contract PredictEscrowLifecycleTest is PredictEscrowTestBase {
    // ================= lockRound =================
    function test_Lock_HappyPathEmitsAndRecordsEntry() public {
        _standardRound();
        vm.warp(LOCKS);
        vm.expectEmit(true, true, false, true, address(esc));
        emit PredictEscrow.RoundLocked(LANE, IDX, 100);
        vm.prank(operator);
        esc.lockRound(LANE, IDX, 100);
        assertEq(uint8(_round().status), uint8(PredictEscrow.Status.Locked));
        assertEq(_round().entryPrice, 100);
    }

    function test_Lock_OnlyOperator() public {
        _standardRound();
        vm.warp(LOCKS);
        vm.expectRevert(PredictEscrow.NotOperator.selector);
        vm.prank(owner);
        esc.lockRound(LANE, IDX, 100);
        vm.expectRevert(PredictEscrow.NotOperator.selector);
        vm.prank(stranger);
        esc.lockRound(LANE, IDX, 100);
    }

    function test_Lock_TooEarly() public {
        _standardRound();
        vm.warp(LOCKS - 1);
        vm.expectRevert(PredictEscrow.TooEarly.selector);
        vm.prank(operator);
        esc.lockRound(LANE, IDX, 100);
    }

    function test_Lock_InvalidPriceZero() public {
        _standardRound();
        vm.warp(LOCKS);
        vm.expectRevert(PredictEscrow.InvalidPrice.selector);
        vm.prank(operator);
        esc.lockRound(LANE, IDX, 0);
    }

    function test_Lock_TwiceReverts() public {
        _standardRound();
        _lock(100);
        vm.expectRevert(PredictEscrow.InvalidStatus.selector);
        vm.prank(operator);
        esc.lockRound(LANE, IDX, 100);
    }

    function test_Lock_InvalidLane() public {
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        vm.prank(operator);
        esc.lockRound(6, IDX, 100);
    }

    function test_Lock_OneSidedBecomesRefundedNoOpposition() public {
        _predict(alice, UP, 70e6);
        _predict(carol, UP, 30e6);
        vm.warp(LOCKS);
        vm.expectEmit(true, true, false, true, address(esc));
        emit PredictEscrow.RoundRefunded(LANE, IDX, PredictEscrow.RefundReason.NoOpposition);
        vm.prank(operator);
        esc.lockRound(LANE, IDX, 100);
        assertEq(uint8(_round().status), uint8(PredictEscrow.Status.Refunded));
        assertEq(uint8(_round().refundReason), uint8(PredictEscrow.RefundReason.NoOpposition));
        assertEq(esc.claimable(LANE, IDX, alice), 70e6);
        _claim(alice);
        _claim(carol);
        assertEq(_bal(alice), 1_000_000e6);
        assertEq(_bal(carol), 1_000_000e6);
        assertEq(_bal(address(esc)), 0);
    }

    function test_Lock_OnlyDownSidedRefundsToo() public {
        _predict(bob, DOWN, 33e6);
        _lock(100);
        assertEq(uint8(_round().refundReason), uint8(PredictEscrow.RefundReason.NoOpposition));
        _claim(bob);
        assertEq(_bal(bob), 1_000_000e6);
    }

    function test_Lock_EmptyRoundBecomesRefunded() public {
        _lock(100);
        assertEq(uint8(_round().status), uint8(PredictEscrow.Status.Refunded));
    }

    // ================= settleRound =================
    function test_Settle_OnlyOperator() public {
        _standardRound();
        _lock(100);
        vm.warp(ENDS);
        vm.expectRevert(PredictEscrow.NotOperator.selector);
        vm.prank(owner);
        esc.settleRound(LANE, IDX, 150);
    }

    function test_Settle_RevertsIfNotLocked() public {
        _standardRound();
        vm.warp(ENDS);
        vm.expectRevert(PredictEscrow.InvalidStatus.selector);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, 150);
    }

    function test_Settle_TooEarly() public {
        _standardRound();
        _lock(100);
        vm.warp(ENDS - 1);
        vm.expectRevert(PredictEscrow.TooEarly.selector);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, 150);
    }

    function test_Settle_InvalidPriceZero() public {
        _standardRound();
        _lock(100);
        vm.warp(ENDS);
        vm.expectRevert(PredictEscrow.InvalidPrice.selector);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, 0);
    }

    function test_Settle_TwiceReverts() public {
        _standardRound();
        _lock(100);
        _settle(150);
        vm.expectRevert(PredictEscrow.InvalidStatus.selector);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, 150);
    }

    function test_Settle_UpWinsMathAndEvent() public {
        _standardRound();
        _lock(100);
        vm.warp(ENDS);
        vm.expectEmit(true, true, false, true, address(esc));
        emit PredictEscrow.RoundSettled(LANE, IDX, 150, PredictEscrow.Outcome.Up, 6e6);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, 150);
        PredictEscrow.Round memory r = _round();
        assertEq(uint8(r.status), uint8(PredictEscrow.Status.Settled));
        assertEq(uint8(r.outcome), uint8(PredictEscrow.Outcome.Up));
        assertEq(r.exitPrice, 150);
        assertEq(r.payoutPool, 194e6);
        assertEq(esc.accruedFees(), 6e6);

        uint256 aBefore = _bal(alice);
        uint256 cBefore = _bal(carol);
        assertEq(esc.claimable(LANE, IDX, alice), 229_333_333);
        _claim(alice);
        _claim(carol);
        assertEq(_bal(alice) - aBefore, 229_333_333); // 100 + 100*194/150
        assertEq(_bal(carol) - cBefore, 114_666_666); // 50 + 50*194/150
        // Dust (1 base unit) + fees stay in the contract
        assertEq(_bal(address(esc)), 6e6 + 1);
    }

    function test_Settle_DownWinsMath() public {
        _standardRound();
        _lock(100);
        _settle(50);
        PredictEscrow.Round memory r = _round();
        assertEq(uint8(r.outcome), uint8(PredictEscrow.Outcome.Down));
        // losing pool = 150e6 UP; fee = 4.5e6; payoutPool = 145.5e6; bob wins alone.
        assertEq(esc.accruedFees(), 4_500_000);
        assertEq(r.payoutPool, 145_500_000);
        uint256 b = _bal(bob);
        _claim(bob);
        assertEq(_bal(bob) - b, 345_500_000);
        assertEq(_bal(address(esc)), 4_500_000); // only the fee remains, no dust
    }

    function test_Settle_LosersNothingToClaim() public {
        _standardRound();
        _lock(100);
        _settle(150);
        assertEq(esc.claimable(LANE, IDX, bob), 0);
        vm.expectRevert(PredictEscrow.NothingToClaim.selector);
        _claim(bob);
    }

    function test_Settle_TieBecomesRefundedTie() public {
        _standardRound();
        _lock(100);
        vm.warp(ENDS);
        vm.expectEmit(true, true, false, true, address(esc));
        emit PredictEscrow.RoundRefunded(LANE, IDX, PredictEscrow.RefundReason.Tie);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, 100);
        assertEq(uint8(_round().status), uint8(PredictEscrow.Status.Refunded));
        assertEq(uint8(_round().refundReason), uint8(PredictEscrow.RefundReason.Tie));
        assertEq(esc.accruedFees(), 0);
        _claim(alice);
        _claim(bob);
        _claim(carol);
        assertEq(_bal(alice), 1_000_000e6);
        assertEq(_bal(bob), 1_000_000e6);
        assertEq(_bal(carol), 1_000_000e6);
        assertEq(_bal(address(esc)), 0);
    }

    function test_Settle_ZeroFeeEscrowPaysFullLosingPool() public {
        PredictEscrow e = new PredictEscrow(usdc, owner, operator, 0, MIN, MAX, BUF, STALE);
        vm.prank(alice);
        usdc.approve(address(e), type(uint256).max);
        vm.prank(bob);
        usdc.approve(address(e), type(uint256).max);
        vm.prank(alice);
        e.predict(LANE, IDX, UP, 10e6);
        vm.prank(bob);
        e.predict(LANE, IDX, DOWN, 30e6);
        vm.warp(LOCKS);
        vm.prank(operator);
        e.lockRound(LANE, IDX, 5);
        vm.warp(ENDS);
        vm.prank(operator);
        e.settleRound(LANE, IDX, 6);
        assertEq(e.accruedFees(), 0);
        uint256 b = _bal(alice);
        vm.prank(alice);
        e.claim(LANE, IDX);
        assertEq(_bal(alice) - b, 40e6);
        assertEq(_bal(address(e)), 0);
    }

    // ================= claim =================
    function test_Claim_EmitsClaimed() public {
        _standardRound();
        _lock(100);
        _settle(150);
        vm.expectEmit(true, true, true, true, address(esc));
        emit PredictEscrow.Claimed(LANE, IDX, alice, 229_333_333);
        _claim(alice);
        assertTrue(_pos(alice).claimed);
        assertEq(esc.claimable(LANE, IDX, alice), 0);
    }

    function test_Claim_DoubleClaimReverts() public {
        _standardRound();
        _lock(100);
        _settle(150);
        _claim(alice);
        vm.expectRevert(PredictEscrow.NothingToClaim.selector);
        _claim(alice);
    }

    function test_Claim_DoubleRefundClaimReverts() public {
        _predict(alice, UP, 10e6);
        _lock(100);
        _claim(alice);
        vm.expectRevert(PredictEscrow.NothingToClaim.selector);
        _claim(alice);
    }

    function test_Claim_BeforeResolutionRevertsNotClaimable() public {
        _standardRound();
        vm.expectRevert(PredictEscrow.NotClaimable.selector);
        _claim(alice); // Open
        _lock(100);
        vm.expectRevert(PredictEscrow.NotClaimable.selector);
        _claim(alice); // Locked
        assertEq(esc.claimable(LANE, IDX, alice), 0);
    }

    function test_Claim_NoPositionReverts() public {
        _standardRound();
        _lock(100);
        _settle(150);
        vm.expectRevert(PredictEscrow.NothingToClaim.selector);
        _claim(stranger);
    }

    function test_Claim_NoPositionBeforeResolutionIsNothingToClaim() public {
        vm.expectRevert(PredictEscrow.NothingToClaim.selector);
        _claim(stranger);
    }

    // ================= refundStale =================
    function test_Stale_TooEarlyUntilStrictlyAfterTimeout() public {
        _standardRound();
        vm.warp(ENDS + STALE);
        vm.expectRevert(PredictEscrow.TooEarly.selector);
        esc.refundStale(LANE, IDX);
        vm.warp(ENDS + STALE + 1);
        vm.expectEmit(true, true, false, true, address(esc));
        emit PredictEscrow.RoundRefunded(LANE, IDX, PredictEscrow.RefundReason.Stale);
        vm.prank(stranger); // permissionless
        esc.refundStale(LANE, IDX);
        assertEq(uint8(_round().refundReason), uint8(PredictEscrow.RefundReason.Stale));
    }

    function test_Stale_OpenRoundNeverLockedRefundsExactly() public {
        _standardRound();
        vm.warp(ENDS + STALE + 1);
        esc.refundStale(LANE, IDX);
        _claim(alice);
        _claim(bob);
        _claim(carol);
        assertEq(_bal(alice), 1_000_000e6);
        assertEq(_bal(bob), 1_000_000e6);
        assertEq(_bal(carol), 1_000_000e6);
        assertEq(_bal(address(esc)), 0);
    }

    function test_Stale_LockedButUnsettledRefunds() public {
        _standardRound();
        _lock(100);
        vm.warp(ENDS + STALE + 1);
        esc.refundStale(LANE, IDX);
        _claim(bob);
        assertEq(_bal(bob), 1_000_000e6);
        // operator can no longer settle the refunded round
        vm.expectRevert(PredictEscrow.InvalidStatus.selector);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, 150);
    }

    function test_Stale_EmptyRoundNothingToClaim() public {
        vm.warp(ENDS + STALE + 1);
        vm.expectRevert(PredictEscrow.NothingToClaim.selector);
        esc.refundStale(LANE, IDX);
    }

    function test_Stale_SettledRoundInvalidStatus() public {
        _standardRound();
        _lock(100);
        _settle(150);
        vm.warp(ENDS + STALE + 1);
        vm.expectRevert(PredictEscrow.InvalidStatus.selector);
        esc.refundStale(LANE, IDX);
    }

    function test_Stale_AlreadyRefundedInvalidStatus() public {
        _predict(alice, UP, 10e6);
        _lock(100); // NoOpposition refund
        vm.warp(ENDS + STALE + 1);
        vm.expectRevert(PredictEscrow.InvalidStatus.selector);
        esc.refundStale(LANE, IDX);
    }

    function test_Stale_InvalidLane() public {
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        esc.refundStale(6, IDX);
    }
}
