// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";

contract LaunchpadFuzzTest is LaunchpadTestBase {
    address internal t;

    /// @dev Largest gross that cannot graduate even at a zero trade fee (needs ~498.2 USDC net).
    uint256 internal constant SAFE_MAX = 490e6;

    function setUp() public override {
        super.setUp();
        t = _newToken(creator, 0);
        skip(WINDOW);
    }

    // ------------------------------------------------- round trip / rounding

    function testFuzz_BuyThenSellNeverReturnsMoreThanPaid(uint256 gross, uint256 feeBps) public {
        vm.prank(owner);
        lp.setTradeFeeBps(bound(feeBps, 0, 300));
        gross = bound(gross, 1, SAFE_MAX);

        (uint256 used, uint256 out) = _buyAs(alice, t, gross);
        assertEq(used, gross);
        (uint256 quoted,) = lp.quoteSell(t, out);
        if (quoted == 0) {
            vm.prank(alice);
            vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ZeroOutput.selector, t, out));
            lp.sell(t, out, 0, MAX);
            return;
        }
        uint256 got = _sellAs(alice, t, out);
        assertEq(got, quoted);
        assertLe(got, gross, "round trip must never profit");
        // The curve keeps at least what it is owed: reserves never underflow and stay solvent.
        assertGe(usdc.balanceOf(address(lp)), lp.totalCurveUsdc() + lp.accruedFees());
        assertEq(lp.curveOf(t).tokenReserve, CURVE);
    }

    function testFuzz_SellingInTwoPartsNeverReturnsMoreThanPaid(uint256 gross, uint256 bps) public {
        gross = bound(gross, 1e3, SAFE_MAX);
        bps = bound(bps, 1, 9_999);
        (, uint256 out) = _buyAs(alice, t, gross);
        uint256 part = out * bps / 10_000;
        if (part == 0) return;
        uint256 got = _trySell(alice, part) + _trySell(alice, out - part);
        assertLe(got, gross, "splitting the exit cannot beat the round trip");
        assertGe(usdc.balanceOf(address(lp)), lp.totalCurveUsdc() + lp.accruedFees());
    }

    function testFuzz_TwoTradersRoundTripNeverDrainCurve(uint256 a, uint256 b, bool aFirst) public {
        a = bound(a, 1e3, 200e6);
        b = bound(b, 1e3, 200e6);
        (, uint256 outA) = _buyAs(alice, t, a);
        (, uint256 outB) = _buyAs(bob, t, b);
        uint256 gotA;
        uint256 gotB;
        if (aFirst) {
            gotA = _trySell(alice, outA);
            gotB = _trySell(bob, outB);
        } else {
            gotB = _trySell(bob, outB);
            gotA = _trySell(alice, outA);
        }
        assertLe(gotA + gotB, a + b, "group cannot extract more than it put in");
        assertGe(usdc.balanceOf(address(lp)), lp.totalCurveUsdc() + lp.accruedFees());
        assertEq(lp.totalCurveUsdc(), lp.curveOf(t).usdcReserve);
    }

    function _trySell(address who, uint256 amount) internal returns (uint256 got) {
        vm.prank(who);
        try lp.sell(t, amount, 0, MAX) returns (uint256 o) {
            got = o;
        } catch {}
    }

    // ----------------------------------------------------- quote == execution

    function testFuzz_BuyMatchesQuoteAndReference(uint256 gross, uint256 feeBps) public {
        vm.prank(owner);
        lp.setTradeFeeBps(bound(feeBps, 0, 300));
        gross = bound(gross, 1, 700e6);

        (uint256 ru,,, bool rg) = refBuyNow(t, gross);
        if (rg && ru > gross) {
            vm.expectRevert(MemeLaunchpad.MaximumInputExceeded.selector);
            lp.quoteBuy(t, gross);
            vm.prank(alice);
            vm.expectRevert(MemeLaunchpad.MaximumInputExceeded.selector);
            lp.buy(t, gross, 0, MAX);
            return;
        }
        _assertQuoteMatchesRef(gross);
        _assertBuyMatchesQuote(gross);
    }

    function _assertQuoteMatchesRef(uint256 gross) internal view {
        (uint256 ru, uint256 ro, uint256 rf, bool rg) = refBuyNow(t, gross);
        (uint256 qu, uint256 qo, uint256 qf, bool qg) = lp.quoteBuy(t, gross);
        assertEq(qu, ru);
        assertEq(qo, ro);
        assertEq(qf, rf);
        assertEq(qg, rg);
        assertLe(qu, gross);
    }

    function _assertBuyMatchesQuote(uint256 gross) internal {
        (uint256 qu, uint256 qo, uint256 qf, bool qg) = lp.quoteBuy(t, gross);
        uint256 feesBefore = lp.accruedFees();
        uint256 balBefore = usdc.balanceOf(alice);
        (uint256 u, uint256 o) = _buyAs(alice, t, gross);
        assertEq(u, qu);
        assertEq(o, qo);
        assertEq(balBefore - usdc.balanceOf(alice), qu);
        // A graduating buy additionally accrues the graduation fee.
        if (qg) assertGe(lp.accruedFees() - feesBefore, qf);
        else assertEq(lp.accruedFees() - feesBefore, qf);
        assertEq(lp.curveOf(t).graduated, qg);
    }

    function testFuzz_SellMatchesQuoteAndReference(uint256 gross, uint256 bps, uint256 feeBps) public {
        vm.prank(owner);
        lp.setTradeFeeBps(bound(feeBps, 0, 300));
        gross = bound(gross, 1e3, SAFE_MAX);
        (, uint256 out) = _buyAs(alice, t, gross);
        uint256 amount = bound(bps, 1, out);

        (uint256 rn, uint256 rf,) = refSellNow(t, amount);
        (uint256 qn, uint256 qf) = lp.quoteSell(t, amount);
        assertEq(qn, rn);
        assertEq(qf, rf);
        uint256 feesBefore = lp.accruedFees();
        if (qn == 0) return;
        assertEq(_sellAs(alice, t, amount), qn);
        assertEq(lp.accruedFees() - feesBefore, qf);
    }

    // ----------------------------------------------------- monotonicity

    function testFuzz_QuoteBuyMonotonicInInput(uint256 a, uint256 b) public view {
        a = bound(a, 0, SAFE_MAX);
        b = bound(b, 0, SAFE_MAX);
        (uint256 lo, uint256 hi) = a <= b ? (a, b) : (b, a);
        (uint256 uLo, uint256 oLo, uint256 fLo,) = lp.quoteBuy(t, lo);
        (uint256 uHi, uint256 oHi, uint256 fHi,) = lp.quoteBuy(t, hi);
        assertLe(uLo, uHi);
        assertLe(oLo, oHi, "more USDC never buys fewer tokens");
        assertLe(fLo, fHi);
    }

    function testFuzz_QuoteSellMonotonicInInput(uint256 gross, uint256 a, uint256 b) public {
        gross = bound(gross, 1e6, SAFE_MAX);
        (, uint256 out) = _buyAs(alice, t, gross);
        a = bound(a, 0, out);
        b = bound(b, 0, out);
        (uint256 lo, uint256 hi) = a <= b ? (a, b) : (b, a);
        (uint256 nLo,) = lp.quoteSell(t, lo);
        (uint256 nHi,) = lp.quoteSell(t, hi);
        assertLe(nLo, nHi, "selling more never pays less");
    }

    function testFuzz_BuyNeverLowersSpotPrice_SellNeverRaisesIt(uint256 gross) public {
        gross = bound(gross, 1, SAFE_MAX);
        uint256 p0 = lp.priceOf(t);
        (, uint256 out) = _buyAs(alice, t, gross);
        uint256 p1 = lp.priceOf(t);
        assertGe(p1, p0);
        (uint256 q,) = lp.quoteSell(t, out);
        if (q == 0) return;
        _sellAs(alice, t, out);
        assertLe(lp.priceOf(t), p1);
    }

    function testFuzz_AverageBuyPriceAtLeastPreTradeSpot_AverageSellPriceAtMostSpot(uint256 gross) public {
        gross = bound(gross, 1e6, SAFE_MAX);
        uint256 spot0 = lp.priceOf(t);
        (uint256 used, uint256 out) = _buyAs(alice, t, gross);
        assertGe(used * 1e30 / out, spot0, "buyer pays at least the pre-trade spot price");

        uint256 spot1 = lp.priceOf(t);
        uint256 amount = out / 2;
        (uint256 net,) = lp.quoteSell(t, amount);
        if (net == 0) return;
        assertLe(net * 1e30 / amount, spot1, "seller receives at most the pre-trade spot price");
    }

    function testFuzz_LaterBuyersPayMoreForSameUsdc(uint256 first, uint256 second) public {
        first = bound(first, 1e6, 200e6);
        second = bound(second, 1e6, 200e6);
        (, uint256 outBefore,,) = lp.quoteBuy(t, second);
        _buyAs(alice, t, first);
        (, uint256 outAfter,,) = lp.quoteBuy(t, second);
        assertLe(outAfter, outBefore);
    }

    // ------------------------------------------------------------ pool

    function _gradPool() internal returns (address g) {
        g = _newToken(bob, 0);
        _graduate(g, carol);
    }

    function testFuzz_PoolBuy_ProductNeverDecreasesAndMatchesQuote(uint256 amountIn) public {
        address g = _gradPool();
        amountIn = bound(amountIn, 1e3, 1e12);
        MemeLaunchpad.Pool memory p0 = lp.poolOf(g);
        uint256 q = lp.poolQuoteBuy(g, amountIn);
        assertEq(q, refPool(amountIn, p0.usdcReserve, p0.tokenReserve));
        uint256 p0Price = lp.priceOf(g);
        vm.prank(alice);
        assertEq(lp.poolBuy(g, amountIn, 0, MAX), q);
        MemeLaunchpad.Pool memory p1 = lp.poolOf(g);
        assertGe(p1.usdcReserve * p1.tokenReserve, p0.usdcReserve * p0.tokenReserve);
        assertGe(lp.priceOf(g), p0Price);
    }

    function testFuzz_PoolSell_ProductNeverDecreasesAndMatchesQuote(uint256 amountIn) public {
        address g = _gradPool();
        amountIn = bound(amountIn, 1e18, 150_000_000e18);
        MemeLaunchpad.Pool memory p0 = lp.poolOf(g);
        uint256 q = lp.poolQuoteSell(g, amountIn);
        assertEq(q, refPool(amountIn, p0.tokenReserve, p0.usdcReserve));
        uint256 price0 = lp.priceOf(g);
        vm.prank(carol);
        assertEq(lp.poolSell(g, amountIn, 0, MAX), q);
        MemeLaunchpad.Pool memory p1 = lp.poolOf(g);
        assertGe(p1.usdcReserve * p1.tokenReserve, p0.usdcReserve * p0.tokenReserve);
        assertLe(lp.priceOf(g), price0);
    }

    function testFuzz_PoolRoundTripNeverProfits(uint256 usdcIn) public {
        address g = _gradPool();
        usdcIn = bound(usdcIn, 1e3, 1e12);
        vm.prank(alice);
        uint256 tokens = lp.poolBuy(g, usdcIn, 0, MAX);
        _approveTok(alice, g);
        if (lp.poolQuoteSell(g, tokens) == 0) return;
        vm.prank(alice);
        uint256 back = lp.poolSell(g, tokens, 0, MAX);
        assertLe(back, usdcIn);
    }

    // ------------------------------------------------- graduation sizing

    function testFuzz_GraduationAccounting(uint256 first, uint256 feeBps, uint256 gradBps) public {
        vm.startPrank(owner);
        lp.setTradeFeeBps(bound(feeBps, 0, 300));
        lp.setGraduationFeeBps(bound(gradBps, 0, 500));
        vm.stopPrank();
        first = bound(first, 1e6, 450e6);
        _buyAs(alice, t, first);

        (uint256 used,, uint256 fee,) = refBuyNow(t, 1e12);
        uint256 reserve = lp.curveOf(t).usdcReserve + used - fee;
        uint256 gradFee = reserve * lp.graduationFeeBps() / 10_000;
        uint256 feesBefore = lp.accruedFees();
        _buyAs(bob, t, 1e12);

        assertTrue(lp.curveOf(t).graduated);
        assertEq(lp.poolOf(t).usdcReserve, reserve - gradFee);
        assertEq(lp.poolOf(t).tokenReserve, TOTAL - CURVE);
        assertEq(lp.accruedFees(), feesBefore + fee + gradFee);
        assertEq(lp.totalCurveUsdc(), 0);
        assertEq(usdc.balanceOf(address(lp)), lp.totalPoolUsdc() + lp.accruedFees());
        assertEq(IERC20(t).balanceOf(alice) + IERC20(t).balanceOf(bob), CURVE);
    }
}
