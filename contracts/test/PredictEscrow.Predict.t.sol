// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {PredictEscrowTestBase} from "./PredictEscrow.Base.t.sol";
import {PredictEscrow} from "../PredictEscrow.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";
import {PredictFeeToken} from "../test-helpers/PredictMocks.sol";

contract PredictEscrowPredictTest is PredictEscrowTestBase {
    function test_Predict_HappyPathUpAndDown() public {
        uint256 aBefore = _bal(alice);
        _predict(alice, UP, 100e6);
        _predict(bob, DOWN, 40e6);
        assertEq(_bal(alice), aBefore - 100e6);
        assertEq(_bal(address(esc)), 140e6);
        assertEq(_round().poolUp, 100e6);
        assertEq(_round().poolDown, 40e6);
        assertEq(uint8(_round().status), uint8(PredictEscrow.Status.Open));
        assertEq(_pos(alice).amount, 100e6);
        assertEq(_pos(alice).side, UP);
        assertFalse(_pos(alice).claimed);
        assertEq(_pos(bob).side, DOWN);
    }

    function test_Predict_EmitsPredicted() public {
        vm.expectEmit(true, true, true, true, address(esc));
        emit PredictEscrow.Predicted(LANE, IDX, alice, UP, 25e6);
        _predict(alice, UP, 25e6);
    }

    function test_Predict_SamePoolAccumulatesAcrossUsers() public {
        _predict(alice, UP, 10e6);
        _predict(bob, UP, 20e6);
        assertEq(_round().poolUp, 30e6);
        assertEq(_round().poolDown, 0);
    }

    function test_Predict_AllLanesWork() public {
        for (uint8 l; l < 6; ++l) {
            uint256 d = esc.laneDuration(l);
            uint64 idx = 20;
            vm.warp(idx * d);
            vm.prank(alice);
            esc.predict(l, idx, UP, 5e6);
            assertEq(esc.getPosition(l, idx, alice).amount, 5e6);
        }
    }

    // ---- exact receipt ----
    function test_Predict_RevertsOnFeeOnTransferToken() public {
        PredictFeeToken ft = new PredictFeeToken();
        PredictEscrow e = new PredictEscrow(ft, owner, operator, FEE, MIN, MAX, BUF, STALE);
        ft.mint(alice, 100e6);
        vm.startPrank(alice);
        ft.approve(address(e), type(uint256).max);
        vm.expectRevert(PredictEscrow.UnsupportedTokenTransfer.selector);
        e.predict(LANE, IDX, UP, 10e6);
        vm.stopPrank();
        assertEq(e.getRound(LANE, IDX).poolUp, 0);
        assertEq(e.getPosition(LANE, IDX, alice).amount, 0);
        assertEq(ft.balanceOf(alice), 100e6);
    }

    function test_Predict_RevertsOnInsufficientBalanceOrAllowance() public {
        vm.prank(stranger);
        vm.expectRevert();
        esc.predict(LANE, IDX, UP, MIN);
    }

    // ---- window ----
    function test_Predict_OpensExactlyAtOpensAt() public {
        vm.warp(OPENS - 1);
        vm.expectRevert(PredictEscrow.PredictionWindowClosed.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MIN);
        vm.warp(OPENS);
        _predict(alice, UP, MIN);
        assertEq(_pos(alice).amount, MIN);
    }

    function test_Predict_LastAllowedSecondBeforeBuffer() public {
        vm.warp(LOCKS - BUF - 1);
        _predict(alice, UP, MIN);
        assertEq(_pos(alice).amount, MIN);
    }

    function test_Predict_RevertsInsideLockBuffer() public {
        vm.warp(LOCKS - BUF);
        vm.expectRevert(PredictEscrow.PredictionWindowClosed.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MIN);
        vm.warp(LOCKS - 1);
        vm.expectRevert(PredictEscrow.PredictionWindowClosed.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MIN);
    }

    function test_Predict_RevertsAtAndAfterLocksAt() public {
        vm.warp(LOCKS);
        vm.expectRevert(PredictEscrow.PredictionWindowClosed.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MIN);
        vm.warp(ENDS + 1000);
        vm.expectRevert(PredictEscrow.PredictionWindowClosed.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MIN);
    }

    function test_Predict_RevertsWrongIdx() public {
        // Future epoch not yet open.
        vm.expectRevert(PredictEscrow.PredictionWindowClosed.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX + 1, UP, MIN);
        // Past epoch already locked.
        vm.expectRevert(PredictEscrow.PredictionWindowClosed.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX - 1, UP, MIN);
    }

    function test_Predict_RevertsInvalidLane() public {
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        vm.prank(alice);
        esc.predict(6, IDX, UP, MIN);
    }

    function test_Predict_RevertsTimestampOverflowIdx() public {
        vm.expectRevert(PredictEscrow.TimestampOverflow.selector);
        vm.prank(alice);
        esc.predict(LANE, type(uint64).max, UP, MIN);
    }

    // ---- stake bounds ----
    function test_Predict_MinAndMaxStakeInclusive() public {
        _predict(alice, UP, MIN);
        _predict(bob, DOWN, MAX);
        assertEq(_pos(alice).amount, MIN);
        assertEq(_pos(bob).amount, MAX);
    }

    function test_Predict_RevertsBelowMin() public {
        vm.expectRevert(PredictEscrow.InvalidAmount.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MIN - 1);
        vm.expectRevert(PredictEscrow.InvalidAmount.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, 0);
    }

    function test_Predict_RevertsAboveMax() public {
        vm.expectRevert(PredictEscrow.InvalidAmount.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MAX + 1);
    }

    function test_Predict_RevertsInvalidSide() public {
        vm.expectRevert(PredictEscrow.InvalidSide.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, 0, MIN);
        vm.expectRevert(PredictEscrow.InvalidSide.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, 3, MIN);
    }

    function test_Predict_RevertsAlreadyPredicted() public {
        _predict(alice, UP, MIN);
        vm.expectRevert(PredictEscrow.AlreadyPredicted.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MIN);
        vm.expectRevert(PredictEscrow.AlreadyPredicted.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, DOWN, MIN);
    }

    function test_Predict_SameUserCanPredictDifferentLaneAndEpoch() public {
        _predict(alice, UP, MIN);
        vm.warp(OPENS + 300);
        vm.prank(alice);
        esc.predict(LANE, IDX + 1, DOWN, MIN);
        assertEq(esc.getPosition(LANE, IDX + 1, alice).side, DOWN);
        assertEq(_pos(alice).side, UP);
    }

    function test_Predict_RevertsPoolAmountOverflow() public {
        PredictEscrow e = new PredictEscrow(usdc, owner, operator, FEE, MIN, type(uint128).max, BUF, STALE);
        uint256 half = uint256(1) << 127;
        usdc.mint(alice, half);
        usdc.mint(bob, half);
        vm.prank(alice);
        usdc.approve(address(e), half);
        vm.prank(bob);
        usdc.approve(address(e), half);
        vm.prank(alice);
        e.predict(LANE, IDX, UP, half);
        vm.expectRevert(PredictEscrow.AmountOverflow.selector);
        vm.prank(bob);
        e.predict(LANE, IDX, UP, half);
        // opposite side pool is independent
        vm.prank(bob);
        e.predict(LANE, IDX, DOWN, half);
        assertEq(e.getRound(LANE, IDX).poolDown, half);
    }

    // ---- pause ----
    function test_Pause_BlocksPredict() public {
        vm.prank(operator);
        esc.pause();
        vm.expectRevert(PredictEscrow.PredictionsPaused.selector);
        vm.prank(alice);
        esc.predict(LANE, IDX, UP, MIN);
        vm.prank(owner);
        esc.unpause();
        _predict(alice, UP, MIN);
        assertEq(_pos(alice).amount, MIN);
    }

    function test_Pause_OtherPathsStillWork() public {
        _predict(alice, UP, 100e6);
        _predict(bob, DOWN, 100e6);
        _predict(dave, UP, 10e6);
        vm.prank(owner);
        esc.pause();
        assertTrue(esc.paused());
        _lock(100);
        _settle(150); // UP wins
        uint256 before = _bal(alice);
        _claim(alice);
        assertGt(_bal(alice), before);
        // stale refund on a different, funded round while paused
        vm.warp(OPENS + 300); // epoch IDX+1
        vm.expectRevert(PredictEscrow.PredictionsPaused.selector);
        vm.prank(carol);
        esc.predict(LANE, IDX + 1, UP, MIN);
    }

    function test_Pause_RefundStaleStillWorks() public {
        _predict(alice, UP, 30e6);
        vm.prank(operator);
        esc.pause();
        vm.warp(ENDS + STALE + 1);
        esc.refundStale(LANE, IDX);
        _claim(alice);
        assertEq(_bal(alice), 1_000_000e6);
    }
}
