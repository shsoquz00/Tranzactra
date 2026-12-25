// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {MilestoneEscrowTestBase, EscrowView} from "./MilestoneEscrow.Base.t.sol";
import {MilestoneEscrow} from "../MilestoneEscrow.sol";
import {FeeOnTransferToken} from "../test-helpers/MockERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract MilestoneEscrowCreateTest is MilestoneEscrowTestBase {
    bytes4 internal expectedSel;

    function _revertCreate(
        address token,
        address contrib,
        uint64 dl,
        uint128[] memory a,
        string[] memory t,
        address arb,
        bytes4 sel
    ) internal {
        expectedSel = sel;
        _doCreate(token, contrib, dl, a, t, arb);
    }

    function _doCreate(address token, address contrib, uint64 dl, uint128[] memory a, string[] memory t, address arb)
        internal
    {
        vm.prank(payer);
        vm.expectRevert(expectedSel);
        escrow.createEscrow(IERC20(token), contrib, dl, a, t, arb);
    }

    // ---------- createEscrow ----------

    function test_CreateStoresStateAndPullsFunds() public {
        uint256 before_ = usdc.balanceOf(payer);
        uint256 id = _create(arbiter);
        assertEq(id, 0);
        assertEq(escrow.escrowCount(), 1);
        assertEq(usdc.balanceOf(address(escrow)), uint256(A0) + A1 + A2);
        assertEq(usdc.balanceOf(payer), before_ - (uint256(A0) + A1 + A2));

        (address p, address c, address tok, uint64 dl, address arb) = EscrowView.head(escrow, id);
        MilestoneEscrow.Milestone[] memory ms = EscrowView.milestones(escrow, id);
        assertEq(p, payer);
        assertEq(c, contributor);
        assertEq(tok, address(usdc));
        assertEq(dl, deadline);
        assertEq(arb, arbiter);
        assertEq(ms.length, 3);
        assertEq(ms[1].amount, A1);
        assertEq(uint8(ms[1].status), uint8(MilestoneEscrow.Status.Pending));
        assertEq(ms[1].resubmitUntil, deadline);
        assertEq(ms[1].submittedAt, 0);
        assertEq(ms[1].title, "milestone-1");
        assertEq(ms[1].proof, "");
    }

    function test_CreateEmitsEvent() public {
        vm.expectEmit(true, true, true, true, address(escrow));
        emit EscrowCreated(0, payer, contributor, address(usdc), uint256(A0) + A1 + A2, deadline, arbiter);
        _create(arbiter);
    }

    function test_CreateIncrementsIds() public {
        assertEq(_create(address(0)), 0);
        assertEq(_create(address(0)), 1);
        assertEq(escrow.escrowCount(), 2);
    }

    function test_CreateAllowsZeroArbiter() public {
        uint256 id = _create(address(0));
        (,,,, address arb) = EscrowView.head(escrow, id);
        assertEq(arb, address(0));
    }

    function test_CreateAllowsTenMilestones() public {
        uint128[] memory a = new uint128[](10);
        for (uint256 i; i < 10; ++i) a[i] = 1e6;
        uint256 id = _createWith(IERC20(address(usdc)), address(0), a);
        assertEq(usdc.balanceOf(address(escrow)), 10e6);
        assertEq(EscrowView.milestones(escrow, id).length, 10);
    }

    function test_RevertCreate_ElevenMilestones() public {
        uint128[] memory a = new uint128[](11);
        for (uint256 i; i < 11; ++i) a[i] = 1e6;
        _revertCreate(address(usdc), contributor, deadline, a, _titles(11), address(0),
            MilestoneEscrow.InvalidMilestoneCount.selector);
    }

    function test_RevertCreate_ZeroMilestones() public {
        _revertCreate(address(usdc), contributor, deadline, new uint128[](0), _titles(0), address(0),
            MilestoneEscrow.InvalidMilestoneCount.selector);
    }

    function test_RevertCreate_LengthMismatch() public {
        _revertCreate(address(usdc), contributor, deadline, _amounts3(), _titles(2), address(0),
            MilestoneEscrow.InvalidMilestoneCount.selector);
    }

    function test_RevertCreate_ZeroToken() public {
        _revertCreate(address(0), contributor, deadline, _amounts3(), _titles(3), address(0),
            MilestoneEscrow.ZeroAddress.selector);
    }

    function test_RevertCreate_ZeroContributor() public {
        _revertCreate(address(usdc), address(0), deadline, _amounts3(), _titles(3), address(0),
            MilestoneEscrow.ZeroAddress.selector);
    }

    function test_RevertCreate_ContributorIsPayer() public {
        _revertCreate(address(usdc), payer, deadline, _amounts3(), _titles(3), address(0),
            MilestoneEscrow.InvalidContributor.selector);
    }

    function test_RevertCreate_ArbiterIsPayer() public {
        _revertCreate(address(usdc), contributor, deadline, _amounts3(), _titles(3), payer,
            MilestoneEscrow.InvalidArbiter.selector);
    }

    function test_RevertCreate_ArbiterIsContributor() public {
        _revertCreate(address(usdc), contributor, deadline, _amounts3(), _titles(3), contributor,
            MilestoneEscrow.InvalidArbiter.selector);
    }

    function test_RevertCreate_DeadlineEqualsNow() public {
        _revertCreate(address(usdc), contributor, uint64(T0), _amounts3(), _titles(3), address(0),
            MilestoneEscrow.InvalidDeadline.selector);
    }

    function test_RevertCreate_DeadlineInPast() public {
        _revertCreate(address(usdc), contributor, uint64(T0 - 1), _amounts3(), _titles(3), address(0),
            MilestoneEscrow.InvalidDeadline.selector);
    }

    function test_CreateDeadlineNowPlusOneOk() public {
        deadline = uint64(T0 + 1);
        _create(address(0));
        assertEq(escrow.escrowCount(), 1);
    }

    function test_RevertCreate_ZeroAmount() public {
        uint128[] memory a = _amounts3();
        a[1] = 0;
        _revertCreate(address(usdc), contributor, deadline, a, _titles(3), address(0),
            MilestoneEscrow.InvalidAmount.selector);
    }

    function test_RevertCreate_EmptyTitle() public {
        string[] memory t = _titles(3);
        t[2] = "";
        _revertCreate(address(usdc), contributor, deadline, _amounts3(), t, address(0),
            MilestoneEscrow.InvalidTitleLength.selector);
    }

    function test_CreateTitleBoundary120Ok_121Reverts() public {
        string[] memory t = _titles(3);
        t[0] = string(new bytes(120));
        t[0] = _fill(120);
        vm.prank(payer);
        escrow.createEscrow(IERC20(address(usdc)), contributor, deadline, _amounts3(), t, address(0));
        t[0] = _fill(121);
        _revertCreate(address(usdc), contributor, deadline, _amounts3(), t, address(0),
            MilestoneEscrow.InvalidTitleLength.selector);
    }

    function test_RevertCreate_InsufficientAllowance() public {
        vm.prank(payer);
        usdc.approve(address(escrow), 1);
        vm.prank(payer);
        vm.expectRevert();
        escrow.createEscrow(IERC20(address(usdc)), contributor, deadline, _amounts3(), _titles(3), address(0));
    }

    function test_FeeOnTransferTokenRejected() public {
        FeeOnTransferToken fee = new FeeOnTransferToken();
        fee.mint(payer, 1_000e6);
        vm.prank(payer);
        fee.approve(address(escrow), type(uint256).max);
        vm.prank(payer);
        vm.expectRevert(MilestoneEscrow.UnsupportedTokenTransfer.selector);
        escrow.createEscrow(IERC20(address(fee)), contributor, deadline, _amounts3(), _titles(3), address(0));
        // state fully rolled back
        assertEq(escrow.escrowCount(), 0);
        assertEq(fee.balanceOf(payer), 1_000e6);
        assertEq(fee.balanceOf(address(escrow)), 0);
    }

    function test_GetEscrowInvalidIdReverts() public {
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        EscrowView.head(escrow, 0);
        _create(address(0));
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        EscrowView.head(escrow, 1);
    }

    // ---------- submitProof ----------

    function test_SubmitProofHappy() public {
        uint256 id = _create(arbiter);
        skip(1 days);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit ProofSubmitted(id, 0, "ipfs://proof");
        _submit(id, 0);
        MilestoneEscrow.Milestone memory m = _ms(id, 0);
        assertEq(uint8(m.status), uint8(MilestoneEscrow.Status.Submitted));
        assertEq(m.submittedAt, T0 + 1 days);
        assertEq(m.proof, "ipfs://proof");
        // other milestones untouched
        assertEq(uint8(_status(id, 1)), uint8(MilestoneEscrow.Status.Pending));
    }

    function test_SubmitProofOnlyContributor() public {
        uint256 id = _create(arbiter);
        address[3] memory bad = [payer, arbiter, stranger];
        for (uint256 i; i < 3; ++i) {
            vm.prank(bad[i]);
            vm.expectRevert(MilestoneEscrow.NotContributor.selector);
            escrow.submitProof(id, 0, "x");
        }
    }

    function test_SubmitProofInvalidEscrowAndMilestone() public {
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidEscrow.selector);
        escrow.submitProof(0, 0, "x");
        uint256 id = _create(arbiter);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidMilestone.selector);
        escrow.submitProof(id, 3, "x");
    }

    function test_SubmitProofEmptyReverts() public {
        uint256 id = _create(arbiter);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidProofLength.selector);
        escrow.submitProof(id, 0, "");
    }

    function test_SubmitProofLengthBoundary() public {
        uint256 id = _create(arbiter);
        vm.prank(contributor);
        escrow.submitProof(id, 0, _fill(300));
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidProofLength.selector);
        escrow.submitProof(id, 1, _fill(301));
    }

    function test_SubmitProofTwiceReverts() public {
        uint256 id = _create(arbiter);
        _submit(id, 0);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.InvalidStatus.selector);
        escrow.submitProof(id, 0, "again");
    }

    function test_SubmitProofAtDeadlineInclusiveOk() public {
        uint256 id = _create(arbiter);
        vm.warp(deadline);
        _submit(id, 0);
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Submitted));
    }

    function test_SubmitProofAfterDeadlineReverts() public {
        uint256 id = _create(arbiter);
        vm.warp(uint256(deadline) + 1);
        vm.prank(contributor);
        vm.expectRevert(MilestoneEscrow.SubmissionWindowClosed.selector);
        escrow.submitProof(id, 0, "late");
    }

    function _fill(uint256 n) internal pure returns (string memory) {
        bytes memory b = new bytes(n);
        for (uint256 i; i < n; ++i) b[i] = "a";
        return string(b);
    }
}
