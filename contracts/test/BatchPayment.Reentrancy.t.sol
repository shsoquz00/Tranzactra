// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {BatchPayment} from "../BatchPayment.sol";
import {BatchReentrantToken} from "../test-helpers/BatchPaymentMocks.sol";
import {BatchPaymentTestBase} from "./BatchPayment.Base.t.sol";

contract BatchPaymentReentrancyTest is BatchPaymentTestBase {
    BatchReentrantToken internal evil;

    function setUp() public override {
        super.setUp();
        evil = new BatchReentrantToken();
        evil.mint(alice, FUNDS);
        evil.mint(address(evil), FUNDS);
        vm.prank(alice);
        evil.approve(address(batch), type(uint256).max);
    }

    function _arm(bool propagate) internal {
        bytes memory data = abi.encodeCall(
            BatchPayment.batchTransfer, (IERC20(address(evil)), _r1(carol), _a1(ONE), false)
        );
        evil.arm(address(batch), data, propagate);
    }

    function test_ReentrantCallIsBlocked_OuterBatchStillCompletes() public {
        _arm(false);
        (uint256 total, uint256 paid) = _send(evil, _r1(bob), _a1(ONE), false);
        assertEq(evil.reentryAttempts(), 1);
        assertFalse(evil.lastReentrySucceeded());
        assertEq(
            bytes4(evil.lastReturn()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector, "guard rejected reentry"
        );
        assertEq(total, ONE);
        assertEq(paid, 1);
        assertEq(evil.balanceOf(bob), ONE);
        assertEq(evil.balanceOf(carol), 0, "reentrant payment never executed");
    }

    function test_Atomic_PropagatedReentryRevertsWholeBatch() public {
        _arm(true);
        uint256 aliceBefore = evil.balanceOf(alice);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        _send(evil, _r2(bob, dave), _a2(ONE, ONE), false);
        assertEq(evil.balanceOf(alice), aliceBefore);
        assertEq(evil.balanceOf(bob), 0);
        assertEq(evil.balanceOf(carol), 0);
    }

    function test_Skip_PropagatedReentryIsSkippedNotExploited() public {
        _arm(true);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.TransferSkipped(alice, bob, ONE);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.TransferSkipped(alice, dave, ONE);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.BatchSent(alice, address(evil), 2, 0, 0);
        // The token's `armed` flag is rolled back with each reverted transfer, so both entries re-attempt reentry.
        (uint256 total, uint256 paid) = _send(evil, _r2(bob, dave), _a2(ONE, ONE), true);
        assertEq(total, 0);
        assertEq(paid, 0);
        assertEq(evil.balanceOf(bob), 0);
        assertEq(evil.balanceOf(dave), 0);
        assertEq(evil.balanceOf(alice), FUNDS);
        assertEq(evil.balanceOf(carol), 0);
    }

    function test_GuardResetsAfterBatch_SubsequentBatchWorks() public {
        _arm(false);
        _send(evil, _r1(bob), _a1(ONE), false);
        (uint256 total, uint256 paid) = _send(evil, _r1(bob), _a1(ONE), false);
        assertEq(total, ONE);
        assertEq(paid, 1);
        assertEq(evil.balanceOf(bob), 2 * ONE);
    }

    function test_GuardResetsAfterRevertedBatch() public {
        _arm(true);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        _send(evil, _r1(bob), _a1(ONE), false);
        (, uint256 paid) = _send(usdc, _r1(bob), _a1(ONE), false);
        assertEq(paid, 1);
    }

    function test_TokenCannotPullFromPayerViaReentry() public {
        // Token-as-caller reentry would pull from the token's own balance, never alice's.
        bytes memory data = abi.encodeCall(
            BatchPayment.batchTransfer, (IERC20(address(evil)), _r1(carol), _a1(ONE), true)
        );
        evil.arm(address(batch), data, false);
        _send(evil, _r1(bob), _a1(ONE), false);
        assertFalse(evil.lastReentrySucceeded());
        assertEq(evil.balanceOf(carol), 0);
        assertEq(evil.balanceOf(alice), FUNDS - ONE);
    }
}
