// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {BatchPayment} from "../BatchPayment.sol";
import {BatchPaymentTestBase} from "./BatchPayment.Base.t.sol";

contract BatchPaymentFuzzTest is BatchPaymentTestBase {
    /// @dev amount in 6-decimal base units: 1 base unit .. 1,000,000.999999 USDC.
    function _amt(uint256 seed, uint256 i) internal pure returns (uint256) {
        uint256 r = uint256(keccak256(abi.encode(seed, i)));
        uint256 whole = (r >> 128) % 10_000; // whole USDC (100 * < 10k stays within FUNDS)
        uint256 frac = r % 1e6; // sub-unit micro USDC
        uint256 amt = whole * 1e6 + frac;
        return amt == 0 ? 1 : amt;
    }

    function _amts(uint256 n, uint256 seed) internal pure returns (uint256[] memory a, uint256 sum) {
        a = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            a[i] = _amt(seed, i);
            sum += a[i];
        }
    }

    function testFuzz_SingleTransfer(uint256 amount) public {
        amount = bound(amount, 1, FUNDS);
        (uint256 total, uint256 paid) = _send(usdc, _r1(bob), _a1(amount), false);
        assertEq(total, amount);
        assertEq(paid, 1);
        assertEq(usdc.balanceOf(bob), amount);
        assertEq(usdc.balanceOf(alice), FUNDS - amount);
        assertEq(usdc.balanceOf(address(batch)), 0);
    }

    function testFuzz_Atomic_ManyRecipients(uint256 n, uint256 seed) public {
        n = bound(n, 1, 100);
        address[] memory r = _recips(n);
        (uint256[] memory a, uint256 sum) = _amts(n, seed);
        vm.expectEmit(true, true, false, true, address(batch));
        emit BatchPayment.BatchSent(alice, address(usdc), n, n, sum);
        (uint256 total, uint256 paid) = _send(usdc, r, a, false);
        assertEq(total, sum);
        assertEq(paid, n);
        for (uint256 i = 0; i < n; i++) {
            assertEq(usdc.balanceOf(r[i]), a[i]);
        }
        assertEq(usdc.balanceOf(alice), FUNDS - sum);
        assertEq(usdc.balanceOf(address(batch)), 0);
    }

    function testFuzz_Skip_BlockedMask(uint256 n, uint256 seed, uint256 mask) public {
        n = bound(n, 1, 100);
        address[] memory r = _recips(n);
        (uint256[] memory a,) = _amts(n, seed);
        uint256 expTotal;
        uint256 expPaid;
        for (uint256 i = 0; i < n; i++) {
            if ((mask >> (i % 256)) & 1 == 1) {
                blk.setBlocked(r[i], true);
            } else {
                expTotal += a[i];
                expPaid++;
            }
        }
        (uint256 total, uint256 paid) = _send(blk, r, a, true);
        assertEq(total, expTotal);
        assertEq(paid, expPaid);
        assertEq(blk.balanceOf(alice), FUNDS - expTotal);
        assertEq(blk.balanceOf(address(batch)), 0);
        for (uint256 i = 0; i < n; i++) {
            assertEq(blk.balanceOf(r[i]), blk.blocked(r[i]) ? 0 : a[i]);
        }
    }

    function testFuzz_Atomic_AnyBlockedRecipientRevertsAll(uint256 n, uint256 seed, uint256 badIdx) public {
        n = bound(n, 1, 100);
        badIdx = bound(badIdx, 0, n - 1);
        address[] memory r = _recips(n);
        (uint256[] memory a,) = _amts(n, seed);
        blk.setBlocked(r[badIdx], true);
        vm.expectRevert(abi.encodeWithSignature("Blocked(address)", r[badIdx]));
        _send(blk, r, a, false);
        assertEq(blk.balanceOf(alice), FUNDS);
        for (uint256 i = 0; i < n; i++) {
            assertEq(blk.balanceOf(r[i]), 0);
        }
    }

    function testFuzz_Skip_AllowanceCapPaysPrefix(uint256 n, uint256 seed, uint256 allowance) public {
        n = bound(n, 1, 100);
        address[] memory r = _recips(n);
        (uint256[] memory a, uint256 sum) = _amts(n, seed);
        allowance = bound(allowance, 0, sum);
        vm.prank(alice);
        usdc.approve(address(batch), allowance);

        // Reference model: each entry is paid iff the remaining allowance covers it.
        uint256 remaining = allowance;
        uint256 expTotal;
        uint256 expPaid;
        for (uint256 i = 0; i < n; i++) {
            if (a[i] <= remaining) {
                remaining -= a[i];
                expTotal += a[i];
                expPaid++;
            }
        }
        (uint256 total, uint256 paid) = _send(usdc, r, a, true);
        assertEq(total, expTotal);
        assertEq(paid, expPaid);
        assertEq(usdc.allowance(alice, address(batch)), remaining);
        assertEq(usdc.balanceOf(alice), FUNDS - expTotal);
    }

    function testFuzz_Atomic_UnderApprovedRevertsAll(uint256 n, uint256 seed, uint256 shortBy) public {
        n = bound(n, 1, 100);
        address[] memory r = _recips(n);
        (uint256[] memory a, uint256 sum) = _amts(n, seed);
        shortBy = bound(shortBy, 1, sum);
        vm.prank(alice);
        usdc.approve(address(batch), sum - shortBy);
        vm.expectRevert();
        _send(usdc, r, a, false);
        assertEq(usdc.balanceOf(alice), FUNDS);
        assertEq(usdc.balanceOf(r[0]), 0);
    }

    function testFuzz_TooManyRecipientsAlwaysReverts(uint256 n) public {
        n = bound(n, 101, 300);
        vm.expectRevert(BatchPayment.TooManyRecipients.selector);
        _send(usdc, _recips(n), _uniform(n, 1), false);
    }

    function testFuzz_LengthMismatchAlwaysReverts(uint256 nr, uint256 na) public {
        nr = bound(nr, 1, 100);
        na = bound(na, 0, 100);
        vm.assume(nr != na);
        vm.expectRevert(BatchPayment.LengthMismatch.selector);
        _send(usdc, _recips(nr), _uniform(na, 1), false);
    }
}
