// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {PredictEscrowTestBase} from "./PredictEscrow.Base.t.sol";
import {PredictEscrow} from "../PredictEscrow.sol";

contract PredictEscrowFuzzTest is PredictEscrowTestBase {
    function testFuzz_StakeBounds(uint256 amount) public {
        amount = bound(amount, 0, MAX * 2);
        vm.prank(alice);
        if (amount < MIN || amount > MAX) {
            vm.expectRevert(PredictEscrow.InvalidAmount.selector);
            esc.predict(LANE, IDX, UP, amount);
        } else {
            esc.predict(LANE, IDX, UP, amount);
            assertEq(_pos(alice).amount, amount);
            assertEq(_bal(address(esc)), amount);
        }
    }

    function testFuzz_WindowAcrossLanes(uint8 lane, uint64 idx, uint256 offset) public {
        lane = uint8(bound(lane, 0, 5));
        idx = uint64(bound(idx, 1, 1e9));
        uint256 d = esc.laneDuration(lane);
        offset = bound(offset, 0, 3 * d);
        uint256 ts = (uint256(idx) - 1) * d + offset;
        vm.warp(ts);
        bool allowed = ts >= uint256(idx) * d && ts + BUF < (uint256(idx) + 1) * d;
        vm.prank(alice);
        if (allowed) {
            esc.predict(lane, idx, UP, MIN);
            assertEq(esc.getPosition(lane, idx, alice).amount, MIN);
        } else {
            vm.expectRevert(PredictEscrow.PredictionWindowClosed.selector);
            esc.predict(lane, idx, UP, MIN);
        }
    }

    /// @dev Two UP stakers vs two DOWN stakers; random outcome. Verifies exact payout formula,
    ///      that winners never receive less than principal, and that dust is < one unit per winner.
    function testFuzz_PayoutMath(uint256 a, uint256 b, uint256 c, uint256 d, bool upWins) public {
        a = bound(a, MIN, MAX);
        b = bound(b, MIN, MAX);
        c = bound(c, MIN, MAX);
        d = bound(d, MIN, MAX);
        _predict(alice, UP, a);
        _predict(bob, UP, b);
        _predict(carol, DOWN, c);
        _predict(dave, DOWN, d);
        _lock(100);
        _settle(upWins ? 150 : 50);

        uint256 win = upWins ? a + b : c + d;
        uint256 lose = upWins ? c + d : a + b;
        uint256 fee = lose * FEE / 10000;
        uint256 pool = lose - fee;
        assertEq(esc.accruedFees(), fee);
        assertEq(_round().payoutPool, pool);

        uint256 paid = _claimWinner(upWins ? alice : carol, upWins ? a : c, pool, win);
        paid += _claimWinner(upWins ? bob : dave, upWins ? b : d, pool, win);

        vm.expectRevert(PredictEscrow.NothingToClaim.selector);
        _claim(upWins ? carol : alice);

        assertLe(_bal(address(esc)) - fee, 2); // dust < 1 unit per winner
        assertEq(_bal(address(esc)), win + lose - paid);
    }

    function _claimWinner(address w, uint256 stake, uint256 pool, uint256 win) internal returns (uint256 got) {
        uint256 before = _bal(w);
        _claim(w);
        got = _bal(w) - before;
        assertEq(got, stake + stake * pool / win);
        assertGe(got, stake);
    }

    function testFuzz_FeeAtAnyBps(uint16 bps, uint256 up, uint256 down) public {
        bps = uint16(bound(bps, 0, 1000));
        up = bound(up, MIN, MAX);
        down = bound(down, MIN, MAX);
        PredictEscrow e = new PredictEscrow(usdc, owner, operator, bps, MIN, MAX, BUF, STALE);
        vm.startPrank(alice);
        usdc.approve(address(e), type(uint256).max);
        e.predict(LANE, IDX, UP, up);
        vm.stopPrank();
        vm.startPrank(bob);
        usdc.approve(address(e), type(uint256).max);
        e.predict(LANE, IDX, DOWN, down);
        vm.stopPrank();
        vm.warp(LOCKS);
        vm.prank(operator);
        e.lockRound(LANE, IDX, 100);
        vm.warp(ENDS);
        vm.prank(operator);
        e.settleRound(LANE, IDX, 101);
        uint256 fee = down * bps / 10000;
        assertEq(e.accruedFees(), fee);
        uint256 before = _bal(alice);
        vm.prank(alice);
        e.claim(LANE, IDX);
        // sole winner receives entire net pool: stake + (down - fee)
        assertEq(_bal(alice) - before, up + down - fee);
        assertEq(_bal(address(e)), fee);
    }

    function testFuzz_TieRefundsExactly(uint256 a, uint256 c) public {
        a = bound(a, MIN, MAX);
        c = bound(c, MIN, MAX);
        _predict(alice, UP, a);
        _predict(bob, DOWN, c);
        _lock(777);
        _settle(777);
        _claim(alice);
        _claim(bob);
        assertEq(_bal(alice), 1_000_000e6);
        assertEq(_bal(bob), 1_000_000e6);
        assertEq(_bal(address(esc)), 0);
        assertEq(esc.accruedFees(), 0);
    }

    function testFuzz_OneSidedRefundsExactly(uint256 a, uint256 b, bool up) public {
        a = bound(a, MIN, MAX);
        b = bound(b, MIN, MAX);
        uint8 side = up ? UP : DOWN;
        _predict(alice, side, a);
        _predict(bob, side, b);
        _lock(100);
        assertEq(uint8(_round().refundReason), uint8(PredictEscrow.RefundReason.NoOpposition));
        _claim(alice);
        _claim(bob);
        assertEq(_bal(alice), 1_000_000e6);
        assertEq(_bal(bob), 1_000_000e6);
        assertEq(_bal(address(esc)), 0);
    }

    function testFuzz_StaleRefundTiming(uint256 dt) public {
        _predict(alice, UP, MIN);
        dt = bound(dt, 0, 10 * STALE);
        vm.warp(ENDS + dt);
        if (dt <= STALE) {
            vm.expectRevert(PredictEscrow.TooEarly.selector);
            esc.refundStale(LANE, IDX);
        } else {
            esc.refundStale(LANE, IDX);
            assertEq(esc.claimable(LANE, IDX, alice), MIN);
        }
    }
}
