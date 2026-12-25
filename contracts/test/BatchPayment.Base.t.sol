// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BatchPayment} from "../BatchPayment.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";
import {BlocklistToken} from "../test-helpers/BatchPaymentMocks.sol";

abstract contract BatchPaymentTestBase is Test {
    BatchPayment internal batch;
    MockERC20 internal usdc;
    BlocklistToken internal blk;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal dave = makeAddr("dave");

    uint256 internal constant ONE = 1e6; // 1.000000 USDC
    uint256 internal constant FUNDS = 1_000_000e6;

    function setUp() public virtual {
        batch = new BatchPayment();
        usdc = new MockERC20();
        blk = new BlocklistToken();

        usdc.mint(alice, FUNDS);
        blk.mint(alice, FUNDS);
        vm.startPrank(alice);
        usdc.approve(address(batch), type(uint256).max);
        blk.approve(address(batch), type(uint256).max);
        vm.stopPrank();
    }

    function _r1(address a) internal pure returns (address[] memory r) {
        r = new address[](1);
        r[0] = a;
    }

    function _r2(address a, address b) internal pure returns (address[] memory r) {
        r = new address[](2);
        r[0] = a;
        r[1] = b;
    }

    function _r3(address a, address b, address c) internal pure returns (address[] memory r) {
        r = new address[](3);
        r[0] = a;
        r[1] = b;
        r[2] = c;
    }

    function _a1(uint256 a) internal pure returns (uint256[] memory r) {
        r = new uint256[](1);
        r[0] = a;
    }

    function _a2(uint256 a, uint256 b) internal pure returns (uint256[] memory r) {
        r = new uint256[](2);
        r[0] = a;
        r[1] = b;
    }

    function _a3(uint256 a, uint256 b, uint256 c) internal pure returns (uint256[] memory r) {
        r = new uint256[](3);
        r[0] = a;
        r[1] = b;
        r[2] = c;
    }

    /// @dev n distinct, non-precompile recipients.
    function _recips(uint256 n) internal pure returns (address[] memory r) {
        r = new address[](n);
        for (uint256 i = 0; i < n; i++) {
            r[i] = address(uint160(0x100000 + i));
        }
    }

    function _uniform(uint256 n, uint256 amt) internal pure returns (uint256[] memory a) {
        a = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            a[i] = amt;
        }
    }

    function _send(IERC20 t, address[] memory r, uint256[] memory a, bool skip)
        internal
        returns (uint256 total, uint256 paid)
    {
        vm.prank(alice);
        return batch.batchTransfer(t, r, a, skip);
    }
}
