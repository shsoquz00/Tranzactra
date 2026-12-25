// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {TreasuryMultisig} from "../TreasuryMultisig.sol";
import {TreasuryTestBase} from "./TreasuryMultisig.Base.t.sol";

contract TreasuryMultisigConstructorTest is TreasuryTestBase {
    function test_StoresOwnersThresholdAndMembership() public view {
        address[] memory o = t.getOwners();
        assertEq(o.length, 3);
        assertEq(o[0], a);
        assertEq(o[1], b);
        assertEq(o[2], c);
        assertEq(t.threshold(), 2);
        assertTrue(t.isOwner(a));
        assertTrue(t.isOwner(b));
        assertTrue(t.isOwner(c));
        assertFalse(t.isOwner(outsider));
        assertEq(t.proposalCount(), 0);
        assertEq(t.MAX_OWNERS(), 10);
        assertEq(t.MAX_CALLS(), 5);
    }

    function test_SingleOwnerOneOfOneAllowed() public {
        address[] memory o = new address[](1);
        o[0] = a;
        TreasuryMultisig m = new TreasuryMultisig(o, 1);
        assertEq(m.threshold(), 1);
        assertTrue(m.isOwner(a));
    }

    function test_TenOwnersAllowed() public {
        TreasuryMultisig m = new TreasuryMultisig(_makeOwners(10, 1), 10);
        assertEq(m.getOwners().length, 10);
        assertEq(m.threshold(), 10);
    }

    function test_ThresholdEqualToOwnerCountAllowed() public {
        TreasuryMultisig m = new TreasuryMultisig(_owners3(), 3);
        assertEq(m.threshold(), 3);
    }

    function test_RevertWhen_NoOwners() public {
        address[] memory o = new address[](0);
        vm.expectRevert(TreasuryMultisig.InvalidOwnerCount.selector);
        new TreasuryMultisig(o, 1);
    }

    function test_RevertWhen_ElevenOwners() public {
        address[] memory o = _makeOwners(11, 2);
        vm.expectRevert(TreasuryMultisig.InvalidOwnerCount.selector);
        new TreasuryMultisig(o, 1);
    }

    function test_RevertWhen_ThresholdZero() public {
        vm.expectRevert(TreasuryMultisig.InvalidThreshold.selector);
        new TreasuryMultisig(_owners3(), 0);
    }

    function test_RevertWhen_ThresholdAboveOwnerCount() public {
        vm.expectRevert(TreasuryMultisig.InvalidThreshold.selector);
        new TreasuryMultisig(_owners3(), 4);
    }

    function test_RevertWhen_ZeroOwnerFirst() public {
        address[] memory o = _owners3();
        o[0] = address(0);
        vm.expectRevert(TreasuryMultisig.ZeroOwner.selector);
        new TreasuryMultisig(o, 2);
    }

    function test_RevertWhen_ZeroOwnerLast() public {
        address[] memory o = _owners3();
        o[2] = address(0);
        vm.expectRevert(TreasuryMultisig.ZeroOwner.selector);
        new TreasuryMultisig(o, 2);
    }

    function test_RevertWhen_AdjacentDuplicateOwner() public {
        address[] memory o = _owners3();
        o[1] = a;
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.DuplicateOwner.selector, a));
        new TreasuryMultisig(o, 2);
    }

    function test_RevertWhen_NonAdjacentDuplicateOwner() public {
        address[] memory o = _owners3();
        o[2] = a;
        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.DuplicateOwner.selector, a));
        new TreasuryMultisig(o, 2);
    }

    function test_ReceiveAcceptsNativeAndEmitsReceived() public {
        vm.deal(outsider, 1 ether);
        vm.expectEmit(true, false, false, true, address(t));
        emit TreasuryMultisig.Received(outsider, 1 ether);
        vm.prank(outsider);
        (bool ok,) = address(t).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(t).balance, NATIVE_FUNDS + 1 ether);
    }
}
