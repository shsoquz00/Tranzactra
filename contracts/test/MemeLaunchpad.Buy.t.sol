// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";

contract LaunchpadBuyTest is LaunchpadTestBase {
    address internal t;

    function setUp() public override {
        super.setUp();
        t = _newToken(creator, 0);
        skip(WINDOW); // leave the early-buy window unless a test says otherwise
    }

    // ------------------------------------------------------------ happy path

    function test_Buy_MatchesReferenceAndEmitsTrade() public {
        uint256 gross = 100e6;
        (uint256 used, uint256 out, uint256 fee, bool grad) = refBuyNow(t, gross);
        assertFalse(grad);
        uint256 aliceUsdc = usdc.balanceOf(alice);

        vm.expectEmit(true, true, false, true, address(lp));
        emit MemeLaunchpad.Trade(t, alice, true, used, out, fee, used - fee, CURVE - out, block.timestamp);
        vm.prank(alice);
        (uint256 u, uint256 o) = lp.buy(t, gross, out, block.timestamp);

        assertEq(u, used);
        assertEq(o, out);
        assertEq(IERC20(t).balanceOf(alice), out);
        assertEq(usdc.balanceOf(alice), aliceUsdc - used);
        MemeLaunchpad.Curve memory c = lp.curveOf(t);
        assertEq(c.usdcReserve, used - fee);
        assertEq(c.tokenReserve, CURVE - out);
        assertFalse(c.graduated);
        assertEq(lp.totalCurveUsdc(), used - fee);
        assertEq(lp.accruedFees(), CREATE_FEE + fee);
        assertEq(usdc.balanceOf(address(lp)), CREATE_FEE + used);
        assertEq(IERC20(t).balanceOf(address(lp)), TOTAL - out);
    }

    function test_Buy_ChargesOnePercentFeeOnGross() public {
        (uint256 used,,,) = refBuyNow(t, 100e6);
        _buyAs(alice, t, 100e6);
        assertEq(used, 100e6);
        assertEq(lp.accruedFees(), CREATE_FEE + 1e6);
        assertEq(lp.curveOf(t).usdcReserve, 99e6);
    }

    function test_Buy_SequentialBuysFollowReferenceCurve() public {
        uint256[4] memory amounts = [uint256(10e6), 55e6, 3_333_333, 120e6];
        address[4] memory who = [alice, bob, alice, carol];
        for (uint256 i = 0; i < amounts.length; i++) {
            (uint256 used, uint256 out, uint256 fee,) = refBuyNow(t, amounts[i]);
            uint256 reserveBefore = lp.curveOf(t).usdcReserve;
            uint256 tokensBefore = lp.curveOf(t).tokenReserve;
            (uint256 u, uint256 o) = _buyAs(who[i], t, amounts[i]);
            assertEq(u, used);
            assertEq(o, out);
            assertEq(lp.curveOf(t).usdcReserve, reserveBefore + used - fee);
            assertEq(lp.curveOf(t).tokenReserve, tokensBefore - out);
        }
    }

    function test_Buy_HardcodedReferenceValue() public {
        // Hand-computed: net 99e6; out = floor(1073e24 * 99e6 / 269e6).
        uint256 expected = 1_073_000_000e18 * uint256(99e6) / uint256(269e6);
        (, uint256 out) = _buyAs(alice, t, 100e6);
        assertEq(out, expected);
        assertApproxEqAbs(out, 394_895_910e18, 2e18); // ~394.9M tokens (1073 * 99 / 269)
    }

    function test_Buy_RaisesPrice() public {
        uint256 p0 = lp.priceOf(t);
        _buyAs(alice, t, 50e6);
        assertGt(lp.priceOf(t), p0);
    }

    function test_Buy_UsesCurrentTradeFee() public {
        vm.prank(owner);
        lp.setTradeFeeBps(300);
        (uint256 used, uint256 out, uint256 fee,) = refBuyNow(t, 100e6);
        assertEq(fee, 3e6);
        (uint256 u, uint256 o) = _buyAs(alice, t, 100e6);
        assertEq(u, used);
        assertEq(o, out);
        assertEq(lp.accruedFees(), CREATE_FEE + 3e6);
    }

    function test_Buy_ZeroTradeFee() public {
        vm.prank(owner);
        lp.setTradeFeeBps(0);
        (uint256 used, uint256 out,,) = refBuyNow(t, 100e6);
        _buyAs(alice, t, 100e6);
        assertEq(lp.accruedFees(), CREATE_FEE);
        assertEq(lp.curveOf(t).usdcReserve, used);
        assertEq(IERC20(t).balanceOf(alice), out);
    }

    function test_Buy_WorksWhileLaunchesPaused() public {
        vm.prank(owner);
        lp.setLaunchesPaused(true);
        (, uint256 out) = _buyAs(alice, t, 10e6);
        assertGt(out, 0);
    }

    function test_Buy_DeadlineEqualToTimestampAccepted() public {
        vm.prank(alice);
        lp.buy(t, 10e6, 0, block.timestamp);
    }

    // --------------------------------------------------------------- reverts

    function test_Buy_RevertsZeroAmount() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ZeroAmount.selector, bytes32("maxUsdcIn")));
        lp.buy(t, 0, 0, MAX);
    }

    function test_Buy_RevertsUnknownToken() public {
        address fake = makeAddr("fake");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, fake));
        lp.buy(fake, 1e6, 0, MAX);
    }

    function test_Buy_RevertsExpiredDeadline() public {
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.DeadlineExpired.selector, block.timestamp - 1, block.timestamp)
        );
        lp.buy(t, 1e6, 0, block.timestamp - 1);
    }

    function test_Buy_RevertsSlippage() public {
        (, uint256 out,,) = refBuyNow(t, 10e6);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.Slippage.selector, out, out + 1));
        lp.buy(t, 10e6, out + 1, MAX);
    }

    function test_Buy_RevertsWithoutAllowance() public {
        address nobody = makeAddr("nobody");
        usdc.mint(nobody, 10e6);
        vm.prank(nobody);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(lp), 0, 10e6)
        );
        lp.buy(t, 10e6, 0, MAX);
    }

    function test_Buy_RevertsWithoutBalance() public {
        address poor = makeAddr("poor");
        vm.prank(poor);
        usdc.approve(address(lp), MAX);
        vm.prank(poor);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, poor, 0, 10e6));
        lp.buy(t, 10e6, 0, MAX);
    }

    function test_Buy_RevertsAfterGraduation() public {
        _graduate(t, bob);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.CurveGraduated.selector, t));
        lp.buy(t, 1e6, 0, MAX);
    }

    function test_Buy_TinyAmountStillBuysTokens() public {
        // 1 raw USDC unit: curve price is low enough that output is nonzero (ZeroOutput unreachable on buys).
        (uint256 used, uint256 out,,) = refBuyNow(t, 1);
        assertGt(out, 0);
        (uint256 u, uint256 o) = _buyAs(alice, t, 1);
        assertEq(u, used);
        assertEq(o, out);
    }

    function test_Buy_FailedBuyChangesNothing() public {
        uint256 bal = usdc.balanceOf(address(lp));
        vm.prank(alice);
        vm.expectRevert();
        lp.buy(t, 10e6, MAX, MAX);
        assertEq(usdc.balanceOf(address(lp)), bal);
        assertEq(lp.curveOf(t).usdcReserve, 0);
    }
}

