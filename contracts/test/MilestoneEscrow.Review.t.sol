// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {MilestoneEscrowTestBase} from "./MilestoneEscrow.Base.t.sol";
import {MilestoneEscrow} from "../MilestoneEscrow.sol";

/// approve / reject / reclaim / waive
contract MilestoneEscrowReviewTest is MilestoneEscrowTestBase {
    MilestoneEscrow.Status internal constant PENDING = MilestoneEscrow.Status.Pending;
    MilestoneEscrow.Status internal constant SUBMITTED = MilestoneEscrow.Status.Submitted;
    MilestoneEscrow.Status internal constant RELEASED = MilestoneEscrow.Status.Released;
    MilestoneEscrow.Status internal constant REFUNDED = MilestoneEscrow.Status.Refunded;

    uint256 internal id;
    uint256 internal fundedTotal;

    function setUp() public override {
        super.setUp();
        id = _create(arbiter);
        fundedTotal = uint256(A0) + A1 + A2;
    }

    // ---------- approve ----------

    function test_ApproveReleasesToContributor() public {
        _submit(id, 0);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit Released(id, 0, A0, false);
        vm.prank(payer);
        escrow.approve(id, 0);
        assertEq(uint8(_status(id, 0)), uint8(RELEASED));
        assertEq(usdc.balanceOf(contributor), A0);
        assertEq(usdc.balanceOf(address(escrow)), fundedTotal - A0);
    }

    function test_ApproveOnlyPayer() public {
        _submit(id, 0);
        address[3] memory bad = [contributor, arbiter, stranger];
        for (uint256 i; i < 3; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(MilestoneEscrow.NotPayer.selector);
            escrow.approve(id, 0);
        }
    }

    function test_ApproveRequiresSubmitted() public {
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.approve(id, 0);
    }

    function test_ApproveInvalidIds() public {
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        escrow.approve(5, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidMilestone.selector);
        escrow.approve(id, 3);
    }

    function test_ApproveStillWorksAfterReviewPeriod() public {
        _submit(id, 0);
        skip(REVIEW + 5 days);
        vm.prank(payer);
        escrow.approve(id, 0);
        assertEq(usdc.balanceOf(contributor), A0);
    }

    function test_ApproveTwiceReverts() public {
        _submit(id, 0);
        vm.prank(payer);
        escrow.approve(id, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.approve(id, 0);
        assertEq(usdc.balanceOf(contributor), A0);
    }

    // ---------- reject ----------

    function test_RejectReturnsToPendingAndClearsProof() public {
        _submit(id, 0);
        skip(1 days);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit Rejected(id, 0, "needs work");
        vm.prank(payer);
        escrow.reject(id, 0, "needs work");
        MilestoneEscrow.Milestone memory m = _ms(id, 0);
        assertEq(uint8(m.status), uint8(PENDING));
        assertEq(m.submittedAt, 0);
        assertEq(m.proof, "");
        // now + 7d < deadline(30d) => stays at deadline
        assertEq(m.resubmitUntil, deadline);
        assertEq(usdc.balanceOf(address(escrow)), fundedTotal);
    }

    function test_RejectExtendsResubmitUntilWhenDeadlineSoon() public {
        deadline = uint64(T0 + 2 days);
        uint256 id2 = _create(arbiter);
        _submit(id2, 0);
        skip(1 days); // now = T0+1d, +7d = T0+8d > deadline
        vm.prank(payer);
        escrow.reject(id2, 0, "");
        assertEq(_ms(id2, 0).resubmitUntil, T0 + 1 days + MINRES);
    }

    function test_RejectResubmitUntilExactlyEqualsWhenTie() public {
        // now + 7d == deadline -> resubmitUntil == deadline
        deadline = uint64(T0 + 7 days);
        uint256 id2 = _create(arbiter);
        _submit(id2, 0);
        vm.prank(payer);
        escrow.reject(id2, 0, "r");
        assertEq(_ms(id2, 0).resubmitUntil, deadline);
    }

    function test_RejectThenResubmitAfterOriginalDeadline() public {
        deadline = uint64(T0 + 2 days);
        uint256 id2 = _create(arbiter);
        _submit(id2, 0);
        skip(1 days);
        vm.prank(payer);
        escrow.reject(id2, 0, "");
        vm.warp(T0 + 5 days); // past original deadline, inside extension
        _submit(id2, 0);
        assertEq(uint8(_status(id2, 0)), uint8(SUBMITTED));
    }

    function test_RejectedMilestoneResubmitBoundaryInclusive() public {
        deadline = uint64(T0 + 2 days);
        uint256 id2 = _create(arbiter);
        _submit(id2, 0);
        vm.prank(payer);
        escrow.reject(id2, 0, "");
        uint256 until = _ms(id2, 0).resubmitUntil; // T0 + 7d
        assertEq(until, T0 + MINRES);
        vm.warp(until + 1);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.SubmissionWindowClosed.selector);
        escrow.submitProof(id2, 0, "late");
        vm.warp(until);
        _submit(id2, 0);
    }

    function test_RejectBoundaryReviewPeriod() public {
        _submit(id, 0);
        _submit(id, 1);
        uint256 t = block.timestamp;
        vm.warp(t + REVIEW - 1);
        vm.prank(payer);
        escrow.reject(id, 0, "ok");
        vm.warp(t + REVIEW);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.ReviewPeriodOver.selector);
        escrow.reject(id, 1, "late");
    }

    function test_RejectReasonLengthBoundary() public {
        _submit(id, 0);
        _submit(id, 1);
        bytes memory r200 = new bytes(200);
        bytes memory r201 = new bytes(201);
        vm.prank(payer);
        escrow.reject(id, 0, string(r200));
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidReasonLength.selector);
        escrow.reject(id, 1, string(r201));
    }

    function test_RejectOnlyPayer() public {
        _submit(id, 0);
        address[3] memory bad = [contributor, arbiter, stranger];
        for (uint256 i; i < 3; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(MilestoneEscrow.NotPayer.selector);
            escrow.reject(id, 0, "");
        }
    }

    function test_RejectRequiresSubmitted() public {
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.reject(id, 0, "");
    }

    function test_RejectTwiceReverts() public {
        _submit(id, 0);
        vm.prank(payer);
        escrow.reject(id, 0, "");
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.reject(id, 0, "");
    }

    function test_RejectInvalidIds() public {
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        escrow.reject(9, 0, "");
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidMilestone.selector);
        escrow.reject(id, 3, "");
    }

    // ---------- reclaim ----------

    function test_ReclaimAfterDeadlineRefundsPayer() public {
        uint256 before_ = usdc.balanceOf(payer);
        vm.warp(uint256(deadline) + 1);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit Refunded(id, 0, A0);
        vm.prank(payer);
        escrow.reclaim(id, 0);
        assertEq(uint8(_status(id, 0)), uint8(REFUNDED));
        assertEq(usdc.balanceOf(payer), before_ + A0);
        assertEq(usdc.balanceOf(address(escrow)), fundedTotal - A0);
    }

    function test_ReclaimBoundaryExactDeadlineReverts() public {
        vm.warp(deadline);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.DeadlineNotPassed.selector);
        escrow.reclaim(id, 0);
        vm.warp(uint256(deadline) + 1);
        vm.prank(payer);
        escrow.reclaim(id, 0);
    }

    function test_ReclaimUsesExtendedResubmitUntilAfterReject() public {
        deadline = uint64(T0 + 2 days);
        uint256 id2 = _create(arbiter);
        _submit(id2, 0);
        skip(1 days);
        vm.prank(payer);
        escrow.reject(id2, 0, "");
        uint256 until = _ms(id2, 0).resubmitUntil;
        vm.warp(deadline + 1); // original deadline passed, extension active
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.DeadlineNotPassed.selector);
        escrow.reclaim(id2, 0);
        vm.warp(until);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.DeadlineNotPassed.selector);
        escrow.reclaim(id2, 0);
        vm.warp(until + 1);
        vm.prank(payer);
        escrow.reclaim(id2, 0);
        assertEq(uint8(_status(id2, 0)), uint8(REFUNDED));
    }

    function test_ReclaimOnlyPayer() public {
        vm.warp(uint256(deadline) + 1);
        address[3] memory bad = [contributor, arbiter, stranger];
        for (uint256 i; i < 3; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(MilestoneEscrow.NotPayer.selector);
            escrow.reclaim(id, 0);
        }
    }

    function test_ReclaimRejectsSubmittedWork() public {
        _submit(id, 0);
        vm.warp(uint256(deadline) + 1);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.reclaim(id, 0);
    }

    function test_ReclaimTwiceReverts() public {
        vm.warp(uint256(deadline) + 1);
        vm.prank(payer);
        escrow.reclaim(id, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.reclaim(id, 0);
    }

    function test_ReclaimInvalidIds() public {
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        escrow.reclaim(9, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidMilestone.selector);
        escrow.reclaim(id, 3);
    }

    // ---------- waive ----------

    function test_WaivePendingRefundsPayer() public {
        uint256 before_ = usdc.balanceOf(payer);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit Refunded(id, 1, A1);
        vm.prank(contributor);
        escrow.waive(id, 1);
        assertEq(uint8(_status(id, 1)), uint8(REFUNDED));
        assertEq(usdc.balanceOf(payer), before_ + A1);
        assertEq(usdc.balanceOf(contributor), 0);
    }

    function test_WaiveSubmittedRefundsPayer() public {
        _submit(id, 0);
        vm.prank(contributor);
        escrow.waive(id, 0);
        assertEq(uint8(_status(id, 0)), uint8(REFUNDED));
        assertEq(usdc.balanceOf(address(escrow)), fundedTotal - A0);
    }

    function test_WaiveOnlyContributor() public {
        address[3] memory bad = [payer, arbiter, stranger];
        for (uint256 i; i < 3; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(MilestoneEscrow.NotContributor.selector);
            escrow.waive(id, 0);
        }
    }

    function test_WaiveTerminalReverts() public {
        _submit(id, 0);
        vm.prank(payer);
        escrow.approve(id, 0); // Released
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.waive(id, 0);
        vm.prank(contributor);
        escrow.waive(id, 1);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.waive(id, 1); // Refunded
    }

    function test_WaiveInvalidIds() public {
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        escrow.waive(9, 0);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidMilestone.selector);
        escrow.waive(id, 3);
    }
}
