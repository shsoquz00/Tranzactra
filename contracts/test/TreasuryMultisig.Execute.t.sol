// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {TreasuryMultisig} from "../TreasuryMultisig.sol";
import {TreasuryTestBase, TokenPuller, Reverter, Sink} from "./TreasuryMultisig.Base.t.sol";

contract TreasuryMultisigExecuteTest is TreasuryTestBase {
    // ---------------- threshold boundaries (2-of-3) ----------------

    function test_RevertWhen_ExecuteBelowThreshold() public {
        uint256 id = _proposeTransfer(a, 10e6);
        vm.prank(a);
        vm.expectRevert(TreasuryMultisig.InsufficientConfirmations.selector);
        t.execute(id);
        assertEq(token.balanceOf(recipient), 0);
        assertFalse(_executed(id));
    }

    function test_ExecuteAtExactlyThreshold() public {
        uint256 id = _proposeTransfer(a, 10e6);
        _confirmAs(b, id);
        vm.expectEmit(true, true, false, false, address(t));
        emit TreasuryMultisig.Executed(id, a);
        _executeAs(a, id);
        assertTrue(_executed(id));
        assertEq(token.balanceOf(recipient), 10e6);
        assertEq(token.balanceOf(address(t)), TOKEN_FUNDS - 10e6);
    }

    function test_ExecuteWithAllThreeConfirmations() public {
        uint256 id = _proposeTransfer(a, 10e6);
        _confirmAs(b, id);
        _confirmAs(c, id);
        _executeAs(c, id);
        assertEq(token.balanceOf(recipient), 10e6);
    }

    function test_AnyOwnerMayTriggerExecuteEvenIfNotConfirmer() public {
        uint256 id = _proposeTransfer(a, 10e6);
        _confirmAs(b, id);
        _executeAs(c, id);
        assertTrue(_executed(id));
    }

    function test_RevokeDropsBelowThresholdBlocksExecute() public {
        uint256 id = _proposeTransfer(a, 10e6);
        _confirmAs(b, id);
        vm.prank(b);
        t.revoke(id);
        vm.prank(a);
        vm.expectRevert(TreasuryMultisig.InsufficientConfirmations.selector);
        t.execute(id);
        _confirmAs(c, id);
        _executeAs(a, id);
        assertEq(token.balanceOf(recipient), 10e6);
    }

    function test_ThresholdOneExecutesWithOnlyProposerConfirmation() public {
        address[] memory o = new address[](2);
        o[0] = a;
        o[1] = b;
        TreasuryMultisig m = new TreasuryMultisig(o, 1);
        token.mint(address(m), 5e6);
        vm.startPrank(a);
        uint256 id = m.propose(_single(_call(address(token), 0, abi.encodeCall(token.transfer, (recipient, 5e6)))), "x");
        m.execute(id);
        vm.stopPrank();
        assertEq(token.balanceOf(recipient), 5e6);
    }

    function test_RevertWhen_ExecuteByNonOwner() public {
        uint256 id = _proposeTransfer(a, 10e6);
        _confirmAs(b, id);
        vm.prank(outsider);
        vm.expectRevert(TreasuryMultisig.NotOwner.selector);
        t.execute(id);
    }

    function test_RevertWhen_ExecuteInvalidProposal() public {
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.InvalidProposal.selector, 0));
        t.execute(0);
    }

    function test_RevertWhen_ExecuteTwice() public {
        uint256 id = _proposeTransfer(a, 10e6);
        _confirmAs(b, id);
        _executeAs(a, id);
        vm.prank(b);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.ProposalExecuted.selector, id));
        t.execute(id);
        assertEq(token.balanceOf(recipient), 10e6);
    }

    function test_RevertWhen_ExecuteCancelled() public {
        uint256 id = _proposeTransfer(a, 10e6);
        _confirmAs(b, id);
        vm.prank(a);
        t.cancel(id);
        vm.prank(b);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.ProposalCancelled.selector, id));
        t.execute(id);
    }

    // ---------------- multi-call ----------------

    function test_MultiCallApproveThenTransfer() public {
        address spender = makeAddr("spender");
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](2);
        calls[0] = _call(address(token), 0, abi.encodeCall(token.approve, (spender, 200e6)));
        calls[1] = _transferCall(recipient, 50e6);
        uint256 id = _proposeAs(a, calls);
        _confirmAs(b, id);
        _executeAs(c, id);

        assertEq(token.allowance(address(t), spender), 200e6);
        assertEq(token.balanceOf(recipient), 50e6);
        assertEq(token.balanceOf(address(t)), TOKEN_FUNDS - 50e6);
        // approved spender can now pull the allowance
        vm.prank(spender);
        token.transferFrom(address(t), spender, 200e6);
        assertEq(token.balanceOf(spender), 200e6);
    }

    function test_MultiCallApproveThenPullByContract() public {
        TokenPuller puller = new TokenPuller();
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](2);
        calls[0] = _call(address(token), 0, abi.encodeCall(token.approve, (address(puller), 75e6)));
        calls[1] = _call(address(puller), 0, abi.encodeCall(puller.pull, (token, address(t), recipient, 75e6)));
        uint256 id = _proposeAs(a, calls);
        _confirmAs(b, id);
        _executeAs(a, id);
        assertEq(token.balanceOf(recipient), 75e6);
        assertEq(token.allowance(address(t), address(puller)), 0);
    }

    function test_MultiCallRunsInOrder() public {
        Sink sink = new Sink();
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](3);
        for (uint256 i; i < 3; ++i) {
            calls[i] = _call(address(sink), 0, abi.encodeCall(sink.ping, (i + 10)));
        }
        uint256 id = _proposeAs(a, calls);
        _confirmAs(b, id);
        _executeAs(a, id);
        assertEq(sink.hits(), 3);
        assertEq(sink.order(0), 10);
        assertEq(sink.order(1), 11);
        assertEq(sink.order(2), 12);
    }

    function test_FailingInnerCallRevertsWholeProposalWithCallFailed() public {
        // call 0 succeeds (10e6), call 1 over-spends the remaining balance
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](2);
        calls[0] = _transferCall(recipient, 10e6);
        calls[1] = _transferCall(recipient, TOKEN_FUNDS);
        uint256 id = _proposeAs(a, calls);
        _confirmAs(b, id);

        bytes memory inner = abi.encodeWithSelector(
            IERC20Errors.ERC20InsufficientBalance.selector, address(t), TOKEN_FUNDS - 10e6, TOKEN_FUNDS
        );
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.CallFailed.selector, uint256(1), inner));
        t.execute(id);

        // atomic: first transfer rolled back, proposal still open and re-executable
        assertEq(token.balanceOf(recipient), 0);
        assertEq(token.balanceOf(address(t)), TOKEN_FUNDS);
        assertFalse(_executed(id));
    }

    function test_FailedProposalCanBeExecutedAfterFunding() public {
        uint256 id = _proposeTransfer(a, TOKEN_FUNDS + 1);
        _confirmAs(b, id);
        vm.prank(a);
        vm.expectRevert();
        t.execute(id);
        token.mint(address(t), 1);
        _executeAs(a, id);
        assertEq(token.balanceOf(recipient), TOKEN_FUNDS + 1);
    }

    function test_CallFailedBubblesStringRevertData() public {
        Reverter r = new Reverter();
        uint256 id = _proposeAs(a, _single(_call(address(r), 0, abi.encodeCall(r.boom, ()))));
        _confirmAs(b, id);
        vm.prank(a);
        vm.expectRevert(
            abi.encodeWithSelector(
                TreasuryMultisig.CallFailed.selector, uint256(0), abi.encodeWithSignature("Error(string)", "nope")
            )
        );
        t.execute(id);
    }

    function test_CallFailedReportsIndexOfFirstFailure() public {
        Reverter r = new Reverter();
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](3);
        calls[0] = _transferCall(recipient, 1e6);
        calls[1] = _transferCall(recipient, 1e6);
        calls[2] = _call(address(r), 0, abi.encodeCall(r.boom, ()));
        uint256 id = _proposeAs(a, calls);
        _confirmAs(b, id);
        vm.prank(a);
        vm.expectRevert(
            abi.encodeWithSelector(
                TreasuryMultisig.CallFailed.selector, uint256(2), abi.encodeWithSignature("Error(string)", "nope")
            )
        );
        t.execute(id);
        assertEq(token.balanceOf(recipient), 0);
    }

    // ---------------- native value ----------------

    function test_ForwardsNativeValueToEOA() public {
        uint256 id = _proposeAs(a, _single(_call(recipient, 3 ether, "")));
        _confirmAs(b, id);
        _executeAs(a, id);
        assertEq(recipient.balance, 3 ether);
        assertEq(address(t).balance, NATIVE_FUNDS - 3 ether);
    }

    function test_ForwardsNativeValueToPayableContract() public {
        Sink sink = new Sink();
        uint256 id = _proposeAs(a, _single(_call(address(sink), 2 ether, abi.encodeCall(sink.ping, (1)))));
        _confirmAs(b, id);
        _executeAs(a, id);
        assertEq(address(sink).balance, 2 ether);
        assertEq(sink.lastValue(), 2 ether);
    }

    function test_ForwardsValueAcrossMultipleCallsAndTokens() public {
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](2);
        calls[0] = _call(recipient, 1 ether, "");
        calls[1] = _transferCall(recipient, 7e6);
        uint256 id = _proposeAs(a, calls);
        _confirmAs(b, id);
        _executeAs(a, id);
        assertEq(recipient.balance, 1 ether);
        assertEq(token.balanceOf(recipient), 7e6);
    }

    function test_RevertWhen_NativeValueExceedsBalance() public {
        uint256 id = _proposeAs(a, _single(_call(recipient, NATIVE_FUNDS + 1, "")));
        _confirmAs(b, id);
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.CallFailed.selector, uint256(0), bytes("")));
        t.execute(id);
        assertEq(recipient.balance, 0);
        assertFalse(_executed(id));
    }

    function test_RevertWhen_NativeSentToNonPayableContract() public {
        // MockERC20 has no receive/fallback
        uint256 id = _proposeAs(a, _single(_call(address(token), 1 ether, "")));
        _confirmAs(b, id);
        vm.prank(a);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.CallFailed.selector, uint256(0), bytes("")));
        t.execute(id);
        assertEq(address(t).balance, NATIVE_FUNDS);
    }

    function test_ProposalCreationDoesNotMoveFunds() public {
        _proposeAs(a, _single(_call(recipient, 1 ether, "")));
        assertEq(address(t).balance, NATIVE_FUNDS);
        assertEq(recipient.balance, 0);
    }
}
