// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {TreasuryMultisig} from "../TreasuryMultisig.sol";
import {TreasuryFactory} from "../TreasuryFactory.sol";
import {TreasuryTestBase} from "./TreasuryMultisig.Base.t.sol";

contract TreasuryMultisigFuzzTest is TreasuryTestBase {
    function testFuzz_ValidConstructionStoresExactly(uint256 count, uint256 thr, uint256 seed) public {
        count = bound(count, 1, 10);
        thr = bound(thr, 1, count);
        address[] memory o = _makeOwners(count, seed);
        TreasuryMultisig m = new TreasuryMultisig(o, thr);
        assertEq(m.threshold(), thr);
        address[] memory got = m.getOwners();
        assertEq(got.length, count);
        for (uint256 i; i < count; ++i) {
            assertEq(got[i], o[i]);
            assertTrue(m.isOwner(o[i]));
        }
    }

    function testFuzz_RevertWhen_ThresholdOutOfRange(uint256 count, uint256 thr, uint256 seed) public {
        count = bound(count, 1, 10);
        // either zero or strictly above count
        thr = thr % 2 == 0 ? 0 : bound(thr, count + 1, type(uint256).max);
        address[] memory o = _makeOwners(count, seed);
        vm.expectRevert(TreasuryMultisig.InvalidThreshold.selector);
        new TreasuryMultisig(o, thr);
    }

    function testFuzz_RevertWhen_OwnerCountTooLarge(uint256 count, uint256 seed) public {
        count = bound(count, 11, 40);
        address[] memory o = _makeOwners(count, seed);
        vm.expectRevert(TreasuryMultisig.InvalidOwnerCount.selector);
        new TreasuryMultisig(o, 1);
    }

    function testFuzz_RevertWhen_DuplicateAtAnyPositions(uint256 count, uint256 i, uint256 j, uint256 seed) public {
        count = bound(count, 2, 10);
        i = bound(i, 0, count - 1);
        j = bound(j, 0, count - 1);
        vm.assume(i != j);
        address[] memory o = _makeOwners(count, seed);
        (uint256 first, uint256 second) = i < j ? (i, j) : (j, i);
        o[second] = o[first];
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.DuplicateOwner.selector, o[first]));
        new TreasuryMultisig(o, 1);
    }

    function testFuzz_RevertWhen_ZeroOwnerAtAnyPosition(uint256 count, uint256 pos, uint256 seed) public {
        count = bound(count, 1, 10);
        pos = bound(pos, 0, count - 1);
        address[] memory o = _makeOwners(count, seed);
        o[pos] = address(0);
        vm.expectRevert(TreasuryMultisig.ZeroOwner.selector);
        new TreasuryMultisig(o, 1);
    }

    /// @dev For any N-owner / M-threshold treasury: M-1 confirmations cannot execute, M can.
    function testFuzz_ExactThresholdBoundary(uint256 count, uint256 thr, uint256 seed, uint256 amount) public {
        count = bound(count, 1, 10);
        thr = bound(thr, 1, count);
        amount = bound(amount, 1, TOKEN_FUNDS);
        address[] memory o = _makeOwners(count, seed);
        TreasuryMultisig m = new TreasuryMultisig(o, thr);
        token.mint(address(m), TOKEN_FUNDS);

        vm.prank(o[0]);
        uint256 id = m.propose(_single(_transferCall(recipient, amount)), "fuzz");
        for (uint256 k = 1; k < thr; ++k) {
            // k confirmations so far, below threshold
            vm.prank(o[0]);
            vm.expectRevert(TreasuryMultisig.InsufficientConfirmations.selector);
            m.execute(id);
            vm.prank(o[k]);
            m.confirm(id);
        }
        assertEq(token.balanceOf(recipient), 0);

        vm.prank(o[count - 1]);
        m.execute(id);
        assertEq(token.balanceOf(recipient), amount);

        vm.prank(o[0]);
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.ProposalExecuted.selector, id));
        m.execute(id);
    }

    function testFuzz_NonOwnerRejectedEverywhere(address who, uint256 count, uint256 seed) public {
        count = bound(count, 1, 10);
        address[] memory o = _makeOwners(count, seed);
        vm.assume(who != o[0]);
        for (uint256 i = 1; i < count; ++i) {
            vm.assume(who != o[i]);
        }
        TreasuryMultisig m = new TreasuryMultisig(o, 1);
        vm.prank(o[0]);
        uint256 id = m.propose(_single(_transferCall(recipient, 1)), "x");
        TreasuryMultisig.Call[] memory calls = _single(_transferCall(recipient, 1));

        vm.startPrank(who);
        vm.expectRevert(TreasuryMultisig.NotOwner.selector);
        m.propose(calls, "x");
        vm.expectRevert(TreasuryMultisig.NotOwner.selector);
        m.confirm(id);
        vm.expectRevert(TreasuryMultisig.NotOwner.selector);
        m.revoke(id);
        vm.expectRevert(TreasuryMultisig.NotOwner.selector);
        m.execute(id);
        vm.stopPrank();
    }

    function testFuzz_NativeTransferMovesExactAmountOrFailsAtomically(uint256 amount) public {
        amount = bound(amount, 0, NATIVE_FUNDS * 2);
        uint256 id = _proposeAs(a, _single(_call(recipient, amount, "")));
        _confirmAs(b, id);
        if (amount > NATIVE_FUNDS) {
            vm.prank(a);
            vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.CallFailed.selector, uint256(0), bytes("")));
            t.execute(id);
            assertEq(address(t).balance, NATIVE_FUNDS);
            assertEq(recipient.balance, 0);
        } else {
            _executeAs(a, id);
            assertEq(address(t).balance, NATIVE_FUNDS - amount);
            assertEq(recipient.balance, amount);
        }
    }

    function testFuzz_FactoryIndexesEveryOwnerOnce(uint256 count, uint256 thr, uint256 seed) public {
        count = bound(count, 1, 10);
        thr = bound(thr, 1, count);
        TreasuryFactory f = new TreasuryFactory();
        address[] memory o = _makeOwners(count, seed);
        address tr = f.createTreasury(o, thr);
        for (uint256 i; i < count; ++i) {
            address[] memory list = f.getTreasuries(o[i]);
            assertEq(list.length, 1);
            assertEq(list[0], tr);
        }
        assertEq(TreasuryMultisig(payable(tr)).threshold(), thr);
    }
}
