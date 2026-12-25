// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {MilestoneEscrowTestBase} from "./MilestoneEscrow.Base.t.sol";
import {MilestoneEscrow} from "../MilestoneEscrow.sol";

/// claimAfterTimeout / resolve / expire / double settlement
contract MilestoneEscrowTimeoutTest is MilestoneEscrowTestBase {
    MilestoneEscrow.Status internal constant PENDING = MilestoneEscrow.Status.Pending;
    MilestoneEscrow.Status internal constant SUBMITTED = MilestoneEscrow.Status.Submitted;
    MilestoneEscrow.Status internal constant RELEASED = MilestoneEscrow.Status.Released;
    MilestoneEscrow.Status internal constant REFUNDED = MilestoneEscrow.Status.Refunded;

    uint256 internal noArb; // escrow without arbiter
    uint256 internal withArb; // escrow with arbiter
    uint256 internal t0; // submission time of milestone 0 on both escrows

    function setUp() public override {
        super.setUp();
        noArb = _create(address(0));
        withArb = _create(arbiter);
        _submit(noArb, 0);
        _submit(withArb, 0);
        t0 = block.timestamp;
    }

    // ---------- claimAfterTimeout ----------

    function test_ClaimAfterTimeoutReleases() public {
        vm.warp(t0 + REVIEW);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit Released(noArb, 0, A0, true);
        vm.prank(contributor);
        escrow.claimAfterTimeout(noArb, 0);
        assertEq(uint8(_status(noArb, 0)), uint8(RELEASED));
        assertEq(usdc.balanceOf(contributor), A0);
    }

    function test_ClaimBoundaries() public {
        // one second early
        vm.warp(t0 + REVIEW - 1);
        vm.prank(contributor);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.ReviewPeriodActive.selector, t0 + REVIEW));
        escrow.claimAfterTimeout(noArb, 0);
        // last valid second
        vm.warp(t0 + REVIEW + CLAIM - 1);
        vm.prank(contributor);
        escrow.claimAfterTimeout(noArb, 0);
    }

    function test_ClaimAtWindowEndReverts() public {
        vm.warp(t0 + REVIEW + CLAIM);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.ClaimWindowOver.selector);
        escrow.claimAfterTimeout(noArb, 0);
    }

    function test_ClaimOnlyContributor() public {
        vm.warp(t0 + REVIEW);
        address[3] memory bad = [payer, arbiter, stranger];
        for (uint256 i; i < 3; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(MilestoneEscrow.NotContributor.selector);
            escrow.claimAfterTimeout(noArb, 0);
        }
    }

    function test_ClaimDisabledWithArbiter() public {
        vm.warp(t0 + REVIEW);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.ArbiterRequired.selector);
        escrow.claimAfterTimeout(withArb, 0);
    }

    function test_ClaimRequiresSubmitted() public {
        vm.warp(t0 + REVIEW);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector); // milestone 1 Pending
        escrow.claimAfterTimeout(noArb, 1);
    }

    function test_ClaimTwiceReverts() public {
        vm.warp(t0 + REVIEW);
        vm.prank(contributor);
        escrow.claimAfterTimeout(noArb, 0);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.claimAfterTimeout(noArb, 0);
        assertEq(usdc.balanceOf(contributor), A0);
    }

    function test_ClaimInvalidIds() public {
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        escrow.claimAfterTimeout(99, 0);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidMilestone.selector);
        escrow.claimAfterTimeout(noArb, 3);
    }

    function test_ResubmissionRestartsReviewClock() public {
        // reject at +1d, resubmit at +2d; the claim clock is based on the new submission
        skip(1 days);
        vm.prank(payer);
        escrow.reject(noArb, 0, "redo");
        skip(1 days);
        _submit(noArb, 0);
        uint256 t1 = block.timestamp;
        vm.warp(t0 + REVIEW); // old eligibility time
        vm.prank(contributor);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.ReviewPeriodActive.selector, t1 + REVIEW));
        escrow.claimAfterTimeout(noArb, 0);
        vm.warp(t1 + REVIEW);
        vm.prank(contributor);
        escrow.claimAfterTimeout(noArb, 0);
    }

    // ---------- resolve ----------

    function test_ResolveReleaseToContributor() public {
        vm.warp(t0 + REVIEW);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit Released(withArb, 0, A0, false);
        vm.prank(arbiter);
        escrow.resolve(withArb, 0, true);
        assertEq(uint8(_status(withArb, 0)), uint8(RELEASED));
        assertEq(usdc.balanceOf(contributor), A0);
    }

    function test_ResolveRefundToPayer() public {
        uint256 before_ = usdc.balanceOf(payer);
        vm.warp(t0 + REVIEW);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit Refunded(withArb, 0, A0);
        vm.prank(arbiter);
        escrow.resolve(withArb, 0, false);
        assertEq(uint8(_status(withArb, 0)), uint8(REFUNDED));
        assertEq(usdc.balanceOf(payer), before_ + A0);
        assertEq(usdc.balanceOf(contributor), 0);
    }

    function test_ResolveBoundaries() public {
        vm.warp(t0 + REVIEW - 1);
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.ReviewPeriodActive.selector, t0 + REVIEW));
        escrow.resolve(withArb, 0, true);
        vm.warp(t0 + REVIEW + CLAIM - 1);
        vm.prank(arbiter);
        escrow.resolve(withArb, 0, false);
    }

    function test_ResolveAtWindowEndReverts() public {
        vm.warp(t0 + REVIEW + CLAIM);
        vm.prank(arbiter);
        vm.expectRevert(MilestoneEscrow.ClaimWindowOver.selector);
        escrow.resolve(withArb, 0, true);
    }

    function test_ResolveOnlyArbiter() public {
        vm.warp(t0 + REVIEW);
        address[3] memory bad = [payer, contributor, stranger];
        for (uint256 i; i < 3; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(MilestoneEscrow.NotArbiter.selector);
            escrow.resolve(withArb, 0, true);
        }
    }

    function test_ResolveWithoutArbiterAlwaysNotArbiter() public {
        vm.warp(t0 + REVIEW);
        address[4] memory who = [payer, contributor, stranger, address(0)];
        for (uint256 i; i < 4; ++i) {
            vm.prank(who[i]);
            vm.expectRevert(MilestoneEscrow.NotArbiter.selector);
            escrow.resolve(noArb, 0, true);
        }
    }

    function test_ResolveRequiresSubmitted() public {
        vm.warp(t0 + REVIEW);
        vm.prank(arbiter);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.resolve(withArb, 1, true);
    }

    function test_ResolveTwiceReverts() public {
        vm.warp(t0 + REVIEW);
        vm.prank(arbiter);
        escrow.resolve(withArb, 0, true);
        vm.prank(arbiter);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.resolve(withArb, 0, false);
        assertEq(usdc.balanceOf(contributor), A0);
    }

    function test_ResolveInvalidIds() public {
        vm.prank(arbiter);
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        escrow.resolve(99, 0, true);
        vm.prank(arbiter);
        vm.expectRevert(MilestoneEscrow.InvalidMilestone.selector);
        escrow.resolve(withArb, 3, true);
    }

    // ---------- expire ----------

    function test_ExpireRefundsPayer() public {
        uint256 before_ = usdc.balanceOf(payer);
        vm.warp(t0 + REVIEW + CLAIM);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit Refunded(noArb, 0, A0);
        vm.prank(payer);
        escrow.expire(noArb, 0);
        assertEq(uint8(_status(noArb, 0)), uint8(REFUNDED));
        assertEq(usdc.balanceOf(payer), before_ + A0);
    }

    function test_ExpireBoundary() public {
        vm.warp(t0 + REVIEW + CLAIM - 1);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.ClaimWindowActive.selector, t0 + REVIEW + CLAIM));
        escrow.expire(withArb, 0);
        vm.warp(t0 + REVIEW + CLAIM);
        vm.prank(payer);
        escrow.expire(withArb, 0);
    }

    function test_ExpireAndClaimWindowsDoNotOverlap() public {
        // At the last claimable second, expire is closed; at the first expirable second, claim is closed.
        vm.warp(t0 + REVIEW + CLAIM - 1);
        vm.prank(payer);
        vm.expectRevert();
        escrow.expire(noArb, 0);
        vm.warp(t0 + REVIEW + CLAIM);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.ClaimWindowOver.selector);
        escrow.claimAfterTimeout(noArb, 0);
        vm.prank(payer);
        escrow.expire(noArb, 0);
    }

    function test_ExpireOnlyPayer() public {
        vm.warp(t0 + REVIEW + CLAIM);
        address[3] memory bad = [contributor, arbiter, stranger];
        for (uint256 i; i < 3; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(MilestoneEscrow.NotPayer.selector);
            escrow.expire(noArb, 0);
        }
    }

    function test_ExpireRequiresSubmitted() public {
        vm.warp(t0 + REVIEW + CLAIM);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.expire(noArb, 1); // Pending
    }

    function test_ExpireInvalidIds() public {
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        escrow.expire(99, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidMilestone.selector);
        escrow.expire(noArb, 3);
    }

    // ---------- double settlement across paths ----------

    function test_NoSecondSettlementAfterApprove() public {
        vm.prank(payer);
        escrow.approve(noArb, 0);
        vm.warp(t0 + REVIEW);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.claimAfterTimeout(noArb, 0);
        vm.warp(t0 + REVIEW + CLAIM);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.expire(noArb, 0);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.waive(noArb, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.reject(noArb, 0, "");
    }

    function test_NoSecondSettlementAfterResolveRefund() public {
        vm.warp(t0 + REVIEW);
        vm.prank(arbiter);
        escrow.resolve(withArb, 0, false);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.approve(withArb, 0);
        vm.warp(t0 + REVIEW + CLAIM);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.expire(withArb, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.reclaim(withArb, 0);
    }

    function test_NoSecondSettlementAfterExpire() public {
        vm.warp(t0 + REVIEW + CLAIM);
        vm.prank(payer);
        escrow.expire(noArb, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.expire(noArb, 0);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.approve(noArb, 0);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.waive(noArb, 0);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.submitProof(noArb, 0, "again");
    }

    function test_NoSecondSettlementAfterWaiveOrReclaim() public {
        vm.prank(contributor);
        escrow.waive(noArb, 1);
        vm.warp(uint256(deadline) + 1);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.reclaim(noArb, 1);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.submitProof(noArb, 1, "x");
    }

    function test_ContractBalanceEqualsUnsettledAfterMixedFlow() public {
        // noArb: M0 submitted (A0), M1 pending (A1), M2 pending (A2); withArb same.
        uint256 per = uint256(A0) + A1 + A2;
        assertEq(usdc.balanceOf(address(escrow)), 2 * per);
        vm.prank(payer);
        escrow.approve(noArb, 0);
        vm.prank(contributor);
        escrow.waive(withArb, 1);
        assertEq(usdc.balanceOf(address(escrow)), 2 * per - A0 - A1);
        vm.warp(uint256(deadline) + 1);
        vm.prank(payer);
        escrow.reclaim(noArb, 2);
        assertEq(usdc.balanceOf(address(escrow)), 2 * per - A0 - A1 - A2);
    }
}
