// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";

contract LaunchpadAdminTest is LaunchpadTestBase {
    function _notOwner(address who) internal {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, who));
    }

    // -------------------------------------------------------- setFeeRecipient

    function test_SetFeeRecipient_UpdatesAndEmits() public {
        address r = makeAddr("newRecipient");
        vm.expectEmit(true, true, false, true, address(lp));
        emit MemeLaunchpad.FeeRecipientUpdated(feeRecipient, r);
        vm.prank(owner);
        lp.setFeeRecipient(r);
        assertEq(lp.feeRecipient(), r);
    }

    function test_SetFeeRecipient_RevertsZeroAndSelf() public {
        vm.startPrank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.InvalidAddress.selector, bytes32("feeRecipient"), address(0))
        );
        lp.setFeeRecipient(address(0));
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.InvalidAddress.selector, bytes32("feeRecipient"), address(lp))
        );
        lp.setFeeRecipient(address(lp));
        vm.stopPrank();
    }

    function test_SetFeeRecipient_RevertsNonOwner() public {
        _notOwner(alice);
        vm.prank(alice);
        lp.setFeeRecipient(alice);
    }

    // ------------------------------------------------------ setLaunchesPaused

    function test_SetLaunchesPaused_UpdatesAndEmits() public {
        vm.expectEmit(false, false, false, true, address(lp));
        emit MemeLaunchpad.LaunchesPausedUpdated(true);
        vm.prank(owner);
        lp.setLaunchesPaused(true);
        assertTrue(lp.launchesPaused());

        vm.expectEmit(false, false, false, true, address(lp));
        emit MemeLaunchpad.LaunchesPausedUpdated(false);
        vm.prank(owner);
        lp.setLaunchesPaused(false);
        assertFalse(lp.launchesPaused());
    }

    function test_SetLaunchesPaused_RevertsNonOwner() public {
        _notOwner(alice);
        vm.prank(alice);
        lp.setLaunchesPaused(true);
    }

    // ------------------------------------------------------------ setCreateFee

    function test_SetCreateFee_UpdatesAndEmits() public {
        vm.expectEmit(false, false, false, true, address(lp));
        emit MemeLaunchpad.CreateFeeUpdated(CREATE_FEE, 7e6);
        vm.prank(owner);
        lp.setCreateFee(7e6);
        assertEq(lp.createFee(), 7e6);
    }

    function test_SetCreateFee_ZeroAllowed() public {
        vm.prank(owner);
        lp.setCreateFee(0);
        assertEq(lp.createFee(), 0);
    }

    function test_SetCreateFee_RevertsNonOwner() public {
        _notOwner(alice);
        vm.prank(alice);
        lp.setCreateFee(0);
    }

    // ------------------------------------------------------------ trade fee

    function test_SetTradeFeeBps_UpdatesAndEmits() public {
        vm.expectEmit(false, false, false, true, address(lp));
        emit MemeLaunchpad.TradeFeeBpsUpdated(TRADE_BPS, 300);
        vm.prank(owner);
        lp.setTradeFeeBps(300);
        assertEq(lp.tradeFeeBps(), 300);
    }

    function test_SetTradeFeeBps_RevertsAboveMax() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.InvalidParameter.selector, bytes32("tradeFeeBps"), 301));
        lp.setTradeFeeBps(301);
    }

    function test_SetTradeFeeBps_RevertsNonOwner() public {
        _notOwner(alice);
        vm.prank(alice);
        lp.setTradeFeeBps(1);
    }

    function test_SetGraduationFeeBps_UpdatesAndEmits() public {
        vm.expectEmit(false, false, false, true, address(lp));
        emit MemeLaunchpad.GraduationFeeBpsUpdated(GRAD_BPS, 500);
        vm.prank(owner);
        lp.setGraduationFeeBps(500);
        assertEq(lp.graduationFeeBps(), 500);
    }

    function test_SetGraduationFeeBps_RevertsAboveMax() public {
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.InvalidParameter.selector, bytes32("graduationFeeBps"), 501)
        );
        lp.setGraduationFeeBps(501);
    }

    function test_SetGraduationFeeBps_RevertsNonOwner() public {
        _notOwner(alice);
        vm.prank(alice);
        lp.setGraduationFeeBps(1);
    }

    // ----------------------------------------------------------- withdrawFees

    function _accrueFees() internal returns (address t) {
        t = _newToken(creator, 0);
        skip(WINDOW);
        _buyAs(alice, t, 100e6);
    }

    function test_WithdrawFees_PaysRecipientAndClearsAccrual() public {
        _accrueFees();
        uint256 accrued = lp.accruedFees();
        assertEq(accrued, CREATE_FEE + 1e6);
        uint256 lpBal = usdc.balanceOf(address(lp));

        vm.expectEmit(true, false, false, true, address(lp));
        emit MemeLaunchpad.FeesWithdrawn(feeRecipient, accrued);
        vm.prank(carol); // anyone may trigger it
        lp.withdrawFees();

        assertEq(usdc.balanceOf(feeRecipient), accrued);
        assertEq(usdc.balanceOf(carol), FUND, "caller gets nothing");
        assertEq(lp.accruedFees(), 0);
        assertEq(usdc.balanceOf(address(lp)), lpBal - accrued);
        assertGe(usdc.balanceOf(address(lp)), lp.totalCurveUsdc() + lp.totalPoolUsdc());
    }

    function test_WithdrawFees_SecondCallPaysNothing() public {
        _accrueFees();
        lp.withdrawFees();
        uint256 recv = usdc.balanceOf(feeRecipient);
        vm.expectEmit(true, false, false, true, address(lp));
        emit MemeLaunchpad.FeesWithdrawn(feeRecipient, 0);
        lp.withdrawFees();
        assertEq(usdc.balanceOf(feeRecipient), recv);
    }

    function test_WithdrawFees_WithNothingAccruedIsHarmless() public {
        lp.withdrawFees();
        assertEq(usdc.balanceOf(feeRecipient), 0);
    }

    function test_WithdrawFees_DoesNotTouchCurveReserves() public {
        address t = _accrueFees();
        uint256 reserve = lp.curveOf(t).usdcReserve;
        lp.withdrawFees();
        assertEq(lp.curveOf(t).usdcReserve, reserve);
        assertEq(usdc.balanceOf(address(lp)), reserve);
    }

    function test_WithdrawFees_PaysTheCurrentRecipientIncludingPreviouslyAccrued() public {
        _accrueFees();
        uint256 accrued = lp.accruedFees();
        address r = makeAddr("newRecipient");
        vm.prank(owner);
        lp.setFeeRecipient(r);
        lp.withdrawFees();
        assertEq(usdc.balanceOf(r), accrued);
        assertEq(usdc.balanceOf(feeRecipient), 0);
    }

    function test_WithdrawFees_IncludesGraduationFee() public {
        address t = _newToken(creator, 0);
        _graduate(t, bob);
        // accruedFees = create fee + all trade fees + graduation fee; pool and curve untouched.
        uint256 accrued = lp.accruedFees();
        uint256 pool = lp.totalPoolUsdc();
        lp.withdrawFees();
        assertEq(usdc.balanceOf(feeRecipient), accrued);
        assertEq(usdc.balanceOf(address(lp)), pool);
    }

    // ---------------------------------------------------------- ownership

    function test_TransferOwnership_IsTwoStep() public {
        vm.expectEmit(true, true, false, true, address(lp));
        emit Ownable2Step.OwnershipTransferStarted(owner, alice);
        vm.prank(owner);
        lp.transferOwnership(alice);
        assertEq(lp.owner(), owner, "owner unchanged until acceptance");
        assertEq(lp.pendingOwner(), alice);

        // Pending owner has no powers yet; old owner still has them.
        _notOwner(alice);
        vm.prank(alice);
        lp.setCreateFee(0);
        vm.prank(owner);
        lp.setCreateFee(2e6);

        vm.expectEmit(true, true, false, true, address(lp));
        emit Ownable.OwnershipTransferred(owner, alice);
        vm.prank(alice);
        lp.acceptOwnership();
        assertEq(lp.owner(), alice);
        assertEq(lp.pendingOwner(), address(0));

        vm.prank(alice);
        lp.setCreateFee(3e6);
        _notOwner(owner);
        vm.prank(owner);
        lp.setCreateFee(0);
    }

    function test_TransferOwnership_RevertsNonOwner() public {
        _notOwner(alice);
        vm.prank(alice);
        lp.transferOwnership(alice);
    }

    function test_AcceptOwnership_RevertsForNonPending() public {
        vm.prank(owner);
        lp.transferOwnership(alice);
        _notOwner(bob);
        vm.prank(bob);
        lp.acceptOwnership();
    }

    function test_TransferOwnership_CanBeOverwrittenBeforeAcceptance() public {
        vm.startPrank(owner);
        lp.transferOwnership(alice);
        lp.transferOwnership(bob);
        vm.stopPrank();
        _notOwner(alice);
        vm.prank(alice);
        lp.acceptOwnership();
        vm.prank(bob);
        lp.acceptOwnership();
        assertEq(lp.owner(), bob);
    }

    function test_RenounceOwnership_RemovesAdminButNotTrading() public {
        vm.expectEmit(true, true, false, true, address(lp));
        emit Ownable.OwnershipTransferred(owner, address(0));
        vm.prank(owner);
        lp.renounceOwnership();
        assertEq(lp.owner(), address(0));

        _notOwner(owner);
        vm.prank(owner);
        lp.setLaunchesPaused(true);

        address t = _newToken(creator, 0);
        skip(WINDOW);
        (, uint256 out) = _buyAs(alice, t, 10e6);
        assertGt(_sellAs(alice, t, out), 0);
        lp.withdrawFees();
    }

    function test_RenounceOwnership_RevertsNonOwner() public {
        _notOwner(alice);
        vm.prank(alice);
        lp.renounceOwnership();
    }

    // ----------------------------------------------------- owner limitations

    function test_Owner_CannotStopSellsOrBuysByAnySetter() public {
        address t = _newToken(creator, 0);
        skip(WINDOW);
        (, uint256 out) = _buyAs(alice, t, 100e6);

        vm.startPrank(owner);
        lp.setLaunchesPaused(true);
        lp.setTradeFeeBps(300);
        lp.setGraduationFeeBps(500);
        lp.setCreateFee(type(uint128).max);
        lp.setFeeRecipient(makeAddr("other"));
        vm.stopPrank();

        (uint256 quoted,) = lp.quoteSell(t, out / 2);
        assertEq(_sellAs(alice, t, out / 2), quoted);
        assertGt(_buyAsNoApprove(bob, t, 10e6), 0);
        // Sell is bounded by the worst-case 3% fee: the seller still gets at least 97% of gross.
        (uint256 net, uint256 fee, uint256 gross) = refSellNow(t, out / 4);
        assertGe(net * 100, gross * 97);
        assertEq(net + fee, gross);
    }

    function _buyAsNoApprove(address who, address t, uint256 amt) internal returns (uint256 out) {
        vm.prank(who);
        (, out) = lp.buy(t, amt, 0, MAX);
    }

    function test_Owner_CannotTouchCurveOrPoolFunds() public {
        address t = _newToken(creator, 0);
        address g = _newToken(alice, 0);
        _graduate(g, bob);
        _buyAs(carol, t, 50e6);

        MemeLaunchpad.Curve memory c0 = lp.curveOf(t);
        MemeLaunchpad.Pool memory p0 = lp.poolOf(g);
        uint256 totalCurve = lp.totalCurveUsdc();
        uint256 totalPool = lp.totalPoolUsdc();
        uint256 ownerUsdc = usdc.balanceOf(owner);
        uint256 lpUsdc = usdc.balanceOf(address(lp));

        vm.startPrank(owner);
        lp.setFeeRecipient(owner);
        lp.setLaunchesPaused(true);
        lp.setCreateFee(5e6);
        lp.setTradeFeeBps(300);
        lp.setGraduationFeeBps(500);
        lp.transferOwnership(alice);
        vm.stopPrank();

        assertEq(lp.curveOf(t).usdcReserve, c0.usdcReserve);
        assertEq(lp.curveOf(t).tokenReserve, c0.tokenReserve);
        assertEq(lp.poolOf(g).usdcReserve, p0.usdcReserve);
        assertEq(lp.poolOf(g).tokenReserve, p0.tokenReserve);
        assertEq(lp.totalCurveUsdc(), totalCurve);
        assertEq(lp.totalPoolUsdc(), totalPool);
        assertEq(usdc.balanceOf(owner), ownerUsdc);
        assertEq(usdc.balanceOf(address(lp)), lpUsdc);
    }

    function test_Owner_AsFeeRecipient_CanOnlyTakeAccruedFees() public {
        vm.prank(owner);
        lp.setFeeRecipient(owner);
        address t = _newToken(creator, 0);
        skip(WINDOW);
        _buyAs(alice, t, 100e6);
        uint256 reserve = lp.totalCurveUsdc();
        uint256 accrued = lp.accruedFees();
        vm.prank(owner);
        lp.withdrawFees();
        assertEq(usdc.balanceOf(owner), accrued);
        assertEq(usdc.balanceOf(address(lp)), reserve, "curve reserve fully intact");
    }

    function test_NoRescueOrArbitraryCallSelectorsExist() public {
        string[14] memory sigs = [
            "withdraw(uint256)",
            "withdraw(address,uint256)",
            "rescue(address,uint256)",
            "rescueTokens(address,uint256)",
            "sweep(address)",
            "skim(address)",
            "removeLiquidity(address,uint256)",
            "pause()",
            "pauseTrading()",
            "setTradingPaused(bool)",
            "emergencyWithdraw()",
            "execute(address,bytes)",
            "multicall(bytes[])",
            "mint(address,uint256)"
        ];
        vm.startPrank(owner);
        for (uint256 i = 0; i < sigs.length; i++) {
            bytes memory data = abi.encodePacked(bytes4(keccak256(bytes(sigs[i]))), new bytes(128));
            (bool ok,) = address(lp).call(data);
            assertFalse(ok, sigs[i]);
        }
        vm.stopPrank();
    }

    function test_NativeValueIsRejected() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(lp).call{value: 1}("");
        assertFalse(ok);
        (ok,) = address(lp).call{value: 1}(abi.encodeWithSelector(MemeLaunchpad.withdrawFees.selector));
        assertFalse(ok);
        assertEq(address(lp).balance, 0);
    }

    // -------------------------------------------------------------- donations

    function test_UsdcDonationDoesNotChangePricingOrWithdrawalRights() public {
        address t = _newToken(creator, 0);
        skip(WINDOW);
        _buyAs(alice, t, 100e6);
        (uint256 qUsed, uint256 qOut, uint256 qFee,) = lp.quoteBuy(t, 20e6);
        (uint256 sOut, uint256 sFee) = lp.quoteSell(t, qOut);
        uint256 price = lp.priceOf(t);
        uint256 accrued = lp.accruedFees();

        usdc.mint(bob, 1_000e6);
        vm.prank(bob);
        usdc.transfer(address(lp), 1_000e6);

        (uint256 qUsed2, uint256 qOut2, uint256 qFee2,) = lp.quoteBuy(t, 20e6);
        (uint256 sOut2, uint256 sFee2) = lp.quoteSell(t, qOut);
        assertEq(qUsed2, qUsed);
        assertEq(qOut2, qOut);
        assertEq(qFee2, qFee);
        assertEq(sOut2, sOut);
        assertEq(sFee2, sFee);
        assertEq(lp.priceOf(t), price);
        assertEq(lp.accruedFees(), accrued);

        lp.withdrawFees();
        assertEq(usdc.balanceOf(feeRecipient), accrued, "donation is not withdrawable");
        assertEq(usdc.balanceOf(address(lp)), lp.totalCurveUsdc() + 1_000e6);
    }

    function test_TokenDonationDoesNotChangeCurveAccounting() public {
        address t = _newToken(creator, 0);
        skip(WINDOW);
        (, uint256 out) = _buyAs(alice, t, 100e6);
        (uint256 q0,) = lp.quoteSell(t, out);
        MemeLaunchpad.Curve memory c0 = lp.curveOf(t);

        vm.prank(alice);
        IERC20(t).transfer(address(lp), out / 2);

        MemeLaunchpad.Curve memory c1 = lp.curveOf(t);
        assertEq(c1.tokenReserve, c0.tokenReserve);
        assertEq(c1.usdcReserve, c0.usdcReserve);
        (uint256 q1,) = lp.quoteSell(t, out);
        assertEq(q1, q0);
    }
}
