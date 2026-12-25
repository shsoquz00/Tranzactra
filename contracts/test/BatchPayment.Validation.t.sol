// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {stdError} from "forge-std/Test.sol";
import {BatchPayment} from "../BatchPayment.sol";
import {BatchPaymentTestBase} from "./BatchPayment.Base.t.sol";

contract BatchPaymentValidationTest is BatchPaymentTestBase {
    function test_MaxRecipientsConstantIs100() public view {
        assertEq(batch.MAX_RECIPIENTS(), 100);
    }

    function test_RevertWhen_EmptyBatch() public {
        address[] memory r = new address[](0);
        uint256[] memory a = new uint256[](0);
        vm.expectRevert(BatchPayment.EmptyBatch.selector);
        _send(usdc, r, a, false);
    }

    function test_RevertWhen_EmptyBatch_SkipFailed() public {
        vm.expectRevert(BatchPayment.EmptyBatch.selector);
        _send(usdc, new address[](0), new uint256[](0), true);
    }

    function test_RevertWhen_LengthMismatch_MoreRecipients() public {
        vm.expectRevert(BatchPayment.LengthMismatch.selector);
        _send(usdc, _r2(bob, carol), _a1(ONE), false);
    }

    function test_RevertWhen_LengthMismatch_MoreAmounts() public {
        vm.expectRevert(BatchPayment.LengthMismatch.selector);
        _send(usdc, _r1(bob), _a2(ONE, ONE), true);
    }

    function test_RevertWhen_RecipientsNonEmptyAmountsEmpty() public {
        vm.expectRevert(BatchPayment.LengthMismatch.selector);
        _send(usdc, _r1(bob), new uint256[](0), false);
    }

    function test_RevertWhen_TooManyRecipients() public {
        vm.expectRevert(BatchPayment.TooManyRecipients.selector);
        _send(usdc, _recips(101), _uniform(101, ONE), false);
    }

    function test_RevertWhen_TooManyRecipients_SkipFailed() public {
        vm.expectRevert(BatchPayment.TooManyRecipients.selector);
        _send(usdc, _recips(101), _uniform(101, ONE), true);
    }

    function test_ExactlyMaxRecipientsSucceeds() public {
        (uint256 total, uint256 paid) = _send(usdc, _recips(100), _uniform(100, ONE), false);
        assertEq(total, 100 * ONE);
        assertEq(paid, 100);
    }

    function test_RevertWhen_ZeroAddressToken() public {
        vm.expectRevert(BatchPayment.ZeroAddressToken.selector);
        _send(IERC20(address(0)), _r1(bob), _a1(ONE), false);
    }

    function test_RevertWhen_ZeroAddressToken_SkipFailed() public {
        vm.expectRevert(BatchPayment.ZeroAddressToken.selector);
        _send(IERC20(address(0)), _r1(bob), _a1(ONE), true);
    }

    function test_RevertWhen_ZeroRecipient() public {
        vm.expectRevert(BatchPayment.ZeroAddressRecipient.selector);
        _send(usdc, _r1(address(0)), _a1(ONE), false);
    }

    function test_RevertWhen_RecipientIsContract() public {
        vm.expectRevert(BatchPayment.ZeroAddressRecipient.selector);
        _send(usdc, _r1(address(batch)), _a1(ONE), false);
    }

    function test_RevertWhen_ZeroRecipient_SkipFailedDoesNotSkipValidation() public {
        vm.expectRevert(BatchPayment.ZeroAddressRecipient.selector);
        _send(usdc, _r2(bob, address(0)), _a2(ONE, ONE), true);
    }

    function test_RevertWhen_RecipientIsContract_SkipFailedDoesNotSkipValidation() public {
        vm.expectRevert(BatchPayment.ZeroAddressRecipient.selector);
        _send(usdc, _r2(bob, address(batch)), _a2(ONE, ONE), true);
    }

    function test_RevertWhen_ZeroAmount() public {
        vm.expectRevert(BatchPayment.ZeroAmount.selector);
        _send(usdc, _r1(bob), _a1(0), false);
    }

    function test_RevertWhen_ZeroAmount_SkipFailedDoesNotSkipValidation() public {
        vm.expectRevert(BatchPayment.ZeroAmount.selector);
        _send(usdc, _r2(bob, carol), _a2(ONE, 0), true);
    }

    function test_LateValidationFailureRollsBackEarlierTransfers() public {
        uint256 aliceBefore = usdc.balanceOf(alice);
        vm.expectRevert(BatchPayment.ZeroAmount.selector);
        _send(usdc, _r3(bob, carol, dave), _a3(ONE, ONE, 0), false);
        assertEq(usdc.balanceOf(alice), aliceBefore);
        assertEq(usdc.balanceOf(bob), 0);
        assertEq(usdc.balanceOf(carol), 0);
    }

    function test_LateValidationFailureRollsBackEarlierTransfers_SkipFailed() public {
        uint256 aliceBefore = usdc.balanceOf(alice);
        vm.expectRevert(BatchPayment.ZeroAddressRecipient.selector);
        _send(usdc, _r3(bob, carol, address(0)), _a3(ONE, ONE, ONE), true);
        assertEq(usdc.balanceOf(alice), aliceBefore);
        assertEq(usdc.balanceOf(bob), 0);
    }

    function test_ValidationPrecedence_EmptyBeforeZeroToken() public {
        vm.expectRevert(BatchPayment.EmptyBatch.selector);
        _send(IERC20(address(0)), new address[](0), new uint256[](0), false);
    }

    function test_ValidationPrecedence_MismatchBeforeTooMany() public {
        vm.expectRevert(BatchPayment.LengthMismatch.selector);
        _send(usdc, _recips(101), _uniform(100, ONE), false);
    }

    function test_RevertWhen_TotalOverflows() public {
        usdc.mint(alice, type(uint256).max - usdc.balanceOf(alice)); // alice holds max
        vm.prank(alice);
        usdc.approve(address(batch), type(uint256).max);
        vm.expectRevert(stdError.arithmeticError);
        _send(usdc, _r2(bob, carol), _a2(type(uint256).max, 1), false);
    }
}
