// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";

contract LaunchpadGraduationTest is LaunchpadTestBase {
    address internal t;

    function setUp() public override {
        super.setUp();
        t = _newToken(creator, 0);
        skip(WINDOW);
        _buyAs(alice, t, 300e6);
    }

    function test_FinalPartialBuy_EmptiesCurveAndGraduatesInSameTx() public {
        uint256 max = 1_000e6;
        (uint256 used, uint256 out, uint256 fee, bool grad) = refBuyNow(t, max);
        assertTrue(grad);
        assertEq(out, lp.curveOf(t).tokenReserve, "buys exactly the remaining curve tokens");
        assertLt(used, max, "only the capped gross is pulled");

        // The contract quote agrees with the reference.
        (uint256 qUsed, uint256 qOut, uint256 qFee, bool qGrad) = lp.quoteBuy(t, max);
        assertEq(qUsed, used);
        assertEq(qOut, out);
        assertEq(qFee, fee);
        assertTrue(qGrad);

        uint256 reserveAfter = lp.curveOf(t).usdcReserve + used - fee;
        uint256 gradFee = reserveAfter * GRAD_BPS / 10_000;

        vm.expectEmit(true, true, false, true, address(lp));
        emit MemeLaunchpad.Trade(t, bob, true, used, out, fee, reserveAfter, 0, block.timestamp);
        vm.expectEmit(true, false, false, true, address(lp));
        emit MemeLaunchpad.Graduated(t, reserveAfter - gradFee, TOTAL - CURVE, gradFee);
        vm.prank(bob);
        (uint256 u, uint256 o) = lp.buy(t, max, out, MAX);
        assertEq(u, used);
        assertEq(o, out);
    }

    function test_FinalPartialBuy_SettlesBalancesAndPoolAccounting() public {
        uint256 max = 1_000e6;
        (uint256 used, uint256 out, uint256 fee,) = refBuyNow(t, max);
        uint256 reserveAfter = lp.curveOf(t).usdcReserve + used - fee;
        uint256 gradFee = reserveAfter * GRAD_BPS / 10_000;
        uint256 feesBefore = lp.accruedFees();
        uint256 bobUsdc = usdc.balanceOf(bob);
        uint256 lpUsdc = usdc.balanceOf(address(lp));

        vm.prank(bob);
        lp.buy(t, max, 0, MAX);

        // buyer paid only `used` and received the entire remaining curve.
        assertEq(usdc.balanceOf(bob), bobUsdc - used);
        assertEq(IERC20(t).balanceOf(bob), out);
        assertEq(usdc.balanceOf(address(lp)), lpUsdc + used);

        MemeLaunchpad.Curve memory c1 = lp.curveOf(t);
        assertTrue(c1.graduated);
        assertEq(c1.usdcReserve, 0);
        assertEq(c1.tokenReserve, 0);
        MemeLaunchpad.Pool memory p = lp.poolOf(t);
        assertEq(p.usdcReserve, reserveAfter - gradFee);
        assertEq(p.tokenReserve, TOTAL - CURVE);
        assertEq(lp.totalCurveUsdc(), 0);
        assertEq(lp.totalPoolUsdc(), p.usdcReserve);
        assertEq(lp.accruedFees(), feesBefore + fee + gradFee);
        assertEq(IERC20(t).balanceOf(address(lp)), p.tokenReserve, "launchpad holds exactly the pool tokens");
    }

    function test_FinalBuy_GrossIsCeilGrossUpOfNetNeeded() public view {
        (uint256 x, uint256 y) = _xy(t);
        uint256 reserve = lp.curveOf(t).tokenReserve;
        uint256 netNeeded = _ceil(x * reserve, y - reserve);
        uint256 expectedGross = _ceil(netNeeded * 10_000, 10_000 - TRADE_BPS);
        (uint256 used,,,) = lp.quoteBuy(t, 1e12);
        assertEq(used, expectedGross);
        // The net the curve receives covers what constant-product requires.
        assertGe(used - used * TRADE_BPS / 10_000, netNeeded);
    }

    function test_FinalBuy_ExactGrossSucceedsAndOneLessDoesNotEmptyCurve() public {
        (uint256 needed,,,) = lp.quoteBuy(t, 1e12);
        // Exactly `needed` graduates.
        uint256 snap = vm.snapshotState();
        vm.prank(bob);
        lp.buy(t, needed, 0, MAX);
        assertTrue(lp.curveOf(t).graduated);
        vm.revertToState(snap);
        // One unit less either reverts (MaximumInputExceeded) or cannot empty the curve (no graduation).
        vm.prank(bob);
        try lp.buy(t, needed - 1, 0, MAX) {
            assertFalse(lp.curveOf(t).graduated, "a smaller input must not graduate");
        } catch (bytes memory err) {
            assertEq(bytes4(err), MemeLaunchpad.MaximumInputExceeded.selector);
        }
    }

    function test_FinalBuy_BoundaryScanQuoteAgreesWithReference() public view {
        (uint256 needed,,,) = lp.quoteBuy(t, 1e12);
        for (uint256 m = needed - 3; m <= needed + 3; m++) {
            (uint256 ru, uint256 ro,, bool rg) = refBuyNow(t, m);
            try lp.quoteBuy(t, m) returns (uint256 u, uint256 o, uint256, bool g) {
                assertFalse(rg && ru > m, "quote should have reverted");
                assertEq(u, ru);
                assertEq(o, ro);
                assertEq(g, rg);
                assertLe(u, m);
            } catch (bytes memory err) {
                assertTrue(rg && ru > m, "unexpected revert");
                assertEq(bytes4(err), MemeLaunchpad.MaximumInputExceeded.selector);
            }
        }
    }

    function test_Graduation_UsesUpdatedGraduationFee() public {
        vm.prank(owner);
        lp.setGraduationFeeBps(500);
        (uint256 used,, uint256 fee,) = refBuyNow(t, 1e12);
        uint256 reserve = lp.curveOf(t).usdcReserve + used - fee;
        _buyAs(bob, t, 1e12);
        assertEq(lp.poolOf(t).usdcReserve, reserve - reserve * 500 / 10_000);
    }

    function test_Graduation_ZeroGraduationFeeSeedsWholeReserve() public {
        vm.prank(owner);
        lp.setGraduationFeeBps(0);
        (uint256 used,, uint256 fee,) = refBuyNow(t, 1e12);
        uint256 reserve = lp.curveOf(t).usdcReserve + used - fee;
        _buyAs(bob, t, 1e12);
        assertEq(lp.poolOf(t).usdcReserve, reserve);
    }

    function test_Graduation_PriceOfUsesPoolReserves() public {
        _buyAs(bob, t, 1e12);
        uint256 P = lp.poolOf(t).usdcReserve;
        uint256 PT = lp.poolOf(t).tokenReserve;
        assertEq(lp.priceOf(t), P * 1e30 / PT);
    }

    function test_Graduation_TokensReconcile() public {
        _buyAs(bob, t, 1e12);
        assertEq(IERC20(t).balanceOf(address(lp)) + IERC20(t).balanceOf(alice) + IERC20(t).balanceOf(bob), TOTAL);
        assertEq(IERC20(t).balanceOf(alice) + IERC20(t).balanceOf(bob), CURVE);
    }

    function test_Graduation_CurveFunctionsRevertAfterwards() public {
        _buyAs(bob, t, 1e12);
        bytes memory err = abi.encodeWithSelector(MemeLaunchpad.CurveGraduated.selector, t);
        vm.expectRevert(err);
        lp.quoteBuy(t, 1e6);
        vm.expectRevert(err);
        lp.quoteSell(t, 1e18);
        vm.prank(alice);
        vm.expectRevert(err);
        lp.buy(t, 1e6, 0, MAX);
        vm.prank(alice);
        vm.expectRevert(err);
        lp.sell(t, 1e18, 0, MAX);
    }

    function test_Graduation_SlippageUsesCappedOutput() public {
        (, uint256 out,,) = refBuyNow(t, 1e12);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.Slippage.selector, out, out + 1));
        lp.buy(t, 1e12, out + 1, MAX);
    }

    function test_Graduation_InputBelowCappedGrossBuysPartiallyWithoutGraduating() public {
        (uint256 needed,,,) = lp.quoteBuy(t, 1e12);
        uint256 reserveBefore = lp.curveOf(t).tokenReserve;
        uint256 max = needed - 100;
        vm.prank(bob);
        (uint256 u, uint256 o) = lp.buy(t, max, 0, MAX);
        assertEq(u, max);
        assertLt(o, reserveBefore);
        assertFalse(lp.curveOf(t).graduated);
        assertEq(lp.curveOf(t).tokenReserve, reserveBefore - o);
    }
}

