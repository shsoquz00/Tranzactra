// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {MilestoneEscrowTestBase} from "./MilestoneEscrow.Base.t.sol";
import {MilestoneEscrow} from "../MilestoneEscrow.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract MilestoneEscrowFuzzTest is MilestoneEscrowTestBase {
    function setUp() public override {
        super.setUp();
        usdc.mint(payer, 10 * uint256(type(uint128).max)); // headroom for full-range uint128 amounts
    }

    function _mkAmounts(uint256 n, uint256 seed, uint256 maxAmt) internal pure returns (uint128[] memory a, uint256 sum) {
        a = new uint128[](n);
        for (uint256 i; i < n; ++i) {
            a[i] = uint128(bound(uint256(keccak256(abi.encode(seed, i))), 1, maxAmt));
            sum += a[i];
        }
    }

    /// Funding pulls exactly the sum; approving everything pays out exactly the sum, leaving zero.
    function testFuzz_FundAndApproveAllConservesTotals(uint256 n, uint256 seed, bool useArb) public {
        n = bound(n, 1, 10);
        (uint128[] memory a, uint256 sum) = _mkAmounts(n, seed, type(uint128).max);
        uint256 payerBefore = usdc.balanceOf(payer);
        uint256 id = _createWith(IERC20(address(usdc)), useArb ? arbiter : address(0), a);
        assertEq(usdc.balanceOf(address(escrow)), sum);
        assertEq(usdc.balanceOf(payer), payerBefore - sum);

        for (uint256 i; i < n; ++i) {
            _submit(id, i);
            vm.prank(payer);
            escrow.approve(id, i);
        }
        assertEq(usdc.balanceOf(contributor), sum);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    /// Realistic 6-decimal amounts (up to 1e12 USDC): each milestone gets a random fate; value is conserved.
    function testFuzz_MixedFatesConserveValue(uint256 n, uint256 seed) public {
        n = bound(n, 1, 10);
        (uint128[] memory a, uint256 sum) = _mkAmounts(n, seed, 1e12 * 1e6);
        uint256 id = _createWith(IERC20(address(usdc)), address(0), a);
        uint256 payerStart = usdc.balanceOf(payer) + sum;

        uint256 released;
        uint256 refunded;
        uint256 unsettled;
        for (uint256 i; i < n; ++i) {
            uint256 fate = uint256(keccak256(abi.encode(seed, "fate", i))) % 4;
            if (fate == 0) {
                _submit(id, i);
                vm.prank(payer);
                escrow.approve(id, i);
                released += a[i];
            } else if (fate == 1) {
                vm.prank(contributor);
                escrow.waive(id, i);
                refunded += a[i];
            } else if (fate == 2) {
                _submit(id, i);
                vm.prank(contributor);
                escrow.waive(id, i);
                refunded += a[i];
            } else {
                unsettled += a[i];
            }
        }
        assertEq(usdc.balanceOf(contributor), released);
        assertEq(usdc.balanceOf(address(escrow)), unsettled);
        assertEq(usdc.balanceOf(payer), payerStart - sum + refunded);
        assertEq(released + refunded + unsettled, sum);
    }

    /// claimAfterTimeout succeeds iff REVIEW <= elapsed < REVIEW + CLAIM.
    function testFuzz_ClaimWindowBoundary(uint256 elapsed) public {
        elapsed = bound(elapsed, 0, REVIEW + CLAIM + 30 days);
        uint256 id = _create(address(0));
        _submit(id, 0);
        uint256 t = block.timestamp;
        vm.warp(t + elapsed);
        vm.prank(contributor);
        if (elapsed < REVIEW) {
            vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.ReviewPeriodActive.selector, t + REVIEW));
        } else if (elapsed >= REVIEW + CLAIM) {
            vm.expectRevert(MilestoneEscrow.ClaimWindowOver.selector);
        }
        escrow.claimAfterTimeout(id, 0);
        bool ok = elapsed >= REVIEW && elapsed < REVIEW + CLAIM;
        assertEq(usdc.balanceOf(contributor), ok ? A0 : 0);
    }

    /// reject succeeds iff elapsed < REVIEW; expire succeeds iff elapsed >= REVIEW + CLAIM.
    function testFuzz_RejectAndExpireBoundaries(uint256 elapsed) public {
        elapsed = bound(elapsed, 0, REVIEW + CLAIM + 30 days);
        uint256 id = _create(arbiter);
        _submit(id, 0);
        _submit(id, 1);
        vm.warp(block.timestamp + elapsed);

        vm.prank(payer);
        if (elapsed >= REVIEW) vm.expectRevert(MilestoneEscrow.ReviewPeriodOver.selector);
        escrow.reject(id, 0, "r");
        assertEq(
            uint8(_status(id, 0)),
            uint8(elapsed < REVIEW ? MilestoneEscrow.Status.Pending : MilestoneEscrow.Status.Submitted)
        );

        vm.prank(payer);
        if (elapsed < REVIEW + CLAIM) vm.expectRevert();
        escrow.expire(id, 1);
        assertEq(
            uint8(_status(id, 1)),
            uint8(elapsed < REVIEW + CLAIM ? MilestoneEscrow.Status.Submitted : MilestoneEscrow.Status.Refunded)
        );
    }

    /// submitProof ok iff now <= deadline; reclaim ok iff now > deadline.
    function testFuzz_SubmitAndReclaimBoundaryAtDeadline(uint256 offset) public {
        offset = bound(offset, 0, 60 days);
        uint256 id = _create(arbiter);
        uint256 id2 = _create(arbiter);
        vm.warp(T0 + offset);
        bool beforeOrAt = block.timestamp <= deadline;

        vm.prank(contributor);
        if (!beforeOrAt) vm.expectRevert(MilestoneEscrow.SubmissionWindowClosed.selector);
        escrow.submitProof(id, 0, "p");

        vm.prank(payer);
        if (beforeOrAt) vm.expectRevert(MilestoneEscrow.DeadlineNotPassed.selector);
        escrow.reclaim(id2, 0);
    }

    /// After rejection resubmitUntil == max(deadline, rejectTime + 7d).
    function testFuzz_RejectResubmitUntil(uint256 dlOffset, uint256 rejectAfter) public {
        dlOffset = bound(dlOffset, 1, 90 days);
        rejectAfter = bound(rejectAfter, 0, REVIEW - 1);
        deadline = uint64(T0 + dlOffset);
        uint256 id = _create(arbiter);
        vm.warp(T0 + (rejectAfter > dlOffset ? dlOffset : rejectAfter)); // submit within window
        _submit(id, 0);
        vm.prank(payer);
        escrow.reject(id, 0, "");
        uint256 expected = block.timestamp + MINRES;
        if (expected < deadline) expected = deadline;
        assertEq(_ms(id, 0).resubmitUntil, expected);
    }
}
