// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";

contract LaunchpadSellTest is LaunchpadTestBase {
    address internal t;
    uint256 internal aliceTokens;

    function setUp() public override {
        super.setUp();
        t = _newToken(creator, 0);
        skip(WINDOW);
        (, aliceTokens) = _buyAs(alice, t, 100e6);
    }

    function test_Sell_MatchesReferenceAndEmitsTrade() public {
        uint256 amount = aliceTokens / 3;
        (uint256 net, uint256 fee, uint256 gross) = refSellNow(t, amount);
        MemeLaunchpad.Curve memory c0 = lp.curveOf(t);
        uint256 usdcBefore = usdc.balanceOf(alice);
        uint256 feesBefore = lp.accruedFees();

        vm.expectEmit(true, true, false, true, address(lp));
        emit MemeLaunchpad.Trade(
            t, alice, false, gross, amount, fee, c0.usdcReserve - gross, c0.tokenReserve + amount, block.timestamp
        );
        vm.prank(alice);
        uint256 out = lp.sell(t, amount, net, block.timestamp);

        assertEq(out, net);
        assertEq(usdc.balanceOf(alice), usdcBefore + net);
        assertEq(IERC20(t).balanceOf(alice), aliceTokens - amount);
        assertEq(IERC20(t).balanceOf(address(lp)), TOTAL - aliceTokens + amount);
        MemeLaunchpad.Curve memory c1 = lp.curveOf(t);
        assertEq(c1.usdcReserve, c0.usdcReserve - gross);
        assertEq(c1.tokenReserve, c0.tokenReserve + amount);
        assertEq(lp.totalCurveUsdc(), c1.usdcReserve);
        assertEq(lp.accruedFees(), feesBefore + fee);
        assertEq(gross, net + fee);
    }

    function test_Sell_HardcodedReferenceValue() public {
        // x = 170e6 + 99e6, y = V_TOK - aliceTokens; gross = floor(x*t/(y+t)) for t = aliceTokens.
        // With all tokens returned y + t == V_TOK, so gross = floor(269e6 * t / 1073e24).
        uint256 gross = uint256(269e6) * aliceTokens / V_TOK;
        uint256 fee = gross / 100;
        uint256 got = _sellAs(alice, t, aliceTokens);
        assertEq(got, gross - fee);
        assertLe(got, 100e6 - 1e6, "cannot exceed net paid in");
    }

    function test_Sell_FullPositionRestoresTokenReserveAndLeavesNoDeficit() public {
        uint256 got = _sellAs(alice, t, aliceTokens);
        MemeLaunchpad.Curve memory c = lp.curveOf(t);
        assertEq(c.tokenReserve, CURVE);
        assertEq(IERC20(t).balanceOf(alice), 0);
        assertEq(IERC20(t).balanceOf(address(lp)), TOTAL);
        assertLt(got, 100e6, "round trip must lose money (fees + rounding)");
        // reserve is what is left after paying out gross: at least zero, favours the curve.
        assertEq(lp.totalCurveUsdc(), c.usdcReserve);
        assertGe(usdc.balanceOf(address(lp)), lp.totalCurveUsdc() + lp.accruedFees());
    }

    function test_Sell_LowersPrice() public {
        uint256 p0 = lp.priceOf(t);
        _sellAs(alice, t, aliceTokens / 2);
        assertLt(lp.priceOf(t), p0);
    }

    function test_Sell_AllowedWhileLaunchesPaused() public {
        vm.prank(owner);
        lp.setLaunchesPaused(true);
        uint256 got = _sellAs(alice, t, aliceTokens / 2);
        assertGt(got, 0);
    }

    function test_Sell_UsesCurrentTradeFee() public {
        vm.prank(owner);
        lp.setTradeFeeBps(300);
        (uint256 net, uint256 fee, uint256 gross) = refSellNow(t, aliceTokens / 2);
        assertEq(fee, gross * 3 / 100);
        assertEq(_sellAs(alice, t, aliceTokens / 2), net);
    }

    function test_Sell_AnotherHolderCanSellTokensReceivedByTransfer() public {
        vm.prank(alice);
        IERC20(t).transfer(bob, aliceTokens / 2);
        _approveTok(bob, t);
        assertGt(_sellAs(bob, t, aliceTokens / 2), 0);
    }

    function test_Sell_DeadlineEqualToTimestampAccepted() public {
        vm.prank(alice);
        lp.sell(t, aliceTokens / 2, 0, block.timestamp);
    }

    // --------------------------------------------------------------- reverts

    function test_Sell_RevertsZeroAmount() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ZeroAmount.selector, bytes32("tokensIn")));
        lp.sell(t, 0, 0, MAX);
    }

    function test_Sell_RevertsUnknownToken() public {
        address fake = makeAddr("fake");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, fake));
        lp.sell(fake, 1, 0, MAX);
    }

    function test_Sell_RevertsExpiredDeadline() public {
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.DeadlineExpired.selector, block.timestamp - 1, block.timestamp)
        );
        lp.sell(t, 1e18, 0, block.timestamp - 1);
    }

    function test_Sell_RevertsSlippage() public {
        (uint256 net,,) = refSellNow(t, aliceTokens / 2);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.Slippage.selector, net, net + 1));
        lp.sell(t, aliceTokens / 2, net + 1, MAX);
    }

    function test_Sell_RevertsMoreThanSoldOnCurve() public {
        uint256 sold = aliceTokens;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ExcessCurveTokens.selector, t, sold + 1, sold));
        lp.sell(t, sold + 1, 0, MAX);
    }

    function test_Sell_RevertsZeroOutputForDust() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ZeroOutput.selector, t, 1));
        lp.sell(t, 1, 0, MAX);
    }

    function test_Sell_RevertsWithoutTokenAllowance() public {
        vm.prank(alice);
        IERC20(t).approve(address(lp), 0);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(lp), 0, 1_000_000e18)
        );
        lp.sell(t, 1_000_000e18, 0, MAX);
    }

    function test_Sell_RevertsWithoutTokenBalance() public {
        // Bob holds nothing but the curve has sold tokens, so the supply check passes first.
        _approveTok(bob, t);
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, bob, 0, 1_000_000e18)
        );
        lp.sell(t, 1_000_000e18, 0, MAX);
    }

    function test_Sell_RevertsAfterGraduation() public {
        address g = _newToken(bob, 0);
        _graduate(g, carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.CurveGraduated.selector, g));
        lp.sell(g, 1e18, 0, MAX);
    }

    function test_Sell_TokenNeverBoughtHasNothingSold() public {
        address other = _newToken(bob, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ExcessCurveTokens.selector, other, 1, 0));
        lp.sell(other, 1, 0, MAX);
    }

    // ------------------------------------------------------------- quotes

    function test_QuoteSell_MatchesExecutionExactly() public {
        uint256 amount = aliceTokens / 4;
        (uint256 qOut, uint256 qFee) = lp.quoteSell(t, amount);
        (uint256 net, uint256 fee,) = refSellNow(t, amount);
        assertEq(qOut, net);
        assertEq(qFee, fee);
        uint256 feesBefore = lp.accruedFees();
        assertEq(_sellAs(alice, t, amount), qOut);
        assertEq(lp.accruedFees() - feesBefore, qFee);
    }

    function test_QuoteSell_RevertsWhereSellReverts() public {
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.ExcessCurveTokens.selector, t, aliceTokens + 1, aliceTokens)
        );
        lp.quoteSell(t, aliceTokens + 1);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, address(1)));
        lp.quoteSell(address(1), 1);
    }

    function test_QuoteSell_ZeroInputQuotesZero() public view {
        (uint256 out, uint256 fee) = lp.quoteSell(t, 0);
        assertEq(out, 0);
        assertEq(fee, 0);
    }

    function test_QuoteSell_RevertsAfterGraduation() public {
        address g = _newToken(bob, 0);
        _graduate(g, carol);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.CurveGraduated.selector, g));
        lp.quoteSell(g, 1e18);
    }
}
