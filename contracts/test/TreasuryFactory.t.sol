// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {TreasuryFactory} from "../TreasuryFactory.sol";
import {TreasuryMultisig} from "../TreasuryMultisig.sol";

contract TreasuryFactoryTest is Test {
    TreasuryFactory internal f;
    address internal a = makeAddr("a");
    address internal b = makeAddr("b");
    address internal c = makeAddr("c");
    address internal d = makeAddr("d");
    address internal creator = makeAddr("creator");

    function setUp() public {
        f = new TreasuryFactory();
    }

    function _arr(address x, address y, address z) internal pure returns (address[] memory o) {
        o = new address[](3);
        o[0] = x;
        o[1] = y;
        o[2] = z;
    }

    function test_CreateTreasuryDeploysConfiguredMultisig() public {
        vm.prank(creator);
        address tr = f.createTreasury(_arr(a, b, c), 2);
        assertGt(tr.code.length, 0);
        TreasuryMultisig m = TreasuryMultisig(payable(tr));
        assertEq(m.threshold(), 2);
        address[] memory o = m.getOwners();
        assertEq(o.length, 3);
        assertEq(o[0], a);
        assertEq(o[1], b);
        assertEq(o[2], c);
        assertFalse(m.isOwner(creator));
        assertFalse(m.isOwner(address(f)));
    }

    function test_CreateTreasuryEmitsEvent() public {
        address[] memory o = _arr(a, b, c);
        address predicted = vm.computeCreateAddress(address(f), vm.getNonce(address(f)));
        vm.expectEmit(true, true, false, true, address(f));
        emit TreasuryFactory.TreasuryCreated(predicted, creator, 2, o);
        vm.prank(creator);
        address tr = f.createTreasury(o, 2);
        assertEq(tr, predicted);
    }

    function test_GetTreasuriesIndexesEveryOwner() public {
        address tr = f.createTreasury(_arr(a, b, c), 2);
        for (uint256 i; i < 3; ++i) {
            address who = i == 0 ? a : i == 1 ? b : c;
            address[] memory list = f.getTreasuries(who);
            assertEq(list.length, 1);
            assertEq(list[0], tr);
        }
        assertEq(f.getTreasuries(d).length, 0);
        assertEq(f.getTreasuries(creator).length, 0);
    }

    function test_GetTreasuriesPreservesCreationOrderPerOwner() public {
        address t0 = f.createTreasury(_arr(a, b, c), 2);
        address[] memory two = new address[](2);
        two[0] = b;
        two[1] = d;
        address t1 = f.createTreasury(two, 1);
        address t2 = f.createTreasury(_arr(c, b, a), 3);

        assertNotEq(t0, t1);
        assertNotEq(t1, t2);

        address[] memory la = f.getTreasuries(a);
        assertEq(la.length, 2);
        assertEq(la[0], t0);
        assertEq(la[1], t2);

        address[] memory lb = f.getTreasuries(b);
        assertEq(lb.length, 3);
        assertEq(lb[0], t0);
        assertEq(lb[1], t1);
        assertEq(lb[2], t2);

        address[] memory ld = f.getTreasuries(d);
        assertEq(ld.length, 1);
        assertEq(ld[0], t1);

        address[] memory lc = f.getTreasuries(c);
        assertEq(lc.length, 2);
        assertEq(lc[0], t0);
        assertEq(lc[1], t2);
    }

    function test_SameConfigTwiceYieldsDistinctTreasuries() public {
        address t0 = f.createTreasury(_arr(a, b, c), 2);
        address t1 = f.createTreasury(_arr(a, b, c), 2);
        assertNotEq(t0, t1);
        assertEq(f.getTreasuries(a).length, 2);
    }

    function test_CreatorNotOwnerIsNotIndexed() public {
        vm.prank(creator);
        f.createTreasury(_arr(a, b, c), 2);
        assertEq(f.getTreasuries(creator).length, 0);
    }

    function test_CreatedTreasuryIsFunctional() public {
        address tr = f.createTreasury(_arr(a, b, c), 2);
        TreasuryMultisig m = TreasuryMultisig(payable(tr));
        vm.deal(tr, 1 ether);
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](1);
        calls[0] = TreasuryMultisig.Call({target: d, value: 1 ether, data: ""});
        vm.prank(a);
        uint256 id = m.propose(calls, "pay d");
        vm.prank(b);
        m.confirm(id);
        vm.prank(c);
        m.execute(id);
        assertEq(d.balance, 1 ether);
    }

    function test_RevertWhen_InvalidConfigAndNothingIndexed() public {
        address[] memory empty = new address[](0);
        vm.expectRevert(TreasuryMultisig.InvalidOwnerCount.selector);
        f.createTreasury(empty, 1);

        vm.expectRevert(TreasuryMultisig.InvalidThreshold.selector);
        f.createTreasury(_arr(a, b, c), 0);

        vm.expectRevert(TreasuryMultisig.InvalidThreshold.selector);
        f.createTreasury(_arr(a, b, c), 4);

        vm.expectRevert(TreasuryMultisig.ZeroOwner.selector);
        f.createTreasury(_arr(a, address(0), c), 2);

        vm.expectRevert(abi.encodeWithSelector(TreasuryMultisig.DuplicateOwner.selector, a));
        f.createTreasury(_arr(a, b, a), 2);

        assertEq(f.getTreasuries(a).length, 0);
        assertEq(f.getTreasuries(b).length, 0);
        assertEq(f.getTreasuries(c).length, 0);
    }

    function test_RevertWhen_ElevenOwners() public {
        address[] memory o = new address[](11);
        for (uint256 i; i < 11; ++i) {
            o[i] = address(uint160(0x1000 + i));
        }
        vm.expectRevert(TreasuryMultisig.InvalidOwnerCount.selector);
        f.createTreasury(o, 1);
        assertEq(f.getTreasuries(o[0]).length, 0);
    }
}