contract LaunchpadEarlyCapTest is LaunchpadTestBase {
    address internal t;
    uint256 internal createdAt;

    function setUp() public override {
        super.setUp();
        t = _newToken(creator, 0);
        createdAt = block.timestamp;
    }

    function _expectCap(address who, uint256 cumulative) internal {
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.EarlyBuyCap.selector, t, who, cumulative, EARLY_CAP)
        );
    }

    function test_EarlyCap_ValueIsTwoPercentOfCurve() public pure {
        assertEq(CURVE * CAP_BPS / 10_000, EARLY_CAP);
    }

    function test_EarlyCap_AllowsPurchaseUnderCapAndRecordsIt() public {
        (, uint256 out,,) = refBuyNow(t, 2.5e6);
        assertLt(out, EARLY_CAP);
        _buyAs(alice, t, 2.5e6);
        assertEq(lp.earlyPurchased(t, alice), out);
    }

    function test_EarlyCap_RevertsSinglePurchaseOverCap() public {
        (, uint256 out,,) = refBuyNow(t, 100e6);
        _expectCap(alice, out);
        vm.prank(alice);
        lp.buy(t, 100e6, 0, MAX);
    }

    function test_EarlyCap_IsCumulativeAcrossBuys() public {
        (, uint256 first) = _buyAs(alice, t, 2.5e6);
        (, uint256 second,,) = refBuyNow(t, 1e6);
        assertGt(first + second, EARLY_CAP);
        _expectCap(alice, first + second);
        vm.prank(alice);
        lp.buy(t, 1e6, 0, MAX);
        assertEq(lp.earlyPurchased(t, alice), first);
    }

    function test_EarlyCap_SellsDoNotRestoreAllowance() public {
        (, uint256 first) = _buyAs(alice, t, 2.5e6);
        _sellAs(alice, t, first);
        (, uint256 again,,) = refBuyNow(t, 2.5e6);
        assertEq(lp.earlyPurchased(t, alice), first);
        _expectCap(alice, first + again);
        vm.prank(alice);
        lp.buy(t, 2.5e6, 0, MAX);
    }

    function test_EarlyCap_TransfersDoNotRestoreAllowance() public {
        (, uint256 first) = _buyAs(alice, t, 2.5e6);
        vm.prank(alice);
        IERC20(t).transfer(bob, first);
        (, uint256 again,,) = refBuyNow(t, 2.5e6);
        _expectCap(alice, first + again);
        vm.prank(alice);
        lp.buy(t, 2.5e6, 0, MAX);
    }

    function test_EarlyCap_IsPerWallet() public {
        _buyAs(alice, t, 2.5e6);
        _buyAs(bob, t, 2.5e6);
        assertGt(lp.earlyPurchased(t, bob), 0);
    }

    function test_EarlyCap_IsPerToken() public {
        _buyAs(alice, t, 2.5e6);
        address t2 = _newToken(bob, 0);
        _buyAs(alice, t2, 2.5e6);
        assertGt(lp.earlyPurchased(t2, alice), 0);
    }

    function test_EarlyCap_StillEnforcedOneSecondBeforeWindowEnds() public {
        vm.warp(createdAt + WINDOW - 1);
        (, uint256 out,,) = refBuyNow(t, 100e6);
        _expectCap(alice, out);
        vm.prank(alice);
        lp.buy(t, 100e6, 0, MAX);
    }

    function test_EarlyCap_LiftedExactlyAtWindowEnd() public {
        vm.warp(createdAt + WINDOW);
        (, uint256 out) = _buyAs(alice, t, 100e6);
        assertGt(out, EARLY_CAP);
        assertEq(lp.earlyPurchased(t, alice), 0, "late buys are not tracked");
    }

    function test_EarlyCap_CannotBeBypassedBySplittingAcrossBlocksInWindow() public {
        (, uint256 first) = _buyAs(alice, t, 2.5e6);
        skip(10);
        (, uint256 second,,) = refBuyNow(t, 1e6);
        _expectCap(alice, first + second);
        vm.prank(alice);
        lp.buy(t, 1e6, 0, MAX);
    }

    function test_EarlyCap_GraduatingBuyInsideWindowIsBlocked() public {
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.EarlyBuyCap.selector, t, alice, CURVE, EARLY_CAP));
        vm.prank(alice);
        lp.buy(t, 1e12, 0, MAX);
    }
}
