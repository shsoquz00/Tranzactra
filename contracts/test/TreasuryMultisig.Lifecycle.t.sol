// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {TreasuryMultisig} from "../TreasuryMultisig.sol";
import {TreasuryTestBase} from "./TreasuryMultisig.Base.t.sol";

contract TreasuryMultisigLifecycleTest is TreasuryTestBase {
    // ---------------- propose ----------------

    function test_ProposeStoresPayloadAndAutoConfirms() public {
        vm.warp(1_700_000_000);
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](2);
        calls[0] = _transferCall(recipient, 5e6);
        calls[1] = _call(recipient, 1 ether, "");
        vm.prank(a);
        uint256 id = t.propose(calls, "pay out");

        assertEq(id, 0);
        assertEq(t.proposalCount(), 1);
        (
            address proposer,
            bool executed,
            bool cancelled,
            uint64 createdAt,
            uint32 confirmations,
            string memory description,
            TreasuryMultisig.Call[] memory stored
        ) = t.getProposal(id);
        assertEq(proposer, a);
        assertFalse(executed);
        assertFalse(cancelled);
        assertEq(createdAt, 1_700_000_000);
        assertEq(confirmations, 1);
        assertEq(description, "pay out");
        assertEq(stored.length, 2);
        assertEq(stored[0].target, address(token));
        assertEq(stored[0].data, calls[0].data);
        assertEq(stored[1].target, recipient);
        assertEq(stored[1].value, 1 ether);
        assertTrue(t.hasConfirmed(id, a));
        assertFalse(t.hasConfirmed(id, b));
    }

    function test_ProposeEmitsProposedAndConfirmed() public {
        vm.expectEmit(true, true, false, true, address(t));
        emit TreasuryMultisig.Proposed(0, a, "test proposal");
        vm.expectEmit(true, true, false, false, address(t));
        emit TreasuryMultisig.Confirmed(0, a);
        _proposeTransfer(a, 1e6);
    }

    function test_ProposeIdsIncrement() public {
        assertEq(_proposeTransfer(a, 1), 0);
        assertEq(_proposeTransfer(b, 1), 1);
        assertEq(_proposeTransfer(c, 1), 2);
        assertEq(t.proposalCount(), 3);
    }

    function test_ProposeDoesNotExecuteEvenAtThresholdOne() public {
        address[] memory o = new address[](1);
        o[0] = a;
        TreasuryMultisig m = new TreasuryMultisig(o, 1);
        vm.deal(address(m), 1 ether);
        vm.prank(a);
        uint256 id = m.propose(_single(_call(recipient, 1 ether, "")), "x");
        assertEq(recipient.balance, 0);
        (, bool executed,,,,,) = m.getProposal(id);
        assertFalse(executed);
    }

    function test_ProposeAcceptsFiveCallsAnd200ByteDescription() public {
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](5);
        for (uint256 i; i < 5; ++i) {
            calls[i] = _transferCall(recipient, 1);
        }
        bytes memory desc = new bytes(200);
        for (uint256 i; i < 200; ++i) {
            desc[i] = "x";
        }
        vm.prank(a);
        uint256 id = t.propose(calls, string(desc));
        (,,,,, string memory d, TreasuryMultisig.Call[] memory stored) = t.getProposal(id);
        assertEq(bytes(d).length, 200);
        assertEq(stored.length, 5);
    }

    function test_RevertWhen_ProposeByNonOwner() public {
        TreasuryMultisig.Call[] memory calls = _single(_transferCall(recipient, 1));
        vm.prank(outsider);
        vm.expectRevert(TreasuryMultisig.NotOwner.selector);
        t.propose(calls, "x");
    }

    function test_RevertWhen_ProposeZeroCalls() public {
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](0);
        vm.prank(a);
        vm.expectRevert(TreasuryMultisig.InvalidCallCount.selector);
        t.propose(calls, "x");
    }

    function test_RevertWhen_ProposeSixCalls() public {
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](6);
        for (uint256 i; i < 6; ++i) {
            calls[i] = _transferCall(recipient, 1);
        }
        vm.prank(a);
        vm.expectRevert(TreasuryMultisig.InvalidCallCount.selector);
        t.propose(calls, "x");
    }

    function test_RevertWhen_DescriptionTooLong() public {
        bytes memory desc = new bytes(201);
        TreasuryMultisig.Call[] memory calls = _single(_transferCall(recipient, 1));
        vm.prank(a);
        vm.expectRevert(TreasuryMultisig.DescriptionTooLong.selector);
        t.propose(calls, string(desc));
    }

    function test_RevertWhen_TimestampOverflowsUint64() public {
        vm.warp(uint256(type(uint64).max) + 1);
        TreasuryMultisig.Call[] memory calls = _single(_transferCall(recipient, 1));
        vm.prank(a);
        vm.expectRevert(TreasuryMultisig.TimestampOverflow.selector);
        t.propose(calls, "x");
    }

    function test_RevertWhen_GetProposalInvalid() public {
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.InvalidProposal.selector, 0));
        t.getProposal(0);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.InvalidProposal.selector, 0));
        t.hasConfirmed(0, a);
    }

    // ---------------- confirm ----------------

    function test_ConfirmIncrementsAndEmits() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.expectEmit(true, true, false, false, address(t));
        emit TreasuryMultisig.Confirmed(id, b);
        _confirmAs(b, id);
        assertEq(_confs(id), 2);
        assertTrue(t.hasConfirmed(id, b));
        _confirmAs(c, id);
        assertEq(_confs(id), 3);
    }

    function test_RevertWhen_ConfirmByNonOwner() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.prank(outsider);
        vm.expectRevert(TreasuryMultisig.NotOwner.selector);
        t.confirm(id);
    }

    function test_RevertWhen_ProposerConfirmsAgain() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.AlreadyConfirmed.selector, id));
        t.confirm(id);
    }

    function test_RevertWhen_DoubleConfirm() public {
        uint256 id = _proposeTransfer(a, 1e6);
        _confirmAs(b, id);
        vm.prank(b);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.AlreadyConfirmed.selector, id));
        t.confirm(id);
        assertEq(_confs(id), 2);
    }

    function test_RevertWhen_ConfirmInvalidProposal() public {
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.InvalidProposal.selector, 7));
        t.confirm(7);
    }

    // ---------------- revoke ----------------

    function test_RevokeDecrementsAndEmits() public {
        uint256 id = _proposeTransfer(a, 1e6);
        _confirmAs(b, id);
        vm.expectEmit(true, true, false, false, address(t));
        emit TreasuryMultisig.Revoked(id, b);
        vm.prank(b);
        t.revoke(id);
        assertEq(_confs(id), 1);
        assertFalse(t.hasConfirmed(id, b));
    }

    function test_ProposerCanRevokeOwnAutoConfirmation() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.prank(a);
        t.revoke(id);
        assertEq(_confs(id), 0);
    }

    function test_ReconfirmAfterRevokeAllowed() public {
        uint256 id = _proposeTransfer(a, 1e6);
        _confirmAs(b, id);
        vm.prank(b);
        t.revoke(id);
        _confirmAs(b, id);
        assertEq(_confs(id), 2);
    }

    function test_RevertWhen_RevokeWithoutConfirmation() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.prank(b);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.NotConfirmed.selector, id));
        t.revoke(id);
    }

    function test_RevertWhen_RevokeTwice() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.prank(a);
        t.revoke(id);
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.NotConfirmed.selector, id));
        t.revoke(id);
    }

    function test_RevertWhen_RevokeByNonOwner() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.prank(outsider);
        vm.expectRevert(TreasuryMultisig.NotOwner.selector);
        t.revoke(id);
    }

    function test_RevertWhen_RevokeInvalidProposal() public {
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.InvalidProposal.selector, 0));
        t.revoke(0);
    }

    // ---------------- cancel ----------------

    function test_ProposerCancelsAndEmits() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.expectEmit(true, true, false, false, address(t));
        emit TreasuryMultisig.Cancelled(id, a);
        vm.prank(a);
        t.cancel(id);
        assertTrue(_cancelled(id));
        assertFalse(_executed(id));
    }

    function test_RevertWhen_NonProposerOwnerCancels() public {
        uint256 id = _proposeTransfer(a, 1e6);
        _confirmAs(b, id);
        vm.prank(b);
        vm.expectRevert(TreasuryMultisig.NotProposer.selector);
        t.cancel(id);
    }

    function test_RevertWhen_OutsiderCancels() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.prank(outsider);
        vm.expectRevert(TreasuryMultisig.NotProposer.selector);
        t.cancel(id);
    }

    function test_RevertWhen_CancelTwice() public {
        uint256 id = _proposeTransfer(a, 1e6);
        vm.startPrank(a);
        t.cancel(id);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.ProposalCancelled.selector, id));
        t.cancel(id);
        vm.stopPrank();
    }

    function test_RevertWhen_CancelInvalidProposal() public {
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.InvalidProposal.selector, 3));
        t.cancel(3);
    }

    function test_RevertWhen_CancelExecuted() public {
        uint256 id = _proposeTransfer(a, 1e6);
        _confirmAs(b, id);
        _executeAs(a, id);
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.ProposalExecuted.selector, id));
        t.cancel(id);
    }

    function test_CancelledProposalRejectsConfirmRevokeExecute() public {
        uint256 id = _proposeTransfer(a, 1e6);
        _confirmAs(b, id);
        vm.prank(a);
        t.cancel(id);
        bytes memory err = abi.encodeWithSelector(TreasuryMultisig.ProposalCancelled.selector, id);

        vm.prank(c);
        vm.expectRevert(err);
        t.confirm(id);
        vm.prank(b);
        vm.expectRevert(err);
        t.revoke(id);
        vm.prank(b);
        vm.expectRevert(err);
        t.execute(id);
        assertEq(token.balanceOf(recipient), 0);
    }

    function test_ExecutedProposalRejectsConfirmRevoke() public {
        uint256 id = _proposeTransfer(a, 1e6);
        _confirmAs(b, id);
        _executeAs(a, id);
        bytes memory err = abi.encodeWithSelector(TreasuryMultisig.ProposalExecuted.selector, id);

        vm.prank(c);
        vm.expectRevert(err);
        t.confirm(id);
        vm.prank(b);
        vm.expectRevert(err);
        t.revoke(id);
    }

    function test_ConfirmationRetainedAfterExecution() public {
        uint256 id = _proposeTransfer(a, 1e6);
        _confirmAs(b, id);
        _executeAs(a, id);
        assertTrue(t.hasConfirmed(id, a));
        assertTrue(t.hasConfirmed(id, b));
        assertEq(_confs(id), 2);
    }
}
