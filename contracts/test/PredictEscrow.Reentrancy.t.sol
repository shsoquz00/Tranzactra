// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PredictEscrow} from "../PredictEscrow.sol";
import {PredictReentrantToken} from "../test-helpers/PredictMocks.sol";

contract PredictEscrowReentrancyTest is Test {
    PredictEscrow internal esc;
    PredictReentrantToken internal rt;

    address internal owner = makeAddr("owner");
    address internal operator = makeAddr("operator");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    uint8 internal constant LANE = 0;
    uint64 internal constant IDX = 10;
    uint256 internal constant OPENS = 3000;
    uint256 internal constant LOCKS = 3300;
    uint256 internal constant ENDS = 3600;

    function setUp() public {
        rt = new PredictReentrantToken();
        esc = new PredictEscrow(rt, owner, operator, 300, 1e6, 1000e6, 30, 3600);
        rt.mint(alice, 1_000e6);
        rt.mint(bob, 1_000e6);
        vm.prank(alice);
        rt.approve(address(esc), type(uint256).max);
        vm.prank(bob);
        rt.approve(address(esc), type(uint256).max);
        vm.warp(OPENS);
    }

    function _guard() internal pure returns (bytes4) {
        return ReentrancyGuard.ReentrancyGuardReentrantCall.selector;
    }

    function test_Predict_ReentrantPredictBlocked_Propagated() public {
        rt.arm(address(esc), abi.encodeCall(PredictEscrow.predict, (LANE, IDX, 2, 1e6)), true);
        vm.expectRevert(_guard());
        vm.prank(alice);
        esc.predict(LANE, IDX, 1, 10e6);
        assertEq(esc.getPosition(LANE, IDX, alice).amount, 0);
        assertEq(esc.getRound(LANE, IDX).poolUp, 0);
    }

    function test_Predict_ReentrantPredictBlocked_Swallowed() public {
        rt.arm(address(esc), abi.encodeCall(PredictEscrow.predict, (LANE, IDX, 2, 1e6)), false);
        vm.prank(alice);
        esc.predict(LANE, IDX, 1, 10e6);
        assertTrue(rt.reentryAttempted());
        assertFalse(rt.lastReentrySucceeded());
        assertEq(esc.getRound(LANE, IDX).poolUp, 10e6);
        assertEq(esc.getRound(LANE, IDX).poolDown, 0);
        assertEq(rt.balanceOf(address(esc)), 10e6);
    }

    /// @dev Token itself is the UP staker; its payout transfer re-enters claim().
    function _tokenStakesUpAndWins() internal {
        rt.mint(address(rt), 100e6);
        (bool ok,) = rt.exec(address(rt), abi.encodeCall(rt.approve, (address(esc), type(uint256).max)));
        assertTrue(ok);
        (ok,) = rt.exec(address(esc), abi.encodeCall(PredictEscrow.predict, (LANE, IDX, 1, 100e6)));
        assertTrue(ok);
        vm.prank(bob);
        esc.predict(LANE, IDX, 2, 100e6);
        vm.warp(LOCKS);
        vm.prank(operator);
        esc.lockRound(LANE, IDX, 100);
        vm.warp(ENDS);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, 150);
    }

    function test_Claim_ReentrantClaimBlocked_Propagated() public {
        _tokenStakesUpAndWins();
        rt.arm(address(esc), abi.encodeCall(PredictEscrow.claim, (LANE, IDX)), true);
        (bool ok, bytes memory ret) = rt.exec(address(esc), abi.encodeCall(PredictEscrow.claim, (LANE, IDX)));
        assertFalse(ok);
        assertEq(bytes4(ret), _guard());
        assertFalse(esc.getPosition(LANE, IDX, address(rt)).claimed);
    }

    function test_Claim_ReentrantClaimBlocked_PaidExactlyOnce() public {
        _tokenStakesUpAndWins();
        uint256 before = rt.balanceOf(address(rt));
        rt.arm(address(esc), abi.encodeCall(PredictEscrow.claim, (LANE, IDX)), false);
        (bool ok,) = rt.exec(address(esc), abi.encodeCall(PredictEscrow.claim, (LANE, IDX)));
        assertTrue(ok);
        assertTrue(rt.reentryAttempted());
        assertFalse(rt.lastReentrySucceeded());
        assertEq(rt.balanceOf(address(rt)) - before, 197e6); // 100 + 100 * 97 / 100
        assertTrue(esc.getPosition(LANE, IDX, address(rt)).claimed);
        // contract still holds bob's stake share + fee
        assertEq(rt.balanceOf(address(esc)), 3e6);
    }

    function test_Claim_ReentrantPredictDuringClaimBlocked() public {
        _tokenStakesUpAndWins();
        vm.warp(OPENS + 300);
        rt.arm(address(esc), abi.encodeCall(PredictEscrow.predict, (LANE, IDX + 1, 1, 1e6)), true);
        (bool ok, bytes memory ret) = rt.exec(address(esc), abi.encodeCall(PredictEscrow.claim, (LANE, IDX)));
        assertFalse(ok);
        assertEq(bytes4(ret), _guard());
    }

    function test_WithdrawFees_ReentrantClaimBlocked() public {
        _tokenStakesUpAndWins();
        assertEq(esc.accruedFees(), 3e6);
        rt.arm(address(esc), abi.encodeCall(PredictEscrow.claim, (LANE, IDX)), true);
        vm.expectRevert(_guard());
        vm.prank(owner);
        esc.withdrawFees(owner, 3e6);
        assertEq(esc.accruedFees(), 3e6);
    }
}
