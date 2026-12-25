// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {PredictEscrowTestBase} from "./PredictEscrow.Base.t.sol";
import {PredictEscrow} from "../PredictEscrow.sol";

contract PredictEscrowAdminTest is PredictEscrowTestBase {
    function _unauth(address who) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, who);
    }

    // ---- pause / unpause ----
    function test_Pause_ByOperator() public {
        vm.expectEmit(true, false, false, true, address(esc));
        emit PredictEscrow.PauseUpdated(operator, true);
        vm.prank(operator);
        esc.pause();
        assertTrue(esc.paused());
    }

    function test_Pause_ByOwner() public {
        vm.expectEmit(true, false, false, true, address(esc));
        emit PredictEscrow.PauseUpdated(owner, true);
        vm.prank(owner);
        esc.pause();
        assertTrue(esc.paused());
    }

    function test_Pause_StrangerReverts() public {
        vm.expectRevert(PredictEscrow.NotOperatorOrOwner.selector);
        vm.prank(stranger);
        esc.pause();
        assertFalse(esc.paused());
    }

    function test_Unpause_OnlyOwner() public {
        vm.prank(operator);
        esc.pause();
        vm.expectRevert(_unauth(operator));
        vm.prank(operator);
        esc.unpause();
        vm.expectRevert(_unauth(stranger));
        vm.prank(stranger);
        esc.unpause();
        vm.expectEmit(true, false, false, true, address(esc));
        emit PredictEscrow.PauseUpdated(owner, false);
        vm.prank(owner);
        esc.unpause();
        assertFalse(esc.paused());
    }

    function test_Pause_LockSettleClaimStillWork() public {
        _standardRound();
        vm.prank(owner);
        esc.pause();
        _lock(100);
        _settle(50);
        _claim(bob);
        assertGt(_bal(bob), 1_000_000e6);
    }

    // ---- fee withdrawal ----
    function _settledWithFees() internal {
        _standardRound();
        _lock(100);
        _settle(150); // fee = 6e6
    }

    function test_WithdrawFees_HappyPartialAndFull() public {
        _settledWithFees();
        vm.expectEmit(true, false, false, true, address(esc));
        emit PredictEscrow.FeesWithdrawn(feeTo, 2e6);
        vm.prank(owner);
        esc.withdrawFees(feeTo, 2e6);
        assertEq(_bal(feeTo), 2e6);
        assertEq(esc.accruedFees(), 4e6);
        vm.prank(owner);
        esc.withdrawFees(feeTo, 4e6);
        assertEq(_bal(feeTo), 6e6);
        assertEq(esc.accruedFees(), 0);
    }

    function test_WithdrawFees_ZeroAmountAllowed() public {
        vm.prank(owner);
        esc.withdrawFees(feeTo, 0);
        assertEq(_bal(feeTo), 0);
    }

    function test_WithdrawFees_ExceedsAccruedReverts() public {
        _settledWithFees();
        vm.expectRevert(PredictEscrow.InsufficientFees.selector);
        vm.prank(owner);
        esc.withdrawFees(feeTo, 6e6 + 1);
    }

    function test_WithdrawFees_CannotTouchStakesOrDust() public {
        _settledWithFees();
        _claim(alice);
        _claim(carol); // 1 base unit of dust remains
        vm.prank(owner);
        esc.withdrawFees(feeTo, 6e6);
        assertEq(_bal(address(esc)), 1);
        vm.expectRevert(PredictEscrow.InsufficientFees.selector);
        vm.prank(owner);
        esc.withdrawFees(feeTo, 1);
    }

    function test_WithdrawFees_OnlyOwner() public {
        _settledWithFees();
        vm.expectRevert(_unauth(operator));
        vm.prank(operator);
        esc.withdrawFees(feeTo, 1);
        vm.expectRevert(_unauth(stranger));
        vm.prank(stranger);
        esc.withdrawFees(feeTo, 1);
    }

    function test_WithdrawFees_ZeroRecipientReverts() public {
        _settledWithFees();
        vm.expectRevert(PredictEscrow.ZeroAddress.selector);
        vm.prank(owner);
        esc.withdrawFees(address(0), 1);
    }

    function test_WithdrawFees_FeesAccumulateAcrossRounds() public {
        _settledWithFees();
        // second epoch, bob UP 100 vs alice DOWN 100 -> UP wins, fee 3
        vm.warp(OPENS + 300);
        vm.prank(bob);
        esc.predict(LANE, IDX + 1, UP, 100e6);
        vm.prank(alice);
        esc.predict(LANE, IDX + 1, DOWN, 100e6);
        vm.warp(LOCKS + 300);
        vm.prank(operator);
        esc.lockRound(LANE, IDX + 1, 10);
        vm.warp(ENDS + 300);
        vm.prank(operator);
        esc.settleRound(LANE, IDX + 1, 11);
        assertEq(esc.accruedFees(), 6e6 + 3e6);
    }

    // ---- operator ----
    function test_SetOperator_HappyAndEvent() public {
        vm.expectEmit(true, true, false, true, address(esc));
        emit PredictEscrow.OperatorUpdated(operator, bob);
        vm.prank(owner);
        esc.setOperator(bob);
        assertEq(esc.operator(), bob);
    }

    function test_SetOperator_OnlyOwner() public {
        vm.expectRevert(_unauth(operator));
        vm.prank(operator);
        esc.setOperator(bob);
        vm.expectRevert(_unauth(stranger));
        vm.prank(stranger);
        esc.setOperator(bob);
    }

    function test_SetOperator_ZeroReverts() public {
        vm.expectRevert(PredictEscrow.ZeroAddress.selector);
        vm.prank(owner);
        esc.setOperator(address(0));
    }

    function test_SetOperator_OldOperatorLosesPowers() public {
        _standardRound();
        vm.prank(owner);
        esc.setOperator(bob);
        vm.warp(LOCKS);
        vm.expectRevert(PredictEscrow.NotOperator.selector);
        vm.prank(operator);
        esc.lockRound(LANE, IDX, 100);
        vm.expectRevert(PredictEscrow.NotOperatorOrOwner.selector);
        vm.prank(operator);
        esc.pause();
        vm.prank(bob);
        esc.lockRound(LANE, IDX, 100);
        assertEq(_round().entryPrice, 100);
    }

    // ---- ownership ----
    function test_RenounceOwnership_AlwaysReverts() public {
        vm.expectRevert(PredictEscrow.RenounceDisabled.selector);
        vm.prank(owner);
        esc.renounceOwnership();
        assertEq(esc.owner(), owner);
        vm.expectRevert(_unauth(stranger));
        vm.prank(stranger);
        esc.renounceOwnership();
    }

    function test_Ownable2Step_TransferAndAccept() public {
        vm.prank(owner);
        esc.transferOwnership(alice);
        assertEq(esc.owner(), owner);
        assertEq(esc.pendingOwner(), alice);
        // old owner keeps powers until acceptance
        vm.prank(owner);
        esc.pause();
        vm.expectRevert(_unauth(stranger));
        vm.prank(stranger);
        esc.acceptOwnership();
        vm.prank(alice);
        esc.acceptOwnership();
        assertEq(esc.owner(), alice);
        assertEq(esc.pendingOwner(), address(0));
        vm.expectRevert(_unauth(owner));
        vm.prank(owner);
        esc.unpause();
        vm.prank(alice);
        esc.unpause();
        assertFalse(esc.paused());
    }

    function test_Ownable2Step_OnlyOwnerCanStartTransfer() public {
        vm.expectRevert(_unauth(stranger));
        vm.prank(stranger);
        esc.transferOwnership(stranger);
    }

    function test_RenounceStillRevertsForNewOwner() public {
        vm.prank(owner);
        esc.transferOwnership(alice);
        vm.prank(alice);
        esc.acceptOwnership();
        vm.expectRevert(PredictEscrow.RenounceDisabled.selector);
        vm.prank(alice);
        esc.renounceOwnership();
    }
}
