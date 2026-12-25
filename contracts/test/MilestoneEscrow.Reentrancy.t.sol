// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {MilestoneEscrow} from "../MilestoneEscrow.sol";
import {EscrowView} from "./MilestoneEscrow.Base.t.sol";
import {ReentrantToken} from "../test-helpers/MockERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// A malicious ERC-20 re-enters the escrow from inside transfer / transferFrom.
/// In the payout tests the token itself is a party (contributor or payer), so the re-entrant call
/// would pass every role check and settle a *different* milestone if the guard were absent.
contract MilestoneEscrowReentrancyTest is Test {
    MilestoneEscrow internal escrow;
    ReentrantToken internal evil;

    address internal human = makeAddr("human");
    uint256 internal constant T0 = 1_700_000_000;
    uint64 internal deadline = uint64(T0 + 30 days);

    function setUp() public {
        vm.warp(T0);
        escrow = new MilestoneEscrow();
        evil = new ReentrantToken();
    }

    function _amounts() internal pure returns (uint128[] memory a) {
        a = new uint128[](2);
        a[0] = 100e6;
        a[1] = 200e6;
    }

    function _titles() internal pure returns (string[] memory t) {
        t = new string[](2);
        t[0] = "a";
        t[1] = "b";
    }

    function _status(uint256 id, uint256 i) internal view returns (MilestoneEscrow.Status) {
        return EscrowView.milestones(escrow, id)[i].status;
    }

    /// payer = human, contributor = the evil token itself, milestone 0 submitted, milestone 1 pending.
    function _setupTokenIsContributor() internal returns (uint256 id) {
        evil.mint(human, 1_000e6);
        vm.startPrank(human);
        evil.approve(address(escrow), type(uint256).max);
        id = escrow.createEscrow(IERC20(address(evil)), address(evil), deadline, _amounts(), _titles(), address(0));
        vm.stopPrank();
        evil.exec(address(escrow), abi.encodeCall(escrow.submitProof, (id, 0, "proof")));
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Submitted));
    }

    function test_ReentrancyOnApprovePayoutBlocked_Swallowed() public {
        uint256 id = _setupTokenIsContributor();
        // during payout, the token (as contributor) tries to waive pending milestone 1
        evil.arm(address(escrow), abi.encodeCall(escrow.waive, (id, 1)), false);
        vm.prank(human);
        escrow.approve(id, 0);

        assertTrue(evil.reentryAttempted());
        assertFalse(evil.lastReentrySucceeded());
        assertEq(bytes4(evil.lastReturn()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Released));
        assertEq(uint8(_status(id, 1)), uint8(MilestoneEscrow.Status.Pending), "reentrant waive must not settle");
        assertEq(evil.balanceOf(address(escrow)), 200e6);
    }

    function test_ReentrancyOnApprovePayoutBlocked_Propagated() public {
        uint256 id = _setupTokenIsContributor();
        evil.arm(address(escrow), abi.encodeCall(escrow.waive, (id, 1)), true);
        vm.prank(human);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        escrow.approve(id, 0);
        // whole approve rolled back
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Submitted));
        assertEq(evil.balanceOf(address(escrow)), 300e6);
    }

    function test_ReentrantDoubleClaimOfSameMilestoneBlocked() public {
        uint256 id = _setupTokenIsContributor();
        // re-enter the same milestone's payout via claimAfterTimeout (no arbiter)
        skip(escrow.REVIEW_PERIOD());
        evil.arm(address(escrow), abi.encodeCall(escrow.claimAfterTimeout, (id, 0)), false);
        evil.exec(address(escrow), abi.encodeCall(escrow.claimAfterTimeout, (id, 0)));
        assertTrue(evil.reentryAttempted());
        assertFalse(evil.lastReentrySucceeded());
        assertEq(bytes4(evil.lastReturn()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(evil.balanceOf(address(escrow)), 200e6, "paid exactly once");
    }

    function test_ReentrancyOnRefundPayoutBlocked() public {
        // payer = evil token, contributor = human. Milestone 0 and 1 submitted.
        evil.mint(address(evil), 1_000e6);
        evil.exec(address(evil), abi.encodeCall(evil.approve, (address(escrow), type(uint256).max)));
        (bool ok, bytes memory ret) = evil.exec(
            address(escrow),
            abi.encodeCall(
                escrow.createEscrow, (IERC20(address(evil)), human, deadline, _amounts(), _titles(), address(0))
            )
        );
        assertTrue(ok);
        uint256 id = abi.decode(ret, (uint256));
        vm.startPrank(human);
        escrow.submitProof(id, 0, "p0");
        escrow.submitProof(id, 1, "p1");
        vm.stopPrank();

        // When the contributor waives milestone 0, the refund pays the evil payer, who tries to approve milestone 1.
        evil.arm(address(escrow), abi.encodeCall(escrow.approve, (id, 1)), false);
        vm.prank(human);
        escrow.waive(id, 0);

        assertTrue(evil.reentryAttempted());
        assertFalse(evil.lastReentrySucceeded());
        assertEq(bytes4(evil.lastReturn()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Refunded));
        assertEq(uint8(_status(id, 1)), uint8(MilestoneEscrow.Status.Submitted));
        assertEq(evil.balanceOf(human), 0);
        assertEq(evil.balanceOf(address(escrow)), 200e6);
    }

    function test_ReentrancyOnCreateEscrowFundingBlocked() public {
        evil.mint(human, 1_000e6);
        vm.prank(human);
        evil.approve(address(escrow), type(uint256).max);
        // during transferFrom into the escrow the token tries to create another escrow
        evil.arm(
            address(escrow),
            abi.encodeCall(
                escrow.createEscrow, (IERC20(address(evil)), human, deadline, _amounts(), _titles(), address(0))
            ),
            true
        );
        vm.prank(human);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        escrow.createEscrow(IERC20(address(evil)), makeAddr("c"), deadline, _amounts(), _titles(), address(0));
        assertEq(escrow.escrowCount(), 0);
        assertEq(evil.balanceOf(address(escrow)), 0);
    }
}
