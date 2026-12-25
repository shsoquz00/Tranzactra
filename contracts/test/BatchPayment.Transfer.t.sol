// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Vm} from "forge-std/Vm.sol";
import {BatchPayment} from "../BatchPayment.sol";
import {BlocklistToken} from "../test-helpers/BatchPaymentMocks.sol";
import {BatchPaymentTestBase} from "./BatchPayment.Base.t.sol";

contract BatchPaymentTransferTest is BatchPaymentTestBase {
    // ---------- happy path / accounting ----------

    function test_PaysEachRecipientDirectly() public {
        (uint256 total, uint256 paid) = _send(usdc, _r3(bob, carol, dave), _a3(1 * ONE, 2_500_000, 3), false);
        assertEq(total, 1_000_000 + 2_500_000 + 3);
        assertEq(paid, 3);
        assertEq(usdc.balanceOf(bob), 1 * ONE);
        assertEq(usdc.balanceOf(carol), 2_500_000);
        assertEq(usdc.balanceOf(dave), 3);
        assertEq(usdc.balanceOf(alice), FUNDS - total);
    }

    function test_ContractHoldsNoBalanceAfterBatch() public {
        _send(usdc, _r3(bob, carol, dave), _a3(ONE, ONE, ONE), false);
        assertEq(usdc.balanceOf(address(batch)), 0);
        _send(blk, _r2(bob, carol), _a2(ONE, ONE), true);
        assertEq(blk.balanceOf(address(batch)), 0);
    }

    function test_FundsMoveStraightFromPayerToRecipient() public {
        // The contract is never a Transfer party: every transfer is alice -> recipient.
        vm.expectEmit(true, true, false, true, address(usdc));
        emit IERC20.Transfer(alice, bob, ONE);
        vm.expectEmit(true, true, false, true, address(usdc));
        emit IERC20.Transfer(alice, carol, 2 * ONE);
        _send(usdc, _r2(bob, carol), _a2(ONE, 2 * ONE), false);
    }

    function test_AllowanceConsumedExactly() public {
        vm.prank(alice);
        usdc.approve(address(batch), 5 * ONE);
        _send(usdc, _r2(bob, carol), _a2(2 * ONE, 3 * ONE), false);
        assertEq(usdc.allowance(alice, address(batch)), 0);
    }

    function test_DuplicateRecipientsPaidEachEntry() public {
        (uint256 total, uint256 paid) = _send(usdc, _r2(bob, bob), _a2(ONE, 2 * ONE), false);
        assertEq(usdc.balanceOf(bob), 3 * ONE);
        assertEq(total, 3 * ONE);
        assertEq(paid, 2);
    }

    function test_PayerMayPayItself() public {
        (uint256 total, uint256 paid) = _send(usdc, _r1(alice), _a1(ONE), false);
        assertEq(usdc.balanceOf(alice), FUNDS);
        assertEq(total, ONE);
        assertEq(paid, 1);
    }

    function test_CallerIsPayer_NotThirdParty() public {
        // bob has no funds/allowance: his batch cannot touch alice's tokens.
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(batch), 0, ONE)
        );
        batch.batchTransfer(usdc, _r1(carol), _a1(ONE), false);
        assertEq(usdc.balanceOf(alice), FUNDS);
    }

    // ---------- events ----------

    function test_EmitsBatchSent_Atomic() public {
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.BatchSent(alice, address(usdc), 3, 3, 6 * ONE);
        _send(usdc, _r3(bob, carol, dave), _a3(ONE, 2 * ONE, 3 * ONE), false);
    }

    function test_EmitsBatchSent_SkipFailedAllPaid() public {
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.BatchSent(alice, address(usdc), 2, 2, 3 * ONE);
        _send(usdc, _r2(bob, carol), _a2(ONE, 2 * ONE), true);
    }

    function test_BatchSentEmittedExactlyOnce() public {
        vm.recordLogs();
        _send(usdc, _r3(bob, carol, dave), _a3(ONE, ONE, ONE), true);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter == address(batch) && logs[i].topics[0] == BatchPayment.BatchSent.selector) n++;
        }
        assertEq(n, 1);
    }

    // ---------- atomic mode ----------

    function test_Atomic_RevertsWholeBatchOnBlockedRecipient() public {
        blk.setBlocked(carol, true);
        uint256 aliceBefore = blk.balanceOf(alice);
        vm.expectRevert(abi.encodeWithSelector(BlocklistToken.Blocked.selector, carol));
        _send(blk, _r3(bob, carol, dave), _a3(ONE, ONE, ONE), false);
        assertEq(blk.balanceOf(alice), aliceBefore);
        assertEq(blk.balanceOf(bob), 0, "earlier payment rolled back");
        assertEq(blk.balanceOf(dave), 0);
    }

    function test_Atomic_FirstRecipientBlocked() public {
        blk.setBlocked(bob, true);
        vm.expectRevert(abi.encodeWithSelector(BlocklistToken.Blocked.selector, bob));
        _send(blk, _r2(bob, carol), _a2(ONE, ONE), false);
        assertEq(blk.balanceOf(carol), 0);
    }

    function test_Atomic_RevertsOnInsufficientAllowance() public {
        vm.prank(alice);
        usdc.approve(address(batch), 2 * ONE);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(batch), ONE, 2 * ONE)
        );
        _send(usdc, _r2(bob, carol), _a2(ONE, 2 * ONE), false);
        assertEq(usdc.balanceOf(bob), 0, "first payment rolled back");
        assertEq(usdc.allowance(alice, address(batch)), 2 * ONE);
    }

    function test_Atomic_RevertsWithNoAllowance() public {
        vm.prank(alice);
        usdc.approve(address(batch), 0);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(batch), 0, ONE)
        );
        _send(usdc, _r1(bob), _a1(ONE), false);
    }

    function test_Atomic_RevertsOnInsufficientBalance() public {
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, alice, FUNDS, FUNDS + 1)
        );
        _send(usdc, _r1(bob), _a1(FUNDS + 1), false);
    }

    // ---------- skipFailed mode ----------

    function test_Skip_PaysRestAndEmitsTransferSkipped() public {
        blk.setBlocked(carol, true);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.TransferSkipped(alice, carol, 2 * ONE);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.BatchSent(alice, address(blk), 3, 2, 4 * ONE);
        (uint256 total, uint256 paid) = _send(blk, _r3(bob, carol, dave), _a3(ONE, 2 * ONE, 3 * ONE), true);
        assertEq(total, 4 * ONE);
        assertEq(paid, 2);
        assertEq(blk.balanceOf(bob), ONE);
        assertEq(blk.balanceOf(carol), 0);
        assertEq(blk.balanceOf(dave), 3 * ONE);
        assertEq(blk.balanceOf(alice), FUNDS - 4 * ONE, "skipped amount stays with payer");
    }

    function test_Skip_EmitsOneSkippedPerFailure() public {
        blk.setBlocked(bob, true);
        blk.setBlocked(dave, true);
        vm.recordLogs();
        (uint256 total, uint256 paid) = _send(blk, _r3(bob, carol, dave), _a3(ONE, ONE, ONE), true);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 skipped;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter == address(batch) && logs[i].topics[0] == BatchPayment.TransferSkipped.selector) {
                skipped++;
            }
        }
        assertEq(skipped, 2);
        assertEq(paid, 1);
        assertEq(total, ONE);
        assertEq(blk.balanceOf(carol), ONE);
    }

    function test_Skip_AllSkippedStillEmitsBatchSentWithZeroPaid() public {
        blk.setBlocked(bob, true);
        blk.setBlocked(carol, true);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.TransferSkipped(alice, bob, ONE);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.TransferSkipped(alice, carol, 2 * ONE);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.BatchSent(alice, address(blk), 2, 0, 0);
        (uint256 total, uint256 paid) = _send(blk, _r2(bob, carol), _a2(ONE, 2 * ONE), true);
        assertEq(total, 0);
        assertEq(paid, 0);
        assertEq(blk.balanceOf(alice), FUNDS);
    }

    function test_Skip_InsufficientAllowanceSkipsLaterEntries() public {
        vm.prank(alice);
        usdc.approve(address(batch), 3 * ONE);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.TransferSkipped(alice, dave, 2 * ONE);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.BatchSent(alice, address(usdc), 3, 2, 3 * ONE);
        (uint256 total, uint256 paid) = _send(usdc, _r3(bob, carol, dave), _a3(ONE, 2 * ONE, 2 * ONE), true);
        assertEq(total, 3 * ONE);
        assertEq(paid, 2);
        assertEq(usdc.balanceOf(dave), 0);
    }

    function test_Skip_InsufficientBalanceSkipsEntry() public {
        address poor = makeAddr("poor");
        usdc.mint(poor, ONE);
        vm.startPrank(poor);
        usdc.approve(address(batch), type(uint256).max);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.TransferSkipped(poor, carol, 2 * ONE);
        (uint256 total, uint256 paid) = batch.batchTransfer(usdc, _r2(bob, carol), _a2(ONE, 2 * ONE), true);
        vm.stopPrank();
        assertEq(total, ONE);
        assertEq(paid, 1);
        assertEq(usdc.balanceOf(poor), 0);
    }

    function test_Skip_NoFailuresEmitsNoSkippedEvent() public {
        vm.recordLogs();
        _send(usdc, _r2(bob, carol), _a2(ONE, ONE), true);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            assertTrue(logs[i].topics[0] != BatchPayment.TransferSkipped.selector);
        }
    }

    function test_Skip_BlocklistLiftedMidwayLaterBatchPays() public {
        blk.setBlocked(bob, true);
        (, uint256 paid1) = _send(blk, _r1(bob), _a1(ONE), true);
        assertEq(paid1, 0);
        blk.setBlocked(bob, false);
        (, uint256 paid2) = _send(blk, _r1(bob), _a1(ONE), true);
        assertEq(paid2, 1);
        assertEq(blk.balanceOf(bob), ONE);
    }
}
