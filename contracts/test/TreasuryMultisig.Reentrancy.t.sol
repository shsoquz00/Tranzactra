// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {TreasuryMultisig} from "../TreasuryMultisig.sol";
import {TreasuryTestBase} from "./TreasuryMultisig.Base.t.sol";

/// @dev Malicious target. When invoked (attack() or plain native send) it calls the treasury with `payload`.
///      If `propagate` it bubbles a failing re-entry; otherwise records the outcome and returns normally.
contract ReentrantTarget {
    address public treasury;
    bytes public payload;
    bool public propagate;
    bool public attempted;
    bool public succeeded;
    bytes public lastRet;

    function configure(address treasury_, bytes calldata payload_, bool propagate_) external {
        treasury = treasury_;
        payload = payload_;
        propagate = propagate_;
    }

    function attack() external {
        _hit();
    }

    receive() external payable {
        _hit();
    }

    function _hit() internal {
        attempted = true;
        (bool ok, bytes memory ret) = treasury.call(payload);
        succeeded = ok;
        lastRet = ret;
        if (propagate && !ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}

contract TreasuryMultisigReentrancyTest is TreasuryTestBase {
    ReentrantTarget internal evil;
    TreasuryMultisig internal m; // owners: [a, b, evil], threshold 2

    function setUp() public override {
        super.setUp();
        evil = new ReentrantTarget();
        address[] memory o = new address[](3);
        o[0] = a;
        o[1] = b;
        o[2] = address(evil);
        m = new TreasuryMultisig(o, 2);
        token.mint(address(m), TOKEN_FUNDS);
        vm.deal(address(m), NATIVE_FUNDS);
    }

    /// @dev Proposal #id proposed by `evil` (so it may cancel), calls evil.attack() then pays 10e6 to recipient.
    function _proposeAttack() internal returns (uint256 id) {
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](2);
        calls[0] = _call(address(evil), 0, abi.encodeCall(evil.attack, ()));
        calls[1] = _call(address(token), 0, abi.encodeCall(token.transfer, (recipient, 10e6)));
        vm.prank(address(evil));
        id = m.propose(calls, "attack");
        vm.prank(b);
        m.confirm(id);
    }

    function _assertSwallowedWith(bytes memory expectedErr, uint256 id) internal view {
        assertTrue(evil.attempted());
        assertFalse(evil.succeeded());
        assertEq(evil.lastRet(), expectedErr);
        (, bool executed,,,,,) = m.getProposal(id);
        assertTrue(executed);
        assertEq(token.balanceOf(recipient), 10e6, "paid exactly once");
    }

    function test_ReenterExecuteSameProposalBlocked() public {
        uint256 id = _proposeAttack();
        evil.configure(address(m), abi.encodeCall(m.execute, (id)), false);
        vm.prank(a);
        m.execute(id);
        _assertSwallowedWith(abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector), id);
    }

    function test_ReenterExecuteOtherProposalBlocked() public {
        // pending, fully confirmed second proposal must not be executable mid-execution
        vm.prank(a);
        uint256 other = m.propose(_single(_transferCall(recipient, 500e6)), "other");
        vm.prank(b);
        m.confirm(other);

        uint256 id = _proposeAttack();
        evil.configure(address(m), abi.encodeCall(m.execute, (other)), false);
        vm.prank(a);
        m.execute(id);
        _assertSwallowedWith(abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector), id);
        (, bool otherExecuted,,,,,) = m.getProposal(other);
        assertFalse(otherExecuted);
    }

    function test_ReenterConfirmRejectedBecauseExecuted() public {
        uint256 id = _proposeAttack();
        evil.configure(address(m), abi.encodeCall(m.confirm, (id)), false);
        vm.prank(a);
        m.execute(id);
        _assertSwallowedWith(abi.encodeWithSelector(TreasuryMultisig.ProposalExecuted.selector, id), id);
        (,,,, uint32 confs,,) = m.getProposal(id);
        assertEq(confs, 2, "confirmation count untouched");
    }

    function test_ReenterRevokeRejectedBecauseExecuted() public {
        uint256 id = _proposeAttack();
        evil.configure(address(m), abi.encodeCall(m.revoke, (id)), false);
        vm.prank(a);
        m.execute(id);
        _assertSwallowedWith(abi.encodeWithSelector(TreasuryMultisig.ProposalExecuted.selector, id), id);
        (,,,, uint32 confs,,) = m.getProposal(id);
        assertEq(confs, 2, "confirmation count untouched");
    }

    function test_ReenterCancelRejectedBecauseExecuted() public {
        uint256 id = _proposeAttack();
        evil.configure(address(m), abi.encodeCall(m.cancel, (id)), false);
        vm.prank(a);
        m.execute(id);
        _assertSwallowedWith(abi.encodeWithSelector(TreasuryMultisig.ProposalExecuted.selector, id), id);
        (, , bool cancelled,,,,) = m.getProposal(id);
        assertFalse(cancelled);
    }

    function test_PropagatedReentryRevertsWholeExecuteWithCallFailed() public {
        uint256 id = _proposeAttack();
        evil.configure(address(m), abi.encodeCall(m.execute, (id)), true);
        vm.prank(a);
        vm.expectRevert(
            abi.encodeWithSelector(
                TreasuryMultisig.CallFailed.selector,
                uint256(0),
                abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector)
            )
        );
        m.execute(id);
        (, bool executed,,,,,) = m.getProposal(id);
        assertFalse(executed);
        assertEq(token.balanceOf(recipient), 0);
    }

    function test_ReentryFromNativeReceiveBlocked() public {
        TreasuryMultisig.Call[] memory calls = _single(_call(address(evil), 1 ether, ""));
        vm.prank(a);
        uint256 id = m.propose(calls, "pay evil");
        vm.prank(b);
        m.confirm(id);
        evil.configure(address(m), abi.encodeCall(m.execute, (id)), false);
        vm.prank(a);
        m.execute(id);

        assertEq(address(evil).balance, 1 ether, "paid exactly once");
        assertFalse(evil.succeeded());
        assertEq(evil.lastRet(), abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector));
        assertEq(address(m).balance, NATIVE_FUNDS - 1 ether);
    }

    function test_ReentrantProposeDuringExecuteIsAllowedButDoesNotMoveFunds() public {
        // propose() is intentionally not nonReentrant; a new proposal needs its own approvals.
        uint256 id = _proposeAttack();
        evil.configure(
            address(m), abi.encodeCall(m.propose, (_single(_transferCall(address(evil), 900e6)), "sneaky")), false
        );
        vm.prank(a);
        m.execute(id);

        assertTrue(evil.succeeded());
        assertEq(m.proposalCount(), 2);
        (, bool newExecuted,,, uint32 confs,,) = m.getProposal(1);
        assertFalse(newExecuted);
        assertEq(confs, 1);
        assertEq(token.balanceOf(address(evil)), 0);
        // cannot be executed with the evil owner's single confirmation
        vm.prank(address(evil));
        vm.expectRevert(TreasuryMultisig.InsufficientConfirmations.selector);
        m.execute(1);
    }

    function test_NonOwnerMaliciousTargetCannotReenter() public {
        ReentrantTarget stranger = new ReentrantTarget();
        TreasuryMultisig.Call[] memory calls = _single(_call(address(stranger), 0, abi.encodeCall(stranger.attack, ())));
        vm.prank(a);
        uint256 id = m.propose(calls, "stranger");
        vm.prank(b);
        m.confirm(id);
        stranger.configure(address(m), abi.encodeCall(m.execute, (id)), false);
        vm.prank(a);
        m.execute(id);
        assertTrue(stranger.attempted());
        assertFalse(stranger.succeeded());
        assertEq(stranger.lastRet(), abi.encodeWithSelector(TreasuryMultisig.NotOwner.selector));
    }
}