contract LaunchpadQuoteTest is LaunchpadTestBase {
    address internal t;

    function setUp() public override {
        super.setUp();
        t = _newToken(creator, 0);
    }

    function test_QuoteBuy_ZeroInputQuotesZero() public view {
        (uint256 used, uint256 out, uint256 fee, bool g) = lp.quoteBuy(t, 0);
        assertEq(used, 0);
        assertEq(out, 0);
        assertEq(fee, 0);
        assertFalse(g);
    }

    function test_QuoteBuy_MatchesExecutionExactly() public {
        skip(WINDOW);
        uint256[3] memory amts = [uint256(7e6), 123_456_789, 90e6];
        address[3] memory who = [alice, bob, carol];
        for (uint256 i = 0; i < amts.length; i++) {
            (uint256 qUsed, uint256 qOut, uint256 qFee, bool qGrad) = lp.quoteBuy(t, amts[i]);
            assertFalse(qGrad);
            uint256 feesBefore = lp.accruedFees();
            uint256 balBefore = usdc.balanceOf(who[i]);
            (uint256 used, uint256 out) = _buyAs(who[i], t, amts[i]);
            assertEq(used, qUsed);
            assertEq(out, qOut);
            assertEq(lp.accruedFees() - feesBefore, qFee);
            assertEq(balBefore - usdc.balanceOf(who[i]), qUsed);
        }
    }

    function test_QuoteBuy_IgnoresEarlyCapBalanceAndAllowance() public {
        // Inside the early window a 100 USDC buy is rejected, but quoting it still works.
        (, uint256 out,,) = lp.quoteBuy(t, 100e6);
        assertGt(out, EARLY_CAP);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.EarlyBuyCap.selector, t, alice, out, EARLY_CAP));
        lp.buy(t, 100e6, 0, MAX);
        // And with a wallet that has no funds at all.
        vm.prank(makeAddr("nobody"));
        lp.quoteBuy(t, 100e6);
    }

    function test_QuoteBuy_RevertsUnknownToken() public {
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, address(7)));
        lp.quoteBuy(address(7), 1);
    }

    function test_PriceOf_RevertsUnknownToken() public {
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, address(7)));
        lp.priceOf(address(7));
    }

    function test_CurveOf_And_PoolOf_RevertUnknownToken() public {
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, address(7)));
        lp.curveOf(address(7));
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, address(7)));
        lp.poolOf(address(7));
    }

    function test_PoolOf_IsZeroBeforeGraduation() public view {
        MemeLaunchpad.Pool memory p = lp.poolOf(t);
        assertEq(p.usdcReserve, 0);
        assertEq(p.tokenReserve, 0);
    }

    function test_PriceOf_IsVirtualRatioTimes1e30() public {
        skip(WINDOW);
        _buyAs(alice, t, 50e6);
        (uint256 x, uint256 y) = _xy(t);
        assertEq(lp.priceOf(t), x * 1e30 / y);
    }
}
